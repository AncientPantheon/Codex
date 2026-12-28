/**
 * `guardIsEvaluable` — promoted out of `accounts/accountControl.ts` (where it started as a
 * private helper) into its own leaf module, so headless/non-UI callers that cannot import
 * `accountControl.ts`'s full surface can still gate on the same rule, and so the logic has one
 * home instead of being re-copied per caller.
 *
 * The rule it enforces: `analyzeGuard`'s `satisfied` is trustworthy ONLY when the guard carries a
 * non-empty inline key list. A guard with no `keys` (including the raw, unresolved
 * `{keysetref:{ns,ksn}}` chain shape) gets threshold 0 from `analyzeGuard`, and holding zero keys
 * satisfies a threshold of zero — so `satisfied: true` with zero real keys held is a LIE unless
 * this check runs first. See `docs/work/backlog.md`'s "analyzeGuard(...).satisfied is true for
 * ANY guard with no inline keys" entry for the two live call sites (patron auto-select's
 * wealthiest fallback, PatronSpend's auto-select) this was found to silently mis-select at.
 */
import { describe, it, expect } from "vitest";
import { guardIsEvaluable } from "../src/guards/guardIsEvaluable.js";

describe("guardIsEvaluable", () => {
  it("is true for a keyset with a non-empty key list", () => {
    expect(guardIsEvaluable({ pred: "keys-all", keys: ["a".repeat(64)] })).toBe(true);
  });

  it("is false for a keyset with an EMPTY key list — the threshold-0 trap", () => {
    expect(guardIsEvaluable({ pred: "keys-all", keys: [] })).toBe(false);
  });

  it("is false for an unresolved keyset-ref (no inline keys at all)", () => {
    expect(guardIsEvaluable({ keysetref: { ns: "ouronet-ns", ksn: "k" } })).toBe(false);
    expect(guardIsEvaluable({ keysetref: "stoa-foundation-keyset" })).toBe(false);
  });

  it("is false for null, undefined, and a bare empty object", () => {
    expect(guardIsEvaluable(null)).toBe(false);
    expect(guardIsEvaluable(undefined)).toBe(false);
    expect(guardIsEvaluable({})).toBe(false);
  });

  it("is false for a non-object value, never throws", () => {
    expect(guardIsEvaluable("not a guard")).toBe(false);
    expect(guardIsEvaluable(42)).toBe(false);
  });
});
