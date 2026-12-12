/**
 * RegisterStoicTagModal — CFM Architecture v2 (ZBOM). Registers (claims) a
 * StoicTag for an Ouronet account.
 *
 * Cost is NATIVE STOA (discounted by the account's Elite tier — the chain
 * computes it, so all amounts come from INFO_RegisterStoicTag, never client
 * side). The patron's payment key pays, split 10/20/30/40 across the protocol
 * receivers, so it signs `GAS_PAYER` + one `coin.TRANSFER` per receiver. The
 * tagged account's guard also signs (ownership).
 *
 * Pact functions:
 *   INFO    — (ouronet-ns.CODEX.INFO_CODEX|RegisterStoicTag patron tag-name account)
 *   EXECUTE — (ouronet-ns.TS01-C4.CODEX|C_RegisterStoicTag patron executor tag-name)
 *
 * The INFO read routes through the package-LOCAL `getRegisterStoicTagInfoLive`
 * (`../ouroSelectorReads.js`), not `@ouronet/ouronet-core`'s own
 * `getRegisterStoicTagInfo` — found while testing every Ouronet execute
 * flow's wiring (2026-09-25): that external function still builds the WRONG
 * `CODEX.CODEX|INFO_RegisterStoicTag` (name-order swap) and
 * `DALOS.UR_AccountKadena` (retired) calls internally, confirmed at its
 * latest published version (4.6.0) — so `info` never resolved, and since
 * `blockerReason` gates on `info !== null`, "Register StoicTag" was
 * PERMANENTLY DISABLED. The EXECUTE call above (`buildRegisterStoicTagPactCode`,
 * still external) is unaffected — neither chain-symbol audit flagged it.
 *
 * Second bug, found 2026-09-25 while chasing an owner-reported "unhandled
 * error" on Release StoicTag's execute (same bug class hit here too): both
 * `patronAccount.guard` and `account.guard`, as stored on the codex, are
 * UNRESOLVED keyset-ref objects — `getStoaChainAccountGuard` resolves them
 * to a plain `{pred, keys}` IKeyset. Previously the account-guard resolution
 * only ran for Smart accounts (AuthPathZone display only) and the patron
 * guard was never resolved at all — both raw, unresolved objects were passed
 * straight into `CodexSigningStrategy.execute()`'s `guards:` array, which
 * assumes every guard already has `.keys`/`.pred` and does no keyset-ref
 * resolution itself, crashing with an unhandled error. Fixed by resolving
 * both the patron and account guards via `getStoaChainAccountGuard` for
 * every mode/account type, and gating `canExecute` on both being loaded and
 * non-empty before allowing signing.
 *
 * Third bug, found 2026-09-26: the EXECUTE call itself was ALSO stale — this
 * flow's execute button had been permanently disabled by the first bug
 * above (INFO never resolving) until this same audit's own fix unblocked
 * it, which is why this was never hit live before now. `@ouronet/ouronet-core`'s
 * `buildRegisterStoicTagPactCode` sends `(patron tag-name account-address)`,
 * but the deployed `ouronet-ns.TS01-C4.CODEX|C_RegisterStoicTag` (per a
 * 2026-09-22 "patron/executor canon" rehaul, confirmed via `describe-module
 * "ouronet-ns.TS01-C4"` against mainnet) now takes `(patron executor
 * tag-name)` — the account moved from 3rd to 2nd position. Sending the old
 * shape puts the account address where `tag-name` belongs, which the chain
 * then rejects as an invalid glyph string — reproduced verbatim against
 * live chain evidence. Now routes through the package-LOCAL
 * `buildRegisterStoicTagPactCodeLive` (`../stoicTagExecOps.js`); see that
 * file's own header for the full evidence trail.
 */

