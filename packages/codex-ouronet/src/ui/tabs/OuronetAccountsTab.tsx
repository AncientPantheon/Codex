/**
 * OuronetAccountsTab — 1:1 clone of OuronetUI's My Codex "Ouronet Accounts"
 * subtab (src/components/settings/OuroAccountList.tsx + the parent stats bar
 * with the Spawn buttons), rebuilt Redux-free over the package hooks.
 *
 * Fidelity target: the exact OuronetUI visuals — Total Accounts header +
 * Spawn Standard/Smart buttons, Standard/Smart filter with counts, Expand All,
 * top+bottom pagination (7/page), and the collapsible account rows with their
 * full expanded breakdown (Ouronet address, payment key + balance + guard,
 * account guard, StoicTag, sovereign/governor for Smart, public-key integrity,
 * View/Rename/Delete/Activate). APOLLO accounts read "observational"; CodexPrime
 * is locked (no delete); every chain action self-contains in the package.
 *
 * Increment status (v0.3.1): the VIEW is cloned in full and the Rotate
 * Guard/Payment/Sovereign buttons wire to the package's own modals. The
 * Spawn / Activate / Rotate-Governor / StoicTag add+release modals are ported
 * in subsequent increments (v0.3.2+) — their buttons render here for visual
 * fidelity and are marked accordingly until then.
 *
 * Styling: replicates OuronetUI's exact hex palette via inline styles (the
 * package can't assume a Tailwind build), deliberately NOT the abstract
 * --codex-* tokens, which is what made the earlier port look dissimilar.
 */

import * as React from "react";
import { useState, useMemo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ChevronsUpDown,
  Eye,
  Lock,
  RotateCw,
  Shield,
  Zap,
  Tag,
  Unlink,
  Landmark,
  ShieldAlert,
  PlusCircle,
  Atom,
  Check,
  X,
  User,
  Sparkles,
  KeyRound,
  Link2,
  Star,
} from "lucide-react";
import { readCustody, planCustodyChange, collectKeysetRefNames } from "../../guards/masterCustody.js";
import { CUSTODY_TAG_LABEL, CUSTODY_TAG_COLOR, CUSTODY_STATE_COPY,
         OPEN_TO_ANYONE_WARNING, CUSTODY_DISCLAIMER } from "../../guards/custodyCopy.js";
// Same import this package's own `zbom/cfm/inputs.tsx` already uses for its
// "use existing keyset-ref" tab — codex-ouronet depends on `@ouronet/ouronet-core`
// directly, so there is no cross-package-boundary reason to go through the
// `zbom/describeKeyset.js` re-export (that exists for codex-arweave, which has
// no such dependency at all).
import { describeKeyset } from "@ouronet/ouronet-core/interactions/guardFunctions";

import { useOuroAccounts } from "../../hooks/index.js";
import { useStoaChainSeeds } from "../../hooks/index.js";
import { useActiveWallet } from "../../hooks/index.js";
import { getApiKeySelectorData, isApiKeyRegistered, isApiKeyLinked, DEPLOY_API_KEY_KEY, type ApiKeyRow } from "../../zbom/pythia/deployApiKey.js";
import PreZbomHint from "../../zbom/cfm/PreZbomHint.js";
import { ouronetAccountFillValues, resolvePatronFillValue } from "../../zbom/cfm/preZbomFillMap.js";
import { usePatronSelectionDefaults } from "../../zbom/patron/usePatronSelectionDefaults.js";
import { useMasterPatronAccount } from "../../zbom/patron/useMasterPatronAccount.js";
import { codexClock } from "../../zbom/debouncer/codexClock.js";
import { usePureKeypairs } from "../../hooks/index.js";
import { useCodex } from "../../hooks/index.js";
import { readObservationalCodexIdConfig, CODEXID_PRIME_NAMES, codexIdPrimeName, useIsMobile, SwipeDeck, LockedMedallion, type SwipeDeckHandle } from "@ancientpantheon/codex-ui/ui";
import RotatePaymentKeyModal from "../../zbom/modals/RotatePaymentKeyModal.js";
import RotateGuardModal from "../../zbom/modals/RotateGuardModal.js";
import ReleaseStoicTagModal from "../../zbom/modals/ReleaseStoicTagModal.js";
import RegisterStoicTagModal from "../../zbom/modals/RegisterStoicTagModal.js";
import RotateSovereignModal from "../../zbom/modals/RotateSovereignModal.js";
import RotateGovernorModal from "../../zbom/modals/RotateGovernorModal.js";
import ActivateStandardAccountModal from "../../zbom/modals/ActivateStandardAccountModal.js";
import ActivateSmartAccountModal from "../../zbom/modals/ActivateSmartAccountModal.js";
import ActivateApolloPythiaKeyModal from "../../zbom/modals/ActivateApolloPythiaKeyModal.js";
import { flattenStoaChainAccounts } from "../../zbom/cfm/seam.js";
import { IconCopyBtn, IconDeleteBtn, IconRenameBtnRect } from "../internal/IconButtons.js";
import { CodexModalShell } from "../internal/CodexModalShell.js";
import { OuronetAddressHighlight } from "../internal/OuronetAddressHighlight.js";
import { GuardTree, resolveKeysetRefForDisplay } from "../internal/GuardTree.js";
import { detectOriginCurve } from "../internal/originCurve.js";
import { addrColor, identifyKeySource } from "../internal/keySource.js";
import { useAccountChainData } from "../internal/useAccountChainData.js";
import { usePostTxRefresh } from "../../zbom/toast/usePostTxRefresh.js";
import { MONO, GoldenBtn, VioletBtn, GreenBtn, pillStyle, sectionBox, sectionLabel } from "../internal/accountFields.js";
import { ViewSeedModal } from "../internal/ViewSeedModal.js";
import { SpawnAccountModal } from "../internal/SpawnAccountModal.js";
import { SingleApiPanel } from "./SingleApiPanel.js";
import { DualApiPanel } from "./DualApiPanel.js";
import type { AccountSelectorData } from "@ouronet/ouronet-core/interactions/ouroTypes";
import { AddObservationalAccountModal } from "../internal/AddObservationalAccountModal.js";
// The capability primitive and the one observational predicate (design D3/D2).
// Called DIRECTLY rather than through the `useAccountControl` hook because this
// file already holds `seeds`/`pureKeypairs` as props, so the hook's store read
// would be a second source for data it has in hand. (That hook lives in THIS
// package — `src/hooks/useAccountControl.ts` — not in codex-ui: the primitive
// needs `@stoachain/stoa-core/guard` as a VALUE, and `structural-guards.test.ts`
// forbids codex-ui any value edge. Same reason `useNeedsStructuralUpgrade` is
// here.)
import { describeAccountControl } from "../../accounts/accountControl.js";
import { isObservationalAccount } from "../../types/entities.js";
import type { IOuroAccount, IStoaChainSeed, IPureKeypair, IStoaChainWallet } from "../../types/entities.js";
import { masterOuronetAccountName } from "@ancientpantheon/codex-core";
import { OURONET_CODEX_MASTER, FORMER_CODEX_PRIME } from "@ancientpantheon/codex-core";
import { isLegacyPrimeAccount, isMigrationSealed, ouronetAccountLock, resolveMasterOuronetAccount } from "@ancientpantheon/codex-core";
import type { CodexMasterSeed, MigrationProgress } from "@ancientpantheon/codex-core";
import { useCodexStoreOptional } from "../../provider/index.js";
import type { CodexStoreState } from "../../state/store.js";

/** Overlay live URC_0027 chain state onto a codex account for display. The
 *  codex store stays the at-rest source of truth; chain fields win when present. */
function hydrate(account: IOuroAccount, d?: AccountSelectorData): IOuroAccount {
  if (!d) return account;
  const sovereign = d["sovereign"];
  const governor = d["governor"];
  const accountGuard = d["ouronet-account-guard"];
  const pkGuard = d["payment-key-guard"];
  return {
    ...account,
    isActive: d["iz-activated"],
    guard: accountGuard && accountGuard !== false ? accountGuard : account.guard,
    // Every registered Ouronet account ALWAYS has a payment key assigned at
    // activation. `payment-key-existance` does NOT mean "has a payment key" — it
    // reports whether that payment-key ADDRESS has ever held STOA (has a row in
    // the coin table): virgin (never funded) vs funded. So surface the payment
    // key address whenever the chain returns one, regardless of funding; gating
    // on `payment-key-existance` here wrongly hid the entire section for a virgin
    // (never-funded) payment key. The funding flag only drives the balance / the
    // "virgin" marker (see `paymentKeyFunded` below), never whether it shows.
    stoaChainLedger: d["payment-key"] || account.stoaChainLedger,
    paymentKeyGuard: pkGuard !== false && pkGuard != null ? pkGuard : account.paymentKeyGuard,
    chainPublicKey: d["public-key"] || account.chainPublicKey,
    sovereign: sovereign !== false ? (sovereign as string) : account.sovereign,
    governor: governor !== false && governor != null ? governor : account.governor,
    stoicTag: d["stoic-tag-has"] ? d["stoic-tag"] : undefined,
  };
}

/**
 * The chain answer an OBSERVATIONAL row must KEEP, or `null` when the stored
 * row already says it (review finding, 2026-12-12).
 *
 * `hydrate` above is a DISPLAY overlay: its result goes into one memo and is
 * gone on the next render. For a seed-derived row that is exactly right — it
 * carries its own `guard` and `stoaChainLedger` from derivation, and this
 * writer deliberately leaves those alone (overwriting a codex's stored guards
 * from chain is a separate decision, not a widening to make here).
 *
 * An OBSERVATIONAL row has `guard: null`, `stoaChainLedger: null` and NO other
 * source for either, so a display-only overlay left the persisted row null
 * forever and every store-reading surface disagreed with the tab in front of
 * the user: the exported `useAccountControl` hook (design D3's one answer for
 * consumers) kept returning `guardKnown: false` and the "still reading from
 * chain" sentence indefinitely, and `isPatronEligible` — which requires
 * `canSpend` for an observational account — could never become true. The
 * symptom is "my watched account is never offered as a patron even though I
 * hold its key", with no sentence explaining why.
 *
 * Shaped after the one existing chain→codex writer,
 * `ui/settings/PendingKeyChangesSection.tsx`'s `reconcileAccountFromChainState`:
 *
 *  - only the fields the chain actually answered. An ABSENT answer is never
 *    stored as an answer — `useAccountChainData` reports a dead node and a
 *    nonexistent address identically, so silence is not a fact;
 *  - only when the stored row DISAGREES, which is what makes this terminate:
 *    the writer's own output compares equal on the next pass;
 *  - `isSmart` is NOT here (design D6b — it is read off the address prefix and
 *    `hydrate` never sets it), and neither are the purely cosmetic overlays
 *    (`sovereign`, `governor`, `stoicTag`, `paymentKeyGuard`, `chainPublicKey`)
 *    which the display path re-derives on every render anyway.
 */
function observationalChainWriteback(
  stored: IOuroAccount,
  d: AccountSelectorData | undefined,
): IOuroAccount | null {
  if (d === undefined || !isObservationalAccount(stored)) return null;
  const fromChain = hydrate(stored, d);
  const next: IOuroAccount = { ...stored };
  let changed = false;
  // The GUARD — what decides `canControl`. Compared by VALUE: the raw chain
  // value rides through `hydrate` verbatim (it can be an inline keyset or the
  // unresolved `{keysetref:{ns,ksn}}` shape), so an identity comparison would
  // re-write on every single read and never settle.
  if (fromChain.guard != null && !sameChainAnswer(stored.guard, fromChain.guard)) {
    next.guard = fromChain.guard;
    changed = true;
  }
  // The registered PAYMENT KEY — what decides `canSpend`, and the reason an
  // observational account can be a patron at all (design H3). Written to
  // `stoaChainLedger` and never the legacy `kadenaLedger` alias, which is
  // read-only by this package's own rule.
  if (
    typeof fromChain.stoaChainLedger === "string"
    && fromChain.stoaChainLedger.length > 0
    && fromChain.stoaChainLedger !== stored.stoaChainLedger
  ) {
    next.stoaChainLedger = fromChain.stoaChainLedger;
    changed = true;
  }
  // ACTIVATION — never asserted at creation (acceptance criterion 11), so the
  // sync is its only source here too, and the three patron filters read
  // `isActive !== false` off the STORE.
  if (typeof fromChain.isActive === "boolean" && fromChain.isActive !== stored.isActive) {
    next.isActive = fromChain.isActive;
    changed = true;
  }
  return changed ? next : null;
}

/** Does the stored field already say exactly what the chain reported? A
 *  structural compare, because the chain values are opaque nested objects this
 *  layer passes through rather than models. Both sides are JSON that came off
 *  (or is going to) the adapter, so key order is stable between reads — which
 *  is what makes this the no-churn test and not merely a fast path. */
function sameChainAnswer(stored: unknown, observed: unknown): boolean {
  if (stored == null) return false;
  return JSON.stringify(stored) === JSON.stringify(observed);
}

/* APOLLO observational-curve accents — Standard ₱. orange, Smart Π. cherry. */
const APOLLO_COLOR = "#f97316";
const APOLLO_SMART_COLOR = "#a01b3f";

/**
 * The added-by-address kind (design D6c of
 * `docs/work/observational-ouronet-accounts/design.md`).
 *
 * NEVER the bare word "Observational": this very file has used it for APOLLO
 * accounts since long before the flag existed (`APOLLO · observational`, and
 * the right-hand status pill), where it means an experimental CURVE not yet
 * deployed as a Pythia key — a property a perfectly ordinary SEED-DERIVED
 * account can have. `isObservational` means one thing only, and the badge says
 * which: added by address, with no derivation. Conflating the two would hand a
 * seed-derived APOLLO account keyless semantics it does not have.
 */
const OBSERVATIONAL_BADGE_TEXT = "Observational · added by address";
/** The pool heading, in the account list AND in codex-ui's header
 *  `<ActiveWalletPicker>` — the same words in both places (design D7). */
const OBSERVATIONAL_GROUP_LABEL = "Observational — added by address";
/** Sky, deliberately neither of the two APOLLO accents nor the codex gold:
 *  provenance is an orthogonal axis to curve and to role. */
const OBSERVATIONAL_COLOR = "#38bdf8";
/** DESKTOP's own fixed page size — unchanged/independent of mobile now
 *  (docs/work/codex-ui-mobile/design.md §8, the "variable mobile
 *  pagination" round: "we keep a fixed 10 entry per page on desktop").
 *  Mobile no longer shares this constant at all — see `useMobilePageSize`. */
const DESKTOP_ACCOUNTS_PER_PAGE = 10;

/** Fallback px height of one COMPACT (icon-badge) mobile account row, used
 *  ONLY before the first real row has mounted/measured (jsdom / no layout
 *  yet) — see `useMobilePageSize`'s `rowRef`. This USED to be the only
 *  source of truth (a rough guess), which is exactly why the last row of a
 *  page could render cut off (owner correction, design.md §8, round 8:
 *  "entries musnt be displayed not whole... entries must be displayed only
 *  in their entirety, everywhere") — a real `AccountRow` header (32px icon
 *  + `12px 16px` padding + border) actually renders taller than this
 *  guess, so packing `usable / 44` rows per page put one MORE row on the
 *  page than the measured Zone 3 box could actually show in full, leaving
 *  it sliced at the bottom. `rowRef`, wired to the FIRST real row rendered
 *  each mount, now measures the TRUE height live and corrects `pageSize`
 *  the instant it lands. */
const MOBILE_ROW_HEIGHT_FALLBACK = 44;
const MOBILE_ROW_GAP = 8;

