/**
 * CUSTODY IS NOT KEY MEMBERSHIP — the tests that keep that true.
 *
 * Owner, 2026-12-18, describing the migration: *"made a keyset for the migrated accounts with 2
 * keys, their key and this key and used predicate keys-any"* — and asking for a button that
 * *"would detect if the current guard has the key"*. Detecting the KEY is the easy half and the
 * wrong one: the same key under `keys-all` or `4-of-7` is a co-signer who can do nothing alone.
 */
import { describe, it, expect } from "vitest";
import {
  readCustody, planCustodyChange, collectKeysetRefNames,
  OURONET_MASTER_ADMIN_KEY, OURONET_MASTER_KEYSET_REF, GUARD_OF_ANY_FUN, GUARD_OF_ALL_FUN,
} from "../src/guards/masterCustody.js";
import { minimumSignersFor, isOpenToAnyone, isPredAvailable } from "../src/guards/predicates.js";

const M = OURONET_MASTER_ADMIN_KEY;
const U = "aaaa1111bbbb2222cccc3333dddd4444eeee5555ffff6666aaaa7777bbbb8888";
const ks = (keys: string[], pred: string) => ({ keys, pred });
const STOIC = "stoa-ns.stoic-predicates.";

describe("minimumSignersFor — read from the deployed predicate bodies", () => {
  it("matches the on-chain arithmetic", () => {
    expect(minimumSignersFor("keys-any", 2)).toBe(1);
    expect(minimumSignersFor("keys-all", 2)).toBe(2);
    expect(minimumSignersFor("keys-2", 3)).toBe(2);
    // `keys-1` is documented "Exactly 1" and implemented `(> signed 0)` -- at LEAST one.
    expect(minimumSignersFor(`${STOIC}keys-1`, 5)).toBe(1);
    // `(> signed (/ total 2))` with Pact's TRUNCATING integer divide.
    expect(minimumSignersFor(`${STOIC}at-least-51pct`, 7)).toBe(4);
    expect(minimumSignersFor(`${STOIC}at-least-51pct`, 8)).toBe(5);
    expect(minimumSignersFor(`${STOIC}at-least-66pct`, 9)).toBe(6);
    expect(minimumSignersFor(`${STOIC}keys-4-of-7`, 7)).toBe(4);
  });

  /** The m-of-n predicates assert an EXACT total, which is why appending a key is destructive. */
  it("reports an m-of-n keyset with the wrong key count as unsatisfiable", () => {
    expect(minimumSignersFor(`${STOIC}keys-4-of-7`, 8)).toBe("unsatisfiable");
    expect(minimumSignersFor(`${STOIC}keys-2-of-3`, 4)).toBe("unsatisfiable");
  });

  it("never guesses at an unknown predicate", () => {
    expect(minimumSignersFor("ouronet-ns.whatever.my-pred", 3)).toBeNull();
  });

  /**
   * MEASURED IN THE SANDBOX with `(env-sigs [])`: both of these returned `true` from
   * `enforce-keyset` with NO signature present, while `all-but-one` over 2 keys refused.
   */
  it("reports the zero-signature combinations as open to anyone", () => {
    expect(isOpenToAnyone(`${STOIC}all-but-one`, 1)).toBe(true);
    expect(isOpenToAnyone(`${STOIC}all-but-two`, 2)).toBe(true);
    expect(isOpenToAnyone(`${STOIC}all-but-one`, 2)).toBe(false);
    expect(minimumSignersFor(`${STOIC}all-but-one`, 2)).toBe(1);
  });

  /** And the picker must no longer OFFER them -- this is the regression guard on the fix. */
  it("the guard picker refuses the key counts that produce an open guard", () => {
    expect(isPredAvailable(`${STOIC}all-but-one`, 1)).toBe(false);
    expect(isPredAvailable(`${STOIC}all-but-two`, 2)).toBe(false);
    expect(isPredAvailable(`${STOIC}all-but-one`, 2)).toBe(true);
    expect(isPredAvailable(`${STOIC}all-but-two`, 3)).toBe(true);
  });
});

