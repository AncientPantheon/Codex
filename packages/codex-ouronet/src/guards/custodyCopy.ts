/**
 * WHAT CUSTODY ACTUALLY MEANS, IN WORDS A USER CAN ACT ON — one source, three surfaces.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 * The toggle at activation, the tag in the accounts list and the grant/revoke papyrus all have
 * to describe the SAME arrangement. Written three times it would be described three ways, and
 * the one that gets read is whichever the user happens to be looking at — so a disclaimer that
 * is accurate in the papyrus and loose in the tooltip is just an inaccurate disclaimer with
 * extra steps.
 *
 * ## The owner's draft was right about the payment key and wrong about the consequence
 *
 * Owner, 2026-12-18: *"this wont allow him to spend from your Payment Key, which holds native
 * stoa Tokens, this means i wont be able to wrap native stoa tokens, but i would be able to
 * unwrap them (needs checking)"*.
 *
 * Checked, against the deployed source:
 *
 *  - WRAPPING is barred, and for the reason given. `LIQUID::C_WrapStoa` debits the user's own
 *    native STOA account, and `coin`'s `DEBIT` enforces that account's own keyset
 *    (`coin-live.pact:139`) — which custody does not touch.
 *  - UNWRAPPING is permitted. `C_UnwrapStoa`'s native leg debits LIQUID's own
 *    capability-guarded account, so the only authority it needs is the Ouronet guard
 *    (`09_TFT.pact:520`).
 *  - AND THE PAYOUT ADDRESS CAN BE CHANGED. `C_RotateStoa` is gated by `DALOS|F>OWNER` —
 *    the same Ouronet guard and nothing else. So a custodian can point unwraps at an address
 *    of their choosing and then unwrap to it.
 *
 * That last one is not in the owner's draft and changes what the disclaimer has to say. "He
 * cannot touch your STOA" is false; "he cannot spend the native STOA sitting in your payment
 * key" is true. A disclaimer that overstates the protection is worse than none, because it is
 * the thing the user relies on instead of thinking.
 */

/** The short label on the accounts-list tag. */
export const CUSTODY_TAG_LABEL = "Admin custody";

/** The tag's colour, matching the "this is a chain-shape fact" family in the row. */
export const CUSTODY_TAG_COLOR = "#f59e0b";

/**
 * THE FULL DISCLAIMER. Shown behind the activation toggle and in the grant papyrus.
 *
 * Ordered worst-first on purpose: what they gain is the reason they are here and needs no
 * help landing, whereas what they give up is the part a hopeful reader skims. The limits come
 * last because they are the reassurance, and reassurance read before the risk is read instead
 * of it.
 */
export const CUSTODY_DISCLAIMER = [
  "GRANTING THIS PUTS YOUR OURONET ACCOUNT UNDER THE OURONET MASTER ADMIN'S CONTROL, "
  + "ALONGSIDE YOUR OWN. Not instead of yours — your key keeps working exactly as it does now, "
  + "and you can revoke this at any time from this same screen without anyone's permission.",

  "WHAT THE MASTER ADMIN WILL BE ABLE TO DO: everything you can do on Ouronet. Move your "
  + "tokens, stake and unstake them, forge Vesta, claim your rewards, enter and leave pools, "
  + "and sign any other Ouronet operation on your behalf — without asking you first.",

  "WHY YOU MIGHT WANT IT: so your positions can be kept optimised — staking, compounding, "
  + "claiming and rebalancing done for you when you do not have the time to do it yourself.",

  "ONLY DO THIS IF YOU TRUST THE OURONET MASTER ADMIN WITH THE ASSETS IN THIS ACCOUNT. This is "
  + "not a limited permission and it is not supervised. There is no spending cap, no whitelist "
  + "of allowed actions and no approval step.",

  "WHAT IT DOES NOT GIVE: it cannot spend the native STOA held by your Payment Key. That key "
  + "has its own keyset, which this does not change — so the Master Admin cannot WRAP your "
  + "native STOA into Ouronet.",

  "BUT BE CLEAR ABOUT THE OTHER DIRECTION: it CAN unwrap your wrapped STOA back out to native "
  + "STOA, and it can change which address your account pays out to. Treat anything already "
  + "inside Ouronet as reachable.",
] as const;

/** The same thing in one line, for a tooltip that has no room for the full text. */
export const CUSTODY_DISCLAIMER_SHORT =
  "The Ouronet Master Admin can perform any Ouronet action on this account — moving, staking, "
  + "forging and claiming — without asking. It cannot spend your Payment Key's native STOA, but "
  + "it can unwrap what is already inside Ouronet. Revocable by you at any time.";

/** What the tag's hover card says, per state. Keyed to `CustodyState`. */
export const CUSTODY_STATE_COPY = {
  held:
    "THIS ACCOUNT IS UNDER OURONET MASTER ADMIN CUSTODY. The Master Admin's key is in your "
    + "account's guard and can open it on its own, so it can sign any Ouronet operation here "
    + "without you. You can remove it yourself — see Remove Ouronet Master Custody under Guard.",
  "co-signer":
    "THE OURONET MASTER ADMIN'S KEY IS IN THIS GUARD BUT CANNOT ACT ALONE. Your guard needs "
    + "more than one signature, so that key is a co-signer rather than a custodian — it cannot "
    + "move anything by itself.",
  /* NARROWED during review: this used to say "under your control alone," a stronger guarantee
     than `readCustody`'s "none" state actually establishes — it only proves the ADMIN key
     specifically is absent, not that no OTHER co-signer could also act alone (e.g. a `keys-any`
     guard over [user, someOtherKey]). Matches `readCustody`'s own `why` string for this state
     rather than a reading it does not back, per this module's own standard two paragraphs up:
     "a disclaimer that overstates the protection is worse than none." Currently unwired — no
     surface renders `.none` yet — but kept accurate ahead of whichever one does. */
  none:
    "THE OURONET MASTER ADMIN'S KEY IS NOT IN THIS ACCOUNT'S GUARD.",
  unknown:
    "THE CONTROL STATE OF THIS ACCOUNT COULD NOT BE DETERMINED — its guard could not be read "
    + "back from the chain, or it is in a shape this app does not recognise. This is NOT the "
    + "same as 'no custody': treat it as unanswered.",
} as const;

/**
 * SEPARATE, AND MORE URGENT THAN CUSTODY. A guard satisfied by zero signatures is open to
 * anyone at all, not merely to somebody identifiable.
 */
export const OPEN_TO_ANYONE_WARNING =
  "ANYONE CAN OPERATE THIS ACCOUNT. Its guard is satisfied with no signature whatsoever — the "
  + "predicate needs fewer signatures than it has keys to spare. Rotate the guard immediately.";