import { useState, useEffect, useMemo, useCallback } from "react";
import { Pact } from "@stoachain/kadena-stoic-legacy/client";
import { ZbomModalFrame } from "../ui/ZbomModalFrame.js";
import { InfoTooltip } from "../ui/InfoTooltip.js";
import { useGetKeypair } from "../../hooks/index.js";
import { usePatronSelectionDefaults } from "../patron/usePatronSelectionDefaults.js";
import { useWallet } from "../cfm/seam.js";
import { useMasterPatronAccount, useSettledMasterAccountId } from "../patron/useMasterPatronAccount.js";
import { useEligiblePatronAccount } from "../patron/useEligiblePatronAccount.js";
import { txPending } from "../toast/toastManager.js";
import { Tag, Loader2, AlertTriangle, Trash2 } from "lucide-react";
import { getIgnisBalance, getStoaChainAccountGuard } from "../debouncer/monitoredReads.js";
import { getPaymentKeyBalance } from "@ouronet/ouronet-core/interactions/wrapFunctions";
import { getWrapperPaymentKeyLive as getWrapperPaymentKey, getRegisterStoicTagInfoLive } from "../ouroSelectorReads.js";
import { KADENA_CHAIN_ID as STOACHAIN_CHAIN_ID, KADENA_NETWORK as STOACHAIN_NETWORK } from "@stoachain/stoa-core/constants";
import {
  KADENA_NAMESPACE as STOACHAIN_NAMESPACE,
  STOA_AUTONOMIC_OURONETGASSTATION,
} from "@ouronet/ouronet-core/constants";
import { buildRegisterStoicTagPactCodeLive as buildRegisterStoicTagPactCode } from "../stoicTagExecOps.js";
import { openBatch, closeBatch, abandonBatch } from "../execute/signedBatch.js";
import { preflightSigned, type PreflightOutcome } from "../execute/preflight.js";
import { mayComeWithDeimal } from "@stoachain/stoa-core/pact";
import { classifyPaymentKey, buildCodexPubSet } from "@stoachain/stoa-core/guard";
import type { IKeyset } from "@stoachain/stoa-core/guard";
import type { IKadenaKeypair as IStoaChainKeypair } from "@stoachain/stoa-core/signing";
import type { IOuroAccount, IStoaChainSeed, IStoaChainWallet } from "../../types/entities.js";
import { ZbomLayout } from "../cfm/ZbomLayout.js";
import { FunctionInfoZone } from "../cfm/FunctionInfoZone.js";
import { PatronZonePattern2 } from "../cfm/PatronSpend.js";
import { Zone2Wrapper } from "../cfm/Zone2Wrapper.js";
import { SigningZone } from "../cfm/SigningZone.js";
import { StringEntryInput } from "../cfm/inputs.js";
import { AuthPathZone, type AuthPathSelection } from "../cfm/AuthPathZone.js";
import { PaymentKeyInput } from "../ui/ManualKeyInput.js";
import { StoicTagDisplay } from "@ancientpantheon/codex-ui/ui";
import { filterToDalosGlyphs, MAX_STOIC_TAG_GLYPHS } from "../../ui/internal/dalosGlyphs.js";
import { useSignTransaction } from "../../hooks/index.js";
import { useEnsureCodexUnlocked } from "../hooks/useEnsureCodexUnlocked.js";
import {
  readStoaCost,
  readIgnisCost,
  STOA_COST_UNREADABLE_SHORT,
  STOA_COST_UNREADABLE_BLOCKER,
  IGNIS_COST_UNREADABLE_BLOCKER,
} from "../debouncer/parseIgnisInfo.js";
import { OURONET_CODEX_MASTER, masterOuronetAccountName } from "@ancientpantheon/codex-core";

// `toNum` used to live here: `toNum(undefined)` is 0, which is exactly how a
// renamed `ignis-need` became a FREE operation. The IGNIS cost now comes from
// `readIgnisCost`, whose figures are `null` — never 0 — when it did not read
// them.

type PatronMode = "prime" | "resident" | "custom";

interface Props {
  open: boolean;
  onClose: () => void;
  /** The account the StoicTag is being applied to. */
  account: IOuroAccount;
  accounts: IOuroAccount[];
  kadenaSeeds: IStoaChainSeed[];
  stoaChainAccounts: IStoaChainWallet[];
}

