/**
 * OURONET MASTER ADMIN CUSTODY — reading it off a guard, and planning its removal.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 * WHERE THIS CAME FROM. The Kadena → StoaChain migration could not recreate accounts under
 * their original guards, because a guard is ENFORCED at deploy time and that would have meant
 * holding every user's key. Owner, 2026-12-18: *"What i did instead was add an Ouronet Admin
 * master key … and made a keyset for the migrated accounts with 2 keys, their key and this key
 * and used predicate keys-any."* Which worked, and left those accounts controllable by the
 * admin — *"i want to transform this into a feature"*, so that a user can SEE that state and
 * decide whether to keep or revoke it.
 *
 * ## Custody is NOT key membership, and that distinction is the whole module
 *
 * `keys.includes(MASTER)` is the obvious test and it is wrong three ways out of four. The same
 * key in the same list means something different under each predicate:
 *
 *   - `keys-any` over [user, master] .......... the master can act ALONE        → CUSTODY
 *   - `keys-all` over [user, master] .......... the master can do NOTHING alone → co-signer
 *   - `4-of-7` including master ................ one vote out of four needed    → co-signer
 *
 * Only the first is what the owner means by custody, and only the first is what the disclaimer
 * describes. Reporting the other two as "under custody" would be a false alarm on an account
 * that is actually safer than average; reporting them as "no custody" would hide a real
 * co-signer. They get their own answer.
 *
 * So the test is `minimumSignersFor(pred, keys.length) === 1 && keys.includes(MASTER)`, and the
 * minimum-signers table is read from the DEPLOYED predicate bodies rather than their labels.
 *
 * ## Unknown stays unknown
 *
 * `resolveGuardKeys.ts`'s header already states the invariant this module inherits and the
 * reason, which is not hypothetical: Secure Master Account treats "not in use" as grounds to
 * RELEASE a lock, so an empty key list from a flaky chain read would unlock the very keys
 * guarding the master account. An unresolvable keyset-ref therefore reports `"unknown"`. It
 * must never degrade to `"none"` — "we could not read your guard" and "your guard is clean"
 * are opposite answers and only one of them is safe to act on.
 */

import { detectGuardKind } from "../ui/internal/GuardTree.js";
import type { KeysetGuard, UserGuard } from "../ui/internal/GuardTree.js";
import { minimumSignersFor, isOpenToAnyone } from "./predicates.js";

/**
 * THE OURONET ADMIN MASTER KEY — the one from the migration.
 *
 * Declared here, in the package that owns the Ouronet account surface, because it had NO HOME
 * ANYWHERE: before this it existed only as a REPL signer fixture in the contract repo
 * (`Stage00a_StoaTests.repl`, `_chainsim.py`) and appeared nowhere in either UI codebase.
 *
 * IT IS A PUBLIC KEY AND NOTHING ELSE. Publishing it in a client bundle grants no authority —
 * authority is the private half, which is not here and never will be. What it buys is the
 * ability to tell a user the truth about their own account without asking a server.
 */
export const OURONET_MASTER_ADMIN_KEY =
  "1a4e15d3c51e0b73e92644600487ba8eaae312e1a178b91801d54e13c1b350a5";

/**
 * THE NAMED KEYSET THE ADMIN'S OWN BRANCH OF A GRANT COMPOSES AGAINST — the Demiurgoi
 * (namespace-governance) keyset, not `OURONET_MASTER_ADMIN_KEY` embedded directly. Owner's own
 * worked example (2026-12-19 handoff): `(keyset-ref-guard "ouronet-ns.dh_master-keyset")`, not a
 * raw-key keyset literal. Using the reference means a future admin-key rotation on THIS named
 * keyset (governed separately) propagates to every custodied account automatically — nothing
 * here has to re-rotate them one by one. Resolved generically through the same `resolveRef` every
 * other keyset-ref already goes through.
 */
export const OURONET_MASTER_KEYSET_REF = "ouronet-ns.dh_master-keyset";

/** The `U|G` combinators a composite account guard can be built from. */
export const GUARD_OF_ANY_FUN = "ouronet-ns.U|G.UEV_Any";
export const GUARD_OF_ALL_FUN = "ouronet-ns.U|G.UEV_All";

