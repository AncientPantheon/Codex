/**
 * `GuardTree.tsx`'s shape detection — specifically, the real `keysetref` shape a
 * FOREIGN (non-ouronet-ns) keyset-ref guard uses.
 *
 * Bug report (screenshot): a Payment Key tagged "Foreign Key" ("stoa-foundation") showed
 * "unknown guard shape" and a raw JSON dump — `{"keysetref":"stoa-foundation-keyset"}` — for
 * its Payment-Key Guard, while the SAME account's own main Guard section (a namespaced
 * `{"keysetref":{"ns":"ouronet-ns","ksn":"dh_sc_dhvault-keyset"}}`) resolved and rendered fine.
 *
 * Root cause: `detectGuardKind` only recognised `keysetref` as a keyset-ref guard when it was an
 * OBJECT (`{ns, ksn}`) — `"keysetref" in v && isObject(v.keysetref)`. An UNNAMESPACED keyset-ref
 * (a foreign keyset with no namespace prefix) serialises as a bare STRING instead, which this
 * codebase already knew was a real, separate on-chain shape — `resolveGuardKeys.ts`'s own
 * `keysetRefNameOf` helper has handled "a bare string OR an `{ns, ksn}` pair" since before this
 * bug, with a doc comment stating "real persisted data uses both" — but `GuardTree.tsx`'s
 * `detectGuardKind` (and its own render branch, plus every other consumer that destructures
 * `.keysetref.ns`/`.keysetref.ksn` directly) was never updated to match.
 */
import { describe, it, expect } from "vitest";
import { detectGuardKind, qualifiedKeysetRefName, resolveKeysetRefForDisplay } from "../src/ui/internal/GuardTree.js";

describe("detectGuardKind — keysetref shape tolerance", () => {
  it("recognises the namespaced object shape ({ns, ksn}) as keyset-ref", () => {
    expect(detectGuardKind({ keysetref: { ns: "ouronet-ns", ksn: "dh_sc_dhvault-keyset" } })).toBe("keyset-ref");
  });

  it("recognises the bare-string shape (an unnamespaced/foreign keyset-ref) as keyset-ref too", () => {
    // This is the exact shape from the bug report's raw JSON dump.
    expect(detectGuardKind({ keysetref: "stoa-foundation-keyset" })).toBe("keyset-ref");
  });

  it("does not misclassify an empty-string keysetref as a real reference", () => {
    expect(detectGuardKind({ keysetref: "" })).toBeNull();
  });
});

describe("qualifiedKeysetRefName — the one shared name-extraction helper every consumer should use", () => {
  it("joins ns + ksn with a dot for the namespaced object shape", () => {
    expect(qualifiedKeysetRefName({ ns: "ouronet-ns", ksn: "dh_sc_dhvault-keyset" })).toBe(
      "ouronet-ns.dh_sc_dhvault-keyset",
    );
  });

  it("returns the bare string as-is for the unnamespaced/foreign shape — no 'undefined.undefined'", () => {
    expect(qualifiedKeysetRefName("stoa-foundation-keyset")).toBe("stoa-foundation-keyset");
  });
});

describe("resolveKeysetRefForDisplay — expand a resolved keyset-ref into the already-handled 'keyset' render shape", () => {
  const resolved = {
    "ouronet-ns.dh_sc_dhvault-keyset": { keys: ["a".repeat(64), "b".repeat(64)], pred: "keys-any" },
    "stoa-foundation-keyset": { keys: ["c".repeat(64)], pred: "keys-all" },
  };

  it("swaps a resolved namespaced keyset-ref for an annotated keyset — same keys/pred, carries keysetRef", () => {
    const guard = { keysetref: { ns: "ouronet-ns", ksn: "dh_sc_dhvault-keyset" } };
    expect(resolveKeysetRefForDisplay(guard, resolved)).toEqual({
      pred: "keys-any",
      keys: ["a".repeat(64), "b".repeat(64)],
      keysetRef: "ouronet-ns.dh_sc_dhvault-keyset",
    });
  });

  it("swaps a resolved foreign/unnamespaced keyset-ref the same way", () => {
    const guard = { keysetref: "stoa-foundation-keyset" };
    expect(resolveKeysetRefForDisplay(guard, resolved)).toEqual({
      pred: "keys-all",
      keys: ["c".repeat(64)],
      keysetRef: "stoa-foundation-keyset",
    });
  });

  it("passes a keyset-ref through UNCHANGED when it has not resolved yet — GuardTree keeps showing the ref pill", () => {
    const guard = { keysetref: { ns: "ouronet-ns", ksn: "not-yet-resolved" } };
    expect(resolveKeysetRefForDisplay(guard, resolved)).toBe(guard);
  });

  it("passes any non-keyset-ref guard through UNCHANGED", () => {
    const keysetGuard = { pred: "keys-all", keys: ["a".repeat(64)] };
    expect(resolveKeysetRefForDisplay(keysetGuard, resolved)).toBe(keysetGuard);
    expect(resolveKeysetRefForDisplay(null, resolved)).toBe(null);
    expect(resolveKeysetRefForDisplay(undefined, resolved)).toBe(undefined);
  });
});