/**
 * Measures Zone 3's actual available content height (via the SAME
 * ResizeObserver-driven technique `CompactHalf`/`MiddleEllipsis` use
 * elsewhere in this codebase) and computes EXACTLY how many rows fit —
 * docs/work/codex-ui-mobile/design.md §8, the "variable mobile pagination"
 * round: "we need to rethink the pagination and make it variable, depending
 * on how much we can fit on the screen... there is a lot of wasted space
 * here... simply recount the number of pages needed." This SUPERSEDES the
 * previous quantized-divisor scheme (a fixed candidate pool of
 * `[12, 6, 4, 3]`, snapping DOWN to the nearest one even when more rows
 * would genuinely fit — the exact "wasted space" the owner flagged) — the
 * page size IS the measured count, with no snapping, and there is no more
 * separate outer/inner (page-of-12 vs swipe-chunk) split: one "page" now
 * simply means "however many rows currently fit," and swiping between
 * pages IS the pagination (see the main component's `chunksPerPage = 1`
 * usage below). Starts at a conservative default (`4`) before the first
 * real measurement lands, matching this codebase's established "safe
 * default, corrected once real measurement resolves" convention. `rowRef`
 * must be attached to the wrapper of the FIRST real `AccountRow` rendered
 * (every row is a single, non-wrapping line in compact mode, so one
 * measurement is representative of all of them) — round 8's fix for the
 * cut-off-last-row bug (see `MOBILE_ROW_HEIGHT_FALLBACK` above).
 *
 * Round 8 follow-up bug fix — owner correction: "first page has 8, second
 * page has 7, leaving one position open, third page again 7... if 8
 * positions fit on a page, they must all be occupied": this hook used to
 * bake a PRIME-ROW deduction into the returned `pageSize` itself, so every
 * chunk (not just chunk 0, the only one that actually carries the pinned
 * CodexPrime/APOLLO-prime rows) was sliced one-or-more slots SMALLER than
 * it needed to be, leaving a real empty slot at the bottom of every OTHER
 * page. This hook now returns the FULL page capacity (no prime deduction
 * at all — it doesn't know about pinned rows anymore); the caller (which
 * DOES know how many prime rows chunk 0 alone carries) subtracts that
 * count from `pageSize` ONLY when sizing chunk 0's own slice, leaving
 * every other page's slice at full capacity.
 */

/**
 * One swipe pane's own scrollable body. Carries `scroll-snap-type:
 * mandatory` with its rows opting in via `scrollSnapAlign` (design.md §8,
 * round 8: "no more incomplete viewing of entries on the list... this must
 * be done everywhere").
 *
 * A JS-enforced backstop (`useSnapScrollCorrection`) was tried on top of
 * this CSS mechanism and REMOVED again — see `ChainwebPanel`'s own doc
 * comment at its (former) call site for the full account: it actively
 * fought the user's own scroll gesture across three separate live-reported
 * regressions in a row, most recently "once i colapse a seed... i scroll
 * and it moves me... the hook behave eratically." Plain CSS scroll-snap,
 * no JS correction, stays the mechanism here.
 */
function SwipeChunkPane({ i, children }: { i: number; children: React.ReactNode }) {
  return (
    <div
      data-mobile-swipe-chunk={i}
      style={{ height: "100%", overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, scrollSnapType: "y mandatory" }}
    >
      {children}
    </div>
  );
}
function useMobilePageSize(): {
  ref: React.RefObject<HTMLDivElement | null>;
  rowRef: (node: HTMLDivElement | null) => void;
  pageSize: number;
} {
  const ref = useRef<HTMLDivElement>(null);
  // A CALLBACK ref (not a plain `useRef`) — a plain ref's `.current` change
  // doesn't itself trigger a re-render/effect run, so the measuring effect
  // below would only ever see whatever was mounted on the FIRST render
  // (`null`, before any row exists). Routing the DOM node through state
  // instead means attaching it (once the first real row mounts) reliably
  // fires the measuring effect.
  const [rowEl, setRowEl] = useState<HTMLDivElement | null>(null);
  const [rowHeight, setRowHeight] = useState(MOBILE_ROW_HEIGHT_FALLBACK);
  const [pageSize, setPageSize] = useState(4);

  useEffect(() => {
    if (!rowEl) return;
    const measure = () => {
      const h = rowEl.getBoundingClientRect().height;
      if (h > 0) setRowHeight(h);
    };
    measure();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(rowEl);
    }
    return () => ro?.disconnect();
  }, [rowEl]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => {
      const height = el.clientHeight;
      if (height <= 0) return;
      const maxRows = Math.floor((height + MOBILE_ROW_GAP) / (rowHeight + MOBILE_ROW_GAP));
      setPageSize(Math.max(1, maxRows));
    };
    compute();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(compute);
      ro.observe(el);
    }
    return () => ro?.disconnect();
  }, [rowHeight]);

  return { ref, rowRef: setRowEl, pageSize };
}

/** Pact returns decimals as `{ decimal: "…" }` objects. Rendering one directly
 *  as a React child throws "Objects are not valid as a React child" (#31) and
 *  blanks the page — hit when expanding an account whose payment key holds a
 *  balance. Coerce to the inner string; tolerate plain number/string;
 *  null/undefined → null (so the `!== null` render guard still hides it). */
const decimalToDisplay = (v: unknown): string | null => {
  if (v == null) return null;
  if (typeof v === "object" && "decimal" in (v as object)) {
    return String((v as { decimal: unknown }).decimal);
  }
  return String(v);
};

export interface OuronetAccountsTabProps {
  className?: string;
  /**
   * Where the mobile pagination stripe's Prev/Next cluster should mount, via
   * `createPortal` — a DOM node flush against a host's OWN bottom tab bar,
   * centered between the Controls and Address Book risers (docs/work/
   * codex-ui-mobile/design.md §8, the "Zone 3" round: "the Prev/Next page
   * controllers would appear... as a middle stripe... similar to Controls
   * and Address Book"). Mirrors `CodexTabs`' own `addressBookRiserTarget`
   * contract exactly — omitted (the default) falls back to positioning the
   * cluster relative to this component's own frame.
   */
  paginationRiserTarget?: Element | null;
  /**
   * Where the SEPARATE swipe-bullets strip should mount, via `createPortal`
   * — a DOM node spanning the host's full width, positioned in the gap
   * directly BELOW Zone 3's own bordered box (NOT the same stripe as the
   * Prev/Next pagination riser above). Owner correction (the follow-up
   * feedback round): "the bullet I was talking about is something beneath
   * Zone 3, and is specific to Zone 3... they work in concert but they are
   * different entities... I want the bullets where they are on the Ouronet
   * UI, outside of the Zone 3 box" — i.e. NOT merged into the Prev/Next
   * stripe (that reverted back to its original "N / M" text form; see
   * `paginationRiserTarget`). Mirrors the other riser-target contracts —
   * omitted (the default) falls back to positioning the strip relative to
   * this component's own frame.
   */
  swipeIndicatorRiserTarget?: Element | null;
  /**
   * A DOM node spanning the host's WHOLE mobile body, via `createPortal` —
   * design.md §8, the "Zone 3" feedback round: "when clicking the spawning
   * of new accounts, doing so shows the spawning interface, on the whole
   * screen, not only on zone 3." When supplied, the mobile Spawn Standard/
   * Smart `SpawnAccountModal` portals there instead of into this
   * component's own (Zone-3-bounded) frame — mirrors `CodexTabs`' own
   * `fullScreenPortalTarget` contract exactly. Omitted (the default) falls
   * back to the ORIGINAL inline mount — safe for any consumer that hasn't
   * wired a target. Desktop is unaffected either way (its own
   * `CodexModalShell` already renders `position: fixed` against the
   * viewport, never bounded by this component's frame).
   */
  fullScreenPortalTarget?: Element | null;
}

/* Green pillar marker — at-a-glance "account has an active StoicTag" + the
 * high-end hover card (the inscription-style §tag), ported 1:1 from My Codex's
 * StoicTagPillar. CSS/state hover popover (no Radix dependency in the package). */
function StoicTagPillar({ tag }: { tag: string }) {
  const [hover, setHover] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const DISPLAY = "var(--codex-font-display, 'Cinzel', serif)";

  // The hover card is portalled to <body> with fixed positioning so it escapes
  // both the header <button> (a div can't legally nest in a button) and the
  // account row's overflow:hidden — either of which previously clipped/broke it.
  const show = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) setCoords({ left: r.left + r.width / 2, top: r.top });
    setHover(true);
  };

  const card = hover && coords
    ? createPortal(
        <div
          style={{
            position: "fixed", left: coords.left, top: coords.top - 10,
            transform: "translate(-50%, -100%)", pointerEvents: "none",
            zIndex: 2147483647, width: "max-content", maxWidth: 360, padding: "14px 16px", borderRadius: 12,
            backgroundColor: "#08120c", border: "1px solid #16a34a55",
            boxShadow: "0 0 26px 2px rgba(74,222,128,0.18), 0 14px 44px rgba(0,0,0,0.65)",
          }}
        >
          <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
            <div style={{ flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", width: 58, height: 58, borderRadius: 12, background: "radial-gradient(circle at 50% 32%, rgba(22,163,74,0.28), #08120c 72%)", border: "1px solid #16a34a45" }}>
              <Landmark style={{ width: 36, height: 36, color: "#4ade80" }} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: DISPLAY, fontSize: 10, fontWeight: 600, letterSpacing: "0.18em", textTransform: "uppercase", color: "#16a34a", marginBottom: 7 }}>StoicTag</div>
              <div style={{ fontFamily: DISPLAY, fontWeight: 600, color: "#7ef0a3", lineHeight: 1.4, wordBreak: "break-word", overflowWrap: "anywhere", textShadow: "0 0 12px rgba(74,222,128,0.35)", maxWidth: 260, maxHeight: 210, overflowY: "auto" }}>
                <span style={{ fontSize: 34, fontWeight: 700, marginRight: 2 }}>§</span>
                {Array.from(tag).map((ch, i) => {
                  const isUpper = ch !== ch.toLowerCase() && ch === ch.toUpperCase();
                  return <span key={i} style={{ fontSize: isUpper ? 27 : 20 }}>{ch}</span>;
                })}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <span
      ref={triggerRef}
      style={{ position: "relative", display: "inline-flex", alignItems: "center", flexShrink: 0, color: "#4ade80", cursor: "help" }}
      onMouseEnter={show}
      onMouseLeave={() => setHover(false)}
      aria-label="Active StoicTag"
    >
      <Landmark style={{ width: 14, height: 14 }} />
      {card}
    </span>
  );
}

/** A small icon-only badge (docs/work/codex-ui-mobile/design.md §8, the
 *  "Zone 3" feedback round) — `AccountRow`'s `compact` mode's replacement
 *  for a text pill: the full text still carries via `title`/`aria-label`. */
function IconBadge({ icon, bg, color, label, testId }: { icon: React.ReactNode; bg: string; color: string; label: string; testId?: string }) {
  return (
    <span
      title={label}
      aria-label={label}
      data-testid={testId}
      style={{
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        width: 20, height: 20, borderRadius: 9999, flexShrink: 0,
        backgroundColor: bg, color,
      }}
    >
      {icon}
    </span>
  );
}

/* ─── Account Row ─── */
/** A labeled divider between prime CodexID entities and the normal accounts. */
function PrimeSeparator({ label }: { label: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "2px 0" }}>
      <div style={{ flex: 1, height: 1, backgroundColor: "#262626" }} />
      <span style={{ fontSize: 10, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", color: "#555" }}>{label}</span>
      <div style={{ flex: 1, height: 1, backgroundColor: "#262626" }} />
    </div>
  );
}

/** Format a Pact `time` value (serialized as `{ time: "…" }` / `{ timep: "…" }`
 *  or a bare ISO string) to a human-readable local timestamp. */
function formatPactTime(t: unknown): string {
  if (t == null) return "—";
  const raw =
    typeof t === "string"
      ? t
      : (t as any)?.time ?? (t as any)?.timep ?? null;
  if (!raw) return "—";
  const d = new Date(raw);
  return isNaN(d.getTime()) ? String(raw) : d.toLocaleString();
}

/** Portals `children` into `target` when supplied, otherwise renders them
 *  inline — the same "no-op fallback" shape `SeedWordsTab.tsx`'s own
 *  `MobilePortal` and `PureKeysArea.tsx`'s own `MobilePortal` already use, so
 *  a caller that hasn't wired a `fullScreenPortalTarget` still gets a working
 *  (if Zone-3-bounded) `CodexModalShell` instead of nothing. */
function MobilePortal({ target, children }: { target?: Element | null; children: React.ReactNode }) {
  return target ? createPortal(children, target) : <>{children}</>;
}

/**
 * The codex's Codex Ouronet Master — ONE derived identity, read by the pinned
 * row, by the gold treatment, by the 🔒 Prime badge and by the golden
 * designation alike.
 *
 * The defect this exists to kill (prime-identity-display/plan.md T2, the
 * owner's screenshot) is that those four used to disagree: the pinned row read
 * `hydratedAccounts[0]`, the gold and the badge read `index === 0`, and only
 * the NAME read `codexMasterSeed.ouroAccountId` — so a settlement that moved
 * the master left "Initial Seed" pinned, gold and badged while the row reading
 * "Codex Ouronet Master" sat below it under "Other standard accounts". Both
 * the tab (pinning) and every `AccountRow` (gold, badge, designation) resolve
 * through this one hook now, so they cannot drift apart again.
 *
 * ## The seal gate
 *
 * prime-two-name-model/design.md: *"the designation follows the SEAL, not the
 * finalize"*. `codexMasterSeed` is written by the wizard's finalize, is
 * non-fatal on failure and is re-writable by a later finalize while unsealed,
 * whereas `migrationProgress.appliedAt` is monotone and permanent. So until
 * the seal this answers `accounts[0]` — today's purely positional rule, byte
 * for byte — which is what keeps every never-migrated codex, and every
 * finalized-but-unapplied one, reading exactly as it always has.
 *
 * `migrationProgress` is not part of `useCodex()`'s view (`codex-ui`'s
 * `CodexView` exposes `codexMasterSeed` but not the progress, and that package
 * is outside this change's scope), so it is read through the NON-throwing
 * store handle — the same `useCodexStoreOptional()((s) => s.migrationProgress)`
 * form `PendingKeyChangesSection` already uses, for the same reason: a surface
 * mounted without a `<CodexProvider>` ancestor must degrade, never throw.
 */
function useMasterOuronetIdentity<T extends { id: string; isPrime?: boolean }>(
  accounts: readonly T[],
): {
  /** The master row itself — `undefined` only when there are no accounts. */
  masterAccount: T | undefined;
  /** The master row, for the former-holder predicate. */
  codexMasterSeed: CodexMasterSeed | undefined;
  /** The seal, i.e. that predicate's required third argument. */
  migrationProgress: MigrationProgress | undefined;
  /** Whether Apply has happened. False ⇒ the positional rule, unchanged. */
  sealed: boolean;
} {
  const { codexMasterSeed } = useCodex();
  const codexStore = useCodexStoreOptional();
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const migrationProgress = codexStore
    ? codexStore((st: CodexStoreState) => st.migrationProgress)
    : undefined;
  const sealed = isMigrationSealed(migrationProgress);
  return {
    masterAccount: sealed
      ? resolveMasterOuronetAccount(accounts, codexMasterSeed?.ouroAccountId)
      : // Still "today's purely positional rule", with the ONE exclusion
        // hazard H2 adds (`docs/work/observational-ouronet-accounts/
        // design.md`): an OBSERVATIONAL account — added by address, possibly
        // keyless — must not be pinned, gold and badged as the master of an
        // unsealed codex merely for having been added first. `ignorePrimeFlag`
        // is what keeps the rest positional, so the stray-`isPrime` case this
        // branch was written for still resolves exactly as before, and an
        // all-observational codex still resolves its first row.
        resolveMasterOuronetAccount(accounts, null, { ignorePrimeFlag: true }),
    codexMasterSeed,
    migrationProgress,
    sealed,
  };
}

/** The name `kickstartCodex` still STORES on the master Ouronet account
 *  (`state/store.ts:1209`) — the legacy literal the master-name module exists
 *  to stop DISPLAYING. Never written here; only recognised. */
const LEGACY_STORED_MASTER_NAME = "CodexPrime";

