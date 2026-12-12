/**
 * useOuroAccounts — CRUD over ouro (Ѻ./Σ.) accounts.
 *
 * CodexPrime protection (spec §B2) is enforced inside the store's
 * deleteOuroAccount action — throws CodexPrimeProtectedError when
 * called on the isPrime: true account. Consumers don't need a
 * separate guard here; the action handles it.
 *
 * isPrime auto-flagging on the first added account also happens in
 * the store action (so a fresh codex's CodexPrime is wired up
 * regardless of how the account was created — onboarding, restore,
 * etc.).
 */

import { useCodexStore } from "../provider/index.js";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import type { CodexStoreActions } from "@ancientpantheon/codex-ouronet/state";

/** The add-by-address action's exact signature, read off the store's own
 *  action surface rather than restated here — the args type lives Ouronet-side
 *  and this is a TYPE-ONLY import, so no value/reverse edge results (the same
 *  seam `CodexProvider.tsx` already uses for `CodexStore`). */
type AddObservationalAccount = CodexStoreActions["addObservationalOuroAccount"];

export interface OuroAccountsView {
  accounts: IOuroAccount[];
  addAccount: (account: IOuroAccount) => Promise<void>;
  updateAccount: (account: IOuroAccount) => Promise<void>;
  /** Throws CodexPrimeProtectedError if called on the CodexPrime account. */
  deleteAccount: (id: string) => Promise<void>;
  /** Add an account BY ADDRESS ALONE — no seed, no key material (design D6 of
   *  `docs/work/observational-ouronet-accounts/design.md`). `isSmart` and
   *  `originCurve` are read off the address prefix; `isActive` is left for the
   *  chain sync. Throws `CodexInvalidAddressError` (carrying the validator's
   *  user-facing sentence) on a malformed address, and
   *  `CodexObservationalClobberError` when the codex already holds that
   *  address SEED-DERIVED — both from the store action. */
  addObservationalAccount: AddObservationalAccount;
}

export function useOuroAccounts(): OuroAccountsView {
  const store = useCodexStore();
  const accounts = store((s) => s.ouroAccounts);
  const actions = store((s) => s.actions);

  return {
    accounts,
    addAccount: actions.addOuroAccount,
    updateAccount: actions.updateOuroAccount,
    deleteAccount: actions.deleteOuroAccount,
    addObservationalAccount: actions.addObservationalOuroAccount,
  };
}
