/**
 * chainReadState — the shared three-state per-(address, chain) read primitive
 * behind every multi-chain balance column in this package (design.md D2).
 *
 * The defect it exists to remove: a per-chain balance column that cannot tell a
 * FAILED read from a ZERO balance understates the user's holdings in silence.
 * Three mechanisms produced that, all of them live in the original
 * `useStoaChainBalances`:
 *
 *   1. the ten chain reads were a `Promise.all`, so ONE chain throwing rejected
 *      the whole batch, set `error` and left `byAddress` untouched — the column
 *      blanked for EVERY address instead of degrading per chain;
 *   2. the in-Pact `try` fallback `{balance: 0, exists: false}` is also how
 *      "account absent on this chain" is reported, so any per-account failure
 *      wore the identical shape;
 *   3. a successful-but-short response gave `rows.find() === undefined` →
 *      `exists: false` → `total += 0`, silently.
 *
 * So the unit of truth is a THREE-state value per (address, chain), and
 * "unknown" is never summed and never reads as "Empty" (D3):
 *
 *   ok      — the chain answered and the account has a row
 *   empty   — the chain answered and the account has NO row (an honest zero)
 *   unknown — the chain did not answer (transport / timeout / malformed / short)
 *
 * `readEveryChain` fans out with `Promise.allSettled`, so a dead chain marks
 * THAT chain `unknown` for every address while the other nine still report.
 * `try`-wrapping in Pact is what keeps "no row" a value rather than a throw —
 * both `coin.get-balance` and `stoa-ns.UNITY.get-balance` are bare `with-read`s
 * that RAISE on a missing row.
 */

export type ChainReadState = "ok" | "empty" | "unknown";

/** One row of a batched `map`/`try` per-chain balance read. */
export interface ChainReadRow {
  account?: string;
  balance?: unknown;
  exists?: boolean;
}

export interface ChainReadValue {
  balance: number;
  /** Back-compatible alias of `state === "ok"` — never true for `unknown`. */
  exists: boolean;
  state: ChainReadState;
}

export interface ChainReadTotals {
  /** Sum over ANSWERED chains only. An `unknown` chain is never added as 0. */
  total: number;
  chainsWithBalance: number;
  /** Chains that did not answer — so a surface can say "8 of 10 chains". */
  unknownChains: number;
  answeredChains: number;
  /** Every chain answered and none had a row (D3). "Nobody answered" is NOT empty. */
  isEmpty: boolean;
}

/** D5 — one fleet-wide total across every key, derived from the same reads. */
export interface FleetTotal {
  total: number;
  /** Distinct chains silent for at least one key, and therefore excluded. */
  unknownChains: number;
  answeredChains: number;
  accounts: number;
}

/** One chain's slice of a fan-out. `rows === null` ⇒ the chain did not answer. */
export interface SettledChainRead {
  chainId: string;
  rows: ChainReadRow[] | null;
}

/** Pact decimals arrive as number | string | { decimal }. Coerce to number. */
export function coerceDecimal(b: unknown): number {
  if (b == null) return 0;
  if (typeof b === "number") return b;
  if (typeof b === "string") return parseFloat(b) || 0;
  if (typeof b === "object" && b !== null && "decimal" in (b as Record<string, unknown>)) {
    return parseFloat(String((b as { decimal: unknown }).decimal)) || 0;
  }
  return 0;
}

/** Unwrap a dirty-read response to its data array (shape varies by reader). */
export function rowsOf(res: unknown): ChainReadRow[] {
  const r = res as { result?: { data?: unknown }; data?: unknown } | unknown[];
  const data = (r as { result?: { data?: unknown } })?.result?.data
    ?? (r as { data?: unknown })?.data
    ?? r;
  return Array.isArray(data) ? (data as ChainReadRow[]) : [];
}

/**
 * Read every chain independently. A rejection marks only ITS chain unknown
 * (`rows: null`) — `Promise.allSettled`, deliberately, not `Promise.all`.
 * Chain order is preserved.
 */
export async function readEveryChain(
  chainIds: readonly string[],
  read: (chainId: string) => Promise<unknown>,
): Promise<SettledChainRead[]> {
  const settled = await Promise.allSettled(chainIds.map((chainId) => read(chainId)));
  return settled.map((outcome, i) => ({
    chainId: chainIds[i],
    rows: outcome.status === "fulfilled" ? rowsOf(outcome.value) : null,
  }));
}

/**
 * Resolve one (address, chain) pair to its three-state value.
 *
 * A missing row is `unknown`, NOT `empty`: the in-Pact `try` returns a row for
 * every requested address, so an address absent from an answered response means
 * the response was short/malformed — a read that did not answer FOR THIS
 * ADDRESS, which must not be summed as zero.
 */
export function chainReadValue(rows: ChainReadRow[] | null, account: string): ChainReadValue {
  if (rows === null) return { balance: 0, exists: false, state: "unknown" };
  const row = rows.find((x) => x.account === account);
  if (!row) return { balance: 0, exists: false, state: "unknown" };
  if (row.exists !== true) return { balance: 0, exists: false, state: "empty" };
  return { balance: coerceDecimal(row.balance), exists: true, state: "ok" };
}

/** Fold one address's per-chain values into a total that admits what it missed. */
export function totalsOf(perChain: Record<string, ChainReadValue>): ChainReadTotals {
  let total = 0;
  let chainsWithBalance = 0;
  let unknownChains = 0;
  let answeredChains = 0;
  let anyExists = false;

  for (const v of Object.values(perChain)) {
    if (v.state === "unknown") { unknownChains++; continue; }
    answeredChains++;
    total += v.balance;
    if (v.state === "ok") {
      anyExists = true;
      if (v.balance > 0) chainsWithBalance++;
    }
  }

  return {
    total,
    chainsWithBalance,
    unknownChains,
    answeredChains,
    // "Empty" is a claim that every chain answered. A silent chain forfeits it.
    isEmpty: unknownChains === 0 && answeredChains > 0 && !anyExists,
  };
}

/**
 * D5 — total across every key, from the per-key reads already in hand (no extra
 * chain traffic). Unknown chains are excluded from the sum and REPORTED: a fleet
 * total that silently omits a dead chain is the same defect one level up.
 */
export function aggregateFleetTotal(
  byAddress: Record<string, { perChain: Record<string, ChainReadValue> }>,
): FleetTotal {
  let total = 0;
  const unknown = new Set<string>();
  const answered = new Set<string>();

  const accounts = Object.values(byAddress);
  for (const acct of accounts) {
    for (const [chainId, v] of Object.entries(acct.perChain)) {
      if (v.state === "unknown") { unknown.add(chainId); continue; }
      answered.add(chainId);
      total += v.balance;
    }
  }

  return {
    total,
    unknownChains: unknown.size,
    // A chain silent for ANY key is not a chain the fleet total covers.
    answeredChains: [...answered].filter((c) => !unknown.has(c)).length,
    accounts: accounts.length,
  };
}
