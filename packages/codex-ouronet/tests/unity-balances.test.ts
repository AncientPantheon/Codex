/**
 * useUnityBalances — live per-chain Unity balances for a set of addresses
 * (design.md D2/D3/D5, acceptance criteria 2/3/4/8).
 *
 * Unity is `stoa-ns.UNITY` — the `stoa-ns` namespace, NOT the Ouronet one —
 * deployed independently on all ten STOA_CHAINS, so the ledger is per-chain and
 * a key's holding is the sum across chains. `get-balance` is a bare `with-read`
 * and RAISES on a missing row, hence the in-Pact `try`.
 *
 * The reads go through stoa-core's `pactRead` seam, stubbed here via
 * `setPactReader` exactly as the existing balance-hook specs do — no network.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { setPactReader } from "@stoachain/stoa-core/reads";
import { STOA_CHAINS, STOA_CHAIN_COUNT } from "@stoachain/stoa-core/constants";

import { useUnityBalances } from "../src/ui/internal/useUnityBalances.js";

const ADDR_K = "k:" + "a".repeat(64);
/** A stoic-style bare address (no k: prefix) — Unity holds these too. */
const ADDR_BARE = "b".repeat(64);

const okRow = (account: string, balance: number) => ({ account, balance, exists: true });
/** What the in-Pact `try` fallback yields: the chain answered, no row there. */
const emptyRow = (account: string) => ({ account, balance: 0, exists: false });

const reply = (rows: unknown[]) => ({ result: { data: rows } }) as never;