export default function RegisterStoicTagModal({
  open,
  onClose,
  account,
  accounts,
  kadenaSeeds,
  stoaChainAccounts,
}: Props) {
  const getStoaChainKeyPairsByPublicKey = useGetKeypair();
  const { execute } = useSignTransaction();
  const ensureCodexUnlocked = useEnsureCodexUnlocked();
  const { initialPatronMode, autoSelectBestPatron } = usePatronSelectionDefaults();

  // Smart accounts (Σ.) authorise via enforce-one over THREE branches — the
  // account's own guard is NOT sufficient on its own. Standard accounts (Ѻ.)
  // use a single keyset and keep their existing behavior unchanged.
  const isSmart = account.isSmart === true;

  const [patronMode, setPatronMode] = useState<PatronMode>(initialPatronMode);
  const [selectedCustomAccount, setSelectedCustomAccount] = useState<IOuroAccount | null>(null);
  const [patronIgnisBalance, setPatronIgnisBalance] = useState<number | null>(null);

  // ── Resolved patron guard (for SIGNING — both Standard and Smart patrons).
  //    patronAccount.guard is an UNRESOLVED keyset-ref object straight off the
  //    codex; getStoaChainAccountGuard resolves it to a plain {pred,keys}
  //    IKeyset that CodexSigningStrategy.execute() can actually sign with —
  //    it assumes every guard in `guards:` already has `.keys`/`.pred` and
  //    does no keyset-ref resolution itself. Passing the raw unresolved
  //    object crashed execute() with an unhandled error. ──
  const [resolvedPatronGuard, setResolvedPatronGuard] = useState<IKeyset | null>(null);
  const [patronGuardLoaded, setPatronGuardLoaded] = useState(false);

  const [tagName, setTagName] = useState("");

  const [paymentKeyAddr, setPaymentKeyAddr] = useState<string | null>(null);
  const [paymentKeyBal, setPaymentKeyBal] = useState<number | null>(null);
  const [loadingPK, setLoadingPK] = useState(false);

  const [fullInfo, setFullInfo] = useState<{ info: any; receivers: string[] } | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [resolvedManualKeys, setResolvedManualKeys] = useState<Record<string, string>>({});
  const [isProcessing, setIsProcessing] = useState(false);

  // ── Verify-without-sending (docs/work/zbom-verify-without-sending/) — the
  //    SAME shape SigningZone's own `verify.state` prop expects. ──
  const [verifyState, setVerifyState] = useState<
    | null
    | { phase: "running" }
    | { phase: "error"; message: string }
    | { phase: "done"; outcome: PreflightOutcome }
  >(null);

  // ── Resolved account guard (for AuthPathZone — Smart accounts only).
  //    account.guard is an UNRESOLVED keyset-ref object; getStoaChainAccountGuard
  //    resolves it to a plain keyset so the Account-Guard branch classifies as
  //    key-based instead of "ZBOM cannot". ──
  const [resolvedAccountGuard, setResolvedAccountGuard] = useState<unknown>(null);
  const [accountGuardLoaded, setAccountGuardLoaded] = useState(false);

  // ── Sovereign guard fetch (for AuthPathZone — Smart accounts only) ──
  const [sovereignGuard, setSovereignGuard] = useState<unknown>(null);
  const [sovereignLoaded, setSovereignLoaded] = useState(false);

  // ── AuthPathZone selection (Smart accounts only) ──
  const [authSelection, setAuthSelection] = useState<AuthPathSelection>({
    branchIndex: -1,
    branch: null,
    chosenKeyset: null,
    satisfied: false,
    impossibleViaZbom: false,
  });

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

  const glyphCount = Array.from(tagName).length;

  // ── Patron payment key (pays STOA) + balance ──
  useEffect(() => {
    if (!open || !patronAccount?.address) return;
    setLoadingPK(true);
    setPaymentKeyAddr(null);
    setPaymentKeyBal(null);
    getWrapperPaymentKey(patronAccount.address)
      .then((pk) => {
        setPaymentKeyAddr(pk);
        if (pk && pk.startsWith("k:")) getPaymentKeyBalance(pk).then(setPaymentKeyBal).catch(() => setPaymentKeyBal(0));
      })
      .catch(() => setPaymentKeyAddr(null))
      .finally(() => setLoadingPK(false));
  }, [open, patronAccount?.address]);

  // ── Patron IGNIS balance ──
  useEffect(() => {
    if (!open || !patronAccount?.address) return;
    setPatronIgnisBalance(null);
    getIgnisBalance(patronAccount.address)
      .then((v) => setPatronIgnisBalance(v ? parseFloat(v) : 0))
      .catch(() => setPatronIgnisBalance(0));
  }, [open, patronAccount?.address]);

  // ── Patron guard resolution (for SIGNING) — mirrors RevokeDualLinkModal's
  //    proven getStoaChainAccountGuard pattern. Runs for every patron mode
  //    (prime/resident/custom), Standard or Smart. ──
  useEffect(() => {
    if (!open || !patronAccount?.address) { setResolvedPatronGuard(null); setPatronGuardLoaded(false); return; }
    setResolvedPatronGuard(null);
    setPatronGuardLoaded(false);
    let aborted = false;
    getStoaChainAccountGuard(patronAccount.address)
      .then((g) => { if (!aborted) setResolvedPatronGuard(((g as unknown) as IKeyset) ?? null); })
      .catch(() => { if (!aborted) setResolvedPatronGuard(null); })
      .finally(() => { if (!aborted) setPatronGuardLoaded(true); });
    return () => { aborted = true; };
  }, [open, patronAccount?.address]);

  // ── INFO fetch (debounced) — cost + split receivers ──
  useEffect(() => {
    if (!open || !patronAccount?.address || !tagName) { setFullInfo(null); return; }
    setLoadingInfo(true);
    setFullInfo(null);
    let aborted = false;
    const t = setTimeout(() => {
      getRegisterStoicTagInfoLive(patronAccount.address, tagName, account.address)
        .then((r) => { if (!aborted) setFullInfo(r); })
        .catch(() => { if (!aborted) setFullInfo(null); })
        .finally(() => { if (!aborted) setLoadingInfo(false); });
    }, 450);
    return () => { aborted = true; clearTimeout(t); };
  }, [open, patronAccount?.address, tagName, account.address]);

  // ── Account guard resolution — the stored account.guard is an UNRESOLVED
  //    keyset-ref object straight off the codex (Standard accounts too — see
  //    OuronetAccountsTab.hydrate(), which overwrites account.guard with the
  //    live, untyped chain `ouronet-account-guard` value). getStoaChainAccountGuard
  //    resolves it to a plain {pred,keys} keyset. Previously this only ran for
  //    Smart accounts (AuthPathZone display only) while Standard accounts'
  //    SIGNING guards array used the raw, unresolved account.guard directly —
  //    CodexSigningStrategy.execute() assumes every guard already has
  //    .keys/.pred and does no keyset-ref resolution itself, so a Standard
  //    account's execute() crashed with an unhandled error. Now resolves for
  //    both account types. ──
  useEffect(() => {
    if (!open) return;
    setResolvedAccountGuard(null);
    setAccountGuardLoaded(false);
    let aborted = false;
    getStoaChainAccountGuard(account.address)
      .then((g) => { if (!aborted) setResolvedAccountGuard(g); })
      .catch(() => { if (!aborted) setResolvedAccountGuard(null); })
      .finally(() => { if (!aborted) setAccountGuardLoaded(true); });
    return () => { aborted = true; };
  }, [open, account, isSmart]);

  // ── Sovereign guard fetch — needed for the AuthPathZone middle branch.
  //    Only Smart accounts have a sovereign; for Standard accounts we leave
  //    sovereignGuard null / sovereignLoaded true so the zone is inert (and
  //    never rendered anyway). ──
  useEffect(() => {
    if (!open) return;
    setSovereignGuard(null);
    setSovereignLoaded(false);
    if (!isSmart) {
      // Standard account — no AuthPathZone, no fetch. Mark loaded so any
      // sovereignLoaded-gated blocker is inert.
      setSovereignLoaded(true);
      return;
    }
    const sov = (account as any).sovereign as string | false | undefined;
    if (!sov || typeof sov !== "string") {
      // Unactivated Smart account — no on-chain sovereign yet. AuthPathZone
      // will render the sovereign branch as 'unknown' / non-key-based.
      setSovereignLoaded(true);
      return;
    }
    let aborted = false;
    getStoaChainAccountGuard(sov)
      .then((g) => { if (!aborted) setSovereignGuard(g); })
      .catch(() => { if (!aborted) setSovereignGuard(null); })
      .finally(() => { if (!aborted) setSovereignLoaded(true); });
    return () => { aborted = true; };
  }, [open, account, isSmart]);

  // ── Reset on open ──
  useEffect(() => {
    if (!open) return;
    setPatronMode(initialPatronMode);
    setSelectedCustomAccount(null);
    setPatronIgnisBalance(null);
    setTagName("");
    setPaymentKeyAddr(null);
    setPaymentKeyBal(null);
    setFullInfo(null);
    setLoadingInfo(false);
    setResolvedManualKeys({});
    setIsProcessing(false);
    setVerifyState(null);
    setResolvedPatronGuard(null);
    setPatronGuardLoaded(false);
    setResolvedAccountGuard(null);
    setAccountGuardLoaded(false);
    setSovereignGuard(null);
    setSovereignLoaded(false);
    setAuthSelection({
      branchIndex: -1,
      branch: null,
      chosenKeyset: null,
      satisfied: false,
      impossibleViaZbom: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // ── Derived cost / split (ALL from INFO — discount applied on chain) ──
  const info = fullInfo?.info ?? null;
  const receivers: string[] = fullInfo?.receivers ?? [];
  // The STOA cost + split go through the validating boundary, not an optional
  // chain. `toNum(undefined)` is 0 and `?? []` is an empty split, so an
  // upstream field rename used to render this operation as costing 0 STOA —
  // a figure a user can act on. `readStoaCost` yields a figure ONLY for a
  // conformant `ClientStoaCosts` block; a present-but-renamed one yields
  // `unreadable`, which becomes words here and blocks Execute below.
  const stoaRead = readStoaCost(info);
  const stoaUnreadable = stoaRead.status === "unreadable";
  const amounts: any[] = stoaRead.splitRaw;
  const stoaCost = stoaRead.full ?? 0;
  // The IGNIS cost goes through the validating boundary rather than an
  // optional chain. `toNum(undefined)` is 0, `IgnisCostDisplay`/the patron
  // zone render 0 as the word "Free", and `(balance ?? 0) >= 0` is true for
  // ANY balance — so a renamed `ClientIgnisCosts` would both misreport the
  // cost and leave Execute enabled. Only a `readable` block becomes a figure;
  // `unreadable` becomes words, and blocks Execute below.
  const ignisRead = readIgnisCost(info);
  const ignisUnreadable = ignisRead.status === "unreadable";
  const ignisCost = ignisRead.need ?? 0;
  const virtualToggleActive = ignisCost > 0;
  const insufficientIgnis = ignisCost > 0 && (patronIgnisBalance ?? 0) < ignisCost;

  // ── Payment key readiness ──
  // ALL THREE ARGUMENTS. The third slot is the codex's PURE KEYPAIRS, and
  // omitting it silently under-selects: an account whose guard is satisfiable
  // only by a pure keypair is reported UNREACHABLE, so this surface asks the
  // owner to paste a private key the codex already holds while the account row
  // beside it badges the same guard as controllable. Same under-selection
  // `accounts/accountControl.ts` documents at length ("THE THREE-ARGUMENT
  // FORM"), and the shape `InternalCodexResolver.listCodexPubs` uses.
  const codexPubs = useMemo(() => buildCodexPubSet(kadenaSeeds, stoaChainAccounts, pureKeypairs), [kadenaSeeds, stoaChainAccounts, pureKeypairs]);
  const paymentKeyInfo = useMemo(() => classifyPaymentKey(paymentKeyAddr), [paymentKeyAddr]);
  const paymentPubKey = paymentKeyInfo?.pubkey ?? "";
  const paymentKeyIsK = paymentKeyInfo?.type === "k-account";
  const paymentKeyInCodex = paymentKeyIsK && (codexPubs.has(paymentPubKey) || !!resolvedManualKeys[paymentPubKey]);
  // Compare as guaranteed-finite numbers. paymentKeyBal/stoaCost should already
  // be numbers, but coerce defensively so no Pact-decimal representation
  // (`{decimal}`/string) can ever slip through and make a healthy balance
  // string-compare below the cost. Only block on a confidently-known balance.
  const balNum = paymentKeyBal === null ? null : Number(mayComeWithDeimal(paymentKeyBal));
  const costNum = Number(mayComeWithDeimal(stoaCost));
  const insufficientStoa =
    balNum !== null &&
    Number.isFinite(balNum) &&
    Number.isFinite(costNum) &&
    costNum > 0 &&
    balNum < costNum;

  const handleResolveKey = useCallback((pub: string, priv: string) => {
    setResolvedManualKeys((prev) => ({ ...prev, [pub]: priv }));
  }, []);

  // ── Stable callback for AuthPathZone (Smart accounts only) ──
  const handleAuthPathChange = useCallback((sel: AuthPathSelection) => {
    setAuthSelection(sel);
  }, []);

  const blockerReason = (() => {
    if (isProcessing)                                   return null;
    if (glyphCount === 0)                               return "Enter a StoicTag";
    if (loadingInfo || info === null)                   return "Loading function info…";
    // A cost block IS present but unparseable. Refusing to sign beats
    // signing a transfer whose amounts we had to guess at.
    if (stoaUnreadable)                                 return STOA_COST_UNREADABLE_BLOCKER;
    if (ignisUnreadable)                                return IGNIS_COST_UNREADABLE_BLOCKER;
    if (!patronAccount)                                 return "Pick a patron";
    if (!patronGuardLoaded)                              return "Resolving patron guard…";
    if (!resolvedPatronGuard?.keys?.length)              return "Patron guard unavailable";
    if (loadingPK)                                      return "Loading payment key…";
    if (!paymentKeyIsK)                                 return "Payment key not a k: account";
    if (!paymentKeyInCodex)                             return "Payment key not in Codex";
    if (insufficientStoa)                               return "Insufficient STOA";
    if (insufficientIgnis)                              return "Insufficient IGNIS";
    if (receivers.length === 0 || amounts.length === 0) return "No split returned by INFO";
    // Smart-account auth-path blockers (Standard accounts skip these entirely
    // — their account guard is used directly).
    if (isSmart) {
      if (!accountGuardLoaded)             return "Resolving account guard…";
      if (!sovereignLoaded)                return "Loading sovereign guard…";
      if (authSelection.impossibleViaZbom) return "No key-based auth path — use Execute Code";
      if (!authSelection.chosenKeyset)     return "Pick an auth path";
      if (!authSelection.satisfied)        return "Auth path needs more keys";
    } else {
      if (!accountGuardLoaded)                          return "Resolving account guard…";
      if (!(resolvedAccountGuard as IKeyset | null)?.keys?.length) return "Account guard unavailable";
    }
    return null;
  })();
  const canExecute = blockerReason === null && !isProcessing;

  const accountGuard = resolvedAccountGuard as IKeyset | null;

  async function handleExecute(opts?: { verifyOnly?: boolean }) {
    const verifyOnly = opts?.verifyOnly === true;
    if (!canExecute || !patronAccount || !paymentKeyAddr || !resolvedPatronGuard) return;
    const finalPatronGuard: IKeyset = resolvedPatronGuard;
    // Smart accounts resolve their OR-of-3 in the AuthPathZone; without a
    // chosen key-based branch there is nothing to sign with.
    if (isSmart && !authSelection.chosenKeyset) return;
    setIsProcessing(true);
    if (verifyOnly) setVerifyState({ phase: "running" });
    const _tx = txPending("Register StoicTag");
    // Tracks whether THIS call's own openBatch() succeeded — abandonBatch()
    // in `finally` below must only run when that is true. `signedBatch.ts`'s
    // module-singleton batch has no owner concept of its own: if a second,
    // concurrent verify-only call (e.g. this same facility in another modal,
    // or ForeignChainsWiring's createRecordArweaveUpload) is already holding
    // the batch open, THIS call's own openBatch() throws below — and without
    // this flag, the unconditional abandonBatch() in `finally` would still
    // run and wipe out that OTHER, legitimately open batch instead of this
    // (never-opened) one.
    let openedBatch = false;
    try {
      if (!(await ensureCodexUnlocked())) {
        _tx.fail("Authentication required");
        // A plain `return`, not a `throw` — the `catch` block below (the
        // only other place that resets `verifyState`) never runs for this
        // path, so a cancelled/failed unlock during a verify would
        // otherwise leave `verifyState` stuck at `{phase:"running"}`
        // forever (the Verify button permanently disabled/"Verifying…"
        // until the modal is closed and reopened).
        if (verifyOnly) setVerifyState({ phase: "error", message: "Authentication required" });
        return;
      }

      // Pre-resolve the patron's payment key — strategy treats it as the
      // coin.TRANSFER spender (extraSigner), not a guard key.
      const raw = await getStoaChainKeyPairsByPublicKey(paymentPubKey).catch(async () => {
        const priv = resolvedManualKeys[paymentPubKey];
        return priv ? { publicKey: paymentPubKey, privateKey: priv } : null;
      });
      if (!raw) throw new Error("Payment key not found in Codex");
      const paymentKP: IStoaChainKeypair = {
        publicKey:          raw.publicKey,
        privateKey:         raw.privateKey,
        seedType:           (raw as any).seedType,
        encryptedSecretKey: (raw as any).encryptedSecretKey,
        password:           (raw as any).password,
      };

      const pactCode = buildRegisterStoicTagPactCode({
        patron:   patronAccount.address,
        executor: account.address,
        tagName,
      });

      // Smart accounts (Σ.) pass the AuthPathZone-resolved branch keyset;
      // Standard accounts (Ѻ.) pass their own resolved guard directly.
      const accountAuthGuard: IKeyset = (isSmart ? authSelection.chosenKeyset : accountGuard) as IKeyset;

      // Verify-without-sending: open the batch BEFORE the real execute() call
      // below — its own build-closure/guards/paymentKey/extraSigners
      // construction is completely unchanged, the same real call. While the
      // batch is open, resolverProvider.ts's batch-aware client captures the
      // signed command instead of broadcasting it.
      if (verifyOnly) {
        openBatch();
        openedBatch = true;
      }
      const { requestKey } = await execute({
        build: ({ gasLimit, capsKeyPub, guardPubs, gasPrice, creationTime }: { gasLimit: number; capsKeyPub: string; guardPubs: string[]; gasPrice: number; creationTime: number }) => {
          let builder = Pact.builder
            .execution(pactCode)
            .setMeta({
              senderAccount: STOA_AUTONOMIC_OURONETGASSTATION,
              creationTime,
              chainId:       STOACHAIN_CHAIN_ID,
              gasLimit,
              gasPrice,
            })
            .setNetworkId(STOACHAIN_NETWORK)
            .addSigner(capsKeyPub, (w: any) => [
              w(`${STOACHAIN_NAMESPACE}.DALOS.GAS_PAYER`, "", { int: 0 }, { decimal: "0.0" }),
            ])
            // The patron's payment key signs BARE — no capability list at all.
            //
            // The STOA fee is not a top-level `coin.transfer`. The chain
            // reaches it INSIDE the module: C_RegisterStoicTag ->
            // XB_CollectStoaDiscountedFrom -> XB_CollectStoaFull ->
            // XB_CollectDalosFuel -> XB_MoveDalosFuel -> (coin::transfer),
            // with the sender resolved as `(DALOS.UR_AccountStoa patron)` —
            // the patron's kadena-konto, a `k:` account whose guard is
            // `keys-all` over that one key. That is a BARE enforce-guard, and
            // a signer carrying ANY clist authorises only the listed
            // capabilities, so it can never satisfy it. Verified on mainnet
            // /local with identical keys, only the clist differing: scoped to
            // the four coin.TRANSFER legs -> "Keyset failure ( keys-all ):
            // 35d9be77f2..."; scoped to nothing but GAS_PAYER -> the same
            // failure; bare -> succeeds. The coin.TRANSFER caps are not
            // merely insufficient, they are the defect.
            //
            // Two traps this shape avoids, both verified the same way:
            //   - A second entry for this pubkey does NOT add a bare
            //     signature: `patchCommand` MERGES by pubkey and concatenates
            //     clists, so the signature stays scoped. Emit exactly one
            //     entry per pubkey.
            //   - GAS_PAYER must still be declared, on a DIFFERENT key. A
            //     bare signature satisfies enforce-guard but does not acquire
            //     the gas station's `DALOS|NATIVE-AUTOMATIC` capability
            //     guard: with GAS_PAYER declared nowhere the transaction
            //     passes plain /local and then fails `preflight=true` with
            //     "Failed to buy gas". Putting GAS_PAYER on a GUARD key
            //     instead fails too, naming that key — every key needed for a
            //     bare enforce-guard must itself be unscoped.
            //
            // The payment key is NOT added here. It rides in `guards:` below,
            // which is what makes both of those traps structurally
            // impossible rather than merely avoided.
            ;
          // One signer entry per pubkey, and never a clist on a key that has
          // to satisfy a bare enforce-guard. `guardPubs` now includes the
          // payment key, so this loop is what gives it its bare signature.
          const alreadySigned = new Set<string>([capsKeyPub]);
          for (const gp of guardPubs) {
            if (alreadySigned.has(gp)) continue;
            alreadySigned.add(gp);
            builder = (builder as any).addSigner(gp);
          }
          return (builder as any).createTransaction();
        },
        // Tagged account's guard proves ownership; patron alongside. For
        // Smart accounts this is the chosen enforce-one branch keyset.
        //
        // The third entry is the patron's PAYMENT key, declared as a guard
        // rather than as a capability — the same shape OuronetUI settled on.
        // Carrying it here, instead of as a scoped signer, does two things at
        // once, and both are required:
        //   - it reaches `addSigner(gp)` through `guardPubs` above, i.e. BARE,
        //     which is the only form the in-module fee enforce accepts; and
        //   - it enters the strategy's `pureSigningPubs`, so
        //     `selectCapsSigningKey` — which otherwise PREFERS the payment
        //     key — skips it and puts GAS_PAYER on a different Codex key.
        // Passing `paymentKey: null` instead does NOT achieve the second
        // part: that selector's fallback branch walks every Codex pubkey and
        // happily returns the payment key anyway.
        // If no other Codex key is free, the strategy now refuses with its own
        // "No GAS_PAYER key available" rather than emitting a transaction the
        // chain will reject.
        guards: [
          finalPatronGuard,
          accountAuthGuard,
          { pred: "keys-all", keys: [paymentKP.publicKey] } as IKeyset,
        ],
        paymentKey: paymentKP.publicKey,
        resolvedForeignKeys: resolvedManualKeys,
        extraSigners: [paymentKP],
      } as any);

      if (verifyOnly) {
        // Nothing was sent — the signed command was CAPTURED above, not
        // broadcast. Hand it to the real node's own preflight path and never
        // reach the submitted/onSuccess/onClose post-tx cascade below.
        const captured = closeBatch();
        const outcome = await preflightSigned(captured[0].signed);
        setVerifyState({ phase: "done", outcome });
        return;
      }

      _tx.submitted(requestKey);
      onClose();
    } catch (e: any) {
      console.error("[RegisterStoicTag handleExecute]", e);
      _tx.fail(e?.message ?? "Failed");
      if (verifyOnly) setVerifyState({ phase: "error", message: e?.message ?? "Failed" });
    } finally {
      setIsProcessing(false);
      // Gated on `openedBatch`, not `verifyOnly`: a verify that throws
      // between openBatch() and closeBatch() (e.g. a cancelled password
      // prompt) must never leave a batch open for a LATER real Execute to be
      // silently captured instead of sent — but a verify whose OWN
      // openBatch() call threw (because a DIFFERENT, still in-flight verify
      // already owns the batch) must not abandon that other call's batch.
      if (openedBatch) abandonBatch();
    }
  }

  if (!open) return null;

  // Identity-first master naming — see `masterOuronetAccountName`. Was
  // `accounts.indexOf(account) === 0`, which crowned the displaced legacy
  // prime on every settled codex. The "Account #N" fallback the helper would
  // otherwise give an unnamed account is replaced by this modal's own
  // truncated-address fallback.
  const resolvedAccountName = masterOuronetAccountName(accounts.indexOf(account), account.name, undefined, {
    accountId: account.id, settledMasterAccountId,
  });
  const displayAccountName = (account.name || resolvedAccountName === OURONET_CODEX_MASTER)
    ? resolvedAccountName
    : account.address?.slice(0, 20) + "…";

  return (
    <ZbomModalFrame onClose={onClose} width={720}>
      <ZbomLayout
      kind="page"
        header={
          <>
            <div className="flex items-center gap-2">
              <Tag className="h-5 w-5" style={{ color: "#4ade80" }} />
              <h2 className="text-lg font-bold" style={{ color: "#d2d3d4" }}>Add StoicTag</h2>
              <InfoTooltip content="Registers a StoicTag (a human-readable alias) for this Ouronet account. Costs native STOA — paid by the patron's payment key, split across the protocol, less the account's Elite-tier discount (all amounts come from the chain). The account's guard signs for ownership." />
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-xs" style={{ color: "#888" }}>Account:</span>
              <span className="text-xs font-mono font-bold" style={{ color: "#4ade80" }}>{displayAccountName}</span>
            </div>
          </>
        }
        executeButton={{
          canExecute,
          isProcessing,
          onClick: handleExecute,
          bgColor: (insufficientStoa || insufficientIgnis) ? "#c0392b" : canExecute ? "#4ade80" : "#262626",
          textColor: (insufficientStoa || insufficientIgnis) ? "#fff" : canExecute ? "#0a0a0a" : "#888",
          content: canExecute
            ? (<><Tag className="inline h-4 w-4 mr-1.5 align-text-bottom" />Register StoicTag</>)
            : (blockerReason ?? "Register StoicTag"),
          processingContent: (<><Loader2 className="inline h-4 w-4 mr-2 animate-spin" />Processing…</>),
        }}
      >
        {/* ── Zone 0 — Function Info ── */}
        <FunctionInfoZone
          key={(patronAccount?.address ?? "") + tagName}
          readId="INFO_RegisterStoicTag"
          label="CODEX.INFO_CODEX|RegisterStoicTag"
          pactCall={`(ouronet-ns.CODEX.INFO_CODEX|RegisterStoicTag "${(patronAccount?.address ?? "").slice(0, 16)}…" "§${tagName.slice(0, 12)}${tagName.length > 12 ? "…" : ""}" "${account.address.slice(0, 16)}…")`}
          fetcher={async () => (tagName ? (await getRegisterStoicTagInfoLive(patronAccount?.address ?? "", tagName, account.address))?.info ?? null : null)}
        />

        {/* ── Zone 1 — Patron ── */}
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

        {/* ── Zone 2 — Inputs ── */}
        {(() => {
          const tagRow = (
            <div className="space-y-2">
              {/* Label + glyph counter */}
              <div className="flex items-center justify-between">
                <span style={{ fontFamily: "'Cinzel', serif", fontSize: "10px", fontWeight: 600, color: "#16a34a", textTransform: "uppercase", letterSpacing: "0.1em" }}>
                  Claim Your StoicTag
                </span>
                <span className="inline-flex items-center gap-2 text-[10px]" style={{ color: "#555" }}>
                  <span>{glyphCount} / {MAX_STOIC_TAG_GLYPHS} glyphs</span>
                  {glyphCount > 0 && (
                    <button type="button" onClick={() => setTagName("")} className="inline-flex items-center gap-1" style={{ color: "#888" }}>
                      <Trash2 style={{ width: 10, height: 10 }} /> Clear
                    </button>
                  )}
                </span>
              </div>
              {/* Inscription-style input — fixed § + Cinzel green glow */}
              <div
                className="flex items-center rounded-xl overflow-hidden"
                style={{ backgroundColor: "#060608", border: "1px solid #16a34a55", boxShadow: "inset 0 0 22px rgba(22,163,74,0.10)" }}
              >
                <span
                  aria-hidden
                  style={{ fontFamily: "'Cinzel', serif", fontWeight: 700, fontSize: "24px", lineHeight: 1, color: "#7ef0a3", textShadow: "0 0 14px rgba(74,222,128,0.6)", padding: "0 4px 0 13px", userSelect: "none", flexShrink: 0 }}
                >
                  §
                </span>
                <input
                  value={tagName}
                  onChange={(e) => setTagName(filterToDalosGlyphs(e.target.value))}
                  placeholder="type your StoicTag…"
                  spellCheck={false}
                  autoFocus
                  className="flex-1 min-w-0 bg-transparent outline-none"
                  style={{ fontFamily: "'Cinzel', serif", fontSize: "19px", fontWeight: 600, color: "#7ef0a3", padding: "12px 14px 12px 2px", textShadow: "0 0 9px rgba(74,222,128,0.35)", letterSpacing: "0.01em" }}
                />
              </div>
              {/* Live "preview of things to come" — exactly the Dashboard rendering */}
              {glyphCount > 0 && (
                <div>
                  <p className="text-center" style={{ fontFamily: "'Cinzel', serif", fontSize: "8px", fontWeight: 600, color: "#16a34a", textTransform: "uppercase", letterSpacing: "0.14em", marginBottom: "3px" }}>
                    Preview · how it will appear on your Dashboard
                  </p>
                  <StoicTagDisplay tag={tagName} hideCopy />
                </div>
              )}
              {/* STOA cost */}
              <div className="flex items-center justify-between rounded-lg border p-2.5" style={{ borderColor: "#16a34a30", backgroundColor: "#08120c" }}>
                <span className="text-xs" style={{ color: "#888" }}>Cost (native STOA, Elite-tier discounted):</span>
                <span className="text-sm font-bold font-mono" style={{ color: insufficientStoa ? "#c0392b" : "#4ade80" }}>
                  {loadingInfo || info === null
                    ? "…"
                    : stoaUnreadable
                      ? STOA_COST_UNREADABLE_SHORT
                      : `${stoaCost} STOA`}
                </span>
              </div>
              {/* Payment key */}
              <div className="rounded-lg border p-2.5" style={{ borderColor: "#262626", backgroundColor: "#0a0a0a" }}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] uppercase tracking-wider" style={{ color: "#888" }}>Patron payment key</span>
                  <span className="text-[10px] font-mono" style={{ color: insufficientStoa ? "#c0392b" : "#888" }}>
                    {loadingPK ? "…" : paymentKeyBal !== null ? `${paymentKeyBal} STOA` : ""}
                  </span>
                </div>
                <code className="block text-[11px] font-mono break-all" style={{ color: paymentKeyIsK ? "#ceac5f" : "#c0392b" }}>
                  {paymentKeyAddr || (loadingPK ? "…" : "—")}
                </code>
                {paymentKeyAddr && !paymentKeyIsK && (
                  <p className="mt-1 flex items-start gap-1 text-[10px]" style={{ color: "#c0392b" }}>
                    <AlertTriangle className="h-3 w-3 mt-0.5 flex-shrink-0" /> Non-k: payment key — use the Ouronet console.
                  </p>
                )}
                {paymentKeyIsK && !paymentKeyInCodex && paymentPubKey && (
                  <div className="mt-2">
                    <PaymentKeyInput pubkey={paymentPubKey} resolved={resolvedManualKeys} onResolve={handleResolveKey} />
                  </div>
                )}
              </div>
            </div>
          );

          return (
            <Zone2Wrapper
              functionName="ouronet-ns.TS01-C4.CODEX|C_RegisterStoicTag"
              functionMeta={{
                locations:      ["Settings -> Ouronet Account -> StoicTag -> Add StoicTag"],
                name:           "Add StoicTag",
                description:    "Registers a StoicTag for an Ouronet account. Costs native STOA (1 per glyph, less Elite-tier discount), paid by the patron's payment key and split across protocol receivers.",
                icon:           "tag",
                addedInVersion: "1.2.5",
                addedDate:      "2026-05-30",
              }}
              collapsedContent={tagRow}
            >
              <StringEntryInput variant="autonomous" labelIndex={1} varName="patron" value={patronAccount?.address ?? ""} />
              <StringEntryInput variant="autonomous" labelIndex={3} varName="account" value={account.address} />
              {tagRow}
            </Zone2Wrapper>
          );
        })()}

        {/* ── Auth Path — Smart Account key-based branch picker (Σ. only) ── */}
        {isSmart && (
          <AuthPathZone
            accountGuard={resolvedAccountGuard}
            sovereignGuard={sovereignGuard}
            sovereignLoaded={sovereignLoaded}
            onChange={handleAuthPathChange}
          />
        )}

        {/* ── Zone 3 — Signing ── */}
        <SigningZone
          patronAccount={patronAccount}
          accountAccount={isSmart ? null : account}
          additionalGuards={
            isSmart && authSelection.chosenKeyset
              ? [{
                  label: `Account auth — ${authSelection.branch === "sovereign" ? "Sovereign Guard" : "Account Guard"}`,
                  guard: authSelection.chosenKeyset,
                }]
              : undefined
          }
          stoaChainNeed={stoaCost}
          stoaChainReceivers={receivers}
          stoaChainAmounts={amounts.map((a) => String(mayComeWithDeimal(a)))}
          verify={{
            state: verifyState,
            onVerify: () => { void handleExecute({ verifyOnly: true }); },
            disabled: blockerReason,
          }}
        />
      </ZbomLayout>
    </ZbomModalFrame>
  );
}
