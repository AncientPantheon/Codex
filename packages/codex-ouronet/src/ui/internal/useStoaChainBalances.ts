/**
 * useStoaChainBalances — live per-chain coin balances for a set of k:/u:/c:/w:
 * addresses, used by the Stoa Accounts tab.
 *
 * Two reads (both routed through the consumer-configured `pactRead` seam):
 *   A. `coin.get-balance` — ONE read per chain (STOA_CHAINS, 0–9), each batching
 *      a `map`/`try` over every address. Drives the per-chain grid + the row
 *      total. Resolved through the shared THREE-state primitive in
 *      `chainReadState.ts`: a chain that answered "no row" is `empty` (an
 *      honest zero), a chain that did not answer is `unknown` and is never
 *      summed as zero.
 *   B. `ouronet-ns.O-UI-SEVEN.URC_05|StoaAccounts` (getStoaAccountSelectorDataLive,
 *      package-LOCAL — `../../zbom/ouroSelectorReads.js`) — one batched call
 *      over the codex addresses; its `balance` feeds the single "Stoa
 *      Balance" summary line. Optional / best-effort. (DPL-UR chain-symbol
 *      audit, 2026-09-25, follow-up handoff: reads O-UI-SEVEN directly
 *      instead of `@ouronet/ouronet-core`'s `getStoaAccountSelectorData`,
 *      which still calls the archived `DPL-UR.URC_0028_StoaAccountSelectorMapper`
 *      internally as of its latest published version, 4.6.0 — see the local
 *      file's own doc comment for the full rationale.)
 *
 * Mirrors the `useAccountChainData` hook shape (byAddress / loading / error /
 * refresh). The package owns no reader — reads only work once the consumer has
 * called `setPactReader` at boot (the default reader is the dirty-read failover).
 *
 * BEHAVIOUR CHANGE (design.md D2, deliberate): read A's per-chain fan-out was a
 * `Promise.all`, so ONE chain throwing rejected the whole batch, set `error` and
 * left `byAddress` untouched — the column blanked for EVERY address instead of
 * degrading per chain. It is now `Promise.allSettled` via `readEveryChain`, and
 * the Stoa column ADMITS an unanswered chain (`unknownChains`) rather than
 * quietly summing it as zero. Applied here and not only to Unity on purpose:
 * two columns in one panel must not disagree about the same class of failure.
 *
 * The existing public field names (`perChain`, `total`, `chainsWithBalance`,
 * `isEmpty`, `selectorBalance`) are unchanged so consumers need not all move at
 * once; the new state/count fields are ADDITIVE. `perChain[chainId].exists`
 * still means "answered, has a row" and is never true for an `unknown` chain.
 */

import { useCallback, useEffect, useState } from "react";
import { pactRead } from "@stoachain/stoa-core/reads";
import { STOA_CHAINS, getPactUrl } from "@stoachain/stoa-core/constants";
import { getStoaAccountSelectorDataLive } from "../../zbom/ouroSelectorReads.js";
import { codexClock } from "../../zbom/debouncer/codexClock.js";
import {
  readEveryChain,
  chainReadValue,
  totalsOf,
  coerceDecimal,
  type ChainReadState,
  type ChainReadValue,
} from "./chainReadState.js";

export interface ChainBalance {
  balance: number;
  /** Answered AND has a row. Never true for an `unknown` chain. */
  exists: boolean;
  /**
   * Which of the three read states produced this cell (`chainReadState.ts`).
   *
   * REQUIRED on purpose. Every producer of this type must say which of the
   * three answers it has — including `useKadenaBalances`, which reports no
   * unknowns by construction and therefore declares `exists ? "ok" : "empty"`
   * explicitly. An optional field would let a future producer omit it and have
   * its readers infer a zero, which is exactly the "a failed read is not zero"
   * defect this three-state exists to remove: the compiler now refuses that.
   */
  state: ChainReadState;
}
export interface StoaAccountBalances {
  /** chainId ("0".."9") → three-state balance on that chain. */
  perChain: Record<string, ChainBalance>;
  /** Sum over ANSWERED chains only — an `unknown` chain is never added as 0. */
  total: number;
  chainsWithBalance: number;
  /** Every chain answered and none had a row. "Nobody answered" is NOT empty. */
  isEmpty: boolean;
  /**
   * Chains that did not answer, so a surface can say "total across 8 of 10
   * chains". REQUIRED for the same reason as `state` — a producer that cannot
   * be bothered to count is a producer whose totals cannot be trusted.
   */
  unknownChains: number;
  answeredChains: number;
  /** URC_0028 selector balance (the protocol "Stoa Balance" figure), if read. */
  selectorBalance?: number;
}
export interface StoaBalancesView {
  byAddress: Record<string, StoaAccountBalances>;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * @param enabled When false, NO chain read is issued and balances stay empty.
 *   Consumers gate this on whether a StoaChain connection is actually wired (a
 *   node URL / covering Pythia) — a standalone Codex with nothing connected must
 *   NOT read chain data "by its own power" (it would otherwise fall through to
 *   stoa-core's default node). Defaults true so existing callers are unchanged.
 */
export function useStoaChainBalances(addresses: string[], selectorAddresses: string[], enabled = true): StoaBalancesView {
  const [byAddress, setByAddress] = useState<Record<string, StoaAccountBalances>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const key = [...addresses].sort().join("|");
  const selKey = [...selectorAddresses].sort().join("|");

  useEffect(() => {
    const addrs = key ? key.split("|") : [];
    if (!enabled || !addrs.length) { setByAddress({}); setError(null); setLoading(false); return; }
    const selAddrs = selKey ? selKey.split("|") : [];

    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        // Read A — one batched coin.get-balance read per chain. allSettled, so a
        // dead chain marks THAT chain unknown and the other nine still report.
        const list = addrs.map((a) => `"${a}"`).join(" ");
        const code =
          `(map (lambda (a) (try { "account": a, "balance": 0.0, "exists": false } ` +
          `{ "account": a, "balance": (coin.get-balance a), "exists": true })) [${list}])`;
        const perChainResults = await readEveryChain(STOA_CHAINS, (chainId: string) =>
          codexClock.report("coin.get-balance", { chainId }, () =>
            pactRead(code, { chainId, pactUrl: getPactUrl(chainId), tier: "T5" }),
          ),
        );

        // Read B — URC_0028 selector balances (best-effort).
        const selector: Record<string, number> = {};
        if (selAddrs.length) {
          try {
            const sel = await codexClock.report("URC_0028", undefined, () =>
              getStoaAccountSelectorDataLive(selAddrs),
            );
            for (const d of sel) selector[d.account] = coerceDecimal(d.balance);
          } catch { /* selector is optional; ignore */ }
        }

        if (cancelled) return;

        const map: Record<string, StoaAccountBalances> = {};
        for (const addr of addrs) {
          // Built as the STRICT primitive value (state always present) and
          // widened on assignment — the public `ChainBalance` only makes
          // `state` optional for the unretrofitted Kadena column.
          const perChain: Record<string, ChainReadValue> = {};
          for (const { chainId, rows } of perChainResults) perChain[chainId] = chainReadValue(rows, addr);
          map[addr] = {
            perChain,
            ...totalsOf(perChain),
            selectorBalance: addr in selector ? selector[addr] : undefined,
          };
        }
        setByAddress(map);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Live chain read failed.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, selKey, tick, enabled]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { byAddress, loading, error, refresh };
}
