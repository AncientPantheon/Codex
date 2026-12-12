/**
 * RotatePaymentKeyModal — CFM Architecture v2
 *
 * Zones:
 *   0 — Function Info  → FunctionInfoZone
 *   1 — Patron Spend   → PatronZonePattern2
 *   2 — Function Inputs → StringEntryInput (2.10 free) for <new-payment-key:string>
 *   3 — Signing        → SigningZone
 *   4 — Actions        → Rotate Payment Key
 *
 * BOTH the INFO read and the EXECUTE call route through package-LOCAL
 * replacements — not `@ouronet/ouronet-core`'s own
 * `getRotateKadenaInfo`/`rotateKadenaPaymentKey` — found 2026-09-26
 * auditing every Ouronet execute flow's wiring after an owner-reported
 * failure on a sibling modal (Release StoicTag). Confirmed against mainnet
 * (`describe-module "ouronet-ns.TS01-C1"` / `"ouronet-ns.INFO-ONE"`):
 *   - INFO:    `INFO-ZERO.DALOS-INFO|URC_RotateKadena` is a TOMBSTONE (that
 *     module's own on-chain doc comment: "OBSOLETE TOMBSTONE... DALOS-INFO
 *     previews moved to INFO-ONE") → now `getRotateStoaChainInfoLive`
 *     (`../ouroSelectorReads.js`), reading `INFO-ONE.INFO_DALOS|RotateStoa`
 *     (same 2-arg `(patron account)` signature). `canExecute` gates on this
 *     resolving, so Rotate Payment Key was PERMANENTLY DISABLED before this
 *     fix — which is why the EXECUTE bug below was never hit live.
 *   - EXECUTE: `TS01-C1.DALOS|C_RotateKadena` no longer exists — confirmed
 *     "no such member" on mainnet (renamed `C_RotateStoa` in the 2026-09-22
 *     "patron/executor canon" rehaul; arg order/count unchanged) → now
 *     `rotateStoaChainPaymentKeyLive` (`../rotatePaymentKeyLive.js`), a
 *     byte-for-byte mirror of the external function with only that one Pact
 *     call fixed. See that file's own header for the full evidence trail.
 */

import { useState, useEffect, useMemo, useCallback } from "react";
import { ZbomModalFrame } from "../ui/ZbomModalFrame.js";
import { InfoTooltip } from "../ui/InfoTooltip.js";
import type { IOuroAccount, IStoaChainSeed, IStoaChainWallet } from "../../types/entities.js";
import { useGetKeypair } from "../../hooks/index.js";
import { useEnsureCodexUnlocked } from "../hooks/useEnsureCodexUnlocked.js";
import { usePatronSelectionDefaults } from "../patron/usePatronSelectionDefaults.js";
import { useWallet } from "../cfm/seam.js";
import { useMasterPatronAccount, useSettledMasterAccountId } from "../patron/useMasterPatronAccount.js";
import { useEligiblePatronAccount } from "../patron/useEligiblePatronAccount.js";
import { toast } from "sonner";
import { txPending } from "../toast/toastManager.js";
import { getIgnisBalance, getStoaChainAccountGuard } from "../debouncer/monitoredReads.js";
import { getRotateStoaChainInfoLive as getRotateStoaChainInfo } from "../ouroSelectorReads.js";
import { rotateStoaChainPaymentKeyLive as rotateStoaChainPaymentKey } from "../rotatePaymentKeyLive.js";
import { analyzeGuard, buildCodexPubSet, selectCapsSigningKey } from "@stoachain/stoa-core/guard";
import { collectGuardSigners } from "../execute/rotateOps.js";
import { publicKeyFromPrivateKey, publicKeyFromExtendedKey } from "@stoachain/stoa-core/signing";
import { RotateCw, Loader2 } from "lucide-react";
import { ZbomLayout } from "../cfm/ZbomLayout.js";
import { FunctionInfoZone } from "../cfm/FunctionInfoZone.js";
import { PatronZonePattern2 } from "../cfm/PatronSpend.js";
import {
  readIgnisCost,
  IGNIS_COST_UNREADABLE_BLOCKER,
} from "../debouncer/parseIgnisInfo.js";
import { SigningZone } from "../cfm/SigningZone.js";
import { StringEntryInput } from "../cfm/inputs.js";
import { Zone2Wrapper } from "../cfm/Zone2Wrapper.js";
import { OURONET_CODEX_MASTER, masterOuronetAccountName } from "@ancientpantheon/codex-core";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function derivePubKey(privHex: string): string | null {
  try {
    if (privHex.length === 128) return publicKeyFromExtendedKey(privHex.slice(0, 64));
    if (privHex.length === 64)  return publicKeyFromPrivateKey(privHex);
    return null;
  } catch { return null; }
}

