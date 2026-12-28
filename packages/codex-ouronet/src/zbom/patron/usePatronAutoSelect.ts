/**
 * usePatronAutoSelect — package port of OuronetUI's `usePatronAutoSelect.ts`.
 * Selects the IGNIS-paying patron based on `uiSettings.patronSelectionMode`,
 * with fallback to the wealthiest codex-satisfiable account when the preferred
 * patron can't cover the cost.
 *
 * Selection logic (identical to My Codex):
 *   1. Try the setting (Codex Prime / Resident / Wealthiest).
 *   2. If the selected patron has insufficient IGNIS → fall back to Wealthiest.
 *   3. If Wealthiest is also insufficient → stay on current + noViablePatron.
 *   4. If all candidates have 0 IGNIS → Wealthiest resolves to Codex Prime.
 *
 * `ignisCost` is watched via `checkFallback` (called externally once the cost
 * is known) to avoid a circular dep when the caller derives the cost from INFO
 * data that itself depends on the patron address.
 *
 * Differences from OuronetUI:
 *   - State comes from the package Zustand store (`useCodex` / `useActiveWallet`)
 *     instead of the Redux `useWallet()` context.
 *   - `primeAccount` comes from `useMasterPatronAccount` — the codex's Codex
 *     Ouronet Master, resolved by IDENTITY (settled
 *     `codexMasterSeed.ouroAccountId`), then `isPrime`, then the first
 *     NON-OBSERVATIONAL account, then the first account of any kind. The
 *     observational step is hazard H2; the slot is then filtered for PAYMENT
 *     capability on top of that (`isPatronEligible`), because being the
 *     master is not the same as being able to pay.
 *
 *     THAT IS A CHANGE OF MEANING, stated outright: this hook used to resolve
 *     the slot as `accounts.find((a) => a.isPrime) ?? accounts[0]`, which
 *     never consulted the settled master at all. On a SETTLED (migrated)
 *     codex both of those answers are the DISPLACED LEGACY PRIME, and the
 *     patron is the account that PAYS THE IGNIS and whose keys get attached
 *     as signers — so the slot paid and signed with the wrong account. The
 *     user-facing vocabulary (`patronSelectionMode: "prime"`, the "Codex
 *     Prime" label below) is deliberately left alone; read it as "the codex's
 *     own principal account", which is what `accounts[0]` happened to be
 *     before the eligibility wizard existed. See `useMasterPatronAccount`.
 *   - `codexPubs` is built as `buildCodexPubSet(seeds, [], pureKeypairs)` —
 *     the package models accounts only as nested `seeds[].accounts[]` (no flat
 *     `stoaChainAccounts` mirror), matching `InternalCodexResolver.listCodexPubs`.
 *   - `getIgnisBalance` is injectable via options purely for unit-testability;
 *     production callers omit it and get the real chain read.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { getIgnisBalance as defaultGetIgnisBalance } from "../debouncer/monitoredReads.js";
import { useCodex } from "../../hooks/index.js";
import { useMasterPatronAccount } from "./useMasterPatronAccount.js";
import { useActiveWallet } from "../../hooks/index.js";
import { describeAccountControl } from "../../accounts/accountControl.js";
import type { AccountControlCodexKeys } from "../../accounts/accountControl.js";
import { isObservationalAccount } from "../../types/entities.js";
import type { IOuroAccount, PatronSelectionMode } from "../../types/entities.js";

export type PatronMode = "prime" | "resident" | "custom";

/**
 * May `account` be the patron — the account that PAYS THE IGNIS and whose
 * keys are attached to the transaction as signers?
 *
 * One rule, and it is capability-shaped (design H3). An OBSERVATIONAL account
 * (added by address, never derived) is eligible ONLY when this codex can
 * actually spend from it — `describeAccountControl(...).canSpend`. An unknown
 * or foreign payment key means NOT eligible: it is someone else's account by
 * default. Every eligibility filter in this package asked
 * `analyzeGuard(...).satisfied` instead, and being able to sign *for* an
 * account is not permission to spend its money — the patron's `k:` konto
 * guard is enforced BARE inside the module, so the mismatch surfaces as
 * `Keyset failure (keys-all)` at submit time, after the owner has committed
 * to a mainnet transaction. That is the same defect 1.9.1 fixed from the
 * other end.
 *
 * SEED-DERIVED accounts are deliberately LEFT ALONE: one stays eligible even
 * when this codex holds no payment key for it. The defect is identical, but
 * gating those changes behaviour for every existing codex, so it is logged in
 * `docs/work/backlog.md` for its own decision rather than smuggled in here
 * (design D4/H3).
 *
 * This is NOT the whole eligibility test — it is the conjunct the three
 * existing filters (`!isSmart`, `isActive !== false`) were missing. Exported
 * because `zbom/cfm/PatronSpend.tsx` carries two of those three (the Custom
 * dropdown and `PatronZonePattern2`'s duplicate of this hook's pool rule) and
 * must branch on the one answer rather than re-express it.
 *
 * `null` answers `false`: the Prime slot is typed `IOuroAccount | null`, and
 * "no account" is not a patron.
 */
