/**
 * useUnityBalances — live per-chain Unity (`stoa-ns.UNITY`) balances for a set
 * of k:/u:/c:/w: (and stoic-style bare) addresses, used by the Blockchain
 * Accounts balance toggle's Unity segment.
 *
 * ONE batched read per chain across all ten `STOA_CHAINS`, each a `map`/`try`
 * over every address — Unity is deployed independently on every chain (its
 * ledger is per-chain; `UNITY|HOME-CHAIN = "0"` is wrap/vault only), so a key's
 * holding is the SUM across chains.
 *
 * Two things are load-bearing about the Pact code:
 *   • the namespace is `stoa-ns`, NOT the Ouronet namespace — the module is
 *     `(namespace "stoa-ns") (module UNITY GOVERNANCE)` and it
 *     `implements stoa-ns.fungible-v1`;
 *   • `get-balance` is a bare `with-read`, so an account with NO ROW RAISES
 *     rather than returning 0.0. It MUST be `try`-wrapped — which is also what
 *     makes the three-state in `chainReadState.ts` possible: "no row" stays a
 *     value and so is distinguishable from a chain that never answered.
 *
 * Failure handling is the shared primitive, not this file's own invention: the
 * fan-out is `Promise.allSettled` (one dead chain marks THAT chain `unknown`
 * for every address while the other nine report), an `unknown` chain is never
 * summed as zero, and "Empty" requires that every chain answered (D3).
 *
 * Mirrors `useStoaChainBalances`'s hook shape (byAddress / loading / error /
 * refresh), its `enabled` gating rationale, and its `codexClock.report`
 * wrapping. The package owns no reader — reads only work once the consumer has
 * called `setPactReader` at boot (the default reader is the dirty-read failover).
 */

import { useCallback, useEffect, useState } from "react";
import { pactRead } from "@stoachain/stoa-core/reads";
import { STOA_CHAINS, getPactUrl } from "@stoachain/stoa-core/constants";
import { codexClock } from "../../zbom/debouncer/codexClock.js";
import {
  readEveryChain,
  chainReadValue,
  totalsOf,
  aggregateFleetTotal,
  type ChainReadValue,
  type ChainReadTotals,
  type FleetTotal,
} from "./chainReadState.js";

export interface UnityAccountBalances extends ChainReadTotals {
  /** chainId ("0".."9") → three-state Unity balance on that chain. */
  perChain: Record<string, ChainReadValue>;
}
export interface UnityBalancesView {
  byAddress: Record<string, UnityAccountBalances>;
  /** D5 — total Unity across every key read, excluding unknown chains. */
  fleetTotal: FleetTotal;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

const EMPTY_FLEET: FleetTotal = { total: 0, unknownChains: 0, answeredChains: 0, accounts: 0 };

/** The batched, `try`-wrapped per-chain Unity read for a list of addresses. */
export function unityBalanceCode(addresses: string[]): string {
  const list = addresses.map((a) => `"${a}"`).join(" ");
  return (
    `(map (lambda (a) (try { "account": a, "balance": 0.0, "exists": false } ` +
    `{ "account": a, "balance": (stoa-ns.UNITY.get-balance a), "exists": true })) [${list}])`
  );
}

/**
 * @param enabled When false, NO chain read is issued and balances stay empty.
 *   Consumers gate this on whether a StoaChain connection is actually wired (a
 *   node URL / covering Pythia) — a standalone Codex with nothing connected must
 *   NOT read chain data "by its own power" (it would otherwise fall through to
 *   stoa-core's default node). Defaults true so existing callers are unchanged.
 */
export function useUnityBalances(addresses: string[], enabled = true): UnityBalancesView {
  const [byAddress, setByAddress] = useState<Record<string, UnityAccountBalances>>({});
  const [fleetTotal, setFleetTotal] = useState<FleetTotal>(EMPTY_FLEET);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const key = [...addresses].sort().join("|");

  useEffect(() => {
    const addrs = key ? key.split("|") : [];
    if (!enabled || !addrs.length) {
      setByAddress({}); setFleetTotal(EMPTY_FLEET); setError(null); setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const code = unityBalanceCode(addrs);
        // allSettled inside: a chain that throws becomes `unknown` for every
        // address instead of rejecting the batch and blanking the column.
        const perChainResults = await readEveryChain(STOA_CHAINS, (chainId: string) =>
          codexClock.report("stoa-ns.UNITY.get-balance", { chainId }, () =>
            pactRead(code, { chainId, pactUrl: getPactUrl(chainId), tier: "T5" }),
          ),
        );

        if (cancelled) return;

        const map: Record<string, UnityAccountBalances> = {};
        for (const addr of addrs) {
          const perChain: Record<string, ChainReadValue> = {};
          for (const { chainId, rows } of perChainResults) perChain[chainId] = chainReadValue(rows, addr);
          map[addr] = { perChain, ...totalsOf(perChain) };
        }
        setByAddress(map);
        setFleetTotal(aggregateFleetTotal(map));
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Live chain read failed.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, enabled]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { byAddress, fleetTotal, loading, error, refresh };
}
