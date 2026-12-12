/**
 * useMasterPatronAccount — WHICH account fills the ZBOM "Prime" patron slot.
 *
 * Every CFM modal with a Patron zone offers three patron slots: Prime,
 * Resident (the active account) and Custom. The Prime slot used to be
 * `accounts[0] ?? null`, repeated verbatim in nine modals plus
 * `usePatronAutoSelect`. On a SETTLED (migrated) codex position 0 is the
 * DISPLACED LEGACY PRIME, not the Codex Ouronet Master — and the patron is not
 * a label: it PAYS THE IGNIS and CONTRIBUTES THE SIGNING KEYS attached to the
 * transaction. So the wrong account paid and signed, which either fails
 * outright (its keys cannot satisfy the real patron's guard) or succeeds
 * against an account the owner never chose. The owner is running exactly such
 * a codex.
 *
 * ## The slot is still called "Prime"; what it MEANS has changed
 *
 * The user-facing vocabulary (`patronSelectionMode: "prime"`, the "Prime"
 * toggle in `PatronZonePattern2`, `usePatronAutoSelect`'s `"Codex Prime"`
 * label) is unchanged, deliberately — renaming user-visible copy is not this
 * hook's business. But the slot now resolves to the codex's **Codex Ouronet
 * Master**, by identity. Read "Prime" there as "the codex's own principal
 * account", which is what it always meant and what, before the eligibility
 * wizard existed, `accounts[0]` happened to be.
 *
 * ## The rule is `resolveMasterOuronetAccount`, not a new one
 *
 * codex-core's resolver is reused rather than re-expressed: settled
 * `codexMasterSeed.ouroAccountId` → `isPrime` → first NON-OBSERVATIONAL
 * account → first account of any kind. (The observational step is hazard H2 —
 * see `masterOuronetAccount.ts`'s "Why the fallback skips observational
 * accounts": an account added BY ADDRESS must never become the master by
 * sorting first, because the master is what pays and signs. An EXPLICIT
 * `isPrime` on such a row is still honoured — that is a deliberate user act —
 * and an all-observational codex still resolves its first account rather than
 * `null`, so a watch-only codex keeps an anchor.)
 *
 * WHAT THIS HOOK RETURNS IS NOT NECESSARILY AN ELIGIBLE PAYER. It answers
 * "which account is the master", and its result is consumed for NAMING as
 * much as for paying (`masterOuronetAccountName` in all nine modals,
 * `DualApiPanel`, `OuronetAccountsTab`). Use `useEligiblePatronAccount` for
 * the patron slot: returning `null` from here would un-NAME the master rather
 * than un-elect it as payer.
 *
 * A dangling id falls through, a falsy id counts as NOT SETTLED, and there is NO SEAL GATE —
 * "which account is the master" has to answer on an unsealed codex too. The
 * position-0 last resort is what keeps a codex that never migrated behaving
 * exactly as it does today.
 *
 * It is the SAME resolver `store.init()` uses to pick the active account and
 * `OuronetAccountsTab` uses to pick the gold master row, so the patron, the
 * active account and the pinned row cannot disagree about who the master is.
 *
 * ## Why a hook and not nine two-liners
 *
 * The nine modals do NOT share `usePatronAutoSelect` (it has no production
 * consumer in this package — verified by grep), so there was no single root to
 * fix; there were nine independent copies of the rule. This hook is that root,
 * now also consumed by `usePatronAutoSelect` itself, so the next change to the
 * rule lands once.
 */

import { useMemo } from "react";
import { resolveMasterOuronetAccount } from "@ancientpantheon/codex-core";
import { useCodex } from "../../hooks/index.js";
import type { IOuroAccount } from "../../types/entities.js";

/**
 * The account the "Prime" patron slot pays and signs with, or `null` when the
 * codex has no accounts at all. Returns the ELEMENT ITSELF out of `accounts`,
 * so callers can compare against it by identity (which is how the modals'
 * `patronMode` round-trips a selection back to `"prime"`).
 *
 * `accounts` is the modal's own prop rather than the store's `ouroAccounts`
 * because a modal is given the exact list it is offering in its Custom
 * dropdown, and the patron must come out of that same list.
 */
export function useMasterPatronAccount(
  accounts: readonly IOuroAccount[],
): IOuroAccount | null {
  const { codexMasterSeed } = useCodex();
  const settledMasterAccountId = codexMasterSeed?.ouroAccountId;
  return useMemo(
    // The type argument is EXPLICIT: `resolveMasterOuronetAccount` is generic
    // over its structural candidate type, and without it a `readonly
    // IOuroAccount[]` infers to the candidate interface and loses every other
    // field the caller needs off the returned row.
    () =>
      resolveMasterOuronetAccount<IOuroAccount>(
        accounts,
        settledMasterAccountId,
      ) ?? null,
    [accounts, settledMasterAccountId],
  );
}

/**
 * `codexMasterSeed.ouroAccountId` on its own — what the display-name rule
 * (`masterOuronetAccountName`) needs as `settledMasterAccountId`, and
 * `undefined` on a codex that never settled a master.
 *
 * Exposed beside the patron resolver because the modals that resolve a patron
 * are the same modals that name accounts, and reading the row twice through
 * two different hooks invites the two answers drifting apart.
 */
export function useSettledMasterAccountId(): string | undefined {
  const { codexMasterSeed } = useCodex();
  return codexMasterSeed?.ouroAccountId;
}
