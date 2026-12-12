/**
 * pactReadStubs — production-realistic `pactRead` stubs for the UI specs.
 *
 * WHY THIS EXISTS. Every batched per-chain balance read in this package has
 * the same shape — one `map` over the requested addresses, each element a
 * `try` with a literal fallback row:
 *
 *   (map (lambda (a) (try { "account": a, "balance": 0.0, "exists": false }
 *                         { "account": a, "balance": (coin.get-balance a), "exists": true }))
 *        ["k:aaa…" "k:bbb…"])
 *
 * A SUCCESSFUL read of that code therefore ALWAYS returns ONE ROW PER
 * REQUESTED ADDRESS. `data: []` is not "this account holds nothing" — it is
 * only producible by a failed, short or malformed response, which is exactly
 * why `chainReadState.ts` classifies a missing row as `unknown` rather than
 * `empty` (design.md D2).
 *
 * The UI specs used to stub `async () => ({ result: { data: [] } })` and MEAN
 * "every account is empty". That stub asserts against a response the chain
 * cannot return, so once the three-state classifier landed it silently became
 * a ten-chains-did-not-answer fixture. Rather than weaken the classifier, the
 * stub is made faithful here, once, for every spec: `emptyBatchedRead` replies
 * with precisely the rows the in-Pact `try` fallback produces.
 *
 * Non-batched reads (the O-UI-SEVEN selector call, anything without a
 * `map`/`try` list) keep the plain empty `data: []` answer — for those,
 * "no rows" IS the real no-data response.
 */

import { setPactReader } from "@stoachain/stoa-core/reads";

/** A batched read's response, in the `{ result: { data } }` envelope `rowsOf` unwraps. */
export interface BatchedReadResponse {
  result: { data: Record<string, unknown>[] };
}

/**
 * The addresses a batched `map`/`try` read is asking about — read off the
 * trailing `["k:aaa" "k:bbb"]` list the code itself carries, so a stub never
 * has to be told (and so it cannot disagree with) which accounts the hook
 * actually requested.
 *
 * `[]` for any code that is not one of those batched reads.
 */
export function requestedAccounts(code: string): string[] {
  const list = code.match(/\[([^[\]]*)\]\s*\)\s*$/);
  if (!list) return [];
  return [...list[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
}

/**
 * The `try` fallback row, parsed from the code's own fallback object literal
 * (`{ "account": a, "balance": 0.0, "exists": false }`) rather than hardcoded
 * here — so a read that carries extra fields (UrStoa's `staked`/`earnings`)
 * gets its real fallback shape with no change to this helper.
 *
 * `a` is the lambda's bound address; numbers and booleans are literals.
 */
function fallbackRow(code: string, account: string): Record<string, unknown> | null {
  const fallback = code.match(/\(try\s*\{([^}]*)\}/);
  if (!fallback) return null;
  const row: Record<string, unknown> = {};
  for (const [, field, raw] of fallback[1].matchAll(/"([^"]+)"\s*:\s*([^,}]+)/g)) {
    const value = raw.trim();
    row[field] =
      value === "a" ? account
      : value === "true" ? true
      : value === "false" ? false
      : Number(value);
  }
  return row;
}

/**
 * What the chain really returns for a batched balance read when NO requested
 * account has a row: one `exists: false` row EACH, not an empty array.
 *
 * A genuinely-empty account therefore classifies as `empty` (an honest zero,
 * `isEmpty` stays true) instead of `unknown`, which is what the production
 * read does and what the old `data: []` stub could never express.
 */
export function emptyBatchedRead(code: string): BatchedReadResponse {
  const accounts = requestedAccounts(code);
  const rows = accounts.map((a) => fallbackRow(code, a)).filter((r): r is Record<string, unknown> => r !== null);
  return { result: { data: rows } };
}

/**
 * Install `emptyBatchedRead` as the reader: every account answers "no row on
 * any chain", every chain answers. The hermetic default for a UI spec that
 * does not care about balances at all.
 */
export function setEmptyPactReader(): void {
  setPactReader(async (code: string) => emptyBatchedRead(code) as never);
}