export type CustodyState =
  /** The master key can act ALONE on this account. This is what the toggle grants. */
  | "held"
  /** The master key is in the guard but CANNOT act alone — a co-signer, not a custodian. */
  | "co-signer"
  /** The master key is not in the guard at all. */
  | "none"
  /** The guard could not be read (unresolved keyset-ref, unrecognised shape). NOT `"none"`. */
  | "unknown";

export interface CustodyReading {
  readonly state: CustodyState;
  /** Plain-language reason, safe to show a user. */
  readonly why: string;
  /**
   * The guard is satisfied by ZERO signatures — open to anyone. Surfaced separately because it
   * is orthogonal to custody and strictly more urgent: whoever holds the master key is at least
   * identifiable.
   */
  readonly openToAnyone: boolean;
}


/** `(ouronet-ns.U|G.UEV_Any [g1 g2 …])` — the guard list Pact records as `args[0]`. */
function compositeMembers(g: UserGuard): readonly unknown[] | null {
  if (g.fun !== GUARD_OF_ANY_FUN && g.fun !== GUARD_OF_ALL_FUN) return null;
  const first = g.args?.[0];
  return Array.isArray(first) ? first : null;
}

/**
 * READ THE CUSTODY STATE OF ONE GUARD, of any shape.
 *
 * `resolveRef` expands a `(keyset-ref-guard …)`; omit it and a reference reports `"unknown"`
 * rather than being assumed clean. It is synchronous on purpose — the caller resolves refs
 * first (the account row already reads the guard from chain) so that this stays pure and the
 * tag can be computed during render without an await.
 */