// `toNum` used to live here: `toNum(undefined)` is 0, which is exactly how a
// renamed `ignis-need` became a FREE operation. The IGNIS cost now comes from
// `readIgnisCost`, whose figures are `null` — never 0 — when it did not read
// them.

// ─── Types ────────────────────────────────────────────────────────────────────

type PatronMode = "prime" | "resident" | "custom";
type Guard = { keys: string[]; pred: string } | null;

interface Props {
  open: boolean; onClose: () => void;
  account: IOuroAccount; accounts: IOuroAccount[];
  kadenaSeeds: IStoaChainSeed[]; stoaChainAccounts: IStoaChainWallet[];
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function RotatePaymentKeyModal({
  open, onClose, account, accounts, kadenaSeeds, stoaChainAccounts,
}: Props) {
  const getStoaChainKeyPairsByPublicKey = useGetKeypair();
  const ensureCodexUnlocked = useEnsureCodexUnlocked();

  // ── Patron selection mode (canonical wiring via usePatronSelectionDefaults) ──
  const { initialPatronMode, autoSelectBestPatron } = usePatronSelectionDefaults();

  // ── Patron state ──
  const [patronMode,            setPatronMode]            = useState<PatronMode>(initialPatronMode);
  const [selectedCustomAccount, setSelectedCustomAccount] = useState<IOuroAccount | null>(null);
  const [patronIgnisBalance,    setPatronIgnisBalance]    = useState<number | null>(null);

  // ── Info state ──
  const [infoData,    setInfoData]    = useState<any>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);

  // ── Input state ──
  const [newPaymentKey, setNewPaymentKey] = useState("");

  // ── Execution state ──
  const [isProcessing,       setIsProcessing]       = useState(false);
  const [resolvedManualKeys, setResolvedManualKeys] = useState<Record<string, string>>({});
  const [, setManualKeys] = useState<Record<string, string>>({});

  // ── Resolved guard state ──
  // `account.guard`/`patronAccount.guard` off an IOuroAccount is an
  // UNRESOLVED keyset-ref object (e.g. `{ keysetref: { ns, ksn } }`), not the
  // real `{ pred, keys }` shape — mirrors RevokeDualLinkModal's own
  // `stdGuard`/`patronGuard` + `*Loaded` pattern (its own doc comment states
  // the same fact). Resolving via `getStoaChainAccountGuard` before feeding
  // `analyzeGuard` / the chain call fixes BOTH the zero-threshold
  // false-positive `satisfied: true` (an unresolved ref carries no `.keys`,
  // so `computeThreshold`'s `keyCount === 0` short-circuit trivially passes)
  // and the final tx's `patronGuard`/`accountGuard` data slots, which the
  // live `C_RotateStoa` contract's `enforce-guard` checks against the REAL
  // on-chain guard regardless of what this tx declares.
  const [resolvedPatronGuard,  setResolvedPatronGuard]  = useState<Guard>(null);
  const [resolvedAccountGuard, setResolvedAccountGuard] = useState<Guard>(null);
  const [patronGuardLoaded,  setPatronGuardLoaded]  = useState(false);
  const [accountGuardLoaded, setAccountGuardLoaded] = useState(false);

