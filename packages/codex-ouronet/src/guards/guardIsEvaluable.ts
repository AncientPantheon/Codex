/**
 * `guardIsEvaluable` — can `analyzeGuard`'s answer be trusted for this guard?
 *
 * Promoted out of `accounts/accountControl.ts` (where it started as a private helper) into this
 * leaf module — no React import, so headless/non-UI callers can reuse it too — per that file's
 * own note that doing so "is the right fix and its own task". `accountControl.ts` now imports
 * this rather than keeping its own copy.
 *
 * ONLY `true` when the guard carries a non-empty inline key list. `analyzeGuard` derives its
 * threshold from `guard.keys`, so a guard with no keys gets threshold 0 — and holding zero keys
 * satisfies a threshold of zero. Measured against the real stoa-core with an EMPTY pub set, all
 * of these return `satisfied: true`: `{pred:"keys-all",keys:[]}`, `{keysetref:{ns,ksn}}` (the raw
 * unresolved chain shape), and `{}`. So the emptiness check is not defensive tidying — without
 * it, a caller reports full control/spending ability over an account the codex cannot actually
 * sign for, and the contradiction surfaces as a `Keyset failure` at submit time, after the user
 * has already committed to a transaction. See `docs/work/backlog.md`'s "analyzeGuard(...).satisfied
 * is true for ANY guard with no inline keys" entry for the live call sites this was found to
 * affect (patron auto-select's wealthiest fallback, PatronSpend's auto-select).
 */
export function guardIsEvaluable(guard: unknown): boolean {
  if (typeof guard !== "object" || guard === null) return false;
  const keys = (guard as { keys?: unknown }).keys;
  return Array.isArray(keys) && keys.length > 0;
}