describe("useUnityBalances — the read", () => {
  beforeEach(() => {
    setPactReader(async () => reply([]));
  });

  it("reads `stoa-ns.UNITY.get-balance`, try-wrapped, once per chain across all ten, batching every address", async () => {
    const seen: Array<{ code: string; chainId?: string }> = [];
    setPactReader(async (code: string, opts?: { chainId?: string }) => {
      seen.push({ code, chainId: opts?.chainId });
      return reply([okRow(ADDR_K, 1), okRow(ADDR_BARE, 1)]);
    });

    const { result } = renderHook(() => useUnityBalances([ADDR_K, ADDR_BARE]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // One read per chain, no per-address fan-out.
    expect(seen).toHaveLength(STOA_CHAIN_COUNT);
    expect(STOA_CHAIN_COUNT).toBe(10);
    expect(seen.map((s) => s.chainId).sort()).toEqual([...STOA_CHAINS].sort());

    const { code } = seen[0];
    // Verbatim entrypoint — `stoa-ns`, not the Ouronet namespace.
    expect(code).toContain("stoa-ns.UNITY.get-balance");
    // try-wrapped: a missing row RAISES, so an un-wrapped read loses the chain.
    expect(code).toContain("try");
    expect(code.indexOf("try")).toBeLessThan(code.indexOf("stoa-ns.UNITY.get-balance"));
    expect(code).toContain("map");
    expect(code).toContain(`"${ADDR_K}"`);
    expect(code).toContain(`"${ADDR_BARE}"`);
  });

  it("sums a k: address and a stoic-style bare address independently across the ten chains", async () => {
    setPactReader(async () => reply([okRow(ADDR_K, 1.5), okRow(ADDR_BARE, 0.25)]));

    const { result } = renderHook(() => useUnityBalances([ADDR_K, ADDR_BARE]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.byAddress[ADDR_K].total).toBeCloseTo(1.5 * 10, 9);
    expect(result.current.byAddress[ADDR_BARE].total).toBeCloseTo(0.25 * 10, 9);
    expect(result.current.byAddress[ADDR_BARE].perChain["7"].state).toBe("ok");
  });

  it("issues no read and stays empty when enabled=false — a standalone Codex must not read by its own power", async () => {
    let calls = 0;
    setPactReader(async () => { calls++; return reply([]); });

    const { result } = renderHook(() => useUnityBalances([ADDR_K], false));
    await act(async () => { await Promise.resolve(); });

    expect(calls).toBe(0);
    expect(result.current.loading).toBe(false);
    expect(result.current.byAddress).toEqual({});
  });

  it("refresh() forces a new read of the same addresses", async () => {
    let rounds = 0;
    setPactReader(async () => { rounds++; return reply([]); });

    const { result } = renderHook(() => useUnityBalances([ADDR_K]));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(rounds).toBe(STOA_CHAIN_COUNT);

    act(() => result.current.refresh());
    await waitFor(() => expect(rounds).toBe(STOA_CHAIN_COUNT * 2));
  });
});

describe("useUnityBalances — unknown is not zero and not empty", () => {
  it("degrades per chain: one chain rejecting marks ONLY that chain unknown, the other nine still report, and the total excludes it", async () => {
    setPactReader(async (_code: string, opts?: { chainId?: string }) => {
      if (opts?.chainId === "4") throw new Error("node unreachable");
      return reply([okRow(ADDR_K, 2)]);
    });

    const { result } = renderHook(() => useUnityBalances([ADDR_K]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const bal = result.current.byAddress[ADDR_K];
    expect(bal.perChain["4"].state).toBe("unknown");
    expect(bal.unknownChains).toBe(1);
    expect(bal.answeredChains).toBe(9);
    // 9 answered chains × 2 — the dead chain is NOT summed as 0.
    expect(bal.total).toBe(18);
    expect(bal.isEmpty).toBe(false);
    for (const chainId of STOA_CHAINS.filter((c: string) => c !== "4")) {
      expect(bal.perChain[chainId].state).toBe("ok");
      expect(bal.perChain[chainId].balance).toBe(2);
    }
    // The whole batch did not fail with it.
    expect(result.current.error).toBeNull();
  });

  it("marks a chain that answered with NO ROW for the address `empty` and sums it as an honest zero", async () => {
    setPactReader(async (_code: string, opts?: { chainId?: string }) =>
      opts?.chainId === "3" ? reply([emptyRow(ADDR_K)]) : reply([okRow(ADDR_K, 1)]),
    );

    const { result } = renderHook(() => useUnityBalances([ADDR_K]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const bal = result.current.byAddress[ADDR_K];
    expect(bal.perChain["3"].state).toBe("empty");
    expect(bal.perChain["3"].balance).toBe(0);
    expect(bal.unknownChains).toBe(0);
    expect(bal.answeredChains).toBe(10);
    expect(bal.total).toBe(9);
  });

  it("reads Empty when every chain answered and none had a row (D3)", async () => {
    setPactReader(async () => reply([emptyRow(ADDR_K)]));

    const { result } = renderHook(() => useUnityBalances([ADDR_K]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const bal = result.current.byAddress[ADDR_K];
    expect(bal.isEmpty).toBe(true);
    expect(bal.unknownChains).toBe(0);
    expect(bal.total).toBe(0);
  });

  it("is NOT Empty when NO chain answered — nobody answering is unknown, never 'Empty'", async () => {
    // Every one of the ten chains is down. The pre-primitive hook set `error`
    // and left byAddress untouched, so the column read blank/Empty — a key
    // with Unity on ten chains looked like a key with none.
    setPactReader(async () => { throw new Error("all nodes unreachable"); });

    const { result } = renderHook(() => useUnityBalances([ADDR_K]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const bal = result.current.byAddress[ADDR_K];
    expect(bal).toBeDefined();
    expect(bal.isEmpty).toBe(false); // ← the point of the whole task
    expect(bal.answeredChains).toBe(0);
    expect(bal.unknownChains).toBe(STOA_CHAIN_COUNT);
    expect(bal.total).toBe(0);
    expect(Object.values(bal.perChain).every((c) => c.state === "unknown")).toBe(true);
  });

  it("marks a malformed / short response `unknown`, not a silent zero", async () => {
    // Chain "8" answers successfully but the array omits the address entirely
    // (short/garbled payload). `rows.find() === undefined` used to become
    // exists:false → total += 0.
    setPactReader(async (_code: string, opts?: { chainId?: string }) => {
      if (opts?.chainId === "8") return reply([]);
      if (opts?.chainId === "9") return { result: { status: "failure" } } as never;
      return reply([okRow(ADDR_K, 5)]);
    });

    const { result } = renderHook(() => useUnityBalances([ADDR_K]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const bal = result.current.byAddress[ADDR_K];
    expect(bal.perChain["8"].state).toBe("unknown");
    expect(bal.perChain["9"].state).toBe("unknown");
    expect(bal.unknownChains).toBe(2);
    expect(bal.total).toBe(40); // 8 answered chains × 5 — the two are excluded
    expect(bal.isEmpty).toBe(false);
  });
});

describe("useUnityBalances — fleet-wide total (D5)", () => {
  it("totals Unity across every key from the same reads, excluding unknown chains and reporting how many were excluded", async () => {
    setPactReader(async (_code: string, opts?: { chainId?: string }) => {
      if (opts?.chainId === "5") throw new Error("node unreachable");
      return reply([okRow(ADDR_K, 1), okRow(ADDR_BARE, 2)]);
    });

    const { result } = renderHook(() => useUnityBalances([ADDR_K, ADDR_BARE]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // 9 answered chains × (1 + 2) = 27 — chain 5 contributes nothing, loudly.
    expect(result.current.fleetTotal.total).toBe(27);
    expect(result.current.fleetTotal.unknownChains).toBe(1);
    expect(result.current.fleetTotal.answeredChains).toBe(9);
    expect(result.current.fleetTotal.accounts).toBe(2);
  });
});
