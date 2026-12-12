/**
 * useEligiblePatronAccount — ONE patron slot, filtered by what this codex can
 * actually pay with.
 *
 * The companion to {@link useMasterPatronAccount}, and the reason it is a
 * second hook rather than a change to that one: `useMasterPatronAccount`
 * answers "WHICH account is the master", which is also what the DISPLAY
 * surfaces ask (`masterOuronetAccountName`, the Prime label, `DualApiPanel`'s
 * row prefill). Returning `null` from it for an unspendable master would
 * un-name the account rather than un-elect it as patron. So the identity
 * answer stays whole and the PATRON answer is taken through here.
 *
 * ## Why one hook per SLOT instead of a resolver for all three
 *
 * The nine CFM modals each resolve their patron as
 *
 *     if (patronMode === "prime")    return primeAccount;
 *     if (patronMode === "resident") return <the modal's own resident>;
 *     return selectedCustomAccount ?? primeAccount;
 *
 * and "the modal's own resident" is three different things across the nine —
 * the subject prop for six of them, the codex's ACTIVE account for
 * `RevokeDualLink` / `RenameDualLane` / `ActivateApolloPythiaKey`. A hook that
 * owned the whole ternary would have to take all three slots as arguments and
 * would still leave each modal re-expressing which account its resident is.
 * Filtering ONE account at a time composes into the existing shape with no
 * such negotiation, and it is the same call at both doors:
 *
 *     const eligiblePrime    = useEligiblePatronAccount(primeAccount);
 *     const eligibleResident = useEligiblePatronAccount(account);
 *
 * ## Both doors, because RESIDENT is the one reached by accident
 *
 * `isPatronEligible` first landed on the three POOL filters and the hook's
 * Prime slot (`usePatronAutoSelect`), which has no production consumer in this
 * package — the nine modals are the production patron path, and they tested
 * neither slot. An observational account is selectable as the active account,
 * the Resident slot IS the active account, and
 * `usePatronSelectionDefaults` makes `"resident"` the MOUNT-TIME default
 * whenever `patronSelectionMode === "resident"`: no deliberate act is needed to
 * arrive at a patron this codex cannot pay with. The fee is then collected from
 * the patron's `k:` konto, whose `keys-all` guard is enforced BARE inside the
 * module, so the transaction builds, submits and dies on mainnet with
 * `Keyset failure ( keys-all )` after the owner has committed — the 1.9.1
 * failure `isPatronEligible` exists to prevent (design H3).
 *
 * `null` is the honest answer and not a new state for any consumer: the
 * Resident slot could always return it (no active account), so every modal
 * already renders "—" / `noViablePatron` rather than submitting.
 *
 * SEED-DERIVED accounts are untouched — see {@link isPatronEligible}, which
 * owns the rule. Only an account added by address is gated, and only on its
 * PAYMENT key.
 */

import { useMemo } from "react";
import { useCodex } from "../../hooks/index.js";
import { isPatronEligible } from "./usePatronAutoSelect.js";
import type { AccountControlCodexKeys } from "../../accounts/accountControl.js";
import type { IOuroAccount } from "../../types/entities.js";

/** The codex key material the eligibility answer is computed against,
 *  memoized so {@link isPatronEligible} is not handed a fresh object on every
 *  render. Module-private: the cfm zones already hold both slices through
 *  `useWallet()` and call the predicate directly. */
function usePatronEligibilityKeys(): AccountControlCodexKeys {
  const { kadenaSeeds, pureKeypairs } = useCodex();
  return useMemo(() => ({ kadenaSeeds, pureKeypairs }), [kadenaSeeds, pureKeypairs]);
}

/**
 * `account` itself when it may be the patron, `null` when it may not.
 *
 * Returns the ELEMENT ITSELF, never a copy, so callers can keep comparing
 * patron candidates by identity (which is how `patronMode` round-trips a
 * selection back to `"prime"` / `"resident"`).
 */
export function useEligiblePatronAccount(
  account: IOuroAccount | null | undefined,
): IOuroAccount | null {
  const keys = usePatronEligibilityKeys();
  return useMemo(
    () => (isPatronEligible(account, keys) ? account ?? null : null),
    [account, keys],
  );
}