export function isPatronEligible(
  account: IOuroAccount | null | undefined,
  keys: AccountControlCodexKeys,
): boolean {
  if (!account) return false;
  // Checked BEFORE the primitive, so the overwhelmingly common codex — one
  // with no observational accounts at all — never pays for a pub-set rebuild
  // per account per filter pass.
  if (!isObservationalAccount(account)) return true;
  return describeAccountControl(account, keys).canSpend;
}

/**
 * Of `sorted` (already balance-sorted, wealthiest first), the first account whose OWN GUARD the
 * codex can actually satisfy — i.e. an account the codex could sign the actual patron transaction
 * AS, not merely spend its payment key.
 *
 * Extracted as its own pure, directly-testable function (same reason {@link isPatronEligible} is
 * one). Previously inlined as `analyzeGuard(guard, codexPubs).satisfied`, which lies for a guard
 * with no inline keys — including the raw unresolved `{keysetref:{ns,ksn}}` chain shape, whose
 * threshold-0 predicate is "satisfied" by holding zero keys (`guards/guardIsEvaluable.ts`). That
 * let a richer-but-unsignable account win the wealthiest slot and fail at submit with `Keyset
 * failure`. Goes through {@link describeAccountControl}'s `canControl`, which already folds the
 * evaluability check in and is the same primitive {@link isPatronEligible} above already trusts.
 */
export function pickWealthiestControllable(
  sorted: ReadonlyArray<{ acc: IOuroAccount }>,
  keys: AccountControlCodexKeys,
): IOuroAccount | null {
  for (const { acc } of sorted) {
    if (describeAccountControl(acc, keys).canControl) return acc;
  }
  return null;
}

const LABELS: Record<PatronSelectionMode, string> = {
  wealthiest: "Wealthiest Patron",
  prime: "Codex Prime",
  resident: "Resident Account",
};

export interface PatronAutoSelectOptions {
  /** Test seam — defaults to the real `getIgnisBalance`. Production omits it. */
  getIgnisBalance?: (address: string) => Promise<string | null>;
}

export interface PatronAutoSelectResult {
  patronMode: PatronMode;
  setPatronMode: (m: PatronMode) => void;
  patronAccount: IOuroAccount | null;
  selectedCustomAccount: IOuroAccount | null;
  setSelectedCustomAccount: (a: IOuroAccount | null) => void;
  patronIgnisBalance: number | null;
  isReady: boolean;
  patronLabel: string;
  noViablePatron: boolean;
  /** Call once `ignisCost` is known — runs the fallback check without
   *  re-running the initial selection. */
  checkFallback: (ignisCost: number) => void;
  /** Always `false`; surfaced so consumers forward the canonical
   *  `autoSelectBestPatron` prop to the selector. This hook performs its own
   *  wealthiest selection (with fallback + user-override tracking); enabling
   *  the selector's inner auto-select would race with that. */
  autoSelectBestPatron: false;
}