export function readCustody(
  guard: unknown,
  resolveRef?: (qualifiedName: string) => { keys: readonly string[]; pred: string } | null,
): CustodyReading {
  const kind = detectGuardKind(guard);

  if (guard === null || guard === undefined) {
    return { state: "unknown", why: "no guard was read for this account", openToAnyone: false };
  }

  if (kind === "keyset") {
    const ks = guard as KeysetGuard;
    const total = ks.keys.length;
    const open = isOpenToAnyone(ks.pred, total);
    const min = minimumSignersFor(ks.pred, total);
    const has = ks.keys.includes(OURONET_MASTER_ADMIN_KEY);
    if (min === null) {
      return { state: "unknown", openToAnyone: open,
        why: `the predicate ${ks.pred} is not one this app knows, so what it permits cannot be stated` };
    }
    if (!has) {
      return { state: "none", openToAnyone: open,
        why: "the Ouronet Master Admin key is not in this account's guard" };
    }
    if (min === 1) {
      return { state: "held", openToAnyone: open,
        why: `the guard is ${ks.pred} over ${total} key(s), so the Ouronet Master Admin key alone opens it` };
    }
    return { state: "co-signer", openToAnyone: open,
      why: `the Ouronet Master Admin key is present, but ${ks.pred} needs `
         + `${min === "unsatisfiable" ? "a key count this predicate does not accept" : `${min} signatures`}`
         + ", so it cannot act alone" };
  }

  if (kind === "keyset-ref") {
    const ref = guard as { keysetref: { ns: string; ksn: string } };
    const name = `${ref.keysetref.ns}.${ref.keysetref.ksn}`;
    const described = resolveRef?.(name) ?? null;
    if (!described) {
      return { state: "unknown", openToAnyone: false,
        why: `this account is guarded by the named keyset ${name}, which could not be read` };
    }
    /* FOUND DURING ADVERSARIAL REVIEW (CONFIRMED HIGH). The composite grant resolves the
       admin's own leg through THIS named keyset specifically so that a future admin-key
       rotation on it is transparent (see this module's own header + `OURONET_MASTER_KEYSET_REF`'s
       doc comment) — but recursing into the generic "keyset" branch below would compare the
       resolved content against the FROZEN `OURONET_MASTER_ADMIN_KEY` constant, not against
       whatever key this named keyset CURRENTLY governs. If that keyset's governance ever
       rotates, every composite-granted account would silently flip from "held" to "none" even
       though the admin — via the new key, through this same reference — still has sole access.
       So this ONE keyset-ref is read by WHAT IT CURRENTLY GRANTS, not by whether it happens to
       contain today's snapshot of the admin key. Every OTHER keyset-ref (a user's own named
       keyset, e.g. `CustodiansVault`) is unaffected — still read generically below, exactly as
       before, since nothing about ITS content should ever be conflated with "custody". */
    if (name === OURONET_MASTER_KEYSET_REF) {
      const total = described.keys.length;
      const open = isOpenToAnyone(described.pred, total);
      const min = minimumSignersFor(described.pred, total);
      if (min === null) {
        return { state: "unknown", openToAnyone: open,
          why: `the predicate ${described.pred} on the Ouronet Master Admin's own keyset is not one this app knows` };
      }
      return min === 1
        ? { state: "held", openToAnyone: open,
            why: `the Ouronet Master Admin's own keyset (${name}) grants sole access, so it alone opens this guard` }
        : { state: "co-signer", openToAnyone: open,
            why: `the Ouronet Master Admin's own keyset (${name}) is present, but needs `
               + `${min === "unsatisfiable" ? "a key count this predicate does not accept" : `${min} signatures`}`
               + ", so it cannot act alone" };
    }
    return readCustody({ pred: described.pred, keys: [...described.keys] }, resolveRef);
  }

  if (kind === "user") {
    const ug = guard as UserGuard;
    const members = compositeMembers(ug);
    if (!members) {
      return { state: "unknown", openToAnyone: false,
        why: `this account is guarded by the custom guard ${ug.fun}, whose conditions this app cannot read` };
    }
    const readings = members.map(m => readCustody(m, resolveRef));
    if (ug.fun === GUARD_OF_ANY_FUN) {
      /* ANY member opening the guard is enough to open the guard. */
      if (readings.some(r => r.state === "held")) {
        return { state: "held", openToAnyone: readings.some(r => r.openToAnyone),
          why: "one branch of this account's composite guard is the Ouronet Master Admin key alone" };
      }
      if (readings.some(r => r.state === "unknown")) {
        return { state: "unknown", openToAnyone: false,
          why: "part of this account's composite guard could not be read" };
      }
      const cos = readings.find(r => r.state === "co-signer");
      /* `openToAnyone` is aggregated the SAME WAY regardless of which `state` is reported —
         found during review: this branch used to hardcode `false` here, discarding a real
         positive. Under UEV_Any, ANY branch independently satisfiable by zero signatures opens
         the WHOLE guard, whether or not a DIFFERENT branch also happens to carry the admin key
         as a co-signer — the two facts are orthogonal, same as `custodyCopy.ts`'s own framing of
         `OPEN_TO_ANYONE_WARNING` as "strictly more urgent than" custody either way. */
      return cos
        ? { state: "co-signer", openToAnyone: readings.some(r => r.openToAnyone), why: cos.why }
        : { state: "none", openToAnyone: readings.some(r => r.openToAnyone),
            why: "no branch of this account's composite guard carries the Ouronet Master Admin key" };
    }
    /* UEV_All: every member must pass, so no single key acts alone. */
    const present = readings.some(r => r.state === "held" || r.state === "co-signer");
    if (readings.some(r => r.state === "unknown")) {
      return { state: "unknown", openToAnyone: false,
        why: "part of this account's composite guard could not be read" };
    }
    /* Here the aggregation is `.every(...)`, not `.some(...)` — UEV_All requires EVERY branch to
       pass, so zero signatures only satisfies the WHOLE guard when EVERY branch is independently
       satisfiable by zero signatures; one branch demanding a real signature is enough to block
       "anyone" from opening it, regardless of what the other branches allow. */
    const allOpenToAnyone = readings.every(r => r.openToAnyone);
    return present
      ? { state: "co-signer", openToAnyone: allOpenToAnyone,
          why: "the Ouronet Master Admin key is one of several guards that must ALL pass" }
      : { state: "none", openToAnyone: allOpenToAnyone,
          why: "no part of this account's composite guard carries the Ouronet Master Admin key" };
  }

  if (kind === "capability") {
    return { state: "none", openToAnyone: false,
      why: "this account is guarded by a capability guard, which carries no keys" };
  }

  return { state: "unknown", openToAnyone: false,
    why: "this account's guard is in a shape this app does not recognise" };
}