/**
 * The second line of a two-name row: the account's OWN stored name, beneath
 * the golden designation it reads under (prime-two-name-model/design.md — "a
 * prime seed or account has 2 names: its golden prime name, and its normal
 * name"). The designation is derived and the stored name is never overwritten,
 * so both can be shown without either mangling the other.
 *
 * `undefined` — no second line at all — in the three cases where there is
 * nothing honest to show:
 *   1. the row wears no designation, so its title already IS its own name;
 *   2. the stored name is {@link LEGACY_STORED_MASTER_NAME}: every codex old
 *      and new stores it on the master, and an unconditional line would leak
 *      that retired literal back onto screen;
 *   3. self-reference — the stored name already equals the designation, which
 *      is exactly the name-mangling this model exists to stop. Echoing it
 *      would make a codex that suffered that write look correct.
 */
function accountOwnNameLine(
  storedName: string | undefined,
  designation: string | undefined,
): string | undefined {
  if (!designation || !storedName) return undefined;
  if (storedName === LEGACY_STORED_MASTER_NAME) return undefined;
  if (storedName === designation) return undefined;
  return storedName;
}

function AccountRow({
  account, index, seeds, pureKeypairs, accounts, stoaChainAccounts, forceExpanded, paymentBalance, paymentKeyFunded, primeName,
  apiKeyRow, apiKeyLoaded, expandable = true, compact = false, fullScreenPortalTarget,
}: {
  account: IOuroAccount;
  index: number;
  seeds: IStoaChainSeed[];
  pureKeypairs: IPureKeypair[];
  accounts: IOuroAccount[];
  stoaChainAccounts: IStoaChainWallet[];
  forceExpanded: boolean;
  paymentBalance: string | number | null;
  /** Chain `payment-key-existance`: whether the payment-key address has ever
   *  held STOA (funded) vs never (virgin). `null` until the chain read resolves.
   *  Drives only the "virgin" marker — never whether the payment key shows. */
  paymentKeyFunded: boolean | null;
  /** When set, this account is a prime CodexID half — shown with this name
   *  (StandardCodexID/SmartCodexID + original), locked + non-deletable. */
  primeName?: string;
  /** The Pythia registration row for this Apollo, from the tab-level batch read
   *  (`P-UI-ONE.URC_01|ApiKeys` — DPL-UR chain-symbol audit, 2026-09-25:
   *  switched from the archived `DPL-UR.URC_0031`; see `deployApiKey.ts`'s
   *  doc comment on `getApiKeySelectorData`). `null` = observational;
   *  undefined until loaded. */
  apiKeyRow?: ApiKeyRow | null;
  apiKeyLoaded?: boolean;
  /**
   * Whether tapping the row header toggles its expand at all (docs/work/
   * codex-ui-mobile/design.md §8, the "Zone 3" round). Default true. On
   * mobile this now drives the FULL-SCREEN popup below (see
   * `fullScreenPortalTarget`), not an inline block — the owner's follow-up
   * correction ("we remove the expansion but we forgot to readd it...
   * normally the content... should be a display fullscreen of its expansion
   * box") restored it after an earlier round had disabled it outright
   * (`expandable={false}`) to avoid shipping the OLD Zone-3-breaking inline
   * expand while the real full-screen version wasn't built yet. Desktop is
   * unaffected either way (still the original inline block).
   */
  expandable?: boolean;
  /**
   * Icon-only badges instead of text pills for Prime/Standard-Smart/
   * Selected/Active (docs/work/codex-ui-mobile/design.md §8, the "Zone 3"
   * feedback round): "instead of the active green text, we should show an
   * icon, and use icons instead of text, for Prime Standard Selected and
   * active — you already used icon for standard and smart in the upper bar
   * button, use that." Standard/Smart reuse the EXACT SAME `User`/
   * `Sparkles` icons the mobile filter row uses. Default false (desktop,
   * unchanged) — StoicTag/APOLLO badges are UNCHANGED either way (not named
   * in the directive).
   */
  compact?: boolean;
  /**
   * MOBILE ONLY — a DOM node spanning the host's WHOLE mobile body, via
   * `createPortal`; threaded straight through from `OuronetAccountsTabProps`
   * (see its own doc comment, which already documents this contract for the
   * mobile Spawn modal) to this row's own full-screen expand popup. Omitted
   * (the default) falls back to a `CodexModalShell` bounded to this
   * component's own Zone-3 frame, same as every other `CodexModalShell`
   * caller in this codebase without a portal target.
   */
  fullScreenPortalTarget?: Element | null;
}) {
  const { updateAccount, deleteAccount } = useOuroAccounts();
  const isMobile = useIsMobile();
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = forceExpanded || localExpanded;
  // A single ZBOM host serves all seven codex operations for this row; the open
  // operation is identified by its stable id (null ⇒ closed).
  const [activeOpId, setActiveOpId] = useState<string | null>(null);
  const [viewSeedOpen, setViewSeedOpen] = useState(false);

  const isFirst = index === 0;
  const isCodexIdPrime = !!primeName;
  // The ONE master identity, seal-gated — see `useMasterOuronetIdentity`. The
  // gold, the badge and the designation below all read it, and so does the
  // tab's pinned prime zone, so the four can no longer name different rows.
  const { masterAccount, codexMasterSeed, migrationProgress, sealed } =
    useMasterOuronetIdentity(accounts);
  // `accounts` is the tab's `hydratedAccounts` — the SAME array this row's own
  // `index` indexes — so on an unsealed codex (where the hook answers
  // `accounts[0]`) this is exactly `index === 0`. Compared by id rather than by
  // identity so a re-hydrated copy still matches; a row with no id at all (the
  // `key` fallbacks in this file admit that possibility) falls back to the
  // positional answer rather than silently matching another row's empty id.
  const isMaster =
    masterAccount !== undefined && (account.id ? masterAccount.id === account.id : isFirst);
  // The codex's LEGACY CodexPrime — the account that held the role before this
  // codex ever settled a master, read off the master row's WRITE-ONCE
  // `legacyPrimeOuroAccountId`. Deliberately not `isFormerMasterAccount`: that
  // sibling reads the append-only `formerOuroAccountIds`, which accumulates
  // every re-run's CANDIDATE — accounts that were proposed and never displaced
  // anything (locked-entities-and-former-prime/design.md §A2). The predicate's
  // third argument is the SEAL and it fails closed, so an unsealed codex never
  // shows the designation even once a finalize has recorded the field.
  const isLegacyPrime =
    !isMaster && isLegacyPrimeAccount(account.id, codexMasterSeed, migrationProgress);

  // Both of the row's names (prime-two-name-model/design.md). The golden
  // DESIGNATION is derived from the role right here and never touches the
  // account's stored `name` — that is the whole fix for "as non-prime accounts
  // become prime, their names mangle". The positional/settled naming RULE
  // itself stays in `masterOuronetAccountName` so these rows, the two ZBOM
  // pickers and the Codex ID card cannot disagree about one account's name;
  // `primeName` (the APOLLO CodexID half) still wins outright, as before.
  const ownStoredName = masterOuronetAccountName(index, account.name, primeName, {
    accountId: account.id,
    // The RESOLVED master's id, never the raw `ouroAccountId`: a dangling id
    // resolves to a fallback row, and feeding the raw one here would hand the
    // master NAME to an account that is not in the list while the gold went to
    // that fallback — the very disagreement being fixed. Null until the seal.
    settledMasterAccountId: sealed ? (masterAccount?.id ?? null) : null,
  });
  // Derived, and mutually exclusive with the title being the account's own
  // name — which is what lets a reader (and the specs) tell the two apart.
  const designation: string | undefined = isCodexIdPrime
    ? primeName
    : isMaster
      ? OURONET_CODEX_MASTER
      : isLegacyPrime
        ? FORMER_CODEX_PRIME
        : undefined;
  const displayName = designation ?? ownStoredName;
  // An APOLLO half gets no second line: its `primeName` already carries the
  // original inline ("StandardCodexID (Name)").
  const ownName = isCodexIdPrime ? undefined : accountOwnNameLine(account.name, designation);

  // `locked` used to govern three unrelated things at once — the 🔒 Prime
  // badge, the rename affordance and delete-protection — which is why the
  // master could not be renamed. Split, deliberately:
  //   * the badge marks the master IDENTITY (or a CodexID half), nothing else;
  //   * rename is now OFFERED on the master — the owner: "a prime account can
  //     still get its normal name, like the other accounts and seeds, which
  //     wouldn't have been possible before". Safe only because the designation
  //     is DERIVED: a typed name lands on the stored `name` (the second line)
  //     and can neither collide with nor overwrite the golden one. A CodexID
  //     half stays un-renameable — its title is built from the other half's;
  //   * delete-protection is only ever WIDENED, never moved. The stored
  //     `isPrime` flag that makes `deleteOuroAccount` throw
  //     `CodexPrimeProtectedError` (`state/store.ts:2498`) does NOT move on a
  //     settlement, so the row set this UI refuses to delete is the UNION of
  //     today's (index 0, CodexID halves) and the settled master. The naive
  //     loosening — `isMaster || isCodexIdPrime` — would have made the
  //     DISPLACED index-0 account deletable, which is funds-adjacent and was
  //     never asked for.
  const primeBadged = isMaster || isCodexIdPrime;
  const renameLocked = isCodexIdPrime;
  // Would `deleteOuroAccount` refuse this row? ONE predicate answers it
  // (codex-core's `ouronetAccountLock`), the medallion below renders its
  // reason and the delete site withholds its control from the same value, so
  // the badge and the store's throw cannot drift apart
  // (locked-entities-and-former-prime/design.md §B4).
  //
  // It reads two facts `deleteProtected` never consulted, which is how bugs 3
  // and 4 close: `hasEncryptedArweaveUpload` (store.ts:2508 throws on it,
  // because deleting would orphan permanent on-chain ciphertext) and the
  // account's OWN `isPrime` — which finalize moves immediately, while
  // `useMasterOuronetIdentity` keeps answering `accounts[0]` until the seal,
  // leaving a promoted non-index-0 account showing an enabled delete.
  //
  // `masterAccountId` is passed only once SEALED: before that the hook's
  // answer is positional and `isFirst` already covers it, and feeding an
  // unsealed guess here would move a protection on a finalize that was never
  // applied.
  const entityLock = ouronetAccountLock(account, {
    masterAccountId: sealed ? masterAccount?.id : undefined,
    isCodexIdHalf: isCodexIdPrime,
  });
  // The union, never a swap: `isFirst` stays in it because the naive
  // replacement would make the DISPLACED index-0 account deletable, which is
  // funds-adjacent and was never asked for.
  const deleteProtected = isFirst || isMaster || isCodexIdPrime || entityLock !== null;

  // Pre-ZBOM tooltip canon rule 7 ("fill every parameter you can, and prove
  // it") — ONE fill map (preZbomFillMap.ts), not hand-rolled per button.
  // `accountFillValues` covers every confirmed "this account" alias
  // (`executor`/`account`/`owner-account`/`apollo-account`); `patronFillValue`
  // mirrors the SAME resident-vs-prime resolution every ZBOM modal's own
  // `usePatronSelectionDefaults` + `useMasterPatronAccount` seed uses at
  // mount, so the hover tooltip shows the SAME patron the modal is about to
  // open with, not a guess.
  //
  // The prime half of that pair is the MASTER BY IDENTITY, through the same
  // hook the nine modals call — it was `accounts[0]`, which on a SETTLED codex
  // is the DISPLACED LEGACY PRIME, so this preview named an account that would
  // neither pay the IGNIS nor sign. The promise above ("the SAME patron the
  // modal is about to open with") is what made that a trust defect rather than
  // cosmetics: the pre-ZBOM tooltip exists to show the real transaction BEFORE
  // the press.
  //
  // Deliberately NOT seal-gated, unlike `useMasterOuronetIdentity` above
  // (which gates the golden display NAME on the seal): the patron is money,
  // `useMasterPatronAccount` is ungated, and this fill must match the modal —
  // a gate here would re-introduce the disagreement in the window between
  // finalize and Apply.
  const { initialPatronMode } = usePatronSelectionDefaults();
  const patronAccount = useMasterPatronAccount(accounts);
  const accountFillValues = ouronetAccountFillValues(account.address);
  const patronFillValue = resolvePatronFillValue(initialPatronMode, account.address, patronAccount?.address);
  const withPatron = patronFillValue ? { ...accountFillValues, patron: patronFillValue } : accountFillValues;
  const [renaming, setRenaming] = useState(false);
  // The draft is seeded from — and committed to — the account's OWN stored
  // name, never `displayName`: a draft prefilled with the golden designation
  // would write the role name onto disk the moment the user pressed Enter,
  // which is precisely the data loss the two-name model exists to stop.
  const [draftName, setDraftName] = useState(account.name ?? "");
  const commitRename = () => {
    const next = draftName.trim();
    if (next && next !== account.name) void updateAccount({ ...account, name: next });
    setRenaming(false);
  };
  const stoicTag = account.stoicTag;
  /**
   * WHO CONTROLS THIS ACCOUNT — read from the guard already hydrated above, not from a new
   * chain field.
   *
   * There is no `master-custody` column on `URC_0027`'s row and there does not need to be: the
   * account's own guard is already read back and resolved (`guard:` a hundred lines up), and
   * custody is a PROPERTY of that guard rather than a separate fact about the account. Deriving
   * it keeps the tag honest the instant a rotation lands, where a server-side flag would be one
   * more thing that can disagree with the chain.
   *
   * `readCustody` is given no ref resolver here deliberately: a keyset-REF guard therefore reads
   * `"unknown"` rather than being assumed clean, and the tag says so in those words. Resolving
   * it needs a chain read per account, which belongs in the expanded view, not in a list row.
   */
  const custody = readCustody(account.guard);
  /**
   * THE EXPANDED VIEW'S OWN READING — resolver-backed, unlike `custody` above, and the one the
   * Guard-section button actually acts on (the row badge above only ever reads `custody`).
   *
   * CAN THE CHANGE EVEN BE EXPRESSED? Computed here, not on click, so the SCREEN can be honest
   * instead of a dialog saying no. `needs-composite` is the threshold and keyset-ref case the
   * owner asked about: appending a key to a `4-of-7` makes it satisfiable by NOBODY (the
   * predicate body asserts `(= total 7)`), and rewriting the predicate to `keys-any` instead
   * would demolish a four-signature threshold down to one. Both are one-way and neither is
   * chosen on the user's behalf, so where the button would be, the reason goes instead.
   *
   * ────────────────────────────────────────────────────────────────────────────────────────
   * This closes the gap the comment above `custody` names: "[resolving a ref] needs a chain
   * read per account, which belongs in the expanded view, not in a list row." `resolvedKeysets`
   * only ever gets populated by the effect below, which is itself gated on `expanded` — so a
   * collapsed row's `resolveCustodyRef` always answers `null` for every name, which is exactly
   * the same answer `custody`'s own (resolver-less) call gets. The two readings therefore agree
   * everywhere EXCEPT on an expanded row whose guard contains a keyset-ref that has since
   * resolved, which is the one case this exists to fix — e.g. the owner's own screenshot
   * account, `CustodiansVault`, guarded by `keyset-ref (ouronet-ns.dh_sc_custodians-keyset)`.
   */
  const [resolvedKeysets, setResolvedKeysets] =
    useState<Record<string, { keys: readonly string[]; pred: string }>>({});
  useEffect(() => {
    if (!expanded) return;
    // Scans all THREE guard-bearing fields this tab displays via GuardTree — the main account
    // Guard (custody detection's own concern), the Payment-Key Guard, and the Governor — so a
    // keyset-ref on any of them expands into real keys once resolved, not just the account Guard.
    const names = [
      ...collectKeysetRefNames(account.guard),
      ...collectKeysetRefNames(account.paymentKeyGuard),
      ...collectKeysetRefNames(account.governor),
    ].filter((n, i, arr) => arr.indexOf(n) === i && !(n in resolvedKeysets));
    if (names.length === 0) return;
    let cancelled = false;
    void Promise.all(
      names.map(async (name) => {
        try {
          const described = await describeKeyset(name);
          return [name, { keys: described.keys, pred: described.pred }] as const;
        } catch {
          // A FAILED READ CONTRIBUTES NOTHING — never cached as an empty key list. The name
          // stays absent from `resolvedKeysets`, so `resolveCustodyRef` keeps answering `null`
          // for it and the guard stays "unknown", never degrading to "none" or "held".
          return [name, null] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setResolvedKeysets((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [name, value] of entries) {
          if (value !== null) { next[name] = value; changed = true; }
        }
        return changed ? next : prev;
      });
    });
    return () => { cancelled = true; };
    // `resolvedKeysets` is read (for the filter) but deliberately not a dependency: including it
    // would re-run this effect on every resolution, which the `names.length === 0` guard above
    // already makes a harmless no-op, but omitting it is clearer about what actually retriggers
    // the read — expansion, or the guard itself changing after a rotation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, account.guard, account.paymentKeyGuard, account.governor]);
  const resolveCustodyRef = (name: string) => resolvedKeysets[name] ?? null;
  const expandedCustody = readCustody(account.guard, resolveCustodyRef);
  const expandedCustodyPlan = expandedCustody.state === "unknown"
    ? null
    : planCustodyChange(account.guard, expandedCustody.state === "held" ? "remove" : "add", resolveCustodyRef);
  const isStandard = !account.isSmart;
  const originCurve = detectOriginCurve(account);
  const isApollo = originCurve === "apollo";
  const apolloAccent = account.isSmart ? APOLLO_SMART_COLOR : APOLLO_COLOR;
  const guardKeyCount = account.guard?.keys?.length ?? 0;
  const isActivated = account.isActive === true;

  // What this codex can actually sign for this account — ONE answer, from the
  // package's own capability primitive (design D3), never a second rebuild of
  // the pub set here. `limitation` is `null` for every seed-derived row (which
  // gets no provenance commentary at all) and otherwise ONE of several
  // sentences — four states plus a distinct one naming an unresolved keyset
  // reference. It is RENDERED, never switched on: a three-way assumption in
  // this file would tell a user the wrong thing about what they can sign.
  const control = useMemo(
    () => describeAccountControl(account, { kadenaSeeds: seeds, pureKeypairs }),
    [account, seeds, pureKeypairs],
  );
  const isObservational = control.observational;

  // Global "selected Ouronet account" — the active DALOS account the Codex's
  // operations (e.g. the Pythia deploy's owner-account) read. Only ACTIVATED,
  // non-Apollo Ouronet accounts are selectable (an Apollo key can't be an owner
  // and can't transact). The Atom icon is the toggle; the chevron still expands.
  const { activeOuroAccountId, setActiveOuroAccount } = useActiveWallet();
  // Any non-Apollo Ouronet account can be selected as the operations owner (an
  // Apollo key can't own itself). We don't gate on the local `isActive` flag —
  // on-chain guard resolution decides usability at operation time.
  const canSelect = !isApollo;
  const isSelected = canSelect && activeOuroAccountId === account.id;

  // Pythia registration — derived from the tab-level batch read (URC_0031),
  // delivered via props. No per-row chain read.
  const isRegistered = isApollo && isApiKeyRegistered(apiKeyRow);
  // For the Public-Key "matches chain" tag: activated Ouronet accounts carry
  // `chainPublicKey`; a registered Apollo's chain key is the row's `public`.
  const effectiveChainPub = account.chainPublicKey ?? (isRegistered ? apiKeyRow?.public : undefined);

  const paymentSource = account.stoaChainLedger
    ? identifyKeySource(account.stoaChainLedger, seeds, pureKeypairs)
    : { label: "", color: "#888" };

  // The gold follows the MASTER identity, not the position — so there is
  // exactly one gold row and it is the same row the designation names. The
  // displaced legacy prime reads in the muted silver `ArweaveSeedsArea`'s own
  // former-master designation already uses: deliberately neither the gold nor
  // an ordinary row's `#d2d3d4`/`#c0392b`.
  const rowBorderColor = isApollo ? apolloAccent + "55" : isMaster ? "#ceac5f40" : isActivated ? "#262626" : "#8b1a1a50";
  const rowBgColor = isApollo ? apolloAccent + "08" : isMaster ? "#ceac5f08" : isActivated ? "#18181B" : "#8b1a1a08";
  const nameColor = isApollo ? apolloAccent : isMaster ? "#ceac5f" : isLegacyPrime ? "#9a9a9a" : isActivated ? "#d2d3d4" : "#c0392b";

  return (
    <div
      data-account-id={account.id}
      style={{
        border: `${guardKeyCount > 1 ? 2 : 1}px solid ${rowBorderColor}`,
        borderRadius: 12, overflow: "hidden", backgroundColor: rowBgColor, transition: "all 0.2s",
      }}
    >
      {/* Header — the row toggles expand/collapse; the Atom icon is a separate
          account-selector button (activated non-Apollo Ouronet accounts only). */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => { if (expandable) setLocalExpanded(!localExpanded); }}
        onKeyDown={(e) => { if (!expandable) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setLocalExpanded(!localExpanded); } }}
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "12px 16px",
          textAlign: "left", background: "transparent", border: "none",
          cursor: expandable ? "pointer" : "default",
        }}
      >
        {expandable && (expanded
          ? <ChevronDown style={{ width: 16, height: 16, flexShrink: 0, color: "#ceac5f" }} />
          : <ChevronRight style={{ width: 16, height: 16, flexShrink: 0, color: "#555" }} />)}
        {canSelect ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setActiveOuroAccount(isSelected ? null : account.id); }}
            title={isSelected ? "Selected Ouronet account — click to deselect" : "Select this Ouronet account (makes it the active owner for operations)"}
            aria-pressed={isSelected}
            style={{
              width: 32, height: 32, borderRadius: 9999, display: "flex", alignItems: "center", justifyContent: "center",
              flexShrink: 0, cursor: "pointer", padding: 0,
              backgroundColor: isSelected ? "#ceac5f22" : "#262626",
              border: isSelected ? "2px solid #ceac5f" : "2px solid transparent",
              boxShadow: isSelected ? "0 0 10px #ceac5f66" : "none",
              transition: "all 0.15s",
            }}
          >
            <Atom style={{ width: 20, height: 20, color: "#ceac5f" }} />
          </button>
        ) : (
          <div style={{ width: 32, height: 32, borderRadius: 9999, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, backgroundColor: "#262626" }}>
            <Atom style={{ width: 20, height: 20, color: isApollo ? apolloAccent : "#555" }} />
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {/* The title is EITHER the derived golden designation or the
                account's own name — never both, which is why the two testids
                are mutually exclusive: a reader can tell which of its two
                names a row is titled by without parsing its colour. */}
            <span
              data-testid={designation ? `account-designation-${account.id}` : `account-name-${account.id}`}
              style={{ fontWeight: 600, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: nameColor }}
            >
              {displayName}
            </span>
            {primeBadged && (compact ? (
              <IconBadge
                icon={<Lock size={11} />}
                bg={`${isCodexIdPrime ? apolloAccent : "#ceac5f"}20`}
                color={isCodexIdPrime ? apolloAccent : "#ceac5f"}
                label="Prime"
              />
            ) : (
              <span style={pillStyle(
                `${isCodexIdPrime ? apolloAccent : "#ceac5f"}20`,
                isCodexIdPrime ? apolloAccent : "#ceac5f",
              )}>🔒 Prime</span>
            ))}
            {/* The Locked medallion sits immediately after the 🔒 Prime badge
                and before every other pill: the two are the row's IDENTITY
                signals (who this account is, and whether the store will let it
                go), while StoicTag/Standard/APOLLO describe its chain shape.
                Both branches of the `compact` fork render it — this file has
                ONE `AccountRow`, so "desktop and mobile" here means both
                sides of each ternary, not two trees. The compact form is the
                SAME 20x20 geometry as `IconBadge`, and the badge container is
                a no-wrap flex, so an extra badge costs the row width and never
                height — which is what keeps the mobile deck's MEASURED chunk
                sizes where they are. */}
            {entityLock && (
              <LockedMedallion
                reason={entityLock.label}
                compact={compact}
                testId={`account-locked-${account.id}`}
              />
            )}
            {/* ADDED BY ADDRESS (design D6c) — the provenance signal, placed
                here on purpose: AFTER the two identity signals above (the 🔒
                Prime badge and the Locked medallion: who this row is and
                whether the store will let it go) and BEFORE every pill that
                describes the account's CHAIN SHAPE (StoicTag, Standard/Smart,
                APOLLO), because where a row came from is a fact about the row,
                not about the chain. Both sides of the `compact` fork render it
                — the mobile `IconBadge` is the half an earlier icon-badge pass
                overlooked for the APOLLO pill, and a user found it — at the
                SAME 20x20 geometry as every other icon badge, inside the same
                no-wrap flex, so this extra badge costs the row WIDTH and never
                HEIGHT. That is what keeps the mobile deck's MEASURED chunk
                sizes where they are. The badge's hover text carries the
                capability sentence, so the collapsed row answers "and what can
                I do with it" without being expanded. */}
            {isObservational && (compact ? (
              <IconBadge
                icon={<Eye size={11} />}
                bg={OBSERVATIONAL_COLOR + "20"}
                color={OBSERVATIONAL_COLOR}
                label={OBSERVATIONAL_BADGE_TEXT}
                testId={`account-observational-${account.id}`}
              />
            ) : (
              <span
                data-testid={`account-observational-${account.id}`}
                style={pillStyle(OBSERVATIONAL_COLOR + "20", OBSERVATIONAL_COLOR, OBSERVATIONAL_COLOR + "40")}
                title={control.limitation ?? OBSERVATIONAL_BADGE_TEXT}
              >
                {OBSERVATIONAL_BADGE_TEXT}
              </span>
            ))}
            {stoicTag && <StoicTagPillar tag={stoicTag} />}
            {/* CUSTODY — a CHAIN-SHAPE fact, so it sits with StoicTag / Standard-Smart / APOLLO
                rather than with the identity badges above. Only two of the four states earn a
                badge: `held` is the thing a user must be able to see at a glance, and
                `openToAnyone` is strictly more urgent than any of it. `co-signer` and `none` are
                reported in the expanded Guard section instead — a badge on every row for "normal"
                is a badge nobody reads, and `unknown` on a list row would fire on every
                keyset-ref account purely because a list does not resolve refs. */}
            {custody.openToAnyone ? (
              compact ? (
                <IconBadge icon={<ShieldAlert size={11} />} bg="#ef444420" color="#ef4444"
                  label={OPEN_TO_ANYONE_WARNING} testId="open-to-anyone-badge" />
              ) : (
                <span data-testid="open-to-anyone-badge" title={OPEN_TO_ANYONE_WARNING}
                  style={pillStyle("#ef444420", "#ef4444", "#ef4444")}>
                  ⚠ open to anyone
                </span>
              )
            ) : custody.state === "held" ? (
              compact ? (
                <IconBadge icon={<ShieldAlert size={11} />} bg={CUSTODY_TAG_COLOR + "20"}
                  color={CUSTODY_TAG_COLOR} label={CUSTODY_STATE_COPY.held}
                  testId="custody-badge" />
              ) : (
                <span data-testid="custody-badge" title={CUSTODY_STATE_COPY.held}
                  style={pillStyle(CUSTODY_TAG_COLOR + "20", CUSTODY_TAG_COLOR)}>
                  {CUSTODY_TAG_LABEL}
                </span>
              )
            ) : null}
            {compact ? (
              <IconBadge
                icon={isStandard ? <User size={11} /> : <Sparkles size={11} />}
                bg={isApollo ? apolloAccent + "20" : isStandard ? "#ceac5f20" : "#8b5cf620"}
                color={isApollo ? apolloAccent : isStandard ? "#ceac5f" : "#a78bfa"}
                label={isStandard ? "Standard" : "Smart"}
              />
            ) : (
              <span style={pillStyle(
                isApollo ? apolloAccent + "20" : isStandard ? "#ceac5f20" : "#8b5cf620",
                isApollo ? apolloAccent : isStandard ? "#ceac5f" : "#a78bfa",
              )}>
                {isStandard ? "Standard" : "Smart"}
              </span>
            )}
            {isApollo && (compact ? (
              // Icon badge, not the full "APOLLO · observational/registered"
              // text pill — the follow-up feedback round: this pill was the
              // ONE badge the earlier icon-badge pass overlooked (only
              // Prime/Standard-Smart/Selected/Active were converted), and
              // its wide text was wide/wrapping enough on longer names to
              // make THIS row taller than its neighbours, throwing off
              // cross-chunk row alignment ("entries from different swipes
              // are not on the same level"). `KeyRound` — the SAME icon the
              // mobile filter row's "Single API" tab already uses (APOLLO
              // accounts ARE the API-key halves that tab lists).
              <IconBadge
                icon={<KeyRound size={11} />}
                bg={apolloAccent + "20"}
                color={apolloAccent}
                label={isRegistered ? "APOLLO — registered" : (apiKeyLoaded ? "APOLLO — observational" : "APOLLO")}
              />
            ) : (
              <span style={pillStyle(apolloAccent + "15", apolloAccent, apolloAccent + "40")} title={isRegistered ? "APOLLO (₱./Π.) — deployed on-chain as a Pythia API key." : "APOLLO (₱./Π.) — a Pythia API-key account. Observational until you deploy it as a Pythia key."}>
                APOLLO · {isRegistered ? "registered" : (apiKeyLoaded ? "observational" : "…")}
              </span>
            ))}
          </div>
          {/* The account's OWN name, beneath the golden designation it reads
              under — the second of its two names, shown rather than displaced:
              the designation is derived, so this one is never overwritten. */}
          {ownName && (
            <div
              data-testid={`account-own-name-${account.id}`}
              style={{ marginTop: 2, fontSize: 11, color: "#888", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              title={`This account's own name — its designation is "${designation ?? ""}"`}
            >
              {ownName}
            </div>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          {isSelected && (compact ? (
            <IconBadge icon={<Star size={11} />} bg="#ceac5f20" color="#ceac5f" label="Selected — the active Ouronet account used as the owner for operations." />
          ) : (
            <span style={pillStyle("#ceac5f20", "#ceac5f", "#ceac5f60")} title="This is the active Ouronet account used as the owner for operations.">
              ★ Selected
            </span>
          ))}
          {compact ? (
            <IconBadge
              icon={(isApollo ? isRegistered : isActivated) ? <Check size={11} /> : <X size={11} />}
              bg={isApollo ? (isRegistered ? "#22c55e20" : apolloAccent + "20") : isActivated ? "#22c55e20" : "#8b1a1a20"}
              color={isApollo ? (isRegistered ? "#4ade80" : apolloAccent) : isActivated ? "#4ade80" : "#c0392b"}
              label={isApollo ? (isRegistered ? "Registered" : "Observational") : isActivated ? "Active" : "Inactive"}
            />
          ) : (
            <span style={pillStyle(
              isApollo ? (isRegistered ? "#22c55e20" : apolloAccent + "20") : isActivated ? "#22c55e20" : "#8b1a1a20",
              isApollo ? (isRegistered ? "#4ade80" : apolloAccent) : isActivated ? "#4ade80" : "#c0392b",
            )}>
              {isApollo ? (isRegistered ? "Registered" : "Observational") : isActivated ? "Active" : "Inactive"}
            </span>
          )}
        </div>
      </div>

      {/* Expanded content — owner correction: "ive added an ouronet smart
          account, but it seems im missing the expand button for ouronet
          accounts. we remove the expansion but we forgot to readd it.
          Normally the content of the Ouronet Account, when clicked on the
          entry, should be a display fullscreen of its expansion box." An
          earlier round disabled mobile's inline expand outright
          (`expandable={false}` at both mobile `AccountRow` call sites) to
          avoid shipping the old Zone-3-bounded behavior before the real
          full-screen version existed — that also silently dropped the
          chevron affordance itself (gated on the same `expandable` prop),
          which is the "missing expand button" being reported here. Fix
          mirrors `SeedRow`'s (round 21) and `PureKeyRow`'s (round 27) own
          "expandedContent extracted once, wrapper differs by platform"
          pattern exactly: identical content either way, MOBILE portals it
          into a full-screen `CodexModalShell` (via `fullScreenPortalTarget`)
          instead of growing the row inline, desktop keeps the original
          inline block byte-identical. */}
      {expanded && (() => {
        const expandedContent = (
          <>
          {/* The capability sentence — `describeAccountControl`'s own
              `limitation`, rendered VERBATIM and only when it has one (i.e.
              never on a seed-derived row). It tells a user who can stake but
              not spend — or who holds the payment key but not the guard, or
              whose guard is still an unresolved keyset reference — WHICH of
              those states they are in, instead of leaving them to infer it
              from which buttons happen to be enabled. Inside the EXPANDED
              block, not the header: a sentence on the collapsed row would cost
              row HEIGHT, which the mobile deck measures. The badge's hover
              text carries the same string for the collapsed case. */}
          {control.limitation && (
            <div
              data-testid={`account-limitation-${account.id}`}
              style={{ marginTop: 8, padding: "6px 8px", borderRadius: 6, fontSize: 11, lineHeight: 1.5, backgroundColor: OBSERVATIONAL_COLOR + "10", border: `1px solid ${OBSERVATIONAL_COLOR}30`, color: "#9ca3af" }}
            >
              {control.limitation}
            </div>
          )}

          {/* Ouronet Address */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, minWidth: 0, overflow: "hidden", backgroundColor: "#080808", border: "1px dashed #2a2a2a", borderRadius: 6, padding: "5px 6px 5px 8px" }}>
            <span style={{ ...sectionLabel, letterSpacing: "0.08em" }}>{isApollo ? "Apollo Account" : "Ouronet Account"}</span>
            <Lock style={{ width: 12, height: 12, flexShrink: 0, color: "#444" }} />
            <OuronetAddressHighlight address={account.address} />
            <IconCopyBtn text={account.address} size={24} />
          </div>

          {/* Payment Key + guard */}
          {isActivated && account.stoaChainLedger && (
            <div style={sectionBox}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={sectionLabel}>Payment Key</span>
                {paymentBalance !== null && <span style={{ fontSize: 10, fontFamily: MONO, color: "#ceac5f" }}>{paymentBalance} STOA</span>}
                {/* Virgin = the payment-key address has never held STOA (no coin-table
                    row). The key still exists (assigned at activation); this only
                    explains the absent balance + guard. */}
                {paymentKeyFunded === false && (
                  <span style={pillStyle("#3f3f46", "#a1a1aa")} title="This payment-key address has never held STOA — it has no coin-table row yet (virgin). It still exists and can receive STOA.">
                    virgin · never funded
                  </span>
                )}
                <div style={{ flex: 1 }} />
                <PreZbomHint entrypoint="TS01-C1.DALOS|C_RotateStoa" values={withPatron}>
                  <GoldenBtn icon={<RotateCw style={{ width: 14, height: 14 }} />} label="Rotate Payment Key" onClick={() => setActiveOpId("rotate-payment-key")} />
                </PreZbomHint>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                <code style={{ fontFamily: MONO, fontSize: 14, fontWeight: 700, wordBreak: "break-all", flex: 1, color: addrColor(account.stoaChainLedger) }}>{account.stoaChainLedger}</code>
                {paymentSource.label && <span style={{ fontSize: 10, fontWeight: 600, whiteSpace: "nowrap", flexShrink: 0, color: paymentSource.color }}>{paymentSource.label}</span>}
                <IconCopyBtn text={account.stoaChainLedger} size={28} />
              </div>
              {account.paymentKeyGuard != null && (
                <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid #1f1f23" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <span style={sectionLabel}>Payment-Key Guard</span><div style={{ flex: 1 }} />
                  </div>
                  <GuardTree guard={resolveKeysetRefForDisplay(account.paymentKeyGuard, resolvedKeysets)} identifyKeySource={(k) => identifyKeySource(k, seeds, pureKeypairs)} />
                </div>
              )}
            </div>
          )}

          {/* Account Guard */}
          {isActivated && account.guard && (
            <div style={sectionBox}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span style={sectionLabel}>Guard</span><div style={{ flex: 1 }} />
                <PreZbomHint entrypoint="TS01-C1.DALOS|C_RotateGuard" values={withPatron}>
                  <GoldenBtn icon={<Shield style={{ width: 14, height: 14 }} />} label="Rotate Guard" onClick={() => setActiveOpId("rotate-guard")} />
                </PreZbomHint>
                {/* CUSTODY — "another button in the guard category", per the owner, and the LABEL
                    IS THE STATE: an account that has custody offers Remove, one that does not
                    offers Add. Hidden entirely when the guard could not be read, because neither
                    verb is honest then — `unknown` is not `none`, and offering "Add" on an
                    account that may already have it would be a guess acted on by a user.

                    Both directions go through the SAME entrypoint this sits beside
                    (`C_RotateGuard`), because that is all custody is: a guard rotation. The
                    planner computes the keyset; the rotate papyrus signs it. */}
                {/* RESOLVER-BACKED, unlike the row badge above — see `expandedCustody`'s own
                    doc comment. This is what lets a keyset-ref-guarded account (the owner's own
                    `CustodiansVault` screenshot) show a real Add/Remove button here instead of
                    being permanently "control state unreadable". */}
                <PreZbomHint entrypoint="TS01-C1.DALOS|C_RotateGuard" values={withPatron}>
                  {expandedCustody.state === "unknown" ? (
                    <span data-testid="custody-unreadable" title={CUSTODY_STATE_COPY.unknown}
                      style={{ fontSize: 10, color: "#a1a1aa" }}>
                      control state unreadable
                    </span>
                  ) : expandedCustodyPlan?.kind === "keyset" ? (
                    <GoldenBtn
                      icon={<ShieldAlert style={{ width: 14, height: 14 }} />}
                      label={expandedCustody.state === "held"
                        ? "Remove Ouronet Master Custody" : "Add Ouronet Master Custody"}
                      onClick={() => setActiveOpId(expandedCustody.state === "held"
                        ? "custody-remove" : "custody-add")}
                    />
                  ) : expandedCustodyPlan?.kind === "composite" ? (
                    /* ADD-only — planCustodyChange never returns "composite" for "remove" (see
                       masterCustody.ts). The 2026-12-19 u:-admission ruling unblocked exactly
                       this: a keyset-ref or threshold account can now gain custody via
                       `U|G.UEV_GuardOfAny`, preserving its own guard untouched as one branch. */
                    <GoldenBtn
                      icon={<ShieldAlert style={{ width: 14, height: 14 }} />}
                      label="Add Ouronet Master Custody"
                      onClick={() => setActiveOpId("custody-add")}
                    />
                  ) : expandedCustodyPlan?.kind === "keyset-ref" ? (
                    /* REMOVE-only (restoring a keyset-ref original branch out of a composite
                       grant) — the plan is known and correct, but execution for THIS specific
                       shape (current on-chain guard already a `u:` composite) is not yet wired;
                       see docs/work/ouronet-master-custody/plan.md T6's own scope note. Honest,
                       not a dead button: tells the user exactly what still works. */
                    <span data-testid="custody-blocked" title={expandedCustodyPlan.note}
                      style={{ fontSize: 10, color: "#f59e0b", maxWidth: 260 }}>
                      custody can be removed, but not automatically yet — use Rotate Guard
                    </span>
                  ) : (
                    <span data-testid="custody-blocked"
                      title={expandedCustodyPlan && "reason" in expandedCustodyPlan ? expandedCustodyPlan.reason : ""}
                      style={{ fontSize: 10, color: "#f59e0b", maxWidth: 260 }}>
                      {expandedCustody.state === "held" ? "custody cannot be removed automatically"
                                                         : "custody needs a composite guard here"}
                    </span>
                  )}
                </PreZbomHint>
              </div>
              <GuardTree guard={resolveKeysetRefForDisplay(account.guard, resolvedKeysets)} identifyKeySource={(k) => identifyKeySource(k, seeds, pureKeypairs)} />
            </div>
          )}

          {/* StoicTag */}
          {isActivated && (
            <div style={{ ...sectionBox, border: "1px solid #16a34a30" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span style={sectionLabel}>StoicTag</span><div style={{ flex: 1 }} />
                {stoicTag
                  ? <PreZbomHint entrypoint="TS01-C4.CODEX|C_ReleaseStoicTag" values={{ ...withPatron, "tag-name": stoicTag }}>
                      <GreenBtn icon={<Unlink style={{ width: 14, height: 14 }} />} label="Release StoicTag" onClick={() => setActiveOpId("release-stoic-tag")} />
                    </PreZbomHint>
                  : <PreZbomHint
                      entrypoint="TS01-C4.CODEX|C_RegisterStoicTag"
                      values={{ ...withPatron, "tag-name": "NewTag", "account-address": account.address }}
                    >
                      <GreenBtn icon={<Tag style={{ width: 14, height: 14 }} />} label="Add StoicTag" onClick={() => setActiveOpId("register-stoic-tag")} />
                    </PreZbomHint>}
              </div>
              {stoicTag ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <code style={{ fontSize: 12, fontWeight: 700, wordBreak: "break-all", color: "#4ade80" }}>§{stoicTag}</code>
                  <IconCopyBtn text={stoicTag} size={28} />
                </div>
              ) : (
                <span style={{ fontSize: 11, fontStyle: "italic", color: "#555" }}>
                  {account.isActive ? "— (no StoicTag registered)" : "— (activate to load from chain)"}
                </span>
              )}
            </div>
          )}

          {/* Sovereign (Smart) */}
          {isActivated && account.isSmart && (
            <div style={{ ...sectionBox, border: "1px solid #8b5cf630" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={sectionLabel}>Sovereign</span>
                <span style={pillStyle("#8b5cf620", "#a78bfa")}>Ѻ. standard account</span>
                <div style={{ flex: 1 }} />
                <PreZbomHint entrypoint="TS01-C1.DALOS|C_RotateSovereign" values={withPatron}>
                  <VioletBtn icon={<RotateCw style={{ width: 14, height: 14 }} />} label="Rotate Sovereign" onClick={() => setActiveOpId("rotate-sovereign")} />
                </PreZbomHint>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                {account.sovereign
                  ? (<><OuronetAddressHighlight address={account.sovereign} /><IconCopyBtn text={account.sovereign} size={28} /></>)
                  : <span style={{ fontSize: 11, fontStyle: "italic", color: "#555" }}>{account.isActive ? "— (no sovereign set on chain)" : "— (activate to load from chain)"}</span>}
              </div>
            </div>
          )}

          {/* Governor (Smart) */}
          {isActivated && account.isSmart && (
            <div style={{ ...sectionBox, border: "1px solid #8b5cf630" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span style={sectionLabel}>Governor</span><div style={{ flex: 1 }} />
                <PreZbomHint entrypoint="TS01-C1.DALOS|C_RotateGovernor" values={withPatron}>
                  <VioletBtn icon={<RotateCw style={{ width: 14, height: 14 }} />} label="Rotate Governor" onClick={() => setActiveOpId("rotate-governor")} />
                </PreZbomHint>
              </div>
              {account.governor != null
                ? <GuardTree guard={resolveKeysetRefForDisplay(account.governor, resolvedKeysets)} identifyKeySource={(k) => identifyKeySource(k, seeds, pureKeypairs)} />
                : <span style={{ fontSize: 11, fontStyle: "italic", color: "#555" }}>{account.isActive ? "— (no governor set on chain)" : "— (activate to load from chain)"}</span>}
            </div>
          )}

          {/* Public Key */}
          <div style={sectionBox}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={sectionLabel}>Public Key</span>
              <span style={pillStyle("#8b1a1a15", "#c0392b", "#8b1a1a40")} title="The public key is derived deterministically from the private key — it cannot be changed.">🔒 immutable</span>
              {effectiveChainPub ? (
                account.publicKey === effectiveChainPub
                  ? <span style={pillStyle("#22c55e20", "#4ade80")}>✓ codex matches chain</span>
                  : <span style={pillStyle("#8b1a1a20", "#c0392b")}>⚠ codex ≠ chain (rotated or corrupted)</span>
              ) : (!isActivated && !isRegistered) ? (
                <span style={pillStyle("#26262680", "#888")}>{isApollo ? "codex only (not registered)" : "codex only (not activated)"}</span>
              ) : null}
              <div style={{ flex: 1 }} />
            </div>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 8, marginTop: 4 }}>
              <code style={{ fontFamily: MONO, fontSize: 11, wordBreak: "break-all", flex: 1, color: "#c0c0c0" }}>{account.publicKey}</code>
              <IconCopyBtn text={account.publicKey} size={28} />
            </div>
          </div>

          {/* Pythia API Key — shown when the Apollo has been deployed on-chain. */}
          {isRegistered && apiKeyRow && (
            <div style={{ ...sectionBox, border: `1px solid ${apolloAccent}40` }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={sectionLabel}>Pythia API Key</span>
                <span style={pillStyle("#22c55e20", "#4ade80")}>registered on-chain</span>
                <div style={{ flex: 1 }} />
                <span style={{ fontSize: 10, color: "#666" }}>{account.isSmart ? "Π. smart / consumer half" : "₱. standard / slot half"}</span>
              </div>

              <div style={{ marginBottom: 8 }}>
                <span style={sectionLabel}>Ouronet Account Owner</span>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3, minWidth: 0 }}>
                  <OuronetAddressHighlight address={apiKeyRow["owner-account"]} />
                  <IconCopyBtn text={apiKeyRow["owner-account"]} size={24} />
                </div>
              </div>

              <div style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={sectionLabel}>API Key Counterpart</span>
                  {apiKeyRow.counterpart !== "BAR" && (
                    <span style={pillStyle("#8b1a1a15", "#c0392b", "#8b1a1a40")} title="The counterpart is written once at link time and is immutable.">🔒 immutable</span>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3, minWidth: 0 }}>
                  {apiKeyRow.counterpart === "BAR" ? (
                    <span style={{ fontSize: 11, fontStyle: "italic", color: "#888" }}>— not yet linked (BAR)</span>
                  ) : (
                    <>
                      <code style={{ fontFamily: MONO, fontSize: 11, wordBreak: "break-all", flex: 1, color: "#c0c0c0" }}>{apiKeyRow.counterpart}</code>
                      <IconCopyBtn text={apiKeyRow.counterpart} size={24} />
                    </>
                  )}
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", fontSize: 10, color: "#888" }}>
                <span>Registered: <span style={{ color: "#c0c0c0" }}>{formatPactTime(apiKeyRow["registered-at"])}</span></span>
                <span>Updated: <span style={{ color: "#c0c0c0" }}>{formatPactTime(apiKeyRow["updated-at"])}</span></span>
              </div>
            </div>
          )}

          {/* Actions */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
            <button type="button" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, padding: "6px 10px", borderRadius: 6, backgroundColor: "#0a0a0a", border: "1px solid #262626", color: "#d2d3d4", cursor: "pointer" }} onClick={() => setViewSeedOpen(true)}>
              <Eye style={{ width: 14, height: 14 }} /> View Seed
            </button>
            {!renameLocked && (renaming ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <input
                  autoFocus
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") commitRename(); if (e.key === "Escape") setRenaming(false); }}
                  style={{ height: 28, fontSize: 12, padding: "0 8px", borderRadius: 6, backgroundColor: "#0a0a0a", border: "1px solid #4ade8060", color: "#d2d3d4" }}
                />
                <button type="button" title="Save" onClick={commitRename} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 6, backgroundColor: "#0a2010", color: "#4ade80", border: "2px solid rgba(20,80,40,0.9)", cursor: "pointer" }}><Check size={13} /></button>
                <button type="button" title="Cancel" onClick={() => setRenaming(false)} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 6, backgroundColor: "#141414", color: "#777", border: "2px solid #252525", cursor: "pointer" }}><X size={13} /></button>
              </span>
            ) : (
              <IconRenameBtnRect onClick={() => { setDraftName(account.name ?? ""); setRenaming(true); }} />
            ))}
            {!account.isActive && !isApollo && (
              <PreZbomHint
                entrypoint={account.isSmart ? "TS01-C1.DALOS|C_DeploySmartAccount" : "TS01-C1.DALOS|C_DeployStandardAccount"}
                values={accountFillValues}
              >
                <button type="button" onClick={() => setActiveOpId(account.isSmart ? "activate-smart" : "activate-standard")} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, padding: "6px 10px", borderRadius: 6, backgroundColor: "#ceac5f", color: "#0a0a0a", border: "1px solid transparent", cursor: "pointer" }}>
                  <Zap style={{ width: 14, height: 14 }} /> Activate
                </button>
              </PreZbomHint>
            )}
            {!account.isActive && isApollo && !isCodexIdPrime && !isRegistered && apiKeyLoaded && (
              <PreZbomHint entrypoint={DEPLOY_API_KEY_KEY} values={withPatron}>
                <button type="button" onClick={() => setActiveOpId("activate-apollo-pythia")} title={`Deploy this Apollo public key on-chain as a ${account.isSmart ? "Smart" : "Standard"} Pythia key (charges STOA; pairing is a later Pythia-mediated step).`} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, padding: "6px 10px", borderRadius: 6, backgroundColor: apolloAccent, color: "#0a0a0a", border: "1px solid transparent", cursor: "pointer" }}>
                  <Zap style={{ width: 14, height: 14 }} /> Activate as {account.isSmart ? "Smart" : "Standard"} Pythia Key
                </button>
              </PreZbomHint>
            )}
            <div style={{ flex: 1 }} />
            {/* NO delete control at all on a protected row — not a disabled
                one. Owner: "delete button should not be available for them."
                The row already says WHY through the Locked medallion on its
                title line, which carries the store's own reason, so a second
                dead control carrying a tooltip would be the weaker half of a
                message already delivered. */}
            {!deleteProtected && (
              <IconDeleteBtn onClick={() => { void deleteAccount(account.id); }} size={28} />
            )}
          </div>
          </>
        );
        return isMobile ? (
          <MobilePortal target={fullScreenPortalTarget}>
            <CodexModalShell
              title={isApollo ? "Apollo Account" : displayName}
              onClose={() => setLocalExpanded(false)}
              dialogTestId={`ouronet-account-expand-modal-${account.id}`}
              closeTestId="ouronet-account-expand-close"
            >
              {expandedContent}
            </CodexModalShell>
          </MobilePortal>
        ) : (
          <div style={{ padding: "0 16px 12px", borderTop: "1px solid #262626" }}>
            {expandedContent}
          </div>
        );
      })()}

      {/* ZBOM hosts — the seven verbatim-cloned codex modals, each its own
          self-contained debouncer + patron + signing flow. Keyed off the open
          operation id; each mounts only while open so its hooks stay idle. */}
      {activeOpId === "rotate-payment-key" && (
        <RotatePaymentKeyModal open onClose={() => setActiveOpId(null)} account={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {activeOpId === "rotate-guard" && (
        <RotateGuardModal open onClose={() => setActiveOpId(null)} account={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {/* ONLY REACHABLE WHEN THE PLAN IS A KEYSET — the button is not rendered otherwise, and
          this re-checks rather than trusting that, because `account.guard` can be re-hydrated
          between render and click. */}
      {(activeOpId === "custody-add" || activeOpId === "custody-remove")
        && expandedCustodyPlan?.kind === "keyset" && (
        <RotateGuardModal
          open onClose={() => setActiveOpId(null)} account={account} accounts={accounts}
          kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts}
          initialGuard={{ keys: expandedCustodyPlan.keys, pred: expandedCustodyPlan.pred }}
          intent={activeOpId === "custody-add"
            ? { title: "You are about to grant Ouronet Master Admin custody",
                lines: CUSTODY_DISCLAIMER }
            : { title: "You are about to revoke Ouronet Master Admin custody",
                lines: [
                  "The Ouronet Master Admin key will be removed from this account's guard. After "
                  + "this it will no longer be able to sign anything here.",
                  expandedCustodyPlan.note,
                  "Your own key keeps working throughout — this rotation is signed by you and "
                  + "needs no one else's approval.",
                ] }}
        />
      )}
      {/* ONLY REACHABLE WHEN THE PLAN IS A COMPOSITE — same re-check discipline as the keyset
          mount above. ADD-only (see the button block's own comment: planCustodyChange never
          returns "composite" for "remove"), so there is no revoke `intent` branch here. */}
      {activeOpId === "custody-add" && expandedCustodyPlan?.kind === "composite" && (
        <RotateGuardModal
          open onClose={() => setActiveOpId(null)} account={account} accounts={accounts}
          kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts}
          initialComposite={{
            members: expandedCustodyPlan.members,
            combinator: expandedCustodyPlan.combinator,
          }}
          intent={{ title: "You are about to grant Ouronet Master Admin custody",
            lines: [...CUSTODY_DISCLAIMER, expandedCustodyPlan.note] }}
        />
      )}
      {activeOpId === "release-stoic-tag" && (
        <ReleaseStoicTagModal open onClose={() => setActiveOpId(null)} account={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {activeOpId === "register-stoic-tag" && (
        <RegisterStoicTagModal open onClose={() => setActiveOpId(null)} account={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {activeOpId === "rotate-sovereign" && (
        <RotateSovereignModal open onClose={() => setActiveOpId(null)} account={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {activeOpId === "rotate-governor" && (
        <RotateGovernorModal open onClose={() => setActiveOpId(null)} account={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {activeOpId === "activate-standard" && (
        <ActivateStandardAccountModal open onClose={() => setActiveOpId(null)} ouroAccount={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {activeOpId === "activate-smart" && (
        <ActivateSmartAccountModal open onClose={() => setActiveOpId(null)} ouroAccount={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      {activeOpId === "activate-apollo-pythia" && (
        <ActivateApolloPythiaKeyModal open onClose={() => setActiveOpId(null)} account={account} accounts={accounts} kadenaSeeds={seeds} stoaChainAccounts={stoaChainAccounts} />
      )}
      <ViewSeedModal isOpen={viewSeedOpen} onClose={() => setViewSeedOpen(false)} account={account} name={displayName} />
      {void updateAccount /* reserved for optimistic post-rotate mirror */}
    </div>
  );
}

const pageBtn = (disabled: boolean): React.CSSProperties => ({
  fontSize: 12, padding: "6px 12px", borderRadius: 8, border: "1px solid #262626", color: "#d2d3d4",
  background: "transparent", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.3 : 1,
});

/** The mobile pagination riser's Prev/Next arrow style — same family as the
 *  Controls/Address Book risers' own tiny buttons. */
const iconRiserBtn = (disabled: boolean): React.CSSProperties => ({
  display: "flex", alignItems: "center", justifyContent: "center",
  background: "none", border: "none", padding: 0, color: "inherit",
  cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.3 : 1,
});

/** One icon-only button in Zone 3's fixed mobile button row (design.md §8) —
 *  a filter tab, a spawn action, or the Expand-All toggle, all condensed to
 *  the same shape: an icon medallion + a tooltip-style `title`/`aria-label`
 *  carrying the text a desktop button would show inline. */
function MobileFilterIconBtn({
  active, accent, label, onClick, children,
}: {
  active: boolean; accent: string; label: string; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      style={{
        display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
        width: 30, height: 30, borderRadius: 8, cursor: "pointer",
        border: `1px solid ${active ? accent : "#262626"}`,
        backgroundColor: active ? accent + "1a" : "transparent",
        color: active ? accent : "#888",
      }}
    >
      {children}
    </button>
  );
}

/** Dot geometry for `GroupedSwipeBullets` — same regular/active dot sizing
 *  convention `SwipeDeck`'s own (now-hidden, for Zone 3) dot strip used. */
const SWIPE_BULLET = { dot: 4, activeDot: 12, gap: 4, groupGap: 10, ellipsisSlot: 11 };

/**
 * The Zone 3 pagination riser's swipe-position indicator — the follow-up
 * feedback round: "if an area is swipeable, it must have its swiping bullets
 * show." Two-level, matching the owner's exact spec: one dot PER inner swipe
 * chunk, GROUPED (extra gap, no hard divider glyph) by which outer
 * (`ACCOUNTS_PER_PAGE`) page it belongs to — "two swipes per page, two
 * pages... 4 bullets grouped into 2" — so the grouping itself communicates
 * page boundaries even at the bullet level, not just the chunk count.
 *
 * Truncates at GROUP granularity when there isn't room for every page's
 * group ("instead of showing 100 groups of 3 bullets each, we'd show as many
 * groups as the width would fit, and the rest would show …"), windowed
 * around the ACTIVE page and re-measured live via `ResizeObserver` (the same
 * measured-fit convention `useSwipeDivisor`/`CompactHalf` already use
 * elsewhere in this codebase). The leading/trailing "…" slots are FIXED
 * width and always occupy their layout space — rendered empty (not
 * unmounted) when that side isn't truncated — so the visible groups never
 * shift horizontally as truncation toggles on/off while swiping near either
 * end of a long list vs. its middle ("their location reserved, not showing
 * when they are not needed").
 *
 * Every dot is also a direct jump target (`onSelectChunk`), same as
 * `SwipeDeck`'s own dots were before Zone 3 hid them — this strip both
 * SHOWS and DRIVES the swipe position.
 */
function GroupedSwipeBullets({
  totalChunks,
  chunksPerPage,
  activeChunk,
  onSelectChunk,
}: {
  totalChunks: number;
  chunksPerPage: number;
  activeChunk: number;
  onSelectChunk: (chunkIndex: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => setWidth(el.clientWidth);
    compute();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(compute);
      ro.observe(el);
    }
    return () => ro?.disconnect();
  }, []);

  const totalGroups = Math.max(1, Math.ceil(totalChunks / chunksPerPage));
  const groupSize = (p: number) => Math.max(0, Math.min(chunksPerPage, totalChunks - p * chunksPerPage));
  const groupWidth = (p: number) => {
    const n = groupSize(p);
    return n <= 0 ? 0 : n * SWIPE_BULLET.dot + (n - 1) * SWIPE_BULLET.gap;
  };
  const activePage = Math.min(totalGroups - 1, Math.max(0, Math.floor(activeChunk / chunksPerPage)));

  // Fixed budget for the two ellipsis slots — ALWAYS reserved (see the doc
  // comment above), regardless of whether either side actually truncates.
  const available = Math.max(0, width - SWIPE_BULLET.ellipsisSlot * 2);

  // Grow a window of WHOLE page-groups outward from the active page,
  // alternating which side gets first refusal each step, until neither side
  // has room (or width, or more pages) left to grow into. jsdom never
  // resolves real layout (`clientWidth` stays 0) — `available` then starts
  // at 0, so this degrades to "just the active group" until a real
  // measurement lands, the same safe-default convention as `useSwipeDivisor`.
  let lo = activePage;
  let hi = activePage;
  let used = groupWidth(activePage);
  let preferRight = true;
  for (;;) {
    const order = preferRight ? ([true, false] as const) : ([false, true] as const);
    let advanced = false;
    for (const goRight of order) {
      if (goRight && hi + 1 < totalGroups) {
        const w = groupWidth(hi + 1) + SWIPE_BULLET.groupGap;
        if (used + w <= available) { hi += 1; used += w; advanced = true; break; }
      } else if (!goRight && lo - 1 >= 0) {
        const w = groupWidth(lo - 1) + SWIPE_BULLET.groupGap;
        if (used + w <= available) { lo -= 1; used += w; advanced = true; break; }
      }
    }
    if (!advanced) break;
    preferRight = !preferRight;
  }

  const ellipsisStyle: React.CSSProperties = {
    width: SWIPE_BULLET.ellipsisSlot, flexShrink: 0, textAlign: "center",
    color: "#555", fontSize: 9, lineHeight: "4px",
  };

  return (
    <div ref={ref} style={{ display: "flex", alignItems: "center", flex: 1, minWidth: 0, justifyContent: "center" }}>
      <span data-swipe-ellipsis="lead" style={ellipsisStyle}>{lo > 0 ? "…" : ""}</span>
      <div style={{ display: "flex", alignItems: "center", gap: SWIPE_BULLET.groupGap }}>
        {Array.from({ length: hi - lo + 1 }, (_, gi) => lo + gi).map((p) => (
          <div key={p} style={{ display: "flex", alignItems: "center", gap: SWIPE_BULLET.gap }}>
            {Array.from({ length: groupSize(p) }, (_, k) => {
              const chunkIndex = p * chunksPerPage + k;
              const isActive = chunkIndex === activeChunk;
              return (
                <button
                  key={k}
                  type="button"
                  aria-label={`Go to swipe ${k + 1} of page ${p + 1}`}
                  aria-pressed={isActive}
                  onClick={() => onSelectChunk(chunkIndex)}
                  style={{
                    width: isActive ? SWIPE_BULLET.activeDot : SWIPE_BULLET.dot,
                    height: SWIPE_BULLET.dot, borderRadius: 9999, border: "none", padding: 0,
                    cursor: "pointer", transition: "all 0.2s",
                    backgroundColor: isActive ? "#ceac5f" : "#3a3a3a",
                  }}
                />
              );
            })}
          </div>
        ))}
      </div>
      <span data-swipe-ellipsis="trail" style={ellipsisStyle}>{hi < totalGroups - 1 ? "…" : ""}</span>
    </div>
  );
}

/* ─── Main tab ─── */
export function OuronetAccountsTab({ className, paginationRiserTarget, swipeIndicatorRiserTarget, fullScreenPortalTarget }: OuronetAccountsTabProps) {
  const isMobile = useIsMobile();
  const { accounts, updateAccount } = useOuroAccounts();
  const { seeds } = useStoaChainSeeds();
  const { keypairs } = usePureKeypairs();
  const { uiSettings } = useCodex();

  // The APOLLO accounts chosen for the observational CodexID are prime: pinned
  // first in their sub-tab, locked (non-deletable), renamed Standard/SmartCodexID.
  const idCfg = readObservationalCodexIdConfig(uiSettings);
  const stdPrimeId = idCfg.enabled ? idCfg.standardId : "";
  const smtPrimeId = idCfg.enabled ? idCfg.smartId : "";

  const [activeTab, setActiveTab] = useState<"standard" | "smart" | "single-api" | "dual-api">("standard");
  const [page, setPage] = useState(0);
  const [allExpanded, setAllExpanded] = useState(false);
  const [spawnMode, setSpawnMode] = useState<"standard" | "smart" | null>(null);
  /** The add-by-address form (design D6) — a THIRD add path beside the two
   *  spawn modes, deliberately its own flag rather than a third `spawnMode`
   *  value: it derives nothing, asks for no password, and writes no key
   *  material, so it shares none of that modal's state. */
  const [observeOpen, setObserveOpen] = useState(false);
  /** Mobile's OWN continuous-swipe position — the index of the currently
   *  active inner swipe pane across the ENTIRE (unpaginated) account list,
   *  not just the current outer 12-account page (docs/work/codex-ui-mobile/
   *  design.md §8, the follow-up Zone 3 round: "a direct swipe for all the
   *  accounts... if I'm on the last swipe page of page 1 and I swipe
   *  forward, I'd be sent on swipe 1 of the next page, and the page counter
   *  would update accordingly"). Driven by the deck's own `onActiveChange`;
   *  `swipeDeckRef` lets the pagination riser's Prev/Next drive it back the
   *  OTHER direction (see `goToPage` in the `isMobile` block below). */
  const [mobileSwipeIndex, setMobileSwipeIndex] = useState(0);
  const swipeDeckRef = useRef<SwipeDeckHandle>(null);

  // Live on-chain state (URC_0027) — activation, sovereign, governor, payment
  // key + guard + balance, on-chain public key, StoicTag. The package reads the
  // same immutable Pact function My Codex uses; APOLLO accounts are excluded.
  const addresses = useMemo(() => accounts.map((a) => a.address), [accounts]);
  const { byAddress } = useAccountChainData(addresses);

  // Re-read the API-key registration/link status after ANY tx confirms (e.g. a
  // deploy or a Link) so the Apollo pills + Single/Dual API tabs update without a
  // manual reload. useAccountChainData wires the same nonce for URC_0027.
  const txNonce = usePostTxRefresh();

  // Batch Pythia registration read (`P-UI-ONE.URC_01|ApiKeys` — switched
  // from the archived `DPL-UR.URC_0031`, see `deployApiKey.ts`'s doc
  // comment on `getApiKeySelectorData`) — ONE chain call for ALL Apollo
  // accounts, index-aligned. Builds apolloAddress → row so each row shows
  // registered vs observational without its own per-row read.
  const apolloAddrs = useMemo(
    () => accounts.filter((a) => detectOriginCurve(a) === "apollo").map((a) => a.address),
    [accounts],
  );
  const [apiKeyMap, setApiKeyMap] = useState<Map<string, ApiKeyRow> | null>(null);
  useEffect(() => {
    if (!apolloAddrs.length) { setApiKeyMap(new Map()); return; }
    let aborted = false;
    setApiKeyMap(null);
    codexClock.report("URC_0031", undefined, () => getApiKeySelectorData(apolloAddrs))
      .then((rows) => {
        if (aborted) return;
        const m = new Map<string, ApiKeyRow>();
        apolloAddrs.forEach((addr, i) => { const r = rows[i]; if (r) m.set(addr, r); });
        setApiKeyMap(m);
      })
      .catch(() => { if (!aborted) setApiKeyMap(new Map()); });
    return () => { aborted = true; };
  }, [apolloAddrs, txNonce]);

  // Codex at-rest + live chain overlay. Preserves codex order, which is what
  // keeps index 0 FINDABLE for the `indexOf(account)` lookups that feed each
  // row's `index` — not what makes it display first (see the sort below).
  const hydratedAccounts = useMemo(
    () => accounts.map((a) => hydrate(a, byAddress[a.address])),
    [accounts, byAddress],
  );

  /**
   * CHAIN → CODEX for OBSERVATIONAL rows, so the answer above outlives this
   * render (see `observationalChainWriteback`'s own doc for why it is scoped
   * to added-by-address rows and why it cannot loop).
   *
   * Sequential rather than `Promise.all`: each write goes through
   * `updateOuroAccount`, which sets state and then persists the WHOLE slice,
   * so overlapping writes would race two slices built from the same stale
   * array and the last one home would drop the other's field.
   *
   * A failed write is SWALLOWED, the same property
   * `reconcileAccountFromChainState` documents at length: this is a cache
   * write riding on a chain read, and a rejected adapter write must never
   * surface as a broken accounts tab. `updateAccount` sets state before it
   * persists, so the row the user is looking at is already correct either
   * way; degrading to "re-read it next render" is survivable.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const stored of accounts) {
        if (cancelled) return;
        const reconciled = observationalChainWriteback(stored, byAddress[stored.address]);
        if (reconciled === null) continue;
        try {
          await updateAccount(reconciled);
        } catch {
          // Never allowed to take the tab down — see above.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accounts, byAddress, updateAccount]);

  const { standardAccounts, smartAccounts } = useMemo(() => {
    // Name alone, never position (migration-execute-keyset/design.md §4). This
    // comparator used to force-pin `hydratedAccounts[0]` ahead of the alphabet,
    // which was both wrong and redundant: the pinned prime zone is computed
    // SEPARATELY below (`primeRows`/`primeIds`, and `restList` excludes them),
    // so on a SEALED codex — where index 0 is the DISPLACED legacy prime, not
    // the master — the pin could only lift a retired account over every
    // ordinary one. That is the owner's screenshot ("Initial Seed" above
    // AncientPleb / AOZ / CTO / CustodiansVault), and the last survivor of the
    // positional assumption `prime-identity-display` removed from the gold, the
    // pinning and the badge. Dropping it also drops an `indexOf` per
    // comparison — O(n^2) over every account in the codex, by object identity.
    const sorted = [...hydratedAccounts].sort((a, b) =>
      (a.name || a.address).localeCompare(b.name || b.address),
    );
    return {
      standardAccounts: sorted.filter((a) => !a.isSmart),
      smartAccounts: sorted.filter((a) => a.isSmart),
    };
  }, [hydratedAccounts]);

  // Apollo (₱./Π.) halves per side — the source lists for the Single/Dual API
  // tabs. Standard ₱. halves (left) and Smart Π. halves (right).
  const standardApollo = useMemo(
    () => standardAccounts.filter((a) => detectOriginCurve(a) === "apollo"),
    [standardAccounts],
  );
  const smartApollo = useMemo(
    () => smartAccounts.filter((a) => detectOriginCurve(a) === "apollo"),
    [smartAccounts],
  );
  const apolloHalfCount = standardApollo.length + smartApollo.length;
  // Dual-key count = codex Standard halves that are registered AND linked — matches
  // the exact set DualApiPanel builds its list from.
  const dualCount = apiKeyMap
    ? standardApollo.filter((a) => {
        const r = apiKeyMap.get(a.address);
        return isApiKeyRegistered(r) && isApiKeyLinked(r);
      }).length
    : null;

  // Flat kadena signing material (IStoaChainWallet[]) the ZBOM modals need for
  // payment-key / guard pub-set lookup — derived the same way My Codex's
  // wallet-context carried it.
  const stoaChainAccounts = useMemo(() => flattenStoaChainAccounts(seeds), [seeds]);

  const currentList = activeTab === "standard" ? standardAccounts : smartAccounts;
  const primeDesignated = activeTab === "standard" ? CODEXID_PRIME_NAMES.standard : CODEXID_PRIME_NAMES.smart;

  // The prime zone pins all prime entities to the top (excluded from pagination,
  // separated from the rest): the CodexID APOLLO half for this sub-tab AND the
  // codex's own master Ouronet account when it lives in this sub-tab.
  const primeId = activeTab === "standard" ? stdPrimeId : smtPrimeId;
  const apolloPrime = primeId ? currentList.find((a) => a.id === primeId) : undefined;
  // The SAME derived identity the rows paint gold and badge (see
  // `useMasterOuronetIdentity`), not `hydratedAccounts[0]`: pinning one row
  // positionally while the gold and the designation followed the settled
  // master is the owner's screenshot. Unsealed codices still answer
  // `hydratedAccounts[0]`, so nothing moves before Apply.
  const { masterAccount: codexPrimeAcct } = useMasterOuronetIdentity(hydratedAccounts);
  const codexPrimeInTab = codexPrimeAcct
    ? (activeTab === "standard" ? !codexPrimeAcct.isSmart : codexPrimeAcct.isSmart)
    : false;

  const primeRows: { account: IOuroAccount; primeName?: string }[] = [];
  const primeIds = new Set<string>();
  if (apolloPrime) {
    primeRows.push({ account: apolloPrime, primeName: codexIdPrimeName(primeDesignated, apolloPrime.name) });
    primeIds.add(apolloPrime.id);
  }
  if (codexPrimeInTab && codexPrimeAcct && !primeIds.has(codexPrimeAcct.id)) {
    primeRows.push({ account: codexPrimeAcct }); // the master ⇒ AccountRow renders it gold, badged and designated
    primeIds.add(codexPrimeAcct.id);
  }

  const restList = currentList.filter((a) => !primeIds.has(a.id));
  // DESKTOP-only from here — mobile computes its OWN page count from its
  // OWN measured page size (`useMobilePageSize`, below), independent of
  // this fixed constant (design.md §8, the "variable mobile pagination"
  // round).
  const totalPages = Math.ceil(restList.length / DESKTOP_ACCOUNTS_PER_PAGE);
  const pageAccounts = restList.slice(page * DESKTOP_ACCOUNTS_PER_PAGE, (page + 1) * DESKTOP_ACCOUNTS_PER_PAGE);
  // The observational POOL (design D7) — its own labelled group, split out of
  // the page that was already computed rather than out of `restList` itself.
  // Deliberate: `restList` also feeds MOBILE's continuous chunking and the
  // page math above, so filtering it would silently change both (and drop
  // these rows off the mobile deck entirely). Splitting the RENDERED page
  // leaves pagination, page membership and the pinned prime zone byte-identical
  // and only groups what is already on screen.
  const pageDerived = pageAccounts.filter((a) => !isObservationalAccount(a));
  const pageObservational = pageAccounts.filter((a) => isObservationalAccount(a));

  // `mobileSwipeIndex`/`swipeDeckRef` mirror `page`/`setPage` for mobile's
  // OWN continuous swipe sequence (see the `isMobile` block below) — reset
  // together on a tab switch, including an imperative snap back to the
  // deck's own pane 0 (its `initialIndex` only applies on first mount, not
  // on a later tab switch that keeps the SAME `SwipeDeck` instance mounted
  // with new children).
  useEffect(() => {
    setPage(0);
    setMobileSwipeIndex(0);
    swipeDeckRef.current?.scrollToIndex(0);
  }, [activeTab]);

  const prevStdCount = useRef(standardAccounts.length);
  const prevSmartCount = useRef(smartAccounts.length);
  useEffect(() => {
    // Only auto-jump between the account lists — never yank the user off the
    // Single/Dual API tabs when an account count changes.
    if (activeTab === "standard" || activeTab === "smart") {
      if (smartAccounts.length > prevSmartCount.current && activeTab !== "smart") setActiveTab("smart");
      else if (standardAccounts.length > prevStdCount.current && activeTab !== "standard") setActiveTab("standard");
    }
    prevStdCount.current = standardAccounts.length;
    prevSmartCount.current = smartAccounts.length;
  }, [standardAccounts.length, smartAccounts.length, activeTab]);

  const isAccountList = activeTab === "standard" || activeTab === "smart";

  // Called UNCONDITIONALLY (Rules of Hooks) even though its result is only
  // consumed in the `isMobile` branch below — `isMobile` itself can flip
  // live (a container-relative ResizeObserver), so this can't be gated
  // behind the `if (isMobile)` check the way the mobile JSX itself is.
  const { ref: swipeRef, rowRef: mobileRowRef, pageSize: mobilePageSize } = useMobilePageSize();

  const Pagination = () => totalPages > 1 ? (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
      <button onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0} style={pageBtn(page === 0)}>← Prev</button>
      <span style={{ fontSize: 12, fontFamily: MONO, color: "#888" }}>{page + 1} / {totalPages}</span>
      <button onClick={() => setPage(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1} style={pageBtn(page >= totalPages - 1)}>Next →</button>
    </div>
  ) : null;

  // ── Mobile (docs/work/codex-ui-mobile/design.md §8, the "Zone 3" round,
  // and the follow-up "variable mobile pagination" round) ──
  // Zone 3 is its own ENCIRCLED area (the host gives this component a
  // bordered, bounded box — `.cxpg-zone3` in the playground). Structure:
  //   1. A FIXED single-line icon row (flex: none) — the filter tabs +
  //      Spawn Standard/Smart + Expand All, all condensed to icon-only.
  //   2. The pane below is ONE continuous `SwipeDeck` spanning the WHOLE
  //      (unpaginated) account list, chunked at `mobilePageSize` — the
  //      EXACT number of rows that measured to fit Zone 3's real height
  //      (`useMobilePageSize`), no quantization. A "page" IS a chunk now —
  //      there is no more separate outer (fixed-count) / inner (measured)
  //      split the way `ACCOUNTS_PER_PAGE`/`swipeDivisor` used to have
  //      (`chunksPerPage` below is always `1`), so "recount the number of
  //      pages needed" happens for free: `chunks.length` IS `totalPages`,
  //      live, off the SAME measurement. The continuous-sweep behavior
  //      (swiping past the last row of one page lands on the first row of
  //      the next) is unchanged — `page`/`pageAccounts` stay desktop-only
  //      (fixed `DESKTOP_ACCOUNTS_PER_PAGE`); mobile derives its own page
  //      number directly from the active swipe index.
  //   3. The pagination stripe (Prev/Next, portaled flush against the host's
  //      tab bar, same family as Controls/Address Book) now DRIVES the deck
  //      via `swipeDeckRef` rather than owning an independent slice — and
  //      the deck's own dot/arrow strip is suppressed (`hideIndicators`):
  //      Zone 3 is a bordered/clipped box (unlike Zone 1's border-less
  //      slot), so a dot strip anchored inside it can't spill into the gap
  //      below the way Zone 1's does — the owner's directive was to move
  //      "the lines showing there is swipeable content" OUTSIDE the box
  //      entirely, and this pagination stripe already lives there.
  //   4. Row expansion opens a FULL-SCREEN `CodexModalShell` (via
  //      `AccountRow`'s own `isMobile` branch + `fullScreenPortalTarget`,
  //      threaded straight through below) rather than an inline block — the
  //      owner's directive is that it "must be shown on the whole screen...
  //      instead of expanding it on Zone 3". An earlier round shipped
  //      `expandable={false}` here as a stopgap before that full-screen
  //      version existed; the owner's later follow-up ("we remove the
  //      expansion but we forgot to readd it") flagged the row was left with
  //      no expand affordance at all in the meantime — fixed by restoring
  //      `expandable` to its default (true) at both call sites below.
  if (isMobile) {
    // Owner correction (design.md §8, round 8): "if 8 positions fit on a
    // page, they must all be occupied" — chunk 0 ALONE shares its page with
    // the pinned prime row(s), so ONLY its own slice is shrunk by that many
    // slots; every other page gets the full measured `mobilePageSize` (see
    // `useMobilePageSize`'s own doc comment for why the deduction moved
    // here instead of living inside the hook).
    const chunks: IOuroAccount[][] = [];
    const firstChunkSize = Math.max(1, mobilePageSize - primeRows.length);
    if (restList.length === 0) {
      chunks.push([]);
    } else {
      chunks.push(restList.slice(0, firstChunkSize));
      for (let i = firstChunkSize; i < restList.length; i += mobilePageSize) {
        chunks.push(restList.slice(i, i + mobilePageSize));
      }
    }

    // A "page" and a "chunk" are the SAME thing now (see the doc comment
    // above) — `chunksPerPage` stays `1` purely so `GroupedSwipeBullets`
    // (built for the old two-tier scheme) still works unmodified: with
    // `chunksPerPage=1` its own "group" math degenerates to exactly one dot
    // per page, i.e. a flat bullet row, which is exactly right here.
    const chunksPerPage = 1;
    const mobileTotalPages = chunks.length;
    const mobilePage = Math.min(mobileTotalPages - 1, Math.max(0, mobileSwipeIndex));
    // Set state directly (immediate feedback + jsdom-testable —
    // `scrollToIndex`'s own `Element.scrollTo` guard is a real-browser-only
    // no-op in the test env) IN ADDITION to driving the real scroll
    // position, so a subsequent manual swipe continues from the correct
    // visual spot rather than snapping back once the deck's own scroll
    // listener resolves. Shared by the Prev/Next arrows (page-level jump)
    // AND every individual bullet in `GroupedSwipeBullets` (chunk-level jump).
    const goToChunk = (target: number) => {
      const idx = Math.max(0, Math.min(chunks.length - 1, target));
      setMobileSwipeIndex(idx);
      swipeDeckRef.current?.scrollToIndex(idx);
    };
    const goToPage = (target: number) => {
      const clamped = Math.max(0, Math.min(mobileTotalPages - 1, target));
      goToChunk(clamped);
    };

    // The ORIGINAL Prev/Next pagination stripe — arrows + "N / M" text, back
    // exactly as it was before the bullets round (owner correction: "you
    // need to keep the pagination stripe with page 1/2 prev and next, that
    // we have before"). Still gated on `mobileTotalPages > 1` — "N" here is
    // now the LIVE, measured page count, not a fixed-count derivation.
    const paginationCluster = isAccountList && mobileTotalPages > 1 ? (
      <div
        style={{
          display: "flex", alignItems: "center", gap: 6,
          height: 18, padding: "0 6px", border: "1px solid #262626", borderBottom: "none",
          borderRadius: "6px 6px 0 0", backgroundColor: "#0a0a0af0",
          color: "#ceac5f", fontSize: 9, fontWeight: 700, fontFamily: MONO,
        }}
      >
        <button
          type="button"
          aria-label="Previous page"
          onClick={() => goToPage(mobilePage - 1)}
          disabled={mobilePage === 0}
          style={iconRiserBtn(mobilePage === 0)}
        >
          <ChevronLeft size={11} />
        </button>
        <span>{mobilePage + 1}/{mobileTotalPages}</span>
        <button
          type="button"
          aria-label="Next page"
          onClick={() => goToPage(mobilePage + 1)}
          disabled={mobilePage >= mobileTotalPages - 1}
          style={iconRiserBtn(mobilePage >= mobileTotalPages - 1)}
        >
          <ChevronRight size={11} />
        </button>
      </div>
    ) : null;

    // A SEPARATE strip, specific to Zone 3, for the swipe-position bullets —
    // owner correction: "the bullet I was talking about is something
    // beneath Zone 3... they work in concert but they are different
    // entities." Gated on `chunks.length > 1` — since a page and a chunk
    // are now the SAME thing, this is equivalent to `mobileTotalPages > 1`,
    // but written this way to stay correct even if that ever changes again.
    const swipeIndicatorCluster = isAccountList && chunks.length > 1 ? (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%" }}>
        <GroupedSwipeBullets
          totalChunks={chunks.length}
          chunksPerPage={chunksPerPage}
          activeChunk={mobileSwipeIndex}
          onSelectChunk={goToChunk}
        />
      </div>
    ) : null;

    return (
      <div
        className={className}
        style={{
          position: "relative", height: "100%", display: "flex", flexDirection: "column",
          fontFamily: "var(--codex-font, inherit)", color: "#d2d3d4",
        }}
      >
        {/* Fixed icon-only button row — never scrolls away. 4 filters LEFT,
            2 spawn actions RIGHT (owner directive) — Expand All is DROPPED
            entirely on mobile (row expansion itself is disabled here, so a
            toggle for it has nothing to do). `marginBottom` — owner
            directive (the follow-up feedback round): "the buttons on the
            top sit flush to the account entries, this is a no go, must
            have some sort of spacing between them." */}
        <div style={{ flex: "none", display: "flex", alignItems: "center", gap: 4, marginBottom: 10 }}>
          <MobileFilterIconBtn active={activeTab === "standard"} accent="#ceac5f" label={`Standard (${standardAccounts.length})`} onClick={() => setActiveTab("standard")}>
            <User size={16} />
          </MobileFilterIconBtn>
          <MobileFilterIconBtn active={activeTab === "smart"} accent="#a78bfa" label={`Smart (${smartAccounts.length})`} onClick={() => setActiveTab("smart")}>
            <Sparkles size={16} />
          </MobileFilterIconBtn>
          <MobileFilterIconBtn active={activeTab === "single-api"} accent="#4ade80" label={`Single API (${apolloHalfCount})`} onClick={() => setActiveTab("single-api")}>
            <KeyRound size={16} />
          </MobileFilterIconBtn>
          <MobileFilterIconBtn active={activeTab === "dual-api"} accent="#38bdf8" label={`Dual API (${dualCount ?? "…"})`} onClick={() => setActiveTab("dual-api")}>
            <Link2 size={16} />
          </MobileFilterIconBtn>
          <div style={{ flex: 1 }} />
          <MobileFilterIconBtn active={false} accent="#ceac5f" label="Spawn Standard Account" onClick={() => setSpawnMode("standard")}>
            <PlusCircle size={16} />
          </MobileFilterIconBtn>
          <MobileFilterIconBtn active={false} accent="#a78bfa" label="Spawn Smart Account" onClick={() => setSpawnMode("smart")}>
            <PlusCircle size={16} />
          </MobileFilterIconBtn>
          {/* The third add path (design D6), in the same right-hand action
              group as the two spawns — an add-by-address flow that exists only
              on desktop would make the kind unreachable on the device the
              owner actually uses. */}
          <MobileFilterIconBtn active={false} accent={OBSERVATIONAL_COLOR} label="Observe an account (by address)" onClick={() => setObserveOpen(true)}>
            <Eye size={16} />
          </MobileFilterIconBtn>
        </div>

        {/* The pane below — swipeable per-page content. */}
        <div ref={swipeRef} style={{ flex: 1, minHeight: 0 }}>
          {activeTab === "single-api" ? (
            <div style={{ height: "100%", overflowY: "auto" }}>
              <SingleApiPanel standardApollo={standardApollo} smartApollo={smartApollo} apiKeyMap={apiKeyMap} accounts={hydratedAccounts} />
            </div>
          ) : activeTab === "dual-api" ? (
            <div style={{ height: "100%", overflowY: "auto" }}>
              <DualApiPanel standardApollo={standardApollo} smartApollo={smartApollo} apiKeyMap={apiKeyMap} accounts={hydratedAccounts} />
            </div>
          ) : (
            <SwipeDeck
              ref={swipeDeckRef}
              fill
              peek={false}
              hideIndicators
              onActiveChange={setMobileSwipeIndex}
              style={{ height: "100%" }}
            >
              {chunks.map((chunk, i) => (
                <SwipeChunkPane key={i} i={i}>
                  {/* CodexPrime/APOLLO-prime row(s) — pinned first in pane 0,
                      NO separator bar on mobile (owner directive, the
                      follow-up feedback round: "the bar separating the
                      prime account... needs to be removed, and the prime
                      account must be designated as such via colour coding"
                      — `AccountRow`'s own border/background/name-color
                      already carries that designation; see
                      `useMobilePageSize`'s doc comment above for why this
                      also keeps every pane's row count uniform). */}
                  {i === 0 && primeRows.length > 0 && primeRows.map(({ account, primeName }, pi) => (
                    <div
                      key={account.id || account.address}
                      ref={i === 0 && pi === 0 ? mobileRowRef : undefined}
                      style={{ scrollSnapAlign: "start" }}
                    >
                      <AccountRow
                        account={account}
                        index={hydratedAccounts.indexOf(account)}
                        seeds={seeds}
                        pureKeypairs={keypairs}
                        accounts={hydratedAccounts}
                        stoaChainAccounts={stoaChainAccounts}
                        forceExpanded={false}
                        compact
                        fullScreenPortalTarget={fullScreenPortalTarget}
                        paymentBalance={decimalToDisplay(byAddress[account.address]?.["payment-key-balance"])}
                        paymentKeyFunded={byAddress[account.address]?.["payment-key-existance"] ?? null}
                        primeName={primeName}
                        apiKeyRow={apiKeyMap?.get(account.address) ?? null}
                        apiKeyLoaded={apiKeyMap !== null}
                      />
                    </div>
                  ))}
                  {chunk.map((account, ai) => (
                    <div
                      key={account.id || account.address}
                      ref={i === 0 && primeRows.length === 0 && ai === 0 ? mobileRowRef : undefined}
                      style={{ scrollSnapAlign: "start" }}
                    >
                      <AccountRow
                        account={account}
                        index={hydratedAccounts.indexOf(account)}
                        seeds={seeds}
                        pureKeypairs={keypairs}
                        accounts={hydratedAccounts}
                        stoaChainAccounts={stoaChainAccounts}
                        forceExpanded={false}
                        compact
                        fullScreenPortalTarget={fullScreenPortalTarget}
                        paymentBalance={decimalToDisplay(byAddress[account.address]?.["payment-key-balance"])}
                        paymentKeyFunded={byAddress[account.address]?.["payment-key-existance"] ?? null}
                        apiKeyRow={apiKeyMap?.get(account.address) ?? null}
                        apiKeyLoaded={apiKeyMap !== null}
                      />
                    </div>
                  ))}
                  {i === 0 && chunk.length === 0 && primeRows.length === 0 && (
                    <div style={{ textAlign: "center", padding: "32px 0", borderRadius: 12, border: "1px dashed #262626", color: "#555" }}>
                      <span style={{ fontSize: 14 }}>No {activeTab} accounts in Codex</span>
                    </div>
                  )}
                </SwipeChunkPane>
              ))}
            </SwipeDeck>
          )}
        </div>

        {paginationCluster && (paginationRiserTarget ? createPortal(paginationCluster, paginationRiserTarget) : (
          <div style={{ position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: 0, zIndex: 5 }}>
            {paginationCluster}
          </div>
        ))}

        {/* The swipe-bullets strip — a DIFFERENT stripe from the Prev/Next
            pagination riser above, "beneath Zone 3, specific to Zone 3."
            Fallback (no target) sits directly ABOVE the pagination riser's
            own fallback position, not sharing its row. */}
        {swipeIndicatorCluster && (swipeIndicatorRiserTarget ? createPortal(swipeIndicatorCluster, swipeIndicatorRiserTarget) : (
          <div style={{ position: "absolute", left: 0, right: 0, bottom: 22, zIndex: 5 }}>
            {swipeIndicatorCluster}
          </div>
        ))}

        {/* Owner directive (the follow-up feedback round): "when clicking
            the spawning of new accounts, doing so shows the spawning
            interface, on the whole screen, not only on zone 3." Portaled to
            `fullScreenPortalTarget` when supplied — its `CodexModalShell`
            (mobile: `position: absolute; inset: 0`) then anchors against
            the host's WHOLE mobile body instead of this component's own
            Zone-3-bounded frame. Falls back to the original inline mount
            when no target is supplied. */}
        {spawnMode && (
          fullScreenPortalTarget ? createPortal(
            <SpawnAccountModal isSmart={spawnMode === "smart"} onClose={() => setSpawnMode(null)} />,
            fullScreenPortalTarget,
          ) : (
            <SpawnAccountModal isSmart={spawnMode === "smart"} onClose={() => setSpawnMode(null)} />
          )
        )}

        {/* Same full-screen portal contract as the spawn modal above. */}
        {observeOpen && (
          fullScreenPortalTarget ? createPortal(
            <AddObservationalAccountModal onClose={() => setObserveOpen(false)} />,
            fullScreenPortalTarget,
          ) : (
            <AddObservationalAccountModal onClose={() => setObserveOpen(false)} />
          )
        )}
      </div>
    );
  }

  return (
    <div className={className} style={{ fontFamily: "var(--codex-font, inherit)", color: "#d2d3d4", display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Live-read status + manual refresh removed — the CodexUI debouncer panel
          now surfaces URC_0027's live/fetching/error state (T5) and auto-refresh. */}

      {/* Total + Standard/Smart filter + Expand All */}
      <div style={{ fontSize: 14, color: "#888" }}>
        Total <span style={{ fontWeight: 700, color: "#d2d3d4" }}>{accounts.length}</span> Accounts{" "}
        <span style={{ color: "#555" }}>({standardAccounts.length} Standard, {smartAccounts.length} Smart)</span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {(["standard", "smart"] as const).map((tab) => {
          const active = activeTab === tab;
          const accent = tab === "standard" ? "#ceac5f" : "#a78bfa";
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              style={{
                padding: "8px 16px", borderRadius: 12, fontSize: 14, fontWeight: 600,
                border: `2px solid ${active ? accent : "#262626"}`,
                backgroundColor: active ? accent + "15" : "#0a0a0a",
                color: active ? accent : "#888", cursor: "pointer",
              }}
            >
              {tab === "standard" ? "Standard" : "Smart"} ({tab === "standard" ? standardAccounts.length : smartAccounts.length})
            </button>
          );
        })}
        {/* API-key tabs: Single (link halves) + Dual (linked composite keys). */}
        {([
          { key: "single-api", label: "Single API", accent: "#4ade80", count: apolloHalfCount },
          { key: "dual-api", label: "Dual API", accent: "#38bdf8", count: dualCount },
        ] as const).map(({ key, label, accent, count }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              style={{
                padding: "8px 16px", borderRadius: 12, fontSize: 14, fontWeight: 600,
                border: `2px solid ${active ? accent : "#262626"}`,
                backgroundColor: active ? accent + "15" : "#0a0a0a",
                color: active ? accent : "#888", cursor: "pointer",
              }}
            >
              {label} ({count ?? "…"})
            </button>
          );
        })}
        {isAccountList && (
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <GoldenBtn icon={<PlusCircle style={{ width: 16, height: 16 }} />} label="Spawn Standard Account" onClick={() => setSpawnMode("standard")} />
            <VioletBtn icon={<PlusCircle style={{ width: 16, height: 16 }} />} label="Spawn Smart Account" onClick={() => setSpawnMode("smart")} />
            <GreenBtn icon={<Eye style={{ width: 16, height: 16 }} />} label="Observe an account (by address)" onClick={() => setObserveOpen(true)} />
            <button
              onClick={() => setAllExpanded(!allExpanded)}
              style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 12px", borderRadius: 12, fontSize: 12, fontWeight: 500, border: "1px solid #262626", color: "#888", background: "transparent", cursor: "pointer" }}
            >
              <ChevronsUpDown style={{ width: 14, height: 14 }} />
              {allExpanded ? "Collapse All" : "Expand All"}
            </button>
          </div>
        )}
      </div>

      {activeTab === "single-api" ? (
        <SingleApiPanel standardApollo={standardApollo} smartApollo={smartApollo} apiKeyMap={apiKeyMap} accounts={hydratedAccounts} />
      ) : activeTab === "dual-api" ? (
        <DualApiPanel standardApollo={standardApollo} smartApollo={smartApollo} apiKeyMap={apiKeyMap} accounts={hydratedAccounts} />
      ) : (
      <>
      <Pagination />

      {(primeRows.length > 0 || pageAccounts.length > 0) ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {primeRows.length > 0 && (
            <>
              {primeRows.map(({ account, primeName }) => (
                <AccountRow
                  key={account.id || account.address}
                  account={account}
                  index={hydratedAccounts.indexOf(account)}
                  seeds={seeds}
                  pureKeypairs={keypairs}
                  accounts={hydratedAccounts}
                  stoaChainAccounts={stoaChainAccounts}
                  forceExpanded={allExpanded}
                  paymentBalance={decimalToDisplay(byAddress[account.address]?.["payment-key-balance"])}
                  paymentKeyFunded={byAddress[account.address]?.["payment-key-existance"] ?? null}
                  primeName={primeName}
                  apiKeyRow={apiKeyMap?.get(account.address) ?? null}
                  apiKeyLoaded={apiKeyMap !== null}
                />
              ))}
              {restList.length > 0 && <PrimeSeparator label={`Other ${activeTab} accounts`} />}
            </>
          )}
          {pageDerived.map((account) => (
            <AccountRow
              key={account.id || account.address}
              account={account}
              index={hydratedAccounts.indexOf(account)}
              seeds={seeds}
              pureKeypairs={keypairs}
              accounts={hydratedAccounts}
              stoaChainAccounts={stoaChainAccounts}
              forceExpanded={allExpanded}
              paymentBalance={decimalToDisplay(byAddress[account.address]?.["payment-key-balance"])}
                  paymentKeyFunded={byAddress[account.address]?.["payment-key-existance"] ?? null}
              apiKeyRow={apiKeyMap?.get(account.address) ?? null}
              apiKeyLoaded={apiKeyMap !== null}
            />
          ))}
          {/* The observational pool (design D7) — a labelled group of its own,
              beneath the accounts this codex derived, reusing the SAME divider
              the pinned prime zone already separates itself with. Selectable
              exactly like any other row: the label names the pool, it never
              gates the selection. */}
          {pageObservational.length > 0 && (
            <>
              <PrimeSeparator label={OBSERVATIONAL_GROUP_LABEL} />
              {pageObservational.map((account) => (
                <AccountRow
                  key={account.id || account.address}
                  account={account}
                  index={hydratedAccounts.indexOf(account)}
                  seeds={seeds}
                  pureKeypairs={keypairs}
                  accounts={hydratedAccounts}
                  stoaChainAccounts={stoaChainAccounts}
                  forceExpanded={allExpanded}
                  paymentBalance={decimalToDisplay(byAddress[account.address]?.["payment-key-balance"])}
                  paymentKeyFunded={byAddress[account.address]?.["payment-key-existance"] ?? null}
                  apiKeyRow={apiKeyMap?.get(account.address) ?? null}
                  apiKeyLoaded={apiKeyMap !== null}
                />
              ))}
            </>
          )}
        </div>
      ) : (
        <div style={{ textAlign: "center", padding: "32px 0", borderRadius: 12, border: "1px dashed #262626", color: "#555" }}>
          <span style={{ fontSize: 14 }}>No {activeTab} accounts in Codex</span>
        </div>
      )}

      <Pagination />
      </>
      )}

      {spawnMode && (
        <SpawnAccountModal isSmart={spawnMode === "smart"} onClose={() => setSpawnMode(null)} />
      )}

      {observeOpen && <AddObservationalAccountModal onClose={() => setObserveOpen(false)} />}
    </div>
  );
}

export default OuronetAccountsTab;