  // ── Derived accounts ──
  // The pure keypairs come off the STORE rather than from a prop: this modal's
  // `kadenaSeeds` / `stoaChainAccounts` are handed in by the consumer, there is
  // no `pureKeypairs` prop to add without changing that contract, and the
  // account row's own capability badge reads the same slice through
  // `useAccountControl`. One source, so the two surfaces cannot disagree.
  const { pureKeypairs } = useWallet();
  // The "Prime" patron slot is the codex's Codex Ouronet Master, resolved by
  // IDENTITY (settled `codexMasterSeed.ouroAccountId` → `isPrime` → position
  // 0). It was `accounts[0]`, and on a SETTLED codex that is the DISPLACED
  // LEGACY PRIME — so the wrong account paid the IGNIS and contributed the
  // signing keys below. See `useMasterPatronAccount` for the full argument.
  const primeAccount = useMasterPatronAccount(accounts);
  const settledMasterAccountId = useSettledMasterAccountId();

  // The patron PAYS THE IGNIS and contributes the SIGNING KEYS, so both slots
  // are taken through `useEligiblePatronAccount`: an account added by address
  // is handed over only when this codex holds its PAYMENT key (design H3,
  // acceptance criterion 7). `primeAccount` itself stays whole — the display
  // and naming reads below ask a different question. Seed-derived accounts are
  // deliberately unaffected; see `isPatronEligible`.
  const eligiblePrimeAccount = useEligiblePatronAccount(primeAccount);
  const eligibleResidentAccount = useEligiblePatronAccount(account);
  const patronAccount = useMemo<IOuroAccount | null>(() => {
    if (patronMode === "prime")    return eligiblePrimeAccount;
    if (patronMode === "resident") return eligibleResidentAccount;
    return selectedCustomAccount ?? eligiblePrimeAccount;
  }, [patronMode, selectedCustomAccount, eligiblePrimeAccount, eligibleResidentAccount]);

  const displayAccountName = (acc: IOuroAccount | undefined | null): string => {
    if (!acc) return "—";
    // Identity-first master naming — `masterOuronetAccountName` lets the
    // SETTLED `codexMasterSeed.ouroAccountId` outrank the positional rule,
    // the same helper the account rows and the ZBOM pickers already use, so
    // one account can never read under two names across surfaces. This was
    // `accounts.indexOf(acc) === 0`, which crowned the displaced legacy prime.
    const name = masterOuronetAccountName(accounts.indexOf(acc), acc.name, undefined, {
      accountId: acc.id, settledMasterAccountId,
    });
    // The helper's own no-name fallback is "Account #N"; this modal has always
    // shown a truncated address instead, so keep that for an unnamed non-master.
    return (acc.name || name === OURONET_CODEX_MASTER) ? name : acc.address?.slice(0, 20) + "…";
  };

  // ── Derived info values ──
  // The IGNIS cost goes through the validating boundary rather than an
  // optional chain. `toNum(undefined)` is 0, `IgnisCostDisplay`/the patron
  // zone render 0 as the word "Free", and `(balance ?? 0) >= 0` is true for
  // ANY balance — so a renamed `ClientIgnisCosts` would both misreport the
  // cost and leave Execute enabled. Only a `readable` block becomes a figure;
  // `unreadable` becomes words, and blocks Execute below.
  const ignisRead = readIgnisCost(infoData);
  const ignisUnreadable = ignisRead.status === "unreadable";
  const ignisCost           = ignisRead.need ?? 0;
  const virtualToggleActive = ignisCost > 0;
  const hasEnoughIgnis     = (patronIgnisBalance ?? 0) >= ignisCost;
  const insufficientIgnis  = !hasEnoughIgnis && infoData !== null;