/**
 * EVERY QUALIFIED KEYSET NAME REACHABLE FROM THIS GUARD — a direct `(keyset-ref-guard …)`, or
 * one nested inside a `UEV_Any`/`UEV_All` composite member, at any depth. Deduplicated.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 * WHY THIS WALKS THE WHOLE TREE rather than checking the top level only. The migration itself
 * composes `(UEV_Any [userGuard, masterKeyset])`, and `userGuard` can be anything a real account
 * ever had — including a named keyset, per the owner's own screenshot of `CustodiansVault`. A
 * caller (the expanded account view) uses this list to fire exactly the chain reads custody
 * needs and no more; it does not itself resolve anything; it does not throw on a guard shape it
 * does not recognise — an unrecognised shape just contributes no names, the same "find what you
 * can, guess at nothing" discipline `readCustody` itself follows one level up.
 */
export function collectKeysetRefNames(guard: unknown): string[] {
  const names = new Set<string>();

  const walk = (g: unknown): void => {
    const kind = detectGuardKind(g);
    if (kind === "keyset-ref") {
      const ref = g as { keysetref: { ns: string; ksn: string } };
      names.add(`${ref.keysetref.ns}.${ref.keysetref.ksn}`);
      return;
    }
    if (kind === "user") {
      const members = compositeMembers(g as UserGuard);
      members?.forEach(walk);
    }
    /* "keyset" and "capability" (and an unrecognised shape, kind === null) name no keyset. */
  };

  walk(guard);
  return [...names];
}

/**
 * One member of a `"composite"` `CustodyPlan` — mirrors
 * `@ouronet/ouronet-core`'s `RotateGuardCompositeMember` exactly (the plan is handed almost
 * directly to `rotateGuard`'s `compositeMembers`), so the execution layer (`rotateOps.ts`) needs
 * no translation step between the two.
 */
export type CustodyPlanCompositeMember =
  | { readonly kind: "keyset-ref"; readonly ref: string }
  | { readonly kind: "keyset"; readonly keys: string[]; readonly pred: string };

export type CustodyPlan =
  /** A new keyset can express the change. `safe: true` is always sound here. */
  | { kind: "keyset"; keys: string[]; pred: string; note: string }
  /** Rotate straight onto a named keyset-ref — no composite, no new keyset. */
  | { kind: "keyset-ref"; ref: string; note: string }
  /**
   * `(ouronet-ns.U|G.UEV_GuardOfAny|UEV_GuardOfAll [member, member, …])`, built ON CHAIN inside
   * the transaction (never constructed client-side — see `masterCustody.ts`'s module header and
   * the 2026-12-18/19 ruling this unblocks). `combinator: "any"` is what GRANTS custody (either
   * member may act alone); `"all"` is co-signers and is never produced for a grant.
   */
  | { kind: "composite"; members: CustodyPlanCompositeMember[]; combinator: "any" | "all"; note: string }
  /** The change is real but cannot be expressed safely at all — see `reason`. */
  | { kind: "needs-composite"; reason: string }
  /** Nothing to do. */
  | { kind: "no-change"; reason: string }
  /** Refused, with the reason to show the user. */
  | { kind: "refused"; reason: string };

