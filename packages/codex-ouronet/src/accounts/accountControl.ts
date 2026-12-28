/**
 * THE capability primitive (design D3) — what this codex can actually sign
 * for one Ouronet account.
 *
 * Pure: an account plus the codex's key material in, six booleans and one
 * sentence out. No chain reads, no decryption, no store access — so every
 * surface (patron eligibility, the account row, the selector, the
 * `useAccountControl` hook) can branch on ONE answer instead of each
 * rebuilding it.
 *
 * ## Capability-gated, never provenance-gated
 *
 * Nothing here is disabled because an account was added by address. The
 * chain splits authority in two and so does this module:
 *
 *   - the account's on-chain GUARD keys authorize CONTROL — stake, sets,
 *     forge, nonces, StoicTag;
 *   - its registered PAYMENT key (`DALOS.UR_AccountStoa`) authorizes
 *     SPENDING — STOA/Unity transfers and fees.
 *
 * A codex can hold either, both or neither, and "neither" is equally true of
 * a seed-derived account whose keys were removed. An Ouronet account's own
 * `secret`/`backup` never sign anything (they are DALOS key material, not
 * StoaChain signers), which is why a keyless entry needs no read-only mode:
 * `guard: null` yields an empty signer list and is refused by the same code
 * that refuses any other unsignable account.
 *
 * ## `guardKnown` / `paymentKnown` — unknown is not "no"
 *
 * A freshly added observational row has `guard: null` and no ledger until the
 * ordinary account-selector sync fills them in. Reporting that as "you hold
 * no keys for this account" makes its buttons flicker from unreachable to
 * usable one sync later, which reads as a bug. So the two "do we even know
 * yet" bits are returned alongside the two capability bits, and
 * {@link describeAccountControl} emits a distinct still-reading sentence for
 * `!guardKnown`.
 */

import { analyzeGuard, buildCodexPubSet } from "@stoachain/stoa-core/guard";
import { guardIsEvaluable } from "../guards/guardIsEvaluable.js";
import type {
  IOuroAccount,
  IPureKeypair,
  IStoaChainSeed,
} from "../types/entities.js";
import {
  isObservationalAccount,
  resolveOuroAccountLedger,
} from "../types/entities.js";

/** The codex-side key material the answer is computed against — the same two
 *  slices `InternalCodexResolver.listCodexPubs` and
 *  `zbom/patron/usePatronAutoSelect.ts:43` feed `buildCodexPubSet`. */
export interface AccountControlCodexKeys {
  kadenaSeeds: IStoaChainSeed[] | undefined;
  pureKeypairs?: IPureKeypair[] | undefined;
}

export interface AccountControl {
  /** Added by address, with no derivation — {@link isObservationalAccount},
   *  which accepts the legacy `isObserved` key too (design D2). NOT the
   *  informal "observational" styling APOLLO accounts already carry (D6c). */
  observational: boolean;
  /** The account's on-chain guard is on record AND evaluable — i.e. it
   *  carries an inline, non-empty key list. `false` means NOT KNOWN YET,
   *  never "the guard is empty": see {@link guardUnresolvedRef}. */
  guardKnown: boolean;
  /** The keyset REFERENCE name this account's guard points at, when the
   *  guard is a reference that has not been resolved to keys yet (the raw
   *  chain shape `{ keysetref: { ns, ksn } }` that `hydrate` stores
   *  verbatim). `null` whenever the guard is evaluable or absent. Named so a
   *  surface can say WHICH read is outstanding rather than implying the sync
   *  is still in flight. */
  guardUnresolvedRef: string | null;
  /** The codex satisfies that guard — control operations will sign. */
  canControl: boolean;
  /** A registered payment key is on record. `false` means NOT SYNCED YET. */
  paymentKnown: boolean;
  /** The codex holds the payment key — spending and fees will sign. */
  canSpend: boolean;
  /** One user-facing sentence naming which state the user is in, or `null`
   *  for a seed-derived account (which gets no provenance commentary at
   *  all — the existing surfaces already report its keys honestly). */
  limitation: string | null;
}

/**
 * The bare public key behind a StoaChain payment-key ADDRESS.
 *
 * Mirror of `state/store.ts:2680`, this repo's own encoding of the two forms
 * a payment key is stored in: `seedType === "stoic" ? paymentPublicKey :
 * `k:${paymentPublicKey}`` — a stoic seed's address IS the bare key, every
 * other seed's carries the `k:` sigil. Every key in the codex pub set is
 * bare, so the address has to reduce to bare before it can be matched, and
 * the sigil is stripped ONLY when present (an unconditional `slice(2)` turns
 * a stoic address into a 62-char stub that matches nothing).
 *
 * Mirrored rather than shared, the same way
 * `internal/LegacyPrimeMigrationWizard.tsx:2897` mirrors
 * `internal/outstandingKeyChanges.ts:66`: both copies are module-private and
 * promoting one would mean editing a file this change has no business in.
 */