export function usePatronAutoSelect(
  options: PatronAutoSelectOptions = {},
): PatronAutoSelectResult {
  const getIgnisBalance = options.getIgnisBalance ?? defaultGetIgnisBalance;

  const { ouroAccounts, kadenaSeeds, pureKeypairs, uiSettings } = useCodex();
  const { activeOuroAccount } = useActiveWallet();
  const selectionMode = (uiSettings?.patronSelectionMode ??
    "wealthiest") as PatronSelectionMode;

  const accounts: IOuroAccount[] = ouroAccounts ?? [];
  // The "Codex Prime" patron slot = the codex's Codex Ouronet Master, by
  // identity. See the header's "Differences from OuronetUI" note for why this
  // is no longer `isPrime`-or-position.
  const primeAccount = useMasterPatronAccount(accounts);
  const residentAccount = activeOuroAccount ?? null;

  const [patronMode, setPatronMode] = useState<PatronMode>("prime");
  const [selectedCustomAccount, setSelectedCustomAccount] =
    useState<IOuroAccount | null>(null);
  const [patronIgnisBalance, setPatronIgnisBalance] = useState<number | null>(
    null,
  );
  const [isReady, setIsReady] = useState(false);
  const [patronLabel, setPatronLabel] = useState(
    LABELS[selectionMode] || "Wealthiest Patron",
  );
  const [noViablePatron, setNoViablePatron] = useState(false);

  // Store wealthiest account for fallback.
  const wealthiestRef = useRef<{ account: IOuroAccount; ignis: number } | null>(
    null,
  );
  const balanceMapRef = useRef<Map<string, number>>(new Map());

  // Track user manual overrides — prevents fallback from overriding the choice.
  const userOverrideRef = useRef(false);

  const setPatronModeWithOverride = useCallback((m: PatronMode) => {
    userOverrideRef.current = true;
    setPatronMode(m);
  }, []);

  // Reset override flag when the selection-mode setting changes.
  useEffect(() => {
    userOverrideRef.current = false;
  }, [selectionMode]);

  /** The codex key material every eligibility answer is computed against —
   *  memoized so {@link isPatronEligible} is not handed a fresh object on
   *  every render. */
  const codexKeys = useMemo<AccountControlCodexKeys>(
    () => ({ kadenaSeeds, pureKeypairs }),
    [kadenaSeeds, pureKeypairs],
  );

  // The Prime slot returned the resolved master UNCONDITIONALLY — the one
  // patron path with NO eligibility test of any kind (design H3). The master
  // can itself be an account added by address: an explicit `isPrime`, or a
  // settled `codexMasterSeed.ouroAccountId` pointing at one. Handing that
  // back as the patron pays nothing and signs nothing.
  //
  // `null` is the honest answer, and the same one the Resident slot has
  // always been able to give, so every consumer already renders it (as "—",
  // or as `noViablePatron`) instead of submitting. The `catch` path's reset
  // to `"prime"` resolves through this memo too, so it inherits the check
  // without a second copy of it.
  const eligiblePrimeAccount = useMemo<IOuroAccount | null>(
    () => (isPatronEligible(primeAccount, codexKeys) ? primeAccount : null),
    [primeAccount, codexKeys],
  );

  // The Resident slot had the SAME hole, and it is the one reached by
  // accident: the resident IS the active account, an account added by address
  // is selectable as the active account, and `usePatronSelectionDefaults`
  // makes `"resident"` the MOUNT-TIME default whenever `patronSelectionMode
  // === "resident"`. No deliberate act is needed to put an account this codex
  // cannot pay with into the slot that pays.
  //
  // The MODE still round-trips through the unfiltered `residentAccount` in
  // `selectPatron` below, deliberately: the slot the user is in is a fact
  // about their choice, while whether it yields a patron is a fact about the
  // keys. Flattening the two would silently relabel the selection as "prime".
  const eligibleResidentAccount = useMemo<IOuroAccount | null>(
    () => (isPatronEligible(residentAccount, codexKeys) ? residentAccount : null),
    [residentAccount, codexKeys],
  );

  const patronAccount = useMemo<IOuroAccount | null>(() => {
    if (patronMode === "prime") return eligiblePrimeAccount;
    if (patronMode === "resident") return eligibleResidentAccount;
    return selectedCustomAccount ?? eligiblePrimeAccount;
  }, [
    patronMode,
    selectedCustomAccount,
    eligiblePrimeAccount,
    eligibleResidentAccount,
  ]);

  const selectPatron = useCallback(
    (acc: IOuroAccount, label: string) => {
      if (acc.address === primeAccount?.address) setPatronMode("prime");
      else if (acc.address === residentAccount?.address)
        setPatronMode("resident");
      else {
        setSelectedCustomAccount(acc);
        setPatronMode("custom");
      }
      setPatronLabel(label);
    },
    [primeAccount?.address, residentAccount?.address],
  );

  // ── Main selection (runs on setting change, NOT on ignisCost) ─────────────
  useEffect(() => {
    if (!primeAccount || accounts.length === 0) return;

    let aborted = false;
    void (async () => {
      try {
        const eligible = accounts.filter(
          (a) =>
            !a.isSmart && a.isActive !== false && isPatronEligible(a, codexKeys),
        );

        // Fetch all balances.
        const bMap = new Map<string, number>();
        await Promise.allSettled(
          eligible.map(async (acc) => {
            try {
              const bal = await getIgnisBalance(acc.address);
              bMap.set(acc.address, bal ? parseFloat(bal) : 0);
            } catch {
              bMap.set(acc.address, 0);
            }
          }),
        );
        if (aborted) return;
        balanceMapRef.current = bMap;

        // Find wealthiest with keys in codex.
        const sorted = [...eligible]
          .map((acc) => ({ acc, ignis: bMap.get(acc.address) ?? 0 }))
          .sort((a, b) => b.ignis - a.ignis);

        const wealthiest = pickWealthiestControllable(sorted, codexKeys) ?? primeAccount;
        wealthiestRef.current = {
          account: wealthiest,
          ignis: bMap.get(wealthiest.address) ?? 0,
        };

        // Select based on the setting.
        if (selectionMode === "wealthiest") {
          selectPatron(wealthiest, LABELS.wealthiest);
        } else if (selectionMode === "prime") {
          selectPatron(primeAccount, LABELS.prime);
        } else {
          selectPatron(residentAccount ?? primeAccount, LABELS.resident);
        }
        setNoViablePatron(false);
        setIsReady(true);
      } catch {
        setPatronMode("prime");
        setPatronLabel(LABELS[selectionMode]);
        setIsReady(true);
      }
    })();
    return () => {
      aborted = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionMode, primeAccount?.address, accounts.length, selectPatron]);

  // ── Fallback check (called externally when ignisCost is known) ────────────
  const checkFallback = useCallback(
    (ignisCost: number) => {
      if (userOverrideRef.current) return; // User chose manually — don't override.
      if (ignisCost <= 0 || !patronAccount) return;
      const currentBalance =
        balanceMapRef.current.get(patronAccount.address) ??
        patronIgnisBalance ??
        0;

      if (currentBalance >= ignisCost) {
        setNoViablePatron(false);
        return;
      }

      // Current patron insufficient → try wealthiest.
      const w = wealthiestRef.current;
      if (
        w &&
        w.ignis >= ignisCost &&
        w.account.address !== patronAccount.address
      ) {
        selectPatron(w.account, `${LABELS[selectionMode]} → ${LABELS.wealthiest}`);
        setNoViablePatron(false);
        return;
      }

      // Wealthiest also insufficient → stay on current but mark red.
      setNoViablePatron(true);
    },
    [patronAccount, patronIgnisBalance, selectionMode, selectPatron],
  );

  // Fetch the selected patron's IGNIS balance.
  useEffect(() => {
    if (!patronAccount?.address) {
      setPatronIgnisBalance(null);
      return;
    }
    let aborted = false;
    getIgnisBalance(patronAccount.address)
      .then((b) => {
        if (!aborted) setPatronIgnisBalance(b ? parseFloat(b) : null);
      })
      .catch(() => {});
    return () => {
      aborted = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patronAccount?.address]);

  return {
    patronMode,
    setPatronMode: setPatronModeWithOverride,
    patronAccount,
    selectedCustomAccount,
    setSelectedCustomAccount,
    patronIgnisBalance,
    isReady,
    patronLabel,
    noViablePatron,
    checkFallback,
    autoSelectBestPatron: false,
  };
}
