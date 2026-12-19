/**
 * RotateGuardModal — CFM Architecture v2
 *
 * Zones:
 *   0 — Function Info  → FunctionInfoZone (live, re-fetches on patron change)
 *   1 — Patron Spend   → PatronZonePattern2
 *   2 — Function Inputs → inline (Define Keys + Use Existing Keyset + safe:bool)
 *   3 — Signing        → SigningZone (+ additionalGuards for New Guard)
 *   4 — Actions        → Rotate Guard
 *
 * The INFO read routes through the package-LOCAL `getRotateGuardInfoLive`
 * (`../ouroSelectorReads.js`), not `@ouronet/ouronet-core`'s own
 * `getRotateGuardInfo` — found 2026-09-26 auditing every Ouronet execute
 * flow's wiring after an owner-reported failure on a sibling modal (Release
 * StoicTag): that external function still calls the tombstoned
 * `INFO-ZERO.DALOS-INFO|URC_RotateGuard` — `INFO-ZERO`'s own on-chain doc
 * comment says "OBSOLETE TOMBSTONE... DALOS-INFO previews moved to
 * INFO-ONE" — so `infoData` never resolved and, since `canExecute` gates on
 * `infoData !== null`, "Rotate Guard" was PERMANENTLY DISABLED. Confirmed
 * the replacement (`INFO-ONE.INFO_DALOS|RotateGuard`, same 2-arg
 * `(patron account)` signature) via `describe-module "ouronet-ns.INFO-ONE"`
 * against mainnet. `rotateGuard`'s own EXECUTE call (`TS01-C1.DALOS|C_RotateGuard`)
 * was independently re-verified against `describe-module "ouronet-ns.TS01-C1"`
 * and is UNCHANGED/correct — only the INFO read was stale.
 */

import { useState, useEffect, useMemo } from "react";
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
import { rotateGuard, type RotateGuardCompositeMember } from "@ouronet/ouronet-core/interactions/guardFunctions";
import { getRotateGuardInfoLive as getRotateGuardInfo } from "../ouroSelectorReads.js";
import { analyzeGuard, buildCodexPubSet, selectCapsSigningKey } from "@stoachain/stoa-core/guard";
import { collectGuardSigners } from "../execute/rotateOps.js";
import { Shield, Loader2 } from "lucide-react";
import { ZbomLayout } from "../cfm/ZbomLayout.js";
import { FunctionInfoZone } from "../cfm/FunctionInfoZone.js";
import { PatronZonePattern2 } from "../cfm/PatronSpend.js";
import {
  readIgnisCost,
  IGNIS_COST_UNREADABLE_BLOCKER,
} from "../debouncer/parseIgnisInfo.js";
import { SigningZone } from "../cfm/SigningZone.js";
import { StringEntryInput, GuardEntryInput, BoolEntryInput, type GuardChangeValue, type GuardInputMode } from "../cfm/inputs.js";
import { Zone2Wrapper } from "../cfm/Zone2Wrapper.js";
import { OURONET_CODEX_MASTER, masterOuronetAccountName } from "@ancientpantheon/codex-core";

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
  /**
   * A PRE-COMPOSED NEW GUARD, for a caller that already knows what the rotation should be.
   *
   * ────────────────────────────────────────────────────────────────────────────────────────
   * Added for Ouronet Master Admin custody, which is a guard rotation and nothing else: grant
   * is "your keys plus the admin key, keys-any", revoke is "your keys without it". Giving that
   * its own modal would mean a SECOND implementation of patron selection, guard-key resolution,
   * codex unlocking and — the one that matters — the `safe` flag, which is the only thing
   * standing between a user and an account rotated to a guard nobody can satisfy.
   *
   * So the caller computes the keyset (`planCustodyChange`) and this screen does what it always
   * does. The user still sees the full guard editor pre-filled, can still change it, and still
   * signs it themselves. Prefilling is not deciding for them; it is not making them retype
   * their own keys from a hex string.
   */
  initialGuard?: { keys: string[]; pred: string } | null;
  /**
   * A PRE-COMPOSED COMPOSITE GUARD — Ouronet Master Admin custody granted on a keyset-ref or
   * threshold account (the 2026-12-19 `u:`-admission ruling; see `masterCustody.ts`'s module
   * header), where `initialGuard`'s plain `{keys, pred}` cannot express the result at all: the
   * new guard is `(ouronet-ns.U|G.UEV_GuardOfAny|UEV_GuardOfAll [member, member])`, constructed
   * ON CHAIN, never as a resolved value.
   *
   * UNLIKE `initialGuard`, this is NOT user-editable — there is no sensible "edit the keys" UI
   * for two opaque, structurally-fixed branches, so Zone 2 renders a plain read-only summary
   * instead of `GuardEntryInput` when this is set. `guardValid` is unconditionally true (nothing
   * further for the user to compose) and no `newGuardAnalysis`/extra signers are collected for
   * it: the non-admin branch is, for a GRANT, byte-identical to the account's own CURRENT guard
   * (that is the whole point — preserved exactly), so whatever already satisfies
   * `accountAnalysis` already satisfies that branch of the composite too, which is all
   * `UEV_GuardOfAny` needs. ADD-only today — see `OuronetAccountsTab.tsx`'s custody wiring.
   */
  initialComposite?: { members: RotateGuardCompositeMember[]; combinator: "any" | "all" } | null;
  /** An explanatory banner above the editor — the custody disclaimer, for that caller. */
  intent?: { title: string; lines: readonly string[] } | null;
}