describe("readCustody", () => {
  it("the migration shape is custody", () => {
    const r = readCustody(ks([U, M], "keys-any"));
    expect(r.state).toBe("held");
    expect(r.why).toContain("alone");
  });

  it("the SAME key under keys-all is a co-signer, not a custodian", () => {
    const r = readCustody(ks([U, M], "keys-all"));
    expect(r.state).toBe("co-signer");
  });

  it("the same key inside a 4-of-7 is a co-signer", () => {
    const seven = [M, "k1", "k2", "k3", "k4", "k5", "k6"];
    expect(readCustody(ks(seven, `${STOIC}keys-4-of-7`)).state).toBe("co-signer");
  });

  it("an ordinary account reads as none", () => {
    expect(readCustody(ks([U], "keys-all")).state).toBe("none");
  });

  /** A single-key keyset of the master alone IS custody — `keys-all` over one key is one key. */
  it("master as the only key is custody", () => {
    expect(readCustody(ks([M], "keys-all")).state).toBe("held");
  });

  it("reads a composite guard through its branches", () => {
    const composite = { fun: GUARD_OF_ANY_FUN, args: [[ks([U], "keys-all"), ks([M], "keys-all")]] };
    expect(readCustody(composite).state).toBe("held");
    const clean = { fun: GUARD_OF_ANY_FUN, args: [[ks([U], "keys-all"), ks(["other"], "keys-all")]] };
    expect(readCustody(clean).state).toBe("none");
  });

  it("a UEV_All composite makes the master a co-signer, never a custodian", () => {
    const all = { fun: GUARD_OF_ALL_FUN, args: [[ks([U], "keys-all"), ks([M], "keys-all")]] };
    expect(readCustody(all).state).toBe("co-signer");
  });

  /**
   * FOUND DURING REVIEW: the `co-signer` branch under `UEV_Any` used to hardcode
   * `openToAnyone: false`, discarding a real positive — `OPEN_TO_ANYONE_WARNING` is "strictly
   * more urgent than" custody and orthogonal to it, so a co-signer reading must not suppress it.
   * `all-but-one` over a 1-key keyset is a real, reachable "co-signer AND open to anyone"
   * reading: `minimumSignersFor` returns 0 (not 1), so it never qualifies as "held", but
   * `isOpenToAnyone` is independently true for the same reason.
   */
  it("a co-signer branch's own openToAnyone is not dropped under UEV_Any", () => {
    const composite = { fun: GUARD_OF_ANY_FUN, args: [[ks([M], `${STOIC}all-but-one`), ks(["other"], "keys-all")]] };
    const r = readCustody(composite);
    expect(r.state).toBe("co-signer");
    expect(r.openToAnyone).toBe(true);
  });

  /**
   * UEV_All's correct quantifier is `.every(...)`, not `.some(...)`: ALL branches must pass to
   * satisfy the composite, so zero signatures only satisfies the WHOLE guard when EVERY branch
   * is independently open — one branch demanding a real signature blocks "anyone" regardless of
   * what the rest allow.
   */
  it("UEV_All is open to anyone only when EVERY branch independently is", () => {
    const bothOpen = { fun: GUARD_OF_ALL_FUN, args: [[ks([M], `${STOIC}all-but-one`), ks(["other"], `${STOIC}all-but-one`)]] };
    expect(readCustody(bothOpen).openToAnyone).toBe(true);
    const onlyOneOpen = { fun: GUARD_OF_ALL_FUN, args: [[ks([M], `${STOIC}all-but-one`), ks(["other"], "keys-all")]] };
    expect(readCustody(onlyOneOpen).openToAnyone).toBe(false);
  });

  /**
   * UNKNOWN STAYS UNKNOWN. `resolveGuardKeys.ts`'s header records why this invariant exists:
   * downstream, "not in use" is grounds to RELEASE a lock, so a failed read degrading to
   * "clean" would unlock the keys guarding the master account.
   */
  it("an unresolvable keyset-ref is unknown, never none", () => {
    const ref = { keysetref: { ns: "ouronet-ns", ksn: "some-keyset" } };
    expect(readCustody(ref).state).toBe("unknown");
    expect(readCustody(ref, () => null).state).toBe("unknown");
  });

  it("a resolvable keyset-ref is read through", () => {
    const ref = { keysetref: { ns: "ouronet-ns", ksn: "k" } };
    expect(readCustody(ref, () => ({ keys: [U, M], pred: "keys-any" })).state).toBe("held");
    expect(readCustody(ref, () => ({ keys: [U], pred: "keys-all" })).state).toBe("none");
  });

  it("an unreadable custom guard is unknown, and a capability guard carries no keys", () => {
    expect(readCustody({ fun: "ouronet-ns.SOMETHING.weird", args: [] }).state).toBe("unknown");
    expect(readCustody({ cgName: "X", cgArgs: [], cgPactId: null }).state).toBe("none");
    expect(readCustody(null).state).toBe("unknown");
  });

  it("surfaces an open-to-anyone guard alongside the custody answer", () => {
    const r = readCustody(ks([U], `${STOIC}all-but-one`));
    expect(r.openToAnyone).toBe(true);
    expect(r.state).toBe("none");   // orthogonal facts, reported separately
  });

  /**
   * FOUND DURING ADVERSARIAL REVIEW (CONFIRMED HIGH): the composite grant resolves the admin's
   * own leg via `OURONET_MASTER_KEYSET_REF` ("ouronet-ns.dh_master-keyset") SPECIFICALLY so that
   * a future admin-key rotation on that named keyset is transparent — this module's own header
   * says so. But a generic keyset-ref resolution recurses into the plain "keyset" branch, whose
   * only admin test is `ks.keys.includes(OURONET_MASTER_ADMIN_KEY)` — a comparison against the
   * FROZEN constant, not the keyset's CURRENT content. If the named keyset's governance ever
   * rotates to a different key, every composite-granted account would flip from "held" to "none"
   * even though the admin (via the new key, through the SAME named keyset) still has sole
   * access — the opposite of fail-safe, directly contradicting this module's one stated purpose
   * (tell the user the truth about who controls their account).
   */
  describe("the admin's own named keyset (OURONET_MASTER_KEYSET_REF) tracks ITS CURRENT content, not a frozen key", () => {
    it("reports 'held' when the named keyset currently resolves to the admin's key (today's normal case)", () => {
      const resolveRef = (name: string) =>
        name === OURONET_MASTER_KEYSET_REF ? { keys: [M], pred: "keys-any" } : null;
      const r = readCustody({ keysetref: { ns: "ouronet-ns", ksn: "dh_master-keyset" } }, resolveRef);
      expect(r.state).toBe("held");
    });

    it("STILL reports 'held' after the named keyset's governance rotates to a DIFFERENT key — the whole point of resolving by reference", () => {
      const ROTATED_KEY = "f".repeat(64);
      const resolveRef = (name: string) =>
        name === OURONET_MASTER_KEYSET_REF ? { keys: [ROTATED_KEY], pred: "keys-any" } : null;
      const r = readCustody({ keysetref: { ns: "ouronet-ns", ksn: "dh_master-keyset" } }, resolveRef);
      // Pre-fix this returned "none" — ROTATED_KEY !== OURONET_MASTER_ADMIN_KEY — silently
      // claiming no custody on an account the (now-rotated) admin still fully controls.
      expect(r.state).toBe("held");
    });

    it("reports 'co-signer' when the named keyset's governance moves to a threshold (no longer sole access)", () => {
      const resolveRef = (name: string) =>
        name === OURONET_MASTER_KEYSET_REF ? { keys: [U, "f".repeat(64)], pred: "keys-all" } : null;
      const r = readCustody({ keysetref: { ns: "ouronet-ns", ksn: "dh_master-keyset" } }, resolveRef);
      expect(r.state).toBe("co-signer");
    });

    it("a DIFFERENT (non-master) named keyset is unaffected — still compared against the literal admin key", () => {
      const resolveRef = () => ({ keys: [U], pred: "keys-all" }); // no master key present
      const r = readCustody({ keysetref: { ns: "ouronet-ns", ksn: "some-other-keyset" } }, resolveRef);
      expect(r.state).toBe("none");
    });
  });

  /**
   * A FOREIGN (unnamespaced) keyset-ref — e.g. a Payment Key guarded by a keyset belonging to
   * another app/ecosystem, with no "ns." prefix — serialises as a bare STRING `keysetref`, not
   * `{ns, ksn}`. Found live: a Payment-Key Guard showed "unknown guard shape" for exactly this
   * shape while the account's own (namespaced) Guard resolved fine right next to it.
   */
  describe("a foreign/unnamespaced keyset-ref (bare-string keysetref, no ns prefix)", () => {
    it("resolves and reports 'held' the same as a namespaced ref", () => {
      const resolveRef = (name: string) =>
        name === "stoa-foundation-keyset" ? { keys: [M], pred: "keys-any" } : null;
      const r = readCustody({ keysetref: "stoa-foundation-keyset" }, resolveRef);
      expect(r.state).toBe("held");
    });

    it("reports 'unknown' when it cannot be read, same as a namespaced ref — never silently 'none'", () => {
      const r = readCustody({ keysetref: "stoa-foundation-keyset" }, () => null);
      expect(r.state).toBe("unknown");
    });
  });
});