function bareKeyFromAddress(keyOrAddr: string): string {
  return keyOrAddr.startsWith("k:") ? keyOrAddr.slice(2) : keyOrAddr;
}

/**
 * The keyset-REFERENCE name behind a guard that has not been resolved to
 * keys, or `null` when there is no such annotation.
 *
 * Tolerant mirror of `guards/resolveGuardKeys.ts`'s `keysetRefNameOf`
 * (bare string or `{ns, ksn}` pair, under either spelling, never throwing).
 * MIRRORED RATHER THAN IMPORTED on purpose: that module reaches
 * `ui/internal/GuardTree.js` for `detectGuardKind`, so importing from it
 * would pull a React component into this pure primitive — which the patron
 * filter and every headless consumer load. Promoting `keysetRefNameOf` into
 * a leaf module is the right fix and is its own task.
 */
function unresolvedKeysetRefOf(guard: unknown): string | null {
  if (typeof guard !== "object" || guard === null) return null;
  const g = guard as Record<string, unknown>;
  for (const key of ["keysetRef", "keysetref"]) {
    const raw = g[key];
    if (typeof raw === "string" && raw.length > 0) return raw;
    if (typeof raw === "object" && raw !== null) {
      const { ns, ksn } = raw as Record<string, unknown>;
      if (typeof ns === "string" && typeof ksn === "string" && ns && ksn) {
        return `${ns}.${ksn}`;
      }
    }
  }
  return null;
}

/**
 * Can `analyzeGuard`'s answer be trusted for this guard?
 *
 * ONLY when the guard carries a non-empty inline key list. `analyzeGuard`
 * derives its threshold from `guard.keys`, so a guard with no keys gets
 * threshold 0 — and holding zero keys satisfies a threshold of zero.
 * Measured against the real stoa-core with an EMPTY pub set, all three of
 * these return `satisfied: true`:
 *
 *     { pred: "keys-all", keys: [] }
 *     { keysetref: { ns, ksn } }        <- the raw chain shape
 *     {}
 *
 * So the emptiness check is not defensive tidying; without it this module
 * would report full control over an account the codex cannot sign for, and
 * the contradiction would surface as a `Keyset failure` at submit time.
 *
 * Promoted to `guards/guardIsEvaluable.ts` — a leaf module with no React import — so other
 * headless callers can share this exact rule instead of re-deriving it. Imported above.
 */

const UNRESOLVED_REF = (ref: string) =>
  `Added by address, and guarded by the keyset reference ${ref} — that ` +
  `reference has to be resolved to its keys before what you can do with ` +
  `this account is settled.`;

const STILL_READING =
  "This account was added by address and is still reading from chain — its " +
  "guard and payment key are not known yet, so what you can do with it is " +
  "not settled.";

const FULLY_USABLE =
  "Added by address, but this codex holds both its guard and its payment " +
  "key — it behaves as one of your own accounts.";

const CONTROL_ONLY =
  "Added by address: this codex holds its guard keys, so you can control it " +
  "(stake, sets, nonces, StoicTag), but not its payment key, so it cannot " +
  "spend or pay its own fees.";

const SPEND_ONLY =
  "Added by address: this codex holds its payment key, so it can spend and " +
  "pay fees, but not its guard keys, so it cannot control the account.";

const WATCHING_ONLY =
  "Watching only: this account was added by address and this codex holds " +
  "neither its guard keys nor its payment key, so nothing can be signed " +
  "for it.";

/**
 * What this codex can do with `account`, given its key material.
 *
 * `null`/`undefined` accounts answer all-false rather than throwing:
 * `usePatronAutoSelect`'s prime slot is typed `IOuroAccount | null` and calls
 * straight through, and a throw there takes the patron selector down.
 */