  // ── Signing readiness (for canExecute) ──
  // ALL THREE ARGUMENTS. The third slot is the codex's PURE KEYPAIRS, and
  // omitting it silently under-selects: an account whose guard is satisfiable
  // only by a pure keypair is reported UNREACHABLE, so this surface asks the
  // owner to paste a private key the codex already holds while the account row
  // beside it badges the same guard as controllable. Same under-selection
  // `accounts/accountControl.ts` documents at length ("THE THREE-ARGUMENT
  // FORM"), and the shape `InternalCodexResolver.listCodexPubs` uses.
  const codexPubs = useMemo(
    () => buildCodexPubSet(kadenaSeeds, stoaChainAccounts, pureKeypairs),
    [kadenaSeeds, stoaChainAccounts, pureKeypairs],
  );
  const patronAnalysis  = useMemo(() => analyzeGuard(resolvedPatronGuard, codexPubs, resolvedManualKeys), [resolvedPatronGuard, codexPubs, resolvedManualKeys]);
  const accountAnalysis = useMemo(() => analyzeGuard(resolvedAccountGuard, codexPubs, resolvedManualKeys), [resolvedAccountGuard, codexPubs, resolvedManualKeys]);

  const pureSigningPubs = useMemo(() => {
    const set = new Set<string>();
    [...patronAnalysis.codexKeys, ...patronAnalysis.resolvedForeignKeys].forEach(k => set.add(k));
    const isSame = patronAccount?.address === account.address;
    if (!isSame) [...accountAnalysis.codexKeys, ...accountAnalysis.resolvedForeignKeys].forEach(k => set.add(k));
    return set;
  }, [patronAnalysis, accountAnalysis, patronAccount, account]);

  const capsKey       = useMemo(() => selectCapsSigningKey(null, codexPubs, pureSigningPubs), [codexPubs, pureSigningPubs]);
  const gasStationPub = capsKey.key;

  const canExecute = newPaymentKey.trim().length > 0
    && patronGuardLoaded
    && accountGuardLoaded
    && patronAnalysis.satisfied
    && accountAnalysis.satisfied
    && gasStationPub !== undefined
    && hasEnoughIgnis
    // An IGNIS cost block we could not parse is NOT an affordable one:
    // `hasEnoughIgnis` compares against a cost of 0 and passes for any
    // balance, so without this term Rotate stays enabled on a figure nobody
    // read. The button names the reason (see `content` below).
    && !ignisUnreadable
    && !loadingInfo
    && infoData !== null;

  // ── Effects ──
  useEffect(() => {
    if (!open || !patronAccount?.address) return;
    setPatronIgnisBalance(null);
    getIgnisBalance(patronAccount.address).then(v => setPatronIgnisBalance(v ? parseFloat(v) : 0));
  }, [open, patronAccount?.address]);

  useEffect(() => {
    if (!open || !patronAccount?.address || !account?.address) return;
    setLoadingInfo(true);
    setInfoData(null);
    getRotateStoaChainInfo(patronAccount.address, account.address)
      .then(setInfoData)
      .finally(() => setLoadingInfo(false));
  }, [open, patronAccount?.address, account?.address]);

  // Resolve the patron's + the account's keyset-ref guards from chain —
  // mirrors RevokeDualLinkModal's own `resolveGuard` helper byte-for-byte in
  // spirit (reset to null + loaded=false before each resolve, abort-safe).
  useEffect(() => {
    if (!open || !patronAccount?.address) { setResolvedPatronGuard(null); setPatronGuardLoaded(false); return; }
    let aborted = false;
    setResolvedPatronGuard(null); setPatronGuardLoaded(false);
    getStoaChainAccountGuard(patronAccount.address)
      .then((g) => { if (!aborted) setResolvedPatronGuard(((g as unknown) as Guard) ?? null); })
      .catch(() => { if (!aborted) setResolvedPatronGuard(null); })
      .finally(() => { if (!aborted) setPatronGuardLoaded(true); });
    return () => { aborted = true; };
  }, [open, patronAccount?.address]);

  useEffect(() => {
    if (!open || !account?.address) { setResolvedAccountGuard(null); setAccountGuardLoaded(false); return; }
    let aborted = false;
    setResolvedAccountGuard(null); setAccountGuardLoaded(false);
    getStoaChainAccountGuard(account.address)
      .then((g) => { if (!aborted) setResolvedAccountGuard(((g as unknown) as Guard) ?? null); })
      .catch(() => { if (!aborted) setResolvedAccountGuard(null); })
      .finally(() => { if (!aborted) setAccountGuardLoaded(true); });
    return () => { aborted = true; };
  }, [open, account?.address]);