/**
 * COLLECTING THE REFS TO RESOLVE — the half of §5.1 that walks the tree, so the expanded view
 * knows which chain reads to fire. The owner's own screenshot account (`CustodiansVault`) is a
 * BARE keyset-ref, but a composite built from a keyset-ref branch is equally real on this chain
 * (the migration itself composes `UEV_Any [userGuard, masterKeyset]`, and userGuard can itself be
 * any shape), so both must be found.
 */
describe("collectKeysetRefNames", () => {
  it("finds a direct keyset-ref", () => {
    const ref = { keysetref: { ns: "ouronet-ns", ksn: "dh_sc_custodians-keyset" } };
    expect(collectKeysetRefNames(ref)).toEqual(["ouronet-ns.dh_sc_custodians-keyset"]);
  });

  it("finds a ref nested one level inside a composite", () => {
    const ref = { keysetref: { ns: "ouronet-ns", ksn: "k" } };
    const composite = { fun: GUARD_OF_ANY_FUN, args: [[ref, ks([M], "keys-all")]] };
    expect(collectKeysetRefNames(composite)).toEqual(["ouronet-ns.k"]);
  });

  it("returns nothing for a plain keyset or a capability guard", () => {
    expect(collectKeysetRefNames(ks([U, M], "keys-any"))).toEqual([]);
    expect(collectKeysetRefNames({ cgName: "X", cgArgs: [], cgPactId: null })).toEqual([]);
    expect(collectKeysetRefNames(null)).toEqual([]);
  });

  it("dedupes a name reachable through two branches", () => {
    const ref = { keysetref: { ns: "ouronet-ns", ksn: "k" } };
    const composite = { fun: GUARD_OF_ALL_FUN, args: [[ref, ref]] };
    expect(collectKeysetRefNames(composite)).toEqual(["ouronet-ns.k"]);
  });

  it("an unrecognised custom guard contributes nothing, rather than throwing", () => {
    expect(collectKeysetRefNames({ fun: "ouronet-ns.SOMETHING.weird", args: [] })).toEqual([]);
  });

  it("finds a foreign/unnamespaced keyset-ref (bare-string keysetref)", () => {
    expect(collectKeysetRefNames({ keysetref: "stoa-foundation-keyset" })).toEqual(["stoa-foundation-keyset"]);
  });
});