export function describeAccountControl(
  account: IOuroAccount | null | undefined,
  keys: AccountControlCodexKeys,
): AccountControl {
  // THE THREE-ARGUMENT FORM. The middle slot is the flat `stoaChainAccounts`
  // mirror this package does not model (accounts live nested under
  // `seeds[].accounts[]`), and it is always `[]` here — but dropping the
  // THIRD argument silently omits every pure keypair from the set, which
  // reports a fully controllable account as unreachable. Same call shape as
  // `zbom/patron/usePatronAutoSelect.ts:43` and
  // `InternalCodexResolver.listCodexPubs`.
  const codexPubs = buildCodexPubSet(keys.kadenaSeeds, [], keys.pureKeypairs);

  const guard = account?.guard ?? null;
  // A guard is "known" only when it can actually be EVALUATED. An absent or
  // empty key list — including the unresolved keyset-ref shape the chain
  // really returns — makes `analyzeGuard` report satisfied with zero keys
  // held, so it must never reach `canControl`.
  const guardKnown = guardIsEvaluable(guard);
  const guardUnresolvedRef = guardKnown ? null : unresolvedKeysetRefOf(guard);
  const canControl = guardKnown && analyzeGuard(guard, codexPubs).satisfied;

  // Through `resolveOuroAccountLedger`, NEVER `account.stoaChainLedger`:
  // `DALOS.UR_AccountKadena` was renamed away and is dead on chain, while
  // every pre-v0.2.0 codex stores the live payment key under the legacy
  // `kadenaLedger` name (see that function's doc comment).
  const ledger = resolveOuroAccountLedger(account);
  const paymentKnown = ledger !== null;
  const canSpend = paymentKnown && codexPubs.has(bareKeyFromAddress(ledger));

  const observational = isObservationalAccount(account);

  return {
    observational,
    guardKnown,
    guardUnresolvedRef,
    canControl,
    paymentKnown,
    canSpend,
    limitation: observational
      ? limitationFor({ guardKnown, guardUnresolvedRef, canControl, canSpend })
      : null,
  };
}

/** The one sentence for an observational account's current state. */
function limitationFor(state: {
  guardKnown: boolean;
  guardUnresolvedRef: string | null;
  canControl: boolean;
  canSpend: boolean;
}): string {
  if (state.guardUnresolvedRef !== null) {
    return UNRESOLVED_REF(state.guardUnresolvedRef);
  }
  if (!state.guardKnown) return STILL_READING;
  if (state.canControl) return state.canSpend ? FULLY_USABLE : CONTROL_ONLY;
  return state.canSpend ? SPEND_ONLY : WATCHING_ONLY;
}

/** The minimum an account must carry for {@link canProveOwnership} to answer.
 *  Structurally satisfied by `IOuroAccount`, and narrow on purpose: the
 *  reveal modals and the Apollo verifier each hold a different slice of an
 *  account, and none of them should have to construct a whole one to ask. */
export type ProvableAccount = Partial<
  Pick<IOuroAccount, "secret" | "isObservational" | "isObserved">
>;

/**
 * Is there key material in this codex to PROVE this account with — i.e. can
 * `account.secret` be decrypted into something an ownership proof can
 * re-derive a keypair from (design H4)?
 *
 * Ask this BEFORE decrypting, never after catching. `smartDecrypt("")`
 * throws, and every surface downstream renders that throw as "wrong
 * password" or "could not decrypt the secret" — two alarming sentences,
 * neither true of an account that was added by address and never had a
 * secret. Catching the throw and rewording it is not the fix: it still
 * derives a 600k-iteration PBKDF2 key for an empty string, and it still
 * reports a non-event as a failure.
 *
 * Two independent reasons for `false`, deliberately both:
 *
 *   - OBSERVATIONAL — added by address, with no derivation. Checked FIRST
 *     and independently of `secret`, so a row that somehow carries leftover
 *     bytes (a hand-edited codex; the consumer's own pre-package
 *     add-by-address flow) is still never offered as provable: those bytes
 *     were not derived from THIS account's key material, so a "proof" built
 *     from them would be a false ownership claim rather than a failure.
 *   - an EMPTY `secret` — which a seed-derived account can legitimately have
 *     too (a stripped export, a row written before its secret was sealed).
 *     Provenance is not the question here; the presence of key material is.
 *
 * THE ONE DELIBERATE PROVENANCE GATE IN THIS MODULE, and the exception to
 * the file header's "capability-gated, never provenance-gated". It is an
 * exception because the question is different: not "can this codex sign for
 * the account" but "were these bytes derived from THIS account's own key
 * material" — and provenance is the only thing that can answer that. An
 * observational row is refused even if it somehow carries bytes, because a
 * proof built from them would be a false ownership claim rather than a
 * failure. Do NOT "simplify" this to the `secret.length > 0` check alone.
 * Note this is the account's OWN DALOS secret — not a
 * StoaChain signer — so it answers a different question from
 * {@link describeAccountControl}'s `canControl`/`canSpend`, which read the
 * on-chain guard and payment key. An account can be fully controllable and
 * still unprovable, and vice versa.
 */
export function canProveOwnership(
  account: ProvableAccount | null | undefined,
): boolean {
  if (!account) return false;
  if (isObservationalAccount(account)) return false;
  return typeof account.secret === "string" && account.secret.length > 0;
}