/**
 * PLAN THE GUARD THAT GRANTS OR REVOKES CUSTODY.
 *
 * ────────────────────────────────────────────────────────────────────────────────────────────
 * WHAT IT WILL NOT DO, and this is the part that matters. "Simply add another key in the
 * keyset and use predicate keys-any" is correct for the single-key and `keys-any` accounts —
 * which is every account the migration touched — and DESTRUCTIVE for a threshold keyset:
 *
 *   - appending a key to `4-of-7` makes the keyset 8 keys, and the predicate body is
 *     `(and (= total 7) (>= signed 4))`, so the account becomes satisfiable BY NOBODY;
 *   - rewriting the predicate to `keys-any` instead keeps every key but silently demolishes
 *     the user's m-of-n security, turning a 4-signature threshold into 1.
 *
 * Both are one-way, so neither is chosen silently for a threshold guard. Until 2026-12-18 the
 * ONLY safe answer was `needs-composite` — `(U|G.UEV_GuardOfAny [theirGuard, masterKeyset])`
 * preserves an arbitrary predicate exactly, but was refused in the account-guard slot by
 * `DALOS.UEV_EnforceGuardProtocol`, which admitted only `k:`/`w:`/`r:` (a `create-user-guard`
 * derives `u:`).
 *
 * The owner has since ruled (2026-12-18, chain change `Deploy/PureV74`, mainnet 2026-12-19):
 * `u:` is now admitted alongside `k:`/`w:`/`r:`, SPECIFICALLY so this composite is installable.
 * `c:`/`m:`/`p:` were NOT touched and stay refused — a capability guard's "ownership" cannot be
 * shown to belong to any key holder, so an account rotated into one could never be recovered by
 * its sovereign; a user-guard differs in kind, closing over guards that CAN be held. So a
 * threshold keyset, and a keyset-ref, now return a `"composite"` plan for "add" instead of
 * `needs-composite` — see the `kind === "keyset-ref"` branch and the threshold case inside the
 * `kind === "keyset"` branch below.
 *
 * WHAT THE RULING DID NOT FIX: nesting. A composite guard is still REFUSED when the ACCOUNT
 * already has one (`kind === "user"`, `want === "add"`, below) — admitting `u:` makes a
 * composite installABLE, it does nothing to make a composite of a composite safe (Pact aborts
 * nested `create-user-guard` recursion). That refusal is unchanged by this ruling and must stay.
 */