describe("planCustodyChange", () => {
  it("adds to the single-key account the obvious way", () => {
    const p = planCustodyChange(ks([U], "keys-all"), "add");
    expect(p).toMatchObject({ kind: "keyset", keys: [U, M], pred: "keys-any" });
  });

  it("removes from the migration shape and restores a sole-key predicate", () => {
    const p = planCustodyChange(ks([U, M], "keys-any"), "remove");
    expect(p).toMatchObject({ kind: "keyset", keys: [U], pred: "keys-all" });
  });

  /**
   * THE CASE THE OWNER ASKED ABOUT. Appending to `4-of-7` makes 8 keys, and the body is
   * `(and (= total 7) …)` — satisfiable by nobody. Rewriting the predicate to `keys-any`
   * instead keeps every key and demolishes the threshold. Both are one-way — but a `u:`
   * composite is no longer a third one-way choice, since 2026-12-18/19: it preserves the
   * threshold EXACTLY as a self-contained branch and adds the admin as an independent,
   * equally-exact second branch.
   */
  it("composes a threshold keyset rather than appending to or demolishing it", () => {
    const seven = [U, "k1", "k2", "k3", "k4", "k5", "k6"];
    const pred = `${STOIC}keys-4-of-7`;
    const p = planCustodyChange(ks(seven, pred), "add");
    expect(p).toMatchObject({
      kind: "composite",
      combinator: "any",
      members: [
        { kind: "keyset-ref", ref: OURONET_MASTER_KEYSET_REF },
        { kind: "keyset", keys: seven, pred },
      ],
    });
  });

  it("refuses to nest a composite inside a composite", () => {
    const composite = { fun: GUARD_OF_ANY_FUN, args: [[ks([U], "keys-all"), ks(["x"], "keys-all")]] };
    const p = planCustodyChange(composite, "add");
    expect(p.kind).toBe("refused");
    expect((p as { reason: string }).reason).toMatch(/recursion/);
  });

  it("will not leave an account nobody can open", () => {
    const p = planCustodyChange(ks([M], "keys-all"), "remove");
    expect(p.kind).toBe("refused");
    expect((p as { reason: string }).reason).toMatch(/ONLY key/);
  });

  it("does nothing when there is nothing to do", () => {
    expect(planCustodyChange(ks([U, M], "keys-any"), "add").kind).toBe("no-change");
    expect(planCustodyChange(ks([U], "keys-all"), "remove").kind).toBe("no-change");
  });

  /**
   * TWO DIFFERENT REFUSALS FOR A KEYSET-REF, and the order matters. An UNRESOLVED ref is
   * `unknown`, and the unknown check runs FIRST — so it is refused outright rather than being
   * described as "needs a composite", which would imply we know what the guard contains. Only
   * a ref that RESOLVES gets the composite explanation, because only then is the custody state
   * actually known and the obstacle merely one of expression.
   */
  it("refuses outright on a guard it could not read", () => {
    const p = planCustodyChange({ keysetref: { ns: "n", ksn: "k" } }, "add");
    expect(p.kind).toBe("refused");
    expect((p as { reason: string }).reason).toMatch(/could not be read/);
    const q = planCustodyChange({ fun: "weird", args: [] }, "remove");
    expect(q.kind).toBe("refused");
  });

  it("composes a keyset-ref rather than refusing it, on a ref it CAN read", () => {
    const p = planCustodyChange(
      { keysetref: { ns: "ouronet-ns", ksn: "mine" } }, "add",
      () => ({ keys: [U], pred: "keys-all" }));
    expect(p).toMatchObject({
      kind: "composite",
      combinator: "any",
      members: [
        { kind: "keyset-ref", ref: OURONET_MASTER_KEYSET_REF },
        { kind: "keyset-ref", ref: "ouronet-ns.mine" },
      ],
    });
  });

  it("still refuses outright on an UNRESOLVED keyset-ref — unknown, not composite", () => {
    // No resolveRef passed: the read is "unknown", and the unknown check must still run
    // BEFORE any composite construction — composing a guard around content we could not
    // read would be describing a plan for a guard we do not actually know the shape of.
    const p = planCustodyChange({ keysetref: { ns: "ouronet-ns", ksn: "mine" } }, "add");
    expect(p.kind).toBe("refused");
    expect((p as { reason: string }).reason).toMatch(/could not be read/);
  });

  /**
   * §5.5's FOURTH one-way refusal, and the one the 2026-12-18/19 ruling explicitly does NOT
   * touch — "Admitting u: makes a composite INSTALLABLE; it does nothing to make a composite
   * of a composite safe" (owner). Must still refuse after the composite-grant work lands.
   */
  /**
   * A DIFFERENT shape from the test above — `UEV_GuardOfAll` (co-signers) rather than
   * `UEV_GuardOfAny`, and three branches rather than two (found during review: the first draft
   * of this test was byte-identical to the one above). NOTE, found during the T7 terminal
   * re-review: this is fixture-diversity coverage, not a genuinely distinct code path —
   * `detectGuardKind`/`planCustodyChange`'s nested-composite refusal only checks
   * `kind === "user"` and never inspects `fun`'s value or the member-array length, so both this
   * test and the one above exercise the exact same `if` branch. Kept as a regression pin against
   * a wider variety of fixture shapes, not oversold as independently proving more of the
   * implementation than it does.
   */
  it("still refuses to nest a UEV_GuardOfAll composite (3 branches) inside a composite, after the u: ruling", () => {
    const composite = {
      fun: GUARD_OF_ALL_FUN,
      args: [[ks([U], "keys-all"), ks(["x"], "keys-all"), ks(["y"], "keys-all")]],
    };
    const p = planCustodyChange(composite, "add");
    expect(p.kind).toBe("refused");
    expect((p as { reason: string }).reason).toMatch(/recursion/);
  });

  describe("composite REMOVE — restoring the account's ORIGINAL branch, never the current composite", () => {
    it("restores a plain-keyset original branch to a 'keyset' plan", () => {
      const granted = { fun: GUARD_OF_ANY_FUN, args: [[
        { keysetref: { ns: "ouronet-ns", ksn: "dh_master-keyset" } },
        ks([U, "k1", "k2"], `${STOIC}keys-4-of-7`),
      ]] };
      const p = planCustodyChange(
        granted, "remove",
        (name) => name === "ouronet-ns.dh_master-keyset" ? { keys: [M], pred: "keys-any" } : null);
      expect(p).toMatchObject({ kind: "keyset", keys: [U, "k1", "k2"], pred: `${STOIC}keys-4-of-7` });
    });

    it("restores a keyset-ref original branch to a 'keyset-ref' plan, not a 1-member composite", () => {
      const granted = { fun: GUARD_OF_ANY_FUN, args: [[
        { keysetref: { ns: "ouronet-ns", ksn: "dh_master-keyset" } },
        { keysetref: { ns: "ouronet-ns", ksn: "dh_sc_dispenser-keyset" } },
      ]] };
      const resolveRef = (name: string) => {
        if (name === "ouronet-ns.dh_master-keyset") return { keys: [M], pred: "keys-any" };
        if (name === "ouronet-ns.dh_sc_dispenser-keyset") return { keys: [U, "k1", "k2"], pred: "keys-all" };
        return null;
      };
      const p = planCustodyChange(granted, "remove", resolveRef);
      expect(p).toMatchObject({ kind: "keyset-ref", ref: "ouronet-ns.dh_sc_dispenser-keyset" });
    });

    it("refuses to guess when the composite's first branch is not the admin (cannot identify which branch to restore)", () => {
      const weird = { fun: GUARD_OF_ANY_FUN, args: [[
        ks([U], "keys-all"),
        { keysetref: { ns: "ouronet-ns", ksn: "dh_master-keyset" } },
      ]] };
      const p = planCustodyChange(
        weird, "remove",
        (name) => name === "ouronet-ns.dh_master-keyset" ? { keys: [M], pred: "keys-any" } : null);
      expect(p.kind).toBe("needs-composite");
    });
  });

  it("still refuses a capability guard outright — c:/m:/p: never move, only u: did", () => {
    const p = planCustodyChange({ fun: "coin.SOME-CAP", args: [] }, "add");
    // detectGuardKind cannot read an unrecognised capability-like shape generically here;
    // the real capability-kind coverage lives in readCustody's own "capability" branch test —
    // this asserts planCustodyChange never silently offers a plan for one.
    expect(["refused", "needs-composite"]).toContain(p.kind);
  });
});
