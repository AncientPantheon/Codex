/**
 * Stoa (coin) balance column — the three-state honesty, USER-VISIBLE
 * (docs/work/unity-balance-column/design.md D2/D3, acceptance criterion 6).
 *
 * D2 says the three-state is applied to the Stoa column TOO, and says why out
 * loud: "Leaving coin understating while Unity reports 'unknown' would put two
 * columns in one panel disagreeing about the same class of failure." The read
 * layer already produces `unknownChains`/`answeredChains`/`perChain[].state`
 * for coin — these specs hold the PIXELS to it, which is the half that can
 * silently regress: a column that has the data and renders none of it is
 * indistinguishable, to the user, from one that never had it.
 *
 * The reads flow through the REAL `useStoaChainBalances` → `pactRead` seam
 * (stubbed per chain), never a mocked hook, so a regression in either layer
 * fails here.
 *
 * NOTE ON THE FIXTURES. The stub answers an all-empty chain the way the chain
 * really answers it — one `exists: false` row PER REQUESTED ADDRESS, via
 * `fixtures/pactReadStubs.ts` — not `data: []`. A successful read of the
 * batched `map`/`try` code always returns one row per address, so `data: []`
 * is only producible by a failed/short response, which is precisely why the
 * classifier calls it `unknown`. The "reads Empty, no shortfall" spec below is
 * the one that pins this: it CANNOT pass against a `data: []` stub.
 */