export function planCustodyChange(
  guard: unknown,
  want: "add" | "remove",
  resolveRef?: (qualifiedName: string) => { keys: readonly string[]; pred: string } | null,
): CustodyPlan {
  const reading = readCustody(guard, resolveRef);
  if (reading.state === "unknown") {
    return { kind: "refused", reason: `${reading.why} — nothing may be rotated on a guard that cannot be read` };
  }
  if (want === "add" && reading.state === "held") {
    return { kind: "no-change", reason: "the Ouronet Master Admin already has access to this account" };
  }
  if (want === "remove" && reading.state === "none") {
    return { kind: "no-change", reason: "the Ouronet Master Admin has no access to this account" };
  }

  const kind = detectGuardKind(guard);

  if (kind === "keyset-ref") {
    const ref = guard as { keysetref: { ns: string; ksn: string } };
    const name = `${ref.keysetref.ns}.${ref.keysetref.ksn}`;
    if (want === "remove") {
      /* Reaching here on "remove" means the state check above did NOT short-circuit to
         "no-change" — i.e. the NAMED keyset itself grants the admin sole access directly (a
         keyset-governance fact, not something this feature granted). There is no safe action:
         rotating THIS account's guard cannot touch what the named keyset itself contains. */
      return { kind: "refused",
        reason: `this account points at the named keyset ${name}, which already grants the Ouronet `
              + "Master Admin access on its own terms — removing that is a change to the keyset's "
              + "own governance, not something rotating this account's guard can do" };
    }
    /* ADD. Wrap the account's own keyset-ref alongside the admin's — preserves the indirection
       (and whatever the named keyset governs) completely unchanged as one branch. */
    return { kind: "composite", combinator: "any",
      members: [
        { kind: "keyset-ref", ref: OURONET_MASTER_KEYSET_REF },
        { kind: "keyset-ref", ref: name },
      ],
      note: `your account's own guard (the named keyset ${name}) is preserved exactly; the Ouronet `
          + `Master Admin (via ${OURONET_MASTER_KEYSET_REF}) gains an additional, independent way `
          + "to act alone" };
  }

  if (kind === "user") {
    if (want === "add") {
      return { kind: "refused",
        reason: "this account already has a composite guard, and nesting one composite inside another "
              + "produces a guard NOBODY can satisfy — Pact aborts it as runtime recursion" };
    }
    /* REMOVE. Restore the account's ORIGINAL branch — never the current composite, and never a
       composite nested inside what we submit. This app only constructs grants as EXACTLY
       `UEV_GuardOfAny|UEV_GuardOfAll [adminBranch, originalBranch]` (admin first — see
       `OURONET_MASTER_KEYSET_REF`'s own callers), so a grant this app itself made is always
       identifiable by position: member[0] reads "held" on its own (the admin branch), member[1]
       is the thing to restore. Anything else — more than two members, or the admin not in the
       expected first position — is a shape this app did not build and will not guess at. */
    const ug = guard as UserGuard;
    const members = compositeMembers(ug);
    if (!members || members.length !== 2) {
      return { kind: "needs-composite",
        reason: "this account's composite guard has a shape this app did not build (expected exactly "
              + "two branches) and will not guess how to restore safely" };
    }
    const [first, second] = members;
    if (readCustody(first, resolveRef).state !== "held") {
      return { kind: "needs-composite",
        reason: "this account's composite guard does not have the Ouronet Master Admin as its first "
              + "branch, so this app cannot safely identify which branch to restore" };
    }
    const originalKind = detectGuardKind(second);
    if (originalKind === "keyset") {
      const orig = second as KeysetGuard;
      return { kind: "keyset", keys: [...orig.keys], pred: orig.pred,
        note: `your account will be restored to its original guard: ${orig.pred} over ${orig.keys.length} key(s)` };
    }
    if (originalKind === "keyset-ref") {
      const ref = second as { keysetref: { ns: string; ksn: string } };
      const name = `${ref.keysetref.ns}.${ref.keysetref.ksn}`;
      return { kind: "keyset-ref", ref: name,
        note: `your account will be restored to its original guard: the named keyset ${name}` };
    }
    return { kind: "needs-composite",
      reason: "this account's original branch (before custody was granted) is a shape this app cannot "
            + "restore safely" };
  }

  if (kind !== "keyset") {
    return { kind: "refused", reason: reading.why };
  }

  const ks = guard as KeysetGuard;
  const others = ks.keys.filter(k => k !== OURONET_MASTER_ADMIN_KEY);

  if (want === "remove") {
    if (others.length === 0) {
      return { kind: "refused",
        reason: "the Ouronet Master Admin key is the ONLY key on this account. Removing it would leave "
              + "an account nobody can open; add your own key first" };
    }
    /* The user's own predicate is restored where it still fits the smaller list, because the
       master key was ADDED to it -- `keys-any` over [user, master] came from `keys-all` over
       [user] just as often as from `keys-any`. Falling back to `keys-any` on a single remaining
       key is identical in meaning to `keys-all` on it, so either spelling is honest there. */
    const pred = others.length === 1 ? "keys-all" : ks.pred;
    const min = minimumSignersFor(pred, others.length);
    if (min === null || min === "unsatisfiable" || min === 0) {
      return { kind: "needs-composite",
        reason: `removing the key would leave ${others.length} key(s) under ${pred}, which `
              + (min === 0 ? "no signature at all would satisfy" : "that predicate cannot satisfy") };
    }
    return { kind: "keyset", keys: others, pred,
      note: `your account will be guarded by ${others.length} key(s) under ${pred}` };
  }

  /* ADD. Only safe to express as a PLAIN keyset where the result keeps the user's own ability
     to act alone (a single key, or an already-`keys-any` list — appending there is lossless).
     Anything else (a real m-of-n threshold, or a predicate no key count can ever satisfy) now
     composes instead of refusing — the threshold travels as its OWN branch, byte-for-byte
     unchanged, so there is nothing left to demolish or break. */
  const min = minimumSignersFor(ks.pred, ks.keys.length);
  if (min === null) {
    return { kind: "refused", reason: reading.why };
  }
  if (min !== 1) {
    return { kind: "composite", combinator: "any",
      members: [
        { kind: "keyset-ref", ref: OURONET_MASTER_KEYSET_REF },
        { kind: "keyset", keys: [...ks.keys], pred: ks.pred },
      ],
      note: `your account's existing ${ks.pred} guard over ${ks.keys.length} key(s) is preserved exactly; `
          + `the Ouronet Master Admin (via ${OURONET_MASTER_KEYSET_REF}) gains an additional, independent `
          + "way to act alone" };
  }
  return { kind: "keyset", keys: [...ks.keys, OURONET_MASTER_ADMIN_KEY], pred: "keys-any",
    note: "your own key keeps opening the account by itself; the Ouronet Master Admin key will too" };
}
