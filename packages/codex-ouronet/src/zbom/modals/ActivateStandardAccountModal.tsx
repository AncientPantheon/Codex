/**
 * ActivateStandardAccountModal — CFM Architecture v2
 *
 * Patronless function — no Patron zone.
 *
 * Zones:
 *   0 — Function Info  → FunctionInfoZone (direct INFO call, no receiver resolution)
 *   1 — Function Inputs:
 *         INPUT I   <account:string>  → StringEntryInput autonomous ALWAYS
 *         INPUT II  <guard:guard>     → GuardEntryInput autonomous (auto ON) / GuardEntryInput free (auto OFF)
 *         INPUT III <stoa:string>     → StringEntryInput autonomous (auto ON) / StringEntryInput free (auto OFF)
 *         INPUT IV  <public:string>   → StringEntryInput autonomous ALWAYS
 *   2 — Signing        → inline (CodexPrime Key #0 dual role)
 *   3 — Actions        → Activate
 *
 * Driven by `useCFMStrategy().execute` — gas-payer key carries
 * `GAS_PAYER` + N `coin.TRANSFER` (one per stoa-split receiver); the
 * new account's keyset guard signs pure. The keyset is also handed to
 * the Pact code via the "ks" data slot.
 */

import { OURONET_MASTER_ADMIN_KEY } from "../../guards/masterCustody.js";
import { CUSTODY_DISCLAIMER, CUSTODY_DISCLAIMER_SHORT } from "../../guards/custodyCopy.js";
import { minimumSignersFor } from "../../guards/predicates.js";
import { useState, useEffect, useMemo, useCallback } from "react";
import { ZbomModalFrame } from "../ui/ZbomModalFrame.js";
import { InfoTooltip } from "../ui/InfoTooltip.js";
import { Switch } from "../ui/Switch.js";
import type { IOuroAccount, IStoaChainSeed, IStoaChainWallet } from "../../types/entities.js";
import { useUiSetting } from "../cfm/seam.js";
import { StoaChainBrand } from "../ui/StoaChainBrand.js";
import { toast } from "sonner";
import { txPending } from "../toast/toastManager.js";
import { ZbomLayout } from "../cfm/ZbomLayout.js";
// DPL-UR chain-symbol audit follow-up (2026-09-25): reads the package-LOCAL
// getDeployStandardAccountInfo(Only)Live (../ouroSelectorReads.js) instead
// of @ouronet/ouronet-core's own getDeployStandardAccountInfo(Only), which
// still builds INFO-ZERO.DALOS-INFO|URC_DeployStandardAccount (retired)
// internally at its latest published version (4.6.0) — silently showing a
// "free"/0 STOA cost instead of the real activation price. See
// ouroSelectorReads.ts's own doc comment.
import {
  getDeployStandardAccountInfoOnlyLive as getDeployStandardAccountInfoOnly,
  getDeployStandardAccountInfoLive as getDeployStandardAccountInfo,
} from "../ouroSelectorReads.js";
import {
  AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Key, Loader2, Zap,
} from "lucide-react";
import { Input } from "../ui/Input.js";
import { FunctionInfoZone } from "../cfm/FunctionInfoZone.js";
import { Zone2Wrapper } from "../cfm/Zone2Wrapper.js";
import { StringEntryInput, GuardEntryInput, type GuardChangeValue } from "../cfm/inputs.js";
import { publicKeyFromPrivateKey, publicKeyFromExtendedKey } from "@stoachain/stoa-core/signing";
import { useCodex, useSignTransaction } from "../../hooks/index.js";
import { useEnsureCodexUnlocked } from "../hooks/useEnsureCodexUnlocked.js";
import {
  readStoaCost,
  STOA_COST_UNREADABLE_NOTE,
} from "../debouncer/parseIgnisInfo.js";
import { buildDeployStandardAccountPactCode } from "@ouronet/ouronet-core/pact";
import { Pact } from "@stoachain/kadena-stoic-legacy/client";
import {
  KADENA_NAMESPACE as STOACHAIN_NAMESPACE,
  STOA_AUTONOMIC_OURONETGASSTATION,
} from "@ouronet/ouronet-core/constants";
import { KADENA_CHAIN_ID as STOACHAIN_CHAIN_ID, KADENA_NETWORK as STOACHAIN_NETWORK } from "@stoachain/stoa-core/constants";
import { OURONET_CODEX_MASTER, resolveMasterChainwebSeed } from "@ancientpantheon/codex-core";

// ─── Zone tokens ──────────────────────────────────────────────────────────────

const ZONE_SIGNING = { bg: "#22c55e0d", border: "#22c55e50", label: "#4ade80" };

// ─── Signing sub-components (specific dual-role logic) ────────────────────────