import * as React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { setPactReader } from "@stoachain/stoa-core/reads";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useStoaChainSeeds, useCodex } from "@ancientpantheon/codex-ouronet/hooks";
import { StoaAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import { CodexUiRoot } from "@ancientpantheon/codex-ui/ui";
import { emptyBatchedRead, requestedAccounts, setEmptyPactReader } from "./fixtures/pactReadStubs.js";

const PUBKEY = "a".repeat(64);
const ADDR = `k:${PUBKEY}`;

const oneAccountSeed: IStoaChainSeed[] = [
  {
    id: "s1",
    name: "My Seed",
    seedType: "koala",
    version: "1.0.0",
    index: 0,
    secret: "enc",
    main: "k:" + "0".repeat(64),
    createdAt: "2026-05-25T10:00:00.000Z",
    accounts: [{ index: 0, publicKey: PUBKEY, derivationPath: "m/0" }],
  },
];

/**
 * A `pactRead` stub that answers the per-chain COIN read (and, with the same
 * per-chain map, the Unity read — so the two columns can be compared on the
 * identical situation):
 *
 *   number  → that chain answered, the account HAS a row with this balance
 *   "empty" → that chain answered, the account has NO row (an honest zero)
 *   "dead"  → that chain did not answer at all (the `unknown` third state)
 *
 * Chains absent from the map default to "empty". Rows are built from the
 * addresses the code itself requested, mirroring the real batched `map`/`try`
 * read — one row per address, always.
 */
type ChainAnswer = number | "empty" | "dead";
function balanceReader(perChain: Record<string, ChainAnswer>) {
  setPactReader(async (code: string, opts?: { chainId?: string }) => {
    const isPerChainBalance =
      code.includes("coin.get-balance") || code.includes("stoa-ns.UNITY.get-balance");
    if (!isPerChainBalance) return emptyBatchedRead(code) as never;
    const answer = perChain[opts?.chainId ?? ""] ?? "empty";
    if (answer === "dead") throw new Error(`chain ${opts?.chainId} did not answer`);
    if (answer === "empty") return emptyBatchedRead(code) as never;
    const data = requestedAccounts(code).map((account) => ({ account, balance: answer, exists: true }));
    return { result: { data } } as never;
  });
}

beforeEach(() => {
  setEmptyPactReader();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Seeder({ seeds }: { seeds: IStoaChainSeed[] }) {
  const { addSeed } = useStoaChainSeeds();
  const { isReady } = useCodex();
  React.useEffect(() => {
    if (!isReady) return;
    seeds.forEach((s) => void addSeed(s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);
  return null;
}

/** Desktop `StoaAccountsTab`, standalone — Stoa is the DEFAULT mode, so
 *  nothing is clicked to reach the column under test. */
async function renderTab() {
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <Seeder seeds={oneAccountSeed} />
      <StoaAccountsTab />
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByText(/Total Addresses/i)).toBeTruthy());
  return utils;
}

const rowOf = (container: HTMLElement) =>
  container.querySelector(`[data-stoa-address="${ADDR}"]`) as HTMLElement;

const SHORTFALL = /across \d+ of \d+ chains/;

describe("Stoa balance column — D2/AC6: a silent chain is admitted, not summed as zero", () => {
  it("shows the total AND the shortfall when one chain did not answer — and never reads Empty", async () => {
    balanceReader({ "0": 5, "4": "dead" });
    const { container } = await renderTab();
    // Regression this catches: the Stoa column holding `unknownChains` from
    // the read layer and rendering none of it — the user sees a complete-
    // looking total that silently excludes a chain. Unity discloses exactly
    // this situation ("across 9 of 10 chains"), so coin staying quiet is the
    // two-columns-disagree defect D2 exists to prevent.
    await waitFor(() => expect(rowOf(container).textContent).toContain("5.000000000000"));
    expect(rowOf(container).textContent).toContain("across 9 of 10 chains");
    expect(rowOf(container).textContent).not.toContain("Empty");
  });

  it("reads \"Empty\" with NO shortfall line when every chain answered and none has a row", async () => {
    balanceReader({});
    const { container } = await renderTab();
    // Regression this catches TWO ways: (a) an honest all-zero account
    // acquiring a shortfall disclosure it has no business showing — crying
    // wolf on every ordinary empty key would be worse than silence; (b) the
    // fixtures sliding back to `data: []`, which the classifier reads as ten
    // unanswered chains, so this row would show "0.0 STOA / across 0 of 10
    // chains" instead of "Empty". "Empty" is a claim that every chain
    // answered (D3), and only a realistic fixture can make that claim.
    await waitFor(() => expect(rowOf(container).textContent).toContain("Empty"));
    expect(rowOf(container).textContent).not.toMatch(SHORTFALL);
  });

  it("uses the SAME shortfall wording as the Unity column for the same situation", async () => {
    balanceReader({ "0": 5, "4": "dead" });
    const { container } = await renderTab();
    const shortfallInRow = async () =>
      await waitFor(() => {
        const text = rowOf(container).textContent ?? "";
        const match = text.match(SHORTFALL);
        expect(match).toBeTruthy();
        return match![0];
      });

    const stoaWording = await shortfallInRow();
    fireEvent.click(screen.getByRole("button", { name: "Unity" }));
    const unityWording = await shortfallInRow();

    // Regression this catches: the two columns drifting into different words
    // for the identical fact (one saying "across 9 of 10 chains", the other
    // "1 chain unavailable", or one of them losing the line entirely) —
    // which is how a panel starts contradicting itself again. Both must come
    // from the single `chainShortfall` helper.
    expect(stoaWording).toBe("across 9 of 10 chains");
    expect(unityWording).toBe(stoaWording);
  });
});

describe("Stoa balance column — D2/AC6: the per-chain breakdown keeps the three states apart", () => {
  class FakeRO {
    callback: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) { this.callback = cb; }
    observe() {
      this.callback([{ contentRect: { width: 390 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  }

  async function openFullScreen() {
    vi.stubGlobal("ResizeObserver", FakeRO);
    const adapter = new MemoryCodexAdapter("dev");
    const { container } = render(
      <CodexProvider adapter={adapter}>
        <Seeder seeds={oneAccountSeed} />
        <CodexUiRoot>
          <StoaAccountsTab />
        </CodexUiRoot>
      </CodexProvider>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /codex/i })).toBeTruthy());
    const row = (await waitFor(() => {
      const r = container.querySelector(`[data-stoa-address="${ADDR}"]`);
      expect(r).toBeTruthy();
      return r;
    })) as HTMLElement;
    // The first row is selected by default, so one tap opens the full screen.
    fireEvent.click(row.firstElementChild as HTMLElement);
    await screen.findByTestId("stoa-address-fullscreen");
  }

  it("marks an unanswered chain \"?\" — never 0.0 — with the same hover disclosure the Unity grid gives", async () => {
    balanceReader({ "0": 4, "4": "dead" });
    await openFullScreen();
    // Regression this catches: the coin grid's cell being driven by `exists`
    // alone, which is false for BOTH "answered, no row" and "did not
    // answer" — so a dead chain renders the same ✗ as an honest zero (or,
    // worse, a 0.0 that reads as a real balance). "?" plus the hover line is
    // the mark Unity already uses; the two grids must not differ.
    await waitFor(() =>
      expect(screen.getByTestId("fullscreen-chain-row-0").textContent).toContain("4.000000000000"),
    );
    const dead = screen.getByTestId("fullscreen-chain-row-4");
    expect(dead.textContent).toContain("?");
    expect(dead.textContent).not.toContain("0.0");
    expect(within(dead).getByTitle(/did not answer/i)).toBeTruthy();
    // An ANSWERED chain with no row keeps its own, different mark.
    expect(screen.getByTestId("fullscreen-chain-row-1").textContent).toContain("✗");
  });

  it("discloses the shortfall in the full-screen \"Total Stoa Balance\" header too", async () => {
    balanceReader({ "0": 4, "4": "dead" });
    await openFullScreen();
    // Regression this catches: fixing only the list row and leaving the
    // full-screen header — the surface a user opens to CHECK a total —
    // presenting the understated figure as complete.
    const header = (await screen.findByText(/Total Stoa Balance/i)).parentElement as HTMLElement;
    expect(header.textContent).toContain("4.000000000000");
    expect(header.textContent).toContain("across 9 of 10 chains");
  });
});