function compositeMemberSummary(m: RotateGuardCompositeMember): string {
  return m.kind === "keyset-ref"
    ? `Named keyset — ${m.ref}`
    : `${m.pred} over ${m.keys.length} key(s)`;
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function RotateGuardModal({
  open, onClose, account, accounts, kadenaSeeds, stoaChainAccounts,
  initialGuard = null, initialComposite = null, intent = null,
}: Props) {
  const getStoaChainKeyPairsByPublicKey = useGetKeypair();
  const ensureCodexUnlocked = useEnsureCodexUnlocked();

  // ── Patron selection mode (canonical wiring via usePatronSelectionDefaults) ──
  const { initialPatronMode, autoSelectBestPatron } = usePatronSelectionDefaults();

  // ── Patron state ──
  const [patronMode,            setPatronMode]            = useState<PatronMode>(initialPatronMode);
  const [selectedCustomAccount, setSelectedCustomAccount] = useState<IOuroAccount | null>(null);
  const [patronIgnisBalance,    setPatronIgnisBalance]    = useState<number | null>(null);

  // ── Info data ──
  const [infoData,    setInfoData]    = useState<any>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);

  // ── Input state ──
  const [guardValue,    setGuardValue]    = useState<GuardChangeValue>(
    /* SEEDED, NOT LOCKED. `null` means "the user has not composed a guard yet" and gates the
       submit button, so a prefilled caller would otherwise have to click through the editor to
       re-enter a value it already computed. */
    initialGuard ? { mode: "define", keys: initialGuard.keys, pred: initialGuard.pred } : null,
  );
  const [guardMode,     setGuardMode]     = useState<GuardInputMode>("define");
  const [existingSafe,  setExistingSafe]  = useState(false);

  // ── Execution state ──
  const [isProcessing,       setIsProcessing]       = useState(false);
  const [resolvedManualKeys, setResolvedManualKeys] = useState<Record<string, string>>({});
  const [, setManualKeys]         = useState<Record<string, string>>({});

  // ── Resolved on-chain guards for patron + account ──
  // `patronAccount?.guard` / `account?.guard` as carried in LOCAL account
  // state are UNRESOLVED keyset-reference objects (e.g. `{keysetref:{ns,ksn}}`),
  // not the real `{pred,keys}` shape — `analyzeGuard` on the raw field
  // trivially reports `satisfied: true` with a threshold of 0 (no `.keys`),
  // so zero real signing keys get collected and the on-chain
  // `enforce-guard` (which reads the REAL guard fresh from chain) rejects
  // the tx. Mirrors `RevokeDualLinkModal`'s `resolveGuard` pattern.
  const [patronGuardResolved,  setPatronGuardResolved]  = useState<Guard>(null);
  const [accountGuardResolved, setAccountGuardResolved] = useState<Guard>(null);
  const [patronGuardLoaded,    setPatronGuardLoaded]    = useState(false);
  const [accountGuardLoaded,   setAccountGuardLoaded]   = useState(false);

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

  // ── Derived from GuardEntryInput ──
  const guardDefineKeys = guardValue?.mode === "define" ? guardValue.keys : [];
  const guardDefinePred = guardValue?.mode === "define" ? guardValue.pred : "keys-all";
  const guardExistingRef  = guardValue?.mode === "existing" ? guardValue.keysetRef : "";

  /* A composite plan arrives already fully composed — there is nothing left for the user to
     enter, unlike `guardValue`, which starts `null` until the editor produces something. */
  const guardValid = initialComposite !== null || guardValue !== null;

  /**
   * FOUND DURING ADVERSARIAL REVIEW (CONFIRMED HIGH): `initialComposite`'s inline `"keyset"`
   * member (a threshold/plain-keyset original branch, as opposed to a `"keyset-ref"` member,
   * which re-resolves fresh on-chain at submission and needs no check here) is a SNAPSHOT —
   * `planCustodyChange` built it from whatever `account.guard` the caller last hydrated,
   * which is NOT re-read at the moment the custody button is clicked. This modal independently
   * re-reads the account's REAL current guard fresh, right above (`accountGuardResolved`), and
   * collects signers against THAT — never cross-checked against what `initialComposite` already
   * contains. If the account's real guard changed since the caller's last hydration, submitting
   * would embed the STALE keys/pred as the "preserved" branch while being signed against the NEW
   * guard — in the worst case, silently reverting a legitimate guard change. So: refuse to
   * execute (rather than guess) whenever the inline member disagrees with the fresh read, INCLUDING
   * while that fresh read is still in flight or failed (`accountGuardResolved` null) — "not yet
   * proven safe" blocks the same as "proven unsafe".
   */
  const compositeStaleMismatch = useMemo(() => {
    if (!initialComposite) return false;
    const inlineMember = initialComposite.members.find(
      (m): m is RotateGuardCompositeMember & { kind: "keyset" } => m.kind === "keyset",
    );
    if (!inlineMember) return false;
    if (!accountGuardResolved) return true;
    const sameKeys =
      inlineMember.keys.length === accountGuardResolved.keys.length &&
      new Set(accountGuardResolved.keys).size === accountGuardResolved.keys.length &&
      inlineMember.keys.every((k) => accountGuardResolved.keys.includes(k));
    return !(sameKeys && inlineMember.pred === accountGuardResolved.pred);
  }, [initialComposite, accountGuardResolved]);

  const newGuardForSigning = useMemo(() => {
    if (!guardValue) return null;
    if (guardValue.mode === "define") {
      return { label: "New Guard", guard: { keys: guardValue.keys, pred: guardValue.pred } };
    }
    if (existingSafe && guardValue.resolvedKeys.length > 0) {
      return { label: "New Guard", guard: { keys: guardValue.resolvedKeys, pred: guardValue.resolvedPred } };
    }
    return null;
  }, [guardValue, existingSafe]);

  const additionalGuards = useMemo(
    () => newGuardForSigning ? [newGuardForSigning] : [],
    [newGuardForSigning],
  );

  // ── canExecute ──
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
  // `newGuardForSigning` (below) is NOT fed through resolution — it's the
  // PROPOSED new guard the user just typed into GuardEntryInput (or the
  // already-resolved `{resolvedKeys,resolvedPred}` from an on-chain
  // keyset-ref lookup `GuardEntryInput` itself already performed), never a
  // local account's unresolved `.guard` field, so it carries no
  // keyset-reference to resolve.
  const patronAnalysis   = useMemo(() => analyzeGuard(patronGuardResolved ?? patronAccount?.guard, codexPubs, resolvedManualKeys), [patronGuardResolved, patronAccount?.guard, codexPubs, resolvedManualKeys]);
  const accountAnalysis  = useMemo(() => analyzeGuard(accountGuardResolved ?? account?.guard, codexPubs, resolvedManualKeys), [accountGuardResolved, account?.guard, codexPubs, resolvedManualKeys]);
  const newGuardAnalysis = useMemo(() => newGuardForSigning ? analyzeGuard(newGuardForSigning.guard, codexPubs, resolvedManualKeys) : null, [newGuardForSigning, codexPubs, resolvedManualKeys]);

  const pureSigningPubs = useMemo(() => {
    const set = new Set<string>();
    [...patronAnalysis.codexKeys, ...patronAnalysis.resolvedForeignKeys].forEach(k => set.add(k));
    const isSame = patronAccount?.address === account.address;
    if (!isSame) [...accountAnalysis.codexKeys, ...accountAnalysis.resolvedForeignKeys].forEach(k => set.add(k));
    if (newGuardAnalysis) [...newGuardAnalysis.codexKeys, ...newGuardAnalysis.resolvedForeignKeys].forEach(k => set.add(k));
    return set;
  }, [patronAnalysis, accountAnalysis, newGuardAnalysis, patronAccount, account]);

  const capsKey       = useMemo(() => selectCapsSigningKey(null, codexPubs, pureSigningPubs), [codexPubs, pureSigningPubs]);
  const gasStationPub = capsKey.key;

  const canExecute = guardValid
    && patronAnalysis.satisfied
    && accountAnalysis.satisfied
    && (newGuardAnalysis ? newGuardAnalysis.satisfied : true)
    && gasStationPub !== undefined
    && hasEnoughIgnis
    // An IGNIS cost block we could not parse is NOT an affordable one:
    // `hasEnoughIgnis` compares against a cost of 0 and passes for any
    // balance, so without this term Rotate stays enabled on a figure nobody
    // read. The button names the reason (see `content` below).
    && !ignisUnreadable
    && !loadingInfo
    && infoData !== null
    && patronGuardLoaded
    && accountGuardLoaded
    && !compositeStaleMismatch;

  // ── Effects ──
  useEffect(() => {
    if (!open || !patronAccount?.address) return;
    setPatronIgnisBalance(null);
    getIgnisBalance(patronAccount.address).then(v => setPatronIgnisBalance(v ? parseFloat(v) : 0));
  }, [open, patronAccount?.address]);

  // ── Resolve the patron + account guards from chain (see `Guard` doc
  //    comment on the state above for why the raw `.guard` field can't be
  //    used directly). ──
  useEffect(() => {
    if (!open || !patronAccount?.address) { setPatronGuardResolved(null); setPatronGuardLoaded(false); return; }
    let aborted = false;
    setPatronGuardResolved(null);
    setPatronGuardLoaded(false);
    getStoaChainAccountGuard(patronAccount.address)
      .then((g) => { if (!aborted) setPatronGuardResolved(((g as unknown) as Guard) ?? null); })
      .catch(() => { if (!aborted) setPatronGuardResolved(null); })
      .finally(() => { if (!aborted) setPatronGuardLoaded(true); });
    return () => { aborted = true; };
  }, [open, patronAccount?.address]);

  useEffect(() => {
    if (!open || !account?.address) { setAccountGuardResolved(null); setAccountGuardLoaded(false); return; }
    let aborted = false;
    setAccountGuardResolved(null);
    setAccountGuardLoaded(false);
    getStoaChainAccountGuard(account.address)
      .then((g) => { if (!aborted) setAccountGuardResolved(((g as unknown) as Guard) ?? null); })
      .catch(() => { if (!aborted) setAccountGuardResolved(null); })
      .finally(() => { if (!aborted) setAccountGuardLoaded(true); });
    return () => { aborted = true; };
  }, [open, account?.address]);

  useEffect(() => {
    if (!open || !patronAccount?.address || !account?.address) return;
    setLoadingInfo(true);
    setInfoData(null);
    getRotateGuardInfo(patronAccount.address, account.address)
      .then(setInfoData)
      .finally(() => setLoadingInfo(false));
  }, [open, patronAccount?.address, account?.address]);

  useEffect(() => {
    if (open) {
      setPatronMode(initialPatronMode); setSelectedCustomAccount(null);
      /* RE-SEED, DON'T BLINDLY NULL. This effect runs on the FIRST commit too —
         `open` has no "previous value" to differ from on mount, so a bare
         `setGuardValue(null)` here was wiping the `initialGuard` seed the
         `useState` initializer above had JUST set, on the very same mount, every
         time (confirmed: the custody caller in OuronetAccountsTab.tsx always
         mounts this component fresh with `open` hardcoded true — never toggles
         an already-mounted instance false→true — so there was no "reopen" for
         this effect to legitimately be resetting). Mirrors the `useState`
         initializer exactly so both agree on what "open" means for this prop. */
      setGuardValue(initialGuard ? { mode: "define", keys: initialGuard.keys, pred: initialGuard.pred } : null);
      setGuardMode("define"); setExistingSafe(false);
      setManualKeys({}); setResolvedManualKeys({}); setIsProcessing(false);
    }
    // initialPatronMode/initialGuard intentionally captured per-open — a Redux
    // setting change (or a new custody plan) while the modal is closed should
    // take effect on next open, not mid-open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);


  // ── Execute ──
  const handleExecute = async () => {
    if (!canExecute || !gasStationPub) return;
    setIsProcessing(true);
    const _tx = txPending("Rotate Guard");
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

      const patronSignKeys   = await collectKeys(patronAnalysis);
      const accountSignKeys  = await collectKeys(accountAnalysis);
      const newGuardSignKeys = newGuardAnalysis ? await collectKeys(newGuardAnalysis) : [];
      const gasStationKey    = await getStoaChainKeyPairsByPublicKey(gasStationPub);
      if (!gasStationKey) { toast.error("Cannot resolve Gas Station key"); setIsProcessing(false); return; }

      const mode = initialComposite ? "composite" : (guardValue?.mode ?? "define");
      const result = await rotateGuard({
        patronAddress:   patronAccount!.address,
        accountAddress:  account.address,
        mode,
        newKeys:         mode === "define" ? guardDefineKeys : undefined,
        newPred:         mode === "define" ? guardDefinePred : undefined,
        keysetRef:       mode === "existing" ? guardExistingRef : undefined,
        compositeMembers:    mode === "composite" ? initialComposite!.members : undefined,
        compositeCombinator: mode === "composite" ? initialComposite!.combinator : undefined,
        // "composite" forces `safe: true` for the same reason "define" always has: the new
        // guard must also be enforced at install time (`DALOS|C>ROTATE-OA-GUARD`'s own
        // `(if safe (enforce-guard new-guard) true)`), and a composite granting custody is
        // exactly the shape that check exists to protect — it must never install un-enforced.
        safe:            mode === "define" || mode === "composite" ? true : existingSafe,
        gasStationKey,
        patronGuardKeys:  patronSignKeys,
        accountGuardKeys: accountSignKeys,
        newGuardKeys:     newGuardSignKeys,
      });

      _tx.submitted(result?.requestKey ?? "");
      onClose();
    } catch (error: any) {
      _tx.fail(error?.message ?? "Failed");
    } finally { setIsProcessing(false); }
  };

  if (!open) return null;

  /* Read-only — see `initialComposite`'s own doc comment for why this never becomes an
     editable `GuardEntryInput`. Computed once, referenced from BOTH `Zone2Wrapper` copies below
     (unlike `GuardEntryInput`, this carries no internal state of its own, so one JSX value is
     safe to reuse — there is no "separate mount" concern to duplicate for). */
  const compositeSummary = initialComposite && (
    <div data-testid="rotate-guard-composite-summary">
      <div style={{ fontSize: 11, color: "#888", marginBottom: 6 }}>
        New guard — {initialComposite.combinator === "any" ? "ANY ONE of" : "ALL of"} the following may act:
      </div>
      {initialComposite.members.map((m, i) => (
        <div key={i} style={{
          fontSize: 12, fontFamily: "monospace", padding: "6px 8px", marginBottom: 4,
          background: "#18181b", borderRadius: 4, border: "1px solid #262626",
        }}>
          {compositeMemberSummary(m)}
        </div>
      ))}
    </div>
  );

  const ICON = <Shield className="h-5 w-5" style={{ color: "#ceac5f" }} />;

  return (
    <ZbomModalFrame onClose={onClose} width={600}>
      <ZbomLayout
      kind="page"
        header={<>
          <div className="flex items-center gap-2">
            {ICON}
            <h2 className="text-lg font-bold" style={{ color: "#d2d3d4" }}>Rotate Guard</h2>
            <InfoTooltip content="Rotates the Guard (ownership keyset) of an Ouronet account on Stoa Chain." />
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
            : compositeStaleMismatch
            ? "Guard changed since this plan was computed — close and reopen"
            : <><Shield className="inline h-4 w-4 mr-1.5 align-text-bottom" />Rotate Guard</>,
          processingContent: <><Loader2 className="inline h-4 w-4 mr-2 animate-spin" />Processing…</>,
        }}
      >

        {/* ── Zone 0 — Function Info ── */}
        <FunctionInfoZone
          key={patronAccount?.address}
          readId="INFO_RotateGuard"
          label="INFO_DALOS|RotateGuard"
          pactCall={`(ouronet-ns.INFO-ONE.INFO_DALOS|RotateGuard "${(patronAccount?.address ?? "").slice(0, 20)}…" "${account.address.slice(0, 20)}…")`}
          fetcher={() => getRotateGuardInfo(patronAccount?.address ?? "", account.address)}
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
          functionName="ouronet-ns.TS01-C1.DALOS|C_RotateGuard"
          functionMeta={{
            locations:      ["Settings -> Ouronet Account -> Rotate Guard"],
            name:           "Rotate Guard",
            description:    "Replaces the guard keyset of an Ouronet account. Supports Define Keys or Use Existing Keyset (on-chain).",
            icon:           "shield",
            addedInVersion: "0.3.18",
            addedDate:      "2026-03-05",
          }}
          collapsedContent={
            <>
              {/* THE INTENT, ABOVE THE EDITOR IT EXPLAINS. Placed here rather than at the top of
                  the modal on purpose: this is the disclaimer for the guard being composed
                  immediately below it, and a disclaimer separated from the control it governs
                  is read as preamble. */}
              {intent && (
                <div data-testid="rotate-guard-intent" style={{
                  border: "1px solid #f59e0b", borderRadius: 6, padding: "10px 12px",
                  marginBottom: 10, background: "#f59e0b10",
                }}>
                  <div style={{ color: "#f59e0b", fontWeight: 700, fontSize: 12, marginBottom: 6 }}>
                    {intent.title}
                  </div>
                  {intent.lines.map((l, i) => (
                    <p key={i} style={{ fontSize: 11, lineHeight: 1.5, margin: "0 0 6px" }}>{l}</p>
                  ))}
                </div>
              )}
              {initialComposite ? compositeSummary : (
                <>
                  <GuardEntryInput
                    labelIndex={3}
                    varName="guard"
                    onChange={setGuardValue}
                    onModeChange={setGuardMode}
                    initialKeys={initialGuard?.keys}
                    initialPred={initialGuard?.pred}
                  />
                  <BoolEntryInput
                    labelIndex={4}
                    varName="safe"
                    value={guardMode === "define" ? true : existingSafe}
                    onChange={guardMode === "existing" ? setExistingSafe : undefined}
                    variant={guardMode === "define" ? "autonomous" : "free"}
                  />
                </>
              )}
            </>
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
          {/* THE EXPANDED-ZONE-2 TWIN of the `collapsedContent` copy above — found missing
              during review: `Zone2Wrapper` renders exactly ONE of `children` (this branch, once
              the user clicks to expand "Zone 2 — INPUTS") or `collapsedContent` (the default,
              seeded copy) at a time, never both. Omitting the seed here meant expanding the zone
              swapped in a genuinely fresh, UNSEEDED `GuardEntryInput`, whose own mount-time
              "notify parent" effect immediately fired `onChange(null)` — wiping the custody plan
              the collapsed view had just shown prefilled, with no indication why. Both copies
              must agree regardless of which one the user happens to land on. Same requirement
              applies to `compositeSummary` — it carries no state to wipe, but must still render
              identically regardless of which Zone2Wrapper branch mounts. */}
          {initialComposite ? compositeSummary : (
            <>
              <GuardEntryInput
                labelIndex={3}
                varName="guard"
                onChange={setGuardValue}
                onModeChange={setGuardMode}
                initialKeys={initialGuard?.keys}
                initialPred={initialGuard?.pred}
              />
              <BoolEntryInput
                labelIndex={4}
                varName="safe"
                value={guardMode === "define" ? true : existingSafe}
                onChange={guardMode === "existing" ? setExistingSafe : undefined}
                variant={guardMode === "define" ? "autonomous" : "free"}
              />
            </>
          )}
        </Zone2Wrapper>

        {/* ── Zone 3 — Signing ──
            SigningZone runs its OWN internal analyzeGuard on whatever
            `.guard` it receives — pass synthetic accounts with the
            RESOLVED guard spread in (falling back to the raw unresolved
            guard only while resolution is still in flight), exactly like
            RevokeDualLinkModal's SigningZone call site. */}
        <SigningZone
          patronAccount={patronAccount ? ({ ...patronAccount, guard: (patronGuardResolved ?? patronAccount.guard) } as any) : null}
          accountAccount={{ ...account, guard: (accountGuardResolved ?? account.guard) } as any}
          additionalGuards={additionalGuards}
        />

      </ZbomLayout>
    </ZbomModalFrame>
  );
}