  useEffect(() => {
    if (open) {
      setPatronMode(initialPatronMode); setSelectedCustomAccount(null);
      setNewPaymentKey("");
      setManualKeys({}); setResolvedManualKeys({}); setIsProcessing(false);
      setResolvedPatronGuard(null); setResolvedAccountGuard(null);
      setPatronGuardLoaded(false); setAccountGuardLoaded(false);
    }
    // initialPatronMode intentionally captured per-open — a Redux setting change
    // while the modal is closed should take effect on next open, not mid-open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // ── Manual key resolution ──
  const handleManualKeyInput = useCallback((missingPub: string, privKeyHex: string) => {
    setManualKeys(prev => ({ ...prev, [missingPub]: privKeyHex }));
    if (privKeyHex.length === 64 || privKeyHex.length === 128) {
      const derived = derivePubKey(privKeyHex);
      if (derived === missingPub) {
        setResolvedManualKeys(prev => ({ ...prev, [missingPub]: privKeyHex }));
        toast.success("Key matched! ✓");
      } else {
        setResolvedManualKeys(prev => { const n = { ...prev }; delete n[missingPub]; return n; });
      }
    }
  }, []);
  void handleManualKeyInput;

  // ── Execute ──
  const handleExecute = async () => {
    if (!canExecute || !gasStationPub) return;
    setIsProcessing(true);
    const _tx = txPending("Rotate Payment Key");
    try {
      // Prompt for the codex password if locked; abort on cancel.
      if (!(await ensureCodexUnlocked())) { _tx.fail("Authentication required"); return; }

      // The signer walk itself lives in `zbom/execute/rotateOps.ts` — it was
      // byte-identical here and in the sibling rotate modal, and the threshold
      // stop (never sign with more keys than the guard requires) is too
      // load-bearing to keep in two independently-editable copies. This
      // closure is only the binding of this modal's own resolver + manual
      // keys, so the two call sites below are unchanged.
      const collectKeys = (analysis: ReturnType<typeof analyzeGuard>) =>
        collectGuardSigners(analysis, getStoaChainKeyPairsByPublicKey, resolvedManualKeys);

      const patronSignKeys  = await collectKeys(patronAnalysis);
      const accountSignKeys = await collectKeys(accountAnalysis);
      const gasStationKey   = await getStoaChainKeyPairsByPublicKey(gasStationPub);
      if (!gasStationKey) { toast.error("Cannot resolve Gas Station key"); setIsProcessing(false); return; }

      const result = await rotateStoaChainPaymentKey(
        patronAccount!.address,
        account.address,
        newPaymentKey.trim(),
        gasStationKey,
        patronSignKeys,
        accountSignKeys,
        resolvedPatronGuard,
        resolvedAccountGuard,
      );

      _tx.submitted(result?.requestKey ?? "");
      onClose();
    } catch (error: any) {
      _tx.fail(error?.message ?? "Failed");
    } finally { setIsProcessing(false); }
  };

  if (!open) return null;

  const ICON = <RotateCw className="h-5 w-5" style={{ color: "#ceac5f" }} />;

  return (
    <ZbomModalFrame onClose={onClose} width={600}>
      <ZbomLayout
      kind="page"
        header={<>
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-2">
              {ICON}
              <h2 className="text-lg font-bold" style={{ color: "#d2d3d4" }}>Rotate Payment Key</h2>
              <InfoTooltip content="Rotates the StoaChain payment key linked to an Ouronet account." />
            </div>
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xs" style={{ color: "#888" }}>Account:</span>
            <span className="text-xs font-mono font-bold" style={{ color: "#ceac5f" }}>
              {displayAccountName(account)}
            </span>
          </div>
        </>}
        executeButton={{
          canExecute,
          isProcessing,
          onClick: handleExecute,
          bgColor: (insufficientIgnis || ignisUnreadable) ? "#c0392b" : canExecute ? "#ceac5f" : "#262626",
          textColor: (insufficientIgnis || ignisUnreadable) ? "#fff" : canExecute ? "#0a0a0a" : "#555",
          content: ignisUnreadable
            ? IGNIS_COST_UNREADABLE_BLOCKER
            : insufficientIgnis
            ? "Insufficient IGNIS"
            : <><RotateCw className="inline h-4 w-4 mr-1.5 align-text-bottom" />Rotate Payment Key</>,
          processingContent: <><Loader2 className="inline h-4 w-4 mr-2 animate-spin" />Processing…</>,
        }}
      >

        {/* ── Zone 0 — Function Info ── */}
        <FunctionInfoZone
          key={patronAccount?.address}
          readId="INFO_RotateStoaChain"
          label="INFO_DALOS|RotateStoa"
          pactCall={`(ouronet-ns.INFO-ONE.INFO_DALOS|RotateStoa "${(patronAccount?.address ?? "").slice(0, 20)}…" "${account.address.slice(0, 20)}…")`}
          fetcher={() => getRotateStoaChainInfo(patronAccount?.address ?? "", account.address)}
        />

        {/* ── Zone 1 — Patron Spend ── */}
        <PatronZonePattern2
          patronMode={patronMode}
          onPatronModeChange={setPatronMode}
          primeAccount={primeAccount}
          residentAccount={account}
          codexAccounts={accounts}
          selectedCustomAccount={selectedCustomAccount}
          onSelectCustomAccount={setSelectedCustomAccount}
          ignisCost={ignisCost}
          ignisUnreadable={ignisUnreadable}
          virtualToggleActive={virtualToggleActive}
          patronIgnisBalance={patronIgnisBalance}
          loading={loadingInfo}
          autoSelectBestPatron={autoSelectBestPatron}
        />

        {/* ── Zone 2 — Function Inputs ── */}
        <Zone2Wrapper
          functionName="ouronet-ns.TS01-C1.DALOS|C_RotateStoa"
          functionMeta={{
            locations:      ["Settings -> Ouronet Account -> Rotate Payment Key"],
            name:           "Rotate Payment Key",
            description:    "Changes the Stoa Chain k: account linked as the payment key of an Ouronet account.",
            icon:           "key",
            addedInVersion: "0.3.17",
            addedDate:      "2026-03-05",
          }}
          collapsedContent={
            <StringEntryInput
              value={newPaymentKey}
              onChange={setNewPaymentKey}
              labelIndex={3}
              varName="new-payment-key"
              placeholder="(k:, c:, u:, w:, or custom account)"
              addressBookType="stoa"
            />
          }
        >
          <StringEntryInput
            labelIndex={1}
            varName="patron"
            value={patronAccount?.address ?? ""}
            variant="autonomous"
          />
          <StringEntryInput
            labelIndex={2}
            varName="account"
            value={account.address}
            variant="autonomous"
          />
          <StringEntryInput
            value={newPaymentKey}
            onChange={setNewPaymentKey}
            labelIndex={3}
            varName="new-payment-key"
            placeholder="(k:, c:, u:, w:, or custom account)"
            addressBookType="stoa"
          />
        </Zone2Wrapper>

        {/* ── Zone 3 — Signing ── */}
        {/* SigningZone runs its OWN internal analyzeGuard on whatever
            `.guard` it's handed — passing the raw (possibly still-unresolved
            keyset-ref) accounts would show the SAME wrong guard-satisfaction
            UI the execute path had. Mirrors RevokeDualLinkModal's own
            call-site override: a synthetic account with the resolved guard
            spread in, falling back to the raw guard while still loading. */}
        <SigningZone
          patronAccount={patronAccount ? ({ ...patronAccount, guard: (resolvedPatronGuard ?? patronAccount.guard) } as any) : null}
          accountAccount={account ? ({ ...account, guard: (resolvedAccountGuard ?? account.guard) } as any) : null}
        />

      </ZbomLayout>
    </ZbomModalFrame>
  );
}