function SignerRow({ label, pred, found, total, ready, keys }: {
  label: string; pred: string; found: number; total: number; ready: boolean; keys: string[];
}) {
  return (
    <div className="rounded-lg border space-y-1.5 p-2"
      style={{ backgroundColor: "#0a0a0a", borderColor: ready ? "#22c55e30" : "#8b1a1a30" }}>
      <div className="flex items-center gap-2">
        {ready
          ? <CheckCircle2 className="h-4 w-4 flex-shrink-0" style={{ color: "#4ade80" }} />
          : <AlertTriangle className="h-4 w-4 flex-shrink-0" style={{ color: "#c0392b" }} />}
        <span className="text-xs flex-1" style={{ color: "#d2d3d4" }}>{label}</span>
        <span className="text-[10px] px-1.5 py-0.5 rounded-full"
          style={{ backgroundColor: "#262626", color: "#ceac5f" }}>{pred}</span>
        <span className="text-[10px] font-mono"
          style={{ color: ready ? "#4ade80" : "#c0392b" }}>{found}/{total} in Codex</span>
      </div>
      {keys.map((k, i) => (
        <code key={i} className="block text-[10px] font-mono truncate pl-6" style={{ color: "#555" }}>
          {k.slice(0, 16)}…{k.slice(-8)}
        </code>
      ))}
    </div>
  );
}

