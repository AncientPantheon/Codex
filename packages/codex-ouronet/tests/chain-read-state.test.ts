/**
 * chainReadState — the shared three-state per-(address, chain) read primitive
 * (design.md D2). The point of the whole module: a chain that DID NOT ANSWER
 * must never be indistinguishable from a chain that answered "no row" and
 * must never be summed as zero.
 *
 * Every test here pins one of the three silent-understatement mechanisms the
 * design records in `coin`'s column:
 *   1. one dead chain rejecting the whole `Promise.all` fan-out,
 *   2. a transport failure wearing the same {balance:0, exists:false} shape as
 *      "account absent on this chain",
 *   3. a successful-but-short response falling through to `total += 0`.
 */

import { describe, it, expect } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { setPactReader } from "@stoachain/stoa-core/reads";

import {
  chainReadValue,
  totalsOf,
  readEveryChain,
  aggregateFleetTotal,
  coerceDecimal,
  rowsOf,
  type ChainReadValue,
} from "../src/ui/internal/chainReadState.js";
import { useStoaChainBalances } from "../src/ui/internal/useStoaChainBalances.js";

const ADDR_A = "k:" + "a".repeat(64);
const ADDR_B = "b".repeat(64); // stoic-style bare address (no k: prefix)

/** Build a perChain record from a terse [chainId, state, balance] list. */
function perChainOf(entries: Array<[string, ChainReadValue["state"], number]>): Record<string, ChainReadValue> {
  const out: Record<string, ChainReadValue> = {};
  for (const [chainId, state, balance] of entries) {
    out[chainId] = { balance, exists: state === "ok", state };
  }
  return out;
}

describe("chainReadValue — three states, never collapsed", () => {
  it("marks a chain that did not answer (null rows) `unknown`, NOT a zero balance", () => {
    // Mechanism 2: a transport failure must not wear the "no row" shape.
    const v = chainReadValue(null, ADDR_A);
    expect(v.state).toBe("unknown");
    expect(v.exists).toBe(false);
    expect(v.balance).toBe(0);
  });

  it("marks a chain that answered with no row for this address `empty` — an honest zero", () => {
    const v = chainReadValue([{ account: ADDR_A, balance: 0, exists: false }], ADDR_A);
    expect(v.state).toBe("empty");
    expect(v.balance).toBe(0);
  });

  it("marks a successful-but-SHORT response `unknown`, not `empty` — the silent `rows.find() === undefined` zero", () => {
    // Mechanism 3: the read came back, but this address is simply missing from
    // the array. Pre-primitive that became exists:false → total += 0.
    const v = chainReadValue([{ account: ADDR_B, balance: 5, exists: true }], ADDR_A);
    expect(v.state).toBe("unknown");
    expect(v.balance).toBe(0);
  });

  it("marks an answered row with a balance `ok` and coerces the decimal shape", () => {
    expect(chainReadValue([{ account: ADDR_A, balance: { decimal: "1.5" }, exists: true }], ADDR_A)).toEqual({
      balance: 1.5,
      exists: true,
      state: "ok",
    });
  });

  it("reads a stoic-style bare address exactly as it reads a k: address", () => {
    const rows = [
      { account: ADDR_A, balance: 1, exists: true },
      { account: ADDR_B, balance: 2, exists: true },
    ];
    expect(chainReadValue(rows, ADDR_A).balance).toBe(1);
    expect(chainReadValue(rows, ADDR_B).balance).toBe(2);
    expect(chainReadValue(rows, ADDR_B).state).toBe("ok");
  });
});

describe("totalsOf — an unknown chain is excluded from the sum and counted", () => {
  it("sums only answered chains and reports how many did not answer", () => {
    const t = totalsOf(perChainOf([
      ["0", "ok", 4],
      ["1", "empty", 0],
      ["2", "unknown", 0],
    ]));
    expect(t.total).toBe(4);
    expect(t.unknownChains).toBe(1);
    expect(t.answeredChains).toBe(2);
    expect(t.chainsWithBalance).toBe(1);
  });

  it("isEmpty only when EVERY chain answered and none had a row (D3)", () => {
    const t = totalsOf(perChainOf([["0", "empty", 0], ["1", "empty", 0]]));
    expect(t.isEmpty).toBe(true);
    expect(t.unknownChains).toBe(0);
  });

  it("is NOT empty when NO chain answered — unknown is not empty, and this is the whole point", () => {
    const t = totalsOf(perChainOf([["0", "unknown", 0], ["1", "unknown", 0]]));
    expect(t.isEmpty).toBe(false);
    expect(t.answeredChains).toBe(0);
    expect(t.unknownChains).toBe(2);
    expect(t.total).toBe(0);
  });

  it("is NOT empty when one chain is silent and the rest answered with no row — a partial read cannot claim 'Empty'", () => {
    const t = totalsOf(perChainOf([["0", "empty", 0], ["1", "unknown", 0]]));
    expect(t.isEmpty).toBe(false);
  });
});

describe("readEveryChain — Promise.allSettled fan-out", () => {
  it("keeps the other nine chains reporting when one chain rejects (one dead chain must not blank the column)", async () => {
    const chains = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
    const results = await readEveryChain(chains, async (chainId) => {
      if (chainId === "4") throw new Error("node down");
      return { result: { data: [{ account: ADDR_A, balance: 1, exists: true }] } };
    });

    expect(results).toHaveLength(10);
    const dead = results.find((r) => r.chainId === "4")!;
    expect(dead.rows).toBeNull();
    for (const r of results.filter((x) => x.chainId !== "4")) {
      expect(r.rows).toEqual([{ account: ADDR_A, balance: 1, exists: true }]);
    }
  });

  it("preserves chain order so a caller can key results by chainId without a second pass", async () => {
    const results = await readEveryChain(["0", "1", "2"], async () => ({ result: { data: [] } }));
    expect(results.map((r) => r.chainId)).toEqual(["0", "1", "2"]);
  });
});