function CapRow({ capability, params, signer, signerKey, description }: {
  capability: string; params: string[]; signer: string; signerKey: string; description: string;
}) {
  return (
    <div className="rounded-lg border p-2.5 space-y-1.5"
      style={{ backgroundColor: "#0a0a0a", borderColor: "#22c55e25" }}>
      <div className="flex items-start justify-between gap-2">
        <code className="text-[10px] font-mono font-bold break-all" style={{ color: "#4ade80" }}>{capability}</code>
        <span className="text-[10px] px-1.5 py-0.5 rounded-full flex-shrink-0 whitespace-nowrap"
          style={{ backgroundColor: "#262626", color: "#888" }}>{signer}</span>
      </div>
      {params.length > 0 && (
        <div className="pl-2 border-l" style={{ borderColor: "#22c55e30" }}>
          <span className="text-[9px] uppercase tracking-wider font-bold mr-1" style={{ color: "#555" }}>params:</span>
          <code className="text-[10px] font-mono" style={{ color: "#888" }}>({params.join(", ")})</code>
        </div>
      )}
      <div className="pl-2 border-l" style={{ borderColor: "#22c55e30" }}>
        <span className="text-[9px] uppercase tracking-wider font-bold mr-1" style={{ color: "#555" }}>signed by:</span>
        <code className="text-[10px] font-mono" style={{ color: "#555" }}>
          {signerKey.length > 20 ? `${signerKey.slice(0, 16)}…${signerKey.slice(-8)}` : signerKey}
        </code>
      </div>
      <p className="text-[10px]" style={{ color: "#555" }}>{description}</p>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function derivePubKey(privHex: string): string | null {
  try {
    if (privHex.length === 128) return publicKeyFromExtendedKey(privHex.slice(0, 64));
    if (privHex.length === 64)  return publicKeyFromPrivateKey(privHex);
    return null;
  } catch { return null; }
}

function findCodexKeys(keys: string[], seeds: IStoaChainSeed[], accs: IStoaChainWallet[]) {
  const all = new Set<string>();
  for (const s of seeds) for (const a of s.accounts) all.add(a.publicKey);
  for (const a of accs) all.add(a.publicKey);
  return { found: keys.filter(k => all.has(k)), missing: keys.filter(k => !all.has(k)) };
}

// ─── CollapsibleZoneHeader ────────────────────────────────────────────────────

function CollapsibleZoneHeader({
  text, color, subLabel, isOpen, onToggle,
}: {
  text: string; color: string; subLabel?: string; isOpen: boolean; onToggle: () => void;
}) {
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-center gap-1.5 py-1 text-left"
      style={{ background: "transparent", border: "none", cursor: "pointer" }}
    >
      <Chevron style={{ width: 13, height: 13, color: "#555", flexShrink: 0 }} />
      <span className="text-[10px] font-bold uppercase tracking-widest flex-shrink-0" style={{ color }}>
        {text}
      </span>
      {subLabel && (
        <span className="text-[9px] font-mono truncate" style={{ color: color + "80" }}>
          ({subLabel})
        </span>
      )}
    </button>
  );
}

// ─── Props ────────────────────────────────────────────────────────────────────

interface Props {
  open: boolean; onClose: () => void;
  ouroAccount: IOuroAccount; accounts: IOuroAccount[];
  kadenaSeeds: IStoaChainSeed[]; stoaChainAccounts: IStoaChainWallet[];
}

type SigningTab = "signing" | "caps";

// ─── Component ───────────────────────────────────────────────────────────────

export default function ActivateStandardAccountModal({
  open, onClose, ouroAccount, accounts, kadenaSeeds, stoaChainAccounts,
}: Props) {
  // CodexSigningStrategy — patronless flow. Gas-payer key carries
  // GAS_PAYER + N coin.TRANSFER caps; the new account's guard keyset
  // signs pure (passed via `guards`); the keyset also feeds the Pact
  // code's (read-keyset "ks") via addData on the build closure.
  const { execute } = useSignTransaction();
  const ensureCodexUnlocked = useEnsureCodexUnlocked();
  // The settled Codex Master Seed row — `undefined` on a codex that never ran
  // the eligibility wizard, which the resolver below treats as NOT SETTLED.
  const { codexMasterSeed } = useCodex();

  // ── Zone defaults (consumer uiSettings via seam) ──
  const zone3DefaultOpen = useUiSetting("zbomZone3", false);
  const [zone3Open, setZone3Open] = useState(zone3DefaultOpen);
  useEffect(() => { setZone3Open(zone3DefaultOpen); }, [zone3DefaultOpen]);

  // ── State ──
  const [autoMode,     setAutoMode]     = useState(true);
  const [signingTab,   setSigningTab]   = useState<SigningTab>("signing");
  const [isProcessing, setIsProcessing] = useState(false);

  // Manual guard (auto OFF INPUT II)
  const [guardValue,   setGuardValue]   = useState<GuardChangeValue>(null);

  // Manual kadena address (auto OFF INPUT III)
  const [manualStoaChain, setManualStoaChain] = useState("");

  // Info for receivers + cost checks
  const [fullInfo,    setFullInfo]    = useState<any>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);

  // Manual missing keys
  const [manualKeys,         setManualKeys]         = useState<Record<string, string>>({});
  const [resolvedManualKeys, setResolvedManualKeys] = useState<Record<string, string>>({});

  // ── Master Chainweb Seed keys ──
  // WHICH seed these come from is an IDENTITY question, not a position one.
  // This read was `kadenaSeeds[0]`, and on a SETTLED (migrated) codex the
  // first seed is the DISPLACED legacy one — so a brand-new account was
  // guarded by, and paid for with, keys from the wrong seed. Resolved through
  // `resolveMasterChainwebSeed` (settled `codexMasterSeed.chainwebSeedId` →
  // `isPrime` → position 0), whose position-0 fallback leaves a codex that
  // never migrated behaving exactly as before.
  const masterChainwebSeed = useMemo(
    () => resolveMasterChainwebSeed<IStoaChainSeed>(kadenaSeeds, codexMasterSeed?.chainwebSeedId),
    [kadenaSeeds, codexMasterSeed?.chainwebSeedId],
  );
  const primeKey0      = useMemo(() => masterChainwebSeed?.accounts?.[0]?.publicKey ?? "", [masterChainwebSeed]);
  const primeKey1      = useMemo(() => masterChainwebSeed?.accounts?.[1]?.publicKey ?? "", [masterChainwebSeed]);
  const autoStoaChainAddr = useMemo(() => primeKey0 ? `k:${primeKey0}` : "", [primeKey0]);
  const autoStoaChainAcc  = useMemo(() => stoaChainAccounts.find(a => a.address === autoStoaChainAddr) ?? null, [stoaChainAccounts, autoStoaChainAddr]);

  // ── Effective values ──
  /**
   * "ALLOW ACCESS TO THE OURONET MASTER ADMIN TO MY OURONET ACCOUNT" — off by default, and that
   * default is the whole ethic of the control. A permission this broad is not something a user
   * should discover they granted.
   */
  const [grantCustody, setGrantCustody] = useState(false);

  const effectiveGuardKeys  = autoMode
    ? (primeKey1 ? [primeKey1] : [])
    : (guardValue?.mode === "define" ? guardValue.keys : guardValue?.mode === "existing" ? guardValue.resolvedKeys : []);
  const effectiveGuardPred  = autoMode
    ? "keys-all"
    : (guardValue?.mode === "define" ? guardValue.pred : guardValue?.mode === "existing" ? guardValue.resolvedPred : "keys-all");
  const effectiveStoaChainAddr = autoMode ? autoStoaChainAddr : manualStoaChain.trim();
  const effectiveStoaChain     = autoMode ? autoStoaChainAcc : stoaChainAccounts.find(a => a.address === effectiveStoaChainAddr) ?? null;

  /**
   * CAN CUSTODY EVEN BE GRANTED FOR THIS GUARD? Found during review: this toggle used to widen
   * ANY guard to `pred: "keys-any"` unconditionally the moment it was ticked — including a
   * manually-composed multi-key threshold (e.g. `keys-2-of-3`), which silently demolished it to
   * "any ONE of your 3 keys alone," not the 2-signature guard the editor showed the user
   * composing. `planCustodyChange` (masterCustody.ts) already refuses exactly this for an
   * EXISTING account's rotation (`min !== 1` → `needs-composite`); this mirrors that same check
   * for a brand-NEW account's guard. `true` before any key is entered (`effectiveGuardKeys.length
   * === 0`) so the warning only fires once there is a real candidate guard to judge, not
   * pre-emptively against an empty editor.
   */
  const custodyEligible =
    effectiveGuardKeys.length === 0 || minimumSignersFor(effectiveGuardPred, effectiveGuardKeys.length) === 1;

  // AUTO-UNTICK rather than silently submit a demolished guard: if the user ticks custody on a
  // single-key guard, then switches to manual mode and composes a real threshold, the box must
  // not stay checked carrying stale intent — same "the picker must no longer OFFER it" discipline
  // `inputs.tsx`'s own "Auto-reset pred when it becomes unavailable" effect already follows.
  useEffect(() => {
    if (grantCustody && !custodyEligible) setGrantCustody(false);
  }, [grantCustody, custodyEligible]);

  // ── Info fetch (full — for execute) ──
  useEffect(() => {
    if (!open || !ouroAccount?.address) return;
    setFullInfo(null); setLoadingInfo(true);
    getDeployStandardAccountInfo(ouroAccount.address)
      .then(r => { setFullInfo(r); setLoadingInfo(false); });
  }, [open, ouroAccount?.address]);

  // The STOA cost + split go through the validating boundary, not an optional
  // chain. The old `?? 0` / `?? []` meant an upstream field rename made this
  // screen claim the spawn needed 0 STOA and show no TRANSFER legs — with
  // `canExecute` untouched, so Activate stayed enabled and the user could
  // sign it. `readStoaCost` yields a figure ONLY for a conformant
  // `ClientStoaCosts`; a present-but-renamed one is `unreadable`, which shows
  // an honest banner and blocks Activate below.
  const stoaRead = readStoaCost(fullInfo?.info);
  const stoaUnreadable = stoaRead.status === "unreadable";
  const stoaChainNeed = stoaRead.full ?? 0;
  const receivers  = fullInfo?.receivers ?? [];
  const amounts    = stoaRead.splitRaw;

  const stoaChainBalance = parseFloat(effectiveStoaChain?.balance ?? "0");
  const hasEnoughStoa = stoaChainBalance >= stoaChainNeed;
  const showStoaWarn  = effectiveStoaChainAddr.length > 0 && !hasEnoughStoa && !!fullInfo;

  // ── Signing analysis (for SigningZone display only — actual signing
  // is routed through strategy.execute) ──
  const guardAnalysis    = useMemo(() => findCodexKeys(effectiveGuardKeys, kadenaSeeds, stoaChainAccounts), [effectiveGuardKeys, kadenaSeeds, stoaChainAccounts]);
  const gasPayerAnalysis = useMemo(() => findCodexKeys(primeKey0 ? [primeKey0] : [], kadenaSeeds, stoaChainAccounts), [primeKey0, kadenaSeeds, stoaChainAccounts]);
  const gasPayerReady    = gasPayerAnalysis.found.length > 0;
  const guardReady       = effectiveGuardKeys.length > 0 && guardAnalysis.found.length >= effectiveGuardKeys.length;

  // ── CAPS ──
  const caps = useMemo(() => [
    {
      capability: "ouronet-ns.DALOS.GAS_PAYER",
      params: [`""`, `{ int: 0 }`, `{ decimal: "0.0" }`],
      signer: "Ouronet GasStation",
      signerKey: primeKey0 || "CodexPrime Key #0",
      description: "Authorises the Ouronet Gas Station to cover StoaChain™ network gas fees.",
    },
    ...receivers.map((receiver: string, i: number) => ({
      capability: "coin.TRANSFER",
      params: [`"${effectiveStoaChainAddr.slice(0, 10)}…"`, `"${receiver.slice(0, 10)}…"`, `{ decimal: "${amounts[i] ?? "?"}" }`],
      signer: "coin.TRANSFER",
      signerKey: primeKey0 || "CodexPrime Key #0",
      description: `Transfers STOA from payment account to protocol receiver ${i + 1}.`,
    })),
  ], [primeKey0, effectiveStoaChainAddr, receivers, amounts]);

  // ── canExecute ──
  const canExecute = useMemo(() => {
    if (isProcessing || loadingInfo) return false;
    // We do not sign a payment whose amounts we could not read.
    if (stoaUnreadable) return false;
    if (!effectiveStoaChainAddr) return false;
    if (stoaChainNeed > 0 && !hasEnoughStoa) return false;
    if (!autoMode && !guardValue) return false;
    if (effectiveGuardKeys.length === 0) return false;
    // Defense in depth alongside the auto-untick effect above: never submit while a stale
    // `grantCustody=true` is paired with a guard custody can no longer safely widen.
    if (grantCustody && !custodyEligible) return false;
    return true;
  }, [isProcessing, loadingInfo, stoaUnreadable, effectiveStoaChainAddr, stoaChainNeed, hasEnoughStoa,
      autoMode, guardValue, effectiveGuardKeys.length, grantCustody, custodyEligible]);

  // ── Reset ──
  useEffect(() => {
    if (open) {
      setAutoMode(true); setSigningTab("signing");
      setGuardValue(null); setManualStoaChain("");
      setManualKeys({}); setResolvedManualKeys({}); setIsProcessing(false);
    }
  }, [open]);

  // ── Manual key handler ──
  const handleManualKeyInput = useCallback((pub: string, priv: string) => {
    setManualKeys(prev => ({ ...prev, [pub]: priv }));
    if (priv.length === 64 || priv.length === 128) {
      const derived = derivePubKey(priv);
      if (derived === pub) {
        setResolvedManualKeys(prev => ({ ...prev, [pub]: priv }));
        toast.success("Key matched ✓");
      } else {
        setResolvedManualKeys(prev => { const n = { ...prev }; delete n[pub]; return n; });
      }
    }
  }, []);

  // ── Execute — CodexSigningStrategy with N coin.TRANSFER caps on payer ─────
  // Pact: (ouronet-ns.TS01-C1.DALOS|C_DeployStandardAccount
  //         <account> (read-keyset "ks") <stoa> <public>)
  // The third parameter is `stoa:string` — `C_DeployStandardAccount
  // (executor:string guard:guard stoa:string public:string)`,
  // `01_DALOS.pact:368, :2142`. The call is built POSITIONALLY by
  // `buildDeployStandardAccountPactCode`, so the name is documentation and the
  // INPUT III label; it still has to be the contract's own.
  // Signers:
  //   1. Payer key (CodexPrime Key #0) — GAS_PAYER + N coin.TRANSFER (one
  //      per stoa-split receiver). Driven via paymentKey: primeKey0.
  //   2. Guard keyset (synthetic — { keys, pred }) — pure signers for the
  //      new account's guard. Strategy resolves the codex keys + uses
  //      `resolvedManualKeys` for any foreign ones.
  // Pact-side keyset binding: addData("ks", { keys, pred }) feeds the
  // (read-keyset "ks") site in the pact code.
  const handleExecute = useCallback(async () => {
    if (!canExecute) return;
    if (!primeKey0) { toast.error("[A] CodexPrime Key #0 not found."); return; }
    setIsProcessing(true);
    const _tx = txPending("Activate Account");
    try {
      // Prompt for the codex password if locked; abort on cancel. Without this
      // the resolver throws CodexLockedError mid-sign.
      if (!(await ensureCodexUnlocked())) { _tx.fail("Authentication required"); return; }

      // Preserve the guard TYPE: "Use Existing Keyset" (a keyset-ref) binds
      // on-chain as (keyset-ref-guard "<ref>"), not an expanded literal keyset.
      // (Auto mode + "Define Keyset" stay on (read-keyset "ks").)
      const guardMode = guardValue?.mode === "existing" ? "existing" : "define";
      const guardRef  = guardValue?.mode === "existing" ? guardValue.keysetRef : undefined;
      const pactCode = buildDeployStandardAccountPactCode({
        account:       ouroAccount.address,
        kadenaAddress: effectiveStoaChainAddr,
        publicKey:     ouroAccount.publicKey,
        mode:          guardMode,
        keysetRef:     guardRef,
      });

      // Synthetic guard for the new account — strategy.execute resolves
      // its keys from codex via the standard analyzeGuard path.
      /**
       * TWO GUARDS, AND CONFLATING THEM IS WHY THIS NEEDED CARE.
       *
       * ──────────────────────────────────────────────────────────────────────────────────────
       * `newAccountGuard` is submitted BOTH as transaction data (`ks`, the guard the account
       * will be born under) and in `guards:` below, where the signing layer flattens every
       * guard's keys into the set of signatures it demands. Those two uses pull in opposite
       * directions the moment custody is granted:
       *
       *   - the DATA must contain the Master Admin key — that is the entire feature;
       *   - the SIGNER set must NOT, because this codex does not hold that key, and asking for
       *     a signature nobody present can produce fails the activation outright.
       *
       * So the widened keyset goes in the data and the user's OWN keyset stays in `guards:`.
       * That is sound on chain, not a workaround: `DALOS|C>DEPLOY-STANDARD-OURONET-ACCOUNT`
       * proves the new guard with `U|G::UEV_Any [guard, (create-capability-guard (GOV))]`, and
       * `keys-any` over [yours, admin] is satisfied by yours alone.
       *
       * `keys-any` IS FORCED, not chosen. The point of custody is that either party can act
       * WITHOUT the other; under `keys-all` the Master Admin could do nothing alone and neither
       * could the user, which is not what the toggle says and not what anybody wants.
       */
      /* `&& custodyEligible` is belt-and-suspenders: `canExecute` already blocks reaching
         `handleExecute` at all while `grantCustody && !custodyEligible`, and the toggle
         auto-unticks itself the moment the guard becomes ineligible — but this is the literal
         guard-widening line for financial-custody code, so it does not trust either of those
         alone to have fired first. */
      const submittedGuard = grantCustody && custodyEligible
        ? { keys: [...effectiveGuardKeys, OURONET_MASTER_ADMIN_KEY], pred: "keys-any" }
        : { keys: effectiveGuardKeys, pred: effectiveGuardPred };
      const newAccountGuard = {
        keys: effectiveGuardKeys,
        pred: effectiveGuardPred,
      };

      const { requestKey } = await execute({
        build: ({ gasLimit, capsKeyPub, guardPubs, gasPrice, creationTime }: { gasLimit: number; capsKeyPub: string; guardPubs: string[]; gasPrice: number; creationTime: number }) => {
          let builder = Pact.builder
            .execution(pactCode)
            .addData("ks", submittedGuard)   // WIDENED when custody is granted -- see above
            .setMeta({
              senderAccount: STOA_AUTONOMIC_OURONETGASSTATION,
              creationTime,
              chainId:       STOACHAIN_CHAIN_ID,
              gasLimit,
              gasPrice,
            })
            .setNetworkId(STOACHAIN_NETWORK)
            // GAS_PAYER ONLY. The `coin.TRANSFER` caps that used to ride
            // here are gone, and their absence is the fix: this activation's
            // STOA fee is collected INSIDE the module
            // (XE_CollectStoa -> XB_CollectStoaWithTrigger ->
            // XB_CollectStoaDiscountedFrom -> XB_CollectStoaFull ->
            // XB_CollectDalosFuel -> XB_MoveDalosFuel -> coin.transfer), with
            // the payer's guard enforced on the way in. That is a bare
            // enforce-guard, and a signer carrying ANY capability list
            // authorises only the listed capabilities, so it can never
            // satisfy it — the payment key therefore signs BARE, via
            // `guards:` below. GAS_PAYER must still be declared (without it
            // the gas station's own capability guard refuses and the tx fails
            // to buy gas), and must sit on a key that is NOT the payment key
            // and NOT a guard key. See RegisterStoicTagModal for the full
            // mainnet evidence.
            .addSigner(capsKeyPub, (w: any) => [
              w(`${STOACHAIN_NAMESPACE}.DALOS.GAS_PAYER`, "", { int: 0 }, { decimal: "0.0" }),
            ]);
          // One signer entry per pubkey — a second `addSigner` for a pubkey
          // that already carries a clist MERGES into it rather than adding a
          // bare signature.
          const alreadySigned = new Set<string>([capsKeyPub]);
          for (const gp of guardPubs) {
            if (alreadySigned.has(gp)) continue;
            alreadySigned.add(gp);
            builder = (builder as any).addSigner(gp);
          }
          return (builder as any).createTransaction();
        },
        // The payer key declared as a GUARD, not a capability: that is what
        // gives it a BARE signature (through `guardPubs`) and keeps
        // `selectCapsSigningKey` — which otherwise PREFERS the payment key —
        // from putting the GAS_PAYER clist straight back onto it.
        guards: [newAccountGuard, { pred: "keys-all", keys: [primeKey0] }],
        paymentKey: primeKey0,
        resolvedForeignKeys: resolvedManualKeys,
      });

      _tx.submitted(requestKey);
      onClose();
    } catch (err) {
      _tx.fail((err as any)?.message ?? "Failed");
    } finally { setIsProcessing(false); }
  /* `grantCustody`/`custodyEligible` listed EXPLICITLY, not just through `canExecute`. Found
     during review: `canExecute`'s own BOOLEAN VALUE does not change when the custody checkbox
     is toggled while the guard stays eligible (`grantCustody && !custodyEligible` is `false`
     both before and after), so `useCallback`'s shallow comparison would otherwise see no change
     and keep a STALE closure — one that could submit `submittedGuard` built from whatever
     `grantCustody` held the last time this callback actually rebuilt, disagreeing with what the
     checkbox currently shows (tick it, finish the form, untick it, click Activate: the stale
     closure still grants custody). Financial-custody code does not get to rely on an unrelated
     dependency happening to also change on the same render. */
  }, [canExecute, primeKey0, guardValue, effectiveGuardKeys, effectiveGuardPred, effectiveStoaChainAddr,
      grantCustody, custodyEligible,
      ouroAccount, receivers, amounts, resolvedManualKeys,
      execute, ensureCodexUnlocked, onClose]);

  if (!open) return null;

  return (
    <ZbomModalFrame onClose={onClose} width={600}>
      <ZbomLayout
      kind="page"
        header={<>
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 flex-shrink-0" style={{ color: "#ceac5f" }} />
            <h2 className="text-lg font-bold" style={{ color: "#d2d3d4" }}>Activate Standard Ouronet Account</h2>
            <InfoTooltip content={<span>Activates this Standard Ouronet Account on the <StoaChainBrand /></span>} />
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xs" style={{ color: "#888" }}>Account:</span>
            <span className="text-xs font-mono font-bold" style={{ color: "#ceac5f" }}>
              {accounts.indexOf(ouroAccount as any) === 0 ? OURONET_CODEX_MASTER : ouroAccount.name || ouroAccount.address?.slice(0, 20) + "…"}
            </span>
          </div>
          <div className="inline-flex items-center gap-2 mt-2 px-2 py-1 rounded-lg border"
            style={{ backgroundColor: "#0a0a0a", borderColor: autoMode ? "#ceac5f40" : "#262626" }}>
            <Switch checked={autoMode} onCheckedChange={setAutoMode} />
            <span className="text-xs font-semibold" style={{ color: autoMode ? "#ceac5f" : "#555" }}>Auto</span>
            <InfoTooltip content="Autonomous mode — uses CodexPrime keys for guard and payment account." />
          </div>
        </>}
        executeButton={{
          canExecute,
          isProcessing,
          onClick: handleExecute,
          bgColor: canExecute ? "#ceac5f" : "#262626",
          textColor: canExecute ? "#0a0a0a" : "#555",
          content: <><Zap className="inline h-4 w-4 mr-1.5 align-text-bottom" />Activate</>,
          processingContent: <><Loader2 className="inline h-4 w-4 mr-2 animate-spin" />Activating…</>,
        }}
      >

        {/* ── Zone 0 — Function Info ── */}
        <FunctionInfoZone
          key={ouroAccount.address}
          readId="INFO_DeployStandardAccount"
          label="INFO_DALOS|DeployStandardAccount"
          pactCall={`(ouronet-ns.INFO-ONE.INFO_DALOS|DeployStandardAccount "${ouroAccount.address.slice(0, 20)}…")`}
          fetcher={() => getDeployStandardAccountInfoOnly(ouroAccount.address)}
        />

        {/* ── Zone 1 — Function Inputs ── */}
        <Zone2Wrapper
          functionName="ouronet-ns.TS01-C1.DALOS|C_DeployStandardAccount"
          functionMeta={{
            locations:      ["Settings -> Ouronet Account -> Activate"],
            name:           "Activate Standard Ouronet Account",
            description:    "Deploys and activates a Standard Ouronet account on the Stoa Chain, assigning its guard, payment key, and public key. Supports Auto mode (CodexPrime keys) and full manual override.",
            icon:           "zap",
            addedInVersion: "0.3.21",
            addedDate:      "2026-03-05",
          }}
          collapsedContent={!autoMode ? (
            <>
              {/* INPUT III — stoa:string (free, visible when collapsed) */}
              <div>
                <StringEntryInput
                  labelIndex={3}
                  varName="stoa"
                  value={manualStoaChain}
                  onChange={setManualStoaChain}
                  variant="free"
                  placeholder="(k:, c:, u:, w:, or custom account)"
                  addressBookType="stoa"
                />
                {effectiveStoaChain && (
                  <p className="text-[10px] mt-1" style={{ color: hasEnoughStoa ? "#4ade80" : "#c0392b" }}>
                    Balance: {effectiveStoaChain.balance} STOA{!hasEnoughStoa && ` (need ≥ ${stoaChainNeed})`}
                  </p>
                )}
              </div>
              {/* INPUT II — guard:guard (free, visible when collapsed) */}
              <GuardEntryInput
                labelIndex={2}
                varName="guard"
                variant="free"
                onChange={setGuardValue}
              />
            </>
          ) : undefined}
        >
          {/* INPUT I — account:string (autonomous ALWAYS) */}
          <div data-autonomous="true">
            <StringEntryInput
              labelIndex={1}
              varName="account"
              value={ouroAccount.address}
              variant="autonomous"
            />
          </div>

          {/* OURONET MASTER ADMIN CUSTODY — the toggle, with the disclaimer behind it.
              ABOVE the guard input, not below: it CHANGES the guard being composed below it, so
              a user who reads downward meets the choice before its consequence rather than
              after. */}
          <div data-testid="custody-toggle-block" style={{
            border: `1px solid ${grantCustody ? "#f59e0b" : "#3f3f46"}`, borderRadius: 6,
            padding: "10px 12px", marginBottom: 10,
            background: grantCustody ? "#f59e0b10" : "transparent",
          }}>
            <label style={{
              display: "flex", alignItems: "flex-start", gap: 8,
              cursor: custodyEligible ? "pointer" : "not-allowed",
            }}>
              <input type="checkbox" checked={grantCustody} data-testid="custody-toggle"
                disabled={!custodyEligible}
                onChange={e => setGrantCustody(e.target.checked)} style={{ marginTop: 2 }} />
              <span style={{
                fontSize: 12, fontWeight: 600,
                color: !custodyEligible ? "#666" : grantCustody ? "#f59e0b" : "#d4d4d8",
              }}>
                Allow Access to the Ouronet Master Admin to my Ouronet Account
                <span style={{ display: "block", fontWeight: 400, fontSize: 11, color: "#a1a1aa", marginTop: 2 }}>
                  {CUSTODY_DISCLAIMER_SHORT}
                </span>
              </span>
            </label>
            {/* NOT OFFERED for a guard custody would silently demolish — mirrors
                `planCustodyChange`'s "needs-composite" refusal for an EXISTING account's rotation
                (masterCustody.ts), applied here to a NEW account's guard. Found during review:
                this toggle used to widen ANY guard to `keys-any` unconditionally, which would
                reduce a manually-composed `keys-2-of-3` (say) to "any ONE of the 3 keys alone." */}
            {!custodyEligible && (
              <p data-testid="custody-ineligible-reason" style={{ fontSize: 11, lineHeight: 1.5, color: "#f59e0b", margin: "8px 0 0" }}>
                This guard needs more than one signature ({effectiveGuardPred} over {effectiveGuardKeys.length} key(s)),
                so granting custody here would silently reduce it to a single key able to act alone — not offered.
                Activate with a single-key guard, or grant custody from the Ouronet Accounts tab afterward instead.
              </p>
            )}
            {/* THE FULL DISCLAIMER IS SHOWN ONLY WHEN THE BOX IS TICKED, and that is deliberate:
                unticked it is a wall of warning about something the user is not doing, which is
                how warnings get trained away. Ticked, it is the thing they are about to do. */}
            {grantCustody && (
              <div data-testid="custody-disclaimer" style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid #f59e0b40" }}>
                {CUSTODY_DISCLAIMER.map((l, i) => (
                  <p key={i} style={{ fontSize: 11, lineHeight: 1.5, margin: "0 0 6px", color: "#d4d4d8" }}>{l}</p>
                ))}
              </div>
            )}
          </div>

          {/* INPUT II — guard:guard */}
          {autoMode ? (
            <div data-autonomous="true">
              <GuardEntryInput
                labelIndex={2}
                varName="guard"
                variant="autonomous"
                autonomousKeys={primeKey1 ? [primeKey1] : []}
                autonomousPred="keys-all"
              />
            </div>
          ) : (
            <div data-autonomous="false">
              <GuardEntryInput
                labelIndex={2}
                varName="guard"
                variant="free"
                onChange={setGuardValue}
              />
            </div>
          )}

          {/* INPUT III — stoa:string */}
          {autoMode ? (
            <div data-autonomous="true">
              <StringEntryInput
                labelIndex={3}
                varName="stoa"
                value={autoStoaChainAddr}
                variant="autonomous"
              />
            </div>
          ) : (
            <div data-autonomous="false">
              <StringEntryInput
                labelIndex={3}
                varName="stoa"
                value={manualStoaChain}
                onChange={setManualStoaChain}
                variant="free"
                placeholder="(k:, c:, u:, w:, or custom account)"
                addressBookType="stoa"
              />
              {effectiveStoaChain && (
                <p className="text-[10px] mt-1" style={{ color: hasEnoughStoa ? "#4ade80" : "#c0392b" }}>
                  Balance: {effectiveStoaChain.balance} STOA{!hasEnoughStoa && ` (need ≥ ${stoaChainNeed})`}
                </p>
              )}
            </div>
          )}

          {/* A cost block IS present but under names this build cannot parse.
              An honest "could not read" state, in the same warning style as
              the insufficient-balance notice — never a zero requirement, and
              never a thrown render that would blank a working screen. */}
          {stoaUnreadable && (
            <div className="flex items-start gap-1.5 rounded-lg border p-2"
              style={{ backgroundColor: "#8b1a1a10", borderColor: "#8b1a1a30" }}>
              <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" style={{ color: "#c0392b" }} />
              <p className="text-xs" style={{ color: "#c0392b" }} title={stoaRead.reason ?? undefined}>
                {STOA_COST_UNREADABLE_NOTE}
              </p>
            </div>
          )}

          {showStoaWarn && !stoaUnreadable && (
            <div className="flex items-start gap-1.5 rounded-lg border p-2"
              style={{ backgroundColor: "#8b1a1a10", borderColor: "#8b1a1a30" }}>
              <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" style={{ color: "#c0392b" }} />
              <p className="text-xs" style={{ color: "#c0392b" }}>
                Insufficient STOA ({effectiveStoaChain?.balance ?? "0"} / {stoaChainNeed} required).
              </p>
            </div>
          )}

          {/* INPUT IV — public:string (autonomous ALWAYS) */}
          <div data-autonomous="true">
            <StringEntryInput
              labelIndex={4}
              varName="public"
              value={ouroAccount.publicKey}
              variant="autonomous"
            />
          </div>
        </Zone2Wrapper>

        {/* ── Zone 2 — Signing ── */}
        <div className="rounded-lg border overflow-hidden"
          style={{ backgroundColor: ZONE_SIGNING.bg, borderColor: ZONE_SIGNING.border }}>
          {/* Collapsible header */}
          <div className="px-3 py-2" style={{ borderBottom: zone3Open ? `1px solid ${ZONE_SIGNING.border}` : "none" }}>
            <div className="flex items-center justify-between">
              <CollapsibleZoneHeader
                text="Zone 3 — SIGNING"
                color={ZONE_SIGNING.label}
                isOpen={zone3Open}
                onToggle={() => setZone3Open((v: boolean) => !v)}
              />
              {zone3Open && (
                <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: "#262626" }}>
                  {(["signing", "caps"] as SigningTab[]).map((t, i) => (
                    <button key={t} onClick={() => setSigningTab(t)}
                      className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider transition-all"
                      style={{
                        backgroundColor: signingTab === t ? "#22c55e20" : "#0a0a0a",
                        color:           signingTab === t ? "#4ade80"   : "#555",
                        borderRight: i === 0 ? "1px solid #262626" : "none",
                      }}>
                      {t === "signing" ? "Signing (Pure)" : "CAPS"}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Collapsible content */}
          {zone3Open && (
            <div className="p-3 space-y-2.5">
              {signingTab === "signing" && (
                <div className="space-y-1.5">
                  <p className="text-[10px]" style={{ color: "#555" }}>Keys that must sign this transaction.</p>
                  <SignerRow label="CodexPrime Key #0 (GAS_PAYER + TRANSFERs)"
                    pred="keys-all" found={gasPayerAnalysis.found.length} total={1}
                    ready={gasPayerReady} keys={primeKey0 ? [primeKey0] : []} />
                  {effectiveGuardKeys.length > 0 && (
                    <SignerRow label="Guard Keyset" pred={effectiveGuardPred}
                      found={guardAnalysis.found.length} total={effectiveGuardKeys.length}
                      ready={guardReady} keys={effectiveGuardKeys} />
                  )}
                  {guardAnalysis.missing.length > 0 && (
                    <div className="space-y-2 p-3 rounded-lg border mt-2"
                      style={{ backgroundColor: "#8b1a1a10", borderColor: "#8b1a1a40" }}>
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4" style={{ color: "#c0392b" }} />
                        <span className="text-xs font-semibold" style={{ color: "#c0392b" }}>Missing keys — provide private key(s)</span>
                      </div>
                      {guardAnalysis.missing.map(pub => (
                        <div key={pub} className="space-y-1">
                          <div className="flex items-center gap-2">
                            <code className="text-[10px] font-mono truncate flex-1" style={{ color: "#c0c0c0" }}>{pub.slice(0, 16)}…{pub.slice(-8)}</code>
                            {resolvedManualKeys[pub]
                              ? <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" style={{ color: "#4ade80" }} />
                              : <Key className="h-3.5 w-3.5 flex-shrink-0" style={{ color: "#f59e0b" }} />}
                          </div>
                          {!resolvedManualKeys[pub] && (
                            <Input value={manualKeys[pub] || ""} onChange={e => handleManualKeyInput(pub, e.target.value)}
                              placeholder="Private key (64 or 128 hex chars)" className="font-mono text-[10px]"
                              style={{ backgroundColor: "#0a0a0a", borderColor: "#262626", color: "#d2d3d4" }} />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {signingTab === "caps" && (
                <div className="space-y-1.5">
                  <p className="text-[10px]" style={{ color: "#555" }}>Capabilities automatically attached by the UI.</p>
                  {loadingInfo
                    ? <p className="text-xs flex items-center gap-1.5" style={{ color: "#555" }}><Loader2 className="h-3 w-3 animate-spin" /> Loading…</p>
                    : caps.map((cap, i) => <CapRow key={i} {...cap} />)}
                </div>
              )}
            </div>
          )}
        </div>

      </ZbomLayout>
    </ZbomModalFrame>
  );
}