describe("aggregateFleetTotal — D5, derived from the same reads", () => {
  it("sums every key's answered chains and excludes the chains that did not answer", () => {
    const fleet = aggregateFleetTotal({
      [ADDR_A]: { perChain: perChainOf([["0", "ok", 3], ["1", "unknown", 0]]) },
      [ADDR_B]: { perChain: perChainOf([["0", "ok", 7], ["1", "unknown", 0]]) },
    });
    expect(fleet.total).toBe(10);
    // Chain "1" was silent for every key — ONE excluded chain, not two.
    expect(fleet.unknownChains).toBe(1);
    expect(fleet.answeredChains).toBe(1);
    expect(fleet.accounts).toBe(2);
  });

  it("reports zero excluded chains when every chain answered for every key", () => {
    const fleet = aggregateFleetTotal({
      [ADDR_A]: { perChain: perChainOf([["0", "ok", 1], ["1", "empty", 0]]) },
    });
    expect(fleet.total).toBe(1);
    expect(fleet.unknownChains).toBe(0);
    expect(fleet.answeredChains).toBe(2);
  });
});

describe("coerceDecimal / rowsOf — the reader-shape seams reused by both columns", () => {
  it("coerces the number | string | { decimal } Pact decimal shapes and refuses junk", () => {
    expect(coerceDecimal(2)).toBe(2);
    expect(coerceDecimal("2.25")).toBe(2.25);
    expect(coerceDecimal({ decimal: "0.75" })).toBe(0.75);
    expect(coerceDecimal(undefined)).toBe(0);
    expect(coerceDecimal("not-a-number")).toBe(0);
  });

  it("unwraps both reader response shapes and yields [] for a non-array payload", () => {
    expect(rowsOf({ result: { data: [{ account: ADDR_A }] } })).toEqual([{ account: ADDR_A }]);
    expect(rowsOf({ data: [{ account: ADDR_B }] })).toEqual([{ account: ADDR_B }]);
    expect(rowsOf([{ account: ADDR_A }])).toEqual([{ account: ADDR_A }]);
    expect(rowsOf({ result: { status: "failure" } })).toEqual([]);
  });
});

/**
 * The Stoa (`coin`) column retrofitted onto the same primitive — the DELIBERATE
 * behaviour change recorded in design.md D2: "this is applied to the Stoa column
 * too, not just Unity. Leaving coin understating while Unity reports 'unknown'
 * would put two columns in one panel disagreeing about the same class of
 * failure." The Stoa column now admits an unanswered chain.
 *
 * Lives here rather than in a hook-named spec because what is under test is the
 * primitive's adoption, not `coin` read mechanics (those are covered by the
 * ui-stoa-accounts-tab specs).
 */
describe("useStoaChainBalances — retrofitted to the three-state primitive", () => {
  it("no longer blanks EVERY address when ONE chain throws: that chain is unknown, the other nine report", async () => {
    // Pre-retrofit this was a `Promise.all`, so one rejection set `error` and
    // left `byAddress` untouched — the entire column went blank.
    setPactReader(async (code: string, opts?: { chainId?: string }) => {
      if (!code.includes("coin.get-balance")) return { result: { data: [] } } as never;
      if (opts?.chainId === "6") throw new Error("node unreachable");
      return { result: { data: [{ account: ADDR_A, balance: 3, exists: true }] } } as never;
    });

    const { result } = renderHook(() => useStoaChainBalances([ADDR_A], []));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const bal = result.current.byAddress[ADDR_A];
    expect(bal).toBeDefined();
    expect(result.current.error).toBeNull();
    expect(bal.perChain["6"].state).toBe("unknown");
    expect(bal.unknownChains).toBe(1);
    expect(bal.answeredChains).toBe(9);
    expect(bal.total).toBe(27); // the silent chain is NOT summed as 0
    expect(bal.chainsWithBalance).toBe(9);
    expect(bal.isEmpty).toBe(false);
  });

  it("still reads Empty when every chain answered with no row (the existing isEmpty contract holds)", async () => {
    setPactReader(async (code: string) =>
      (code.includes("coin.get-balance")
        ? { result: { data: [{ account: ADDR_A, balance: 0, exists: false }] } }
        : { result: { data: [] } }) as never,
    );

    const { result } = renderHook(() => useStoaChainBalances([ADDR_A], []));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.byAddress[ADDR_A].isEmpty).toBe(true);
    expect(result.current.byAddress[ADDR_A].unknownChains).toBe(0);
  });

  it("does NOT read Empty when no chain answered — the Stoa column stops calling an unanswered fleet 'Empty'", async () => {
    setPactReader(async (code: string) => {
      if (code.includes("coin.get-balance")) throw new Error("all nodes unreachable");
      return { result: { data: [] } } as never;
    });

    const { result } = renderHook(() => useStoaChainBalances([ADDR_A], []));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const bal = result.current.byAddress[ADDR_A];
    expect(bal.isEmpty).toBe(false);
    expect(bal.answeredChains).toBe(0);
    expect(bal.unknownChains).toBe(10);
  });
});
