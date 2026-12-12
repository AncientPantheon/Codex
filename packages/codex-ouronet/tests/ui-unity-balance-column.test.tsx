/**
 * Unity balance column — UI specs (docs/work/unity-balance-column/design.md,
 * D1 / D3 / D4 / D5).
 *
 * Three things are pinned here that nothing else in the suite can pin:
 *
 *  • D4 — the balance toggle is THREE always-visible, independently-tappable
 *    segments (Stoa | UrStoa | Unity), and the Codex/Watched medallion built
 *    from the SAME `SplitSeamMedallion` still has exactly two. A single
 *    medallion that cycles its own label was built in round 7 and REJECTED as
 *    a regression ("they must be like before split in two parts... not like
 *    they are now"), so "three segments" and "two segments" are both
 *    load-bearing, not incidental.
 *
 *  • D1 — Unity's glyph must EXIST IN DALOS|CHARSET (owner ruling): `Ů` U+016E,
 *    index 119. Not `Ụ` U+1EE4 (what 1.10.0 shipped) nor `Ṳ` U+1E72 (which the consumer has
 *    in three places including a green test) and its colour is `#22d3ee` (NOT
 *    `#4eb3e8`, screenshot-sampled, nor `#8c6329`, the emblem's photographed
 *    gold). Both are asserted by codepoint/hex so a future paste of the wrong
 *    value fails here instead of shipping.
 *
 *  • D3/D5 — "Empty" (every chain answered, no rows) and "unknown" (a chain
 *    did not answer) are different words because they are different facts. A
 *    silent chain must never be summed as zero, never make a key read Empty,
 *    and never be omitted from the fleet-wide total without saying so.
 *
 * Unity data flows through the REAL `useUnityBalances` → `pactRead` seam
 * (stubbed per chain), not a mocked hook, so these specs also hold the read
 * layer's three-state contract to the pixels it produces.
 */

import * as React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { setPactReader } from "@stoachain/stoa-core/reads";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useStoaChainSeeds } from "@ancientpantheon/codex-ouronet/hooks";
import { ChainwebPanel, StoaAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
// The DALOS 256-glyph set itself — this package's byte-for-byte port of
// DALOS_Crypto's CharacterMatrix.go. Asserted AGAINST rather than restated,
// so the owner's "Unity's mark must exist in DALOS|CHARSET" rule is checked
// at its source and a charset change fails here.
import { DALOS_GLYPHS, isDalosGlyph } from "../src/ui/internal/dalosGlyphs.js";
import { BALANCE_EMBLEM } from "../src/ui/tabs/StoaAccountsTab.js";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import { CodexUiRoot } from "@ancientpantheon/codex-ui/ui";

const PUBKEY = "a".repeat(64);
const ADDR = `k:${PUBKEY}`;
const PUBKEY2 = "b".repeat(64);
const ADDR2 = `k:${PUBKEY2}`;

const seedFx = (accounts: IStoaChainSeed["accounts"]): IStoaChainSeed => ({
  id: "s1",
  name: "My Seed",
  seedType: "koala",
  version: "1.0.0",
  index: 0,
  secret: "enc",
  main: "k:" + "0".repeat(64),
  createdAt: "2026-05-25T10:00:00.000Z",
  accounts,
});

const oneAccountSeed = [seedFx([{ index: 0, publicKey: PUBKEY, derivationPath: "m/0" }])];
const twoAccountSeed = [
  seedFx([
    { index: 0, publicKey: PUBKEY, derivationPath: "m/0" },
    { index: 1, publicKey: PUBKEY2, derivationPath: "m/1" },
  ]),
];

/**
 * A `pactRead` stub that answers the Unity read per chain, and nothing else.
 *
 *   number  → that chain answered, the account HAS a row with this balance
 *   "empty" → that chain answered, the account has NO row (an honest zero)
 *   "dead"  → that chain did not answer at all (the `unknown` third state)
 *
 * A chain absent from the map defaults to "empty", so a spec names only the
 * chains it actually cares about. Every non-Unity read (coin, URC_0028,
 * UrStoa) answers with no data, exactly as the other UI specs stub it.
 */
type ChainAnswer = number | "empty" | "dead";
function unityReader(perChain: Record<string, ChainAnswer | Record<string, ChainAnswer>>) {
  setPactReader(async (code: string, opts?: { chainId?: string }) => {
    if (!code.includes("stoa-ns.UNITY.get-balance")) return { result: { data: [] } } as never;
    const chainId = opts?.chainId ?? "";
    const answer = perChain[chainId] ?? "empty";
    const byAddr: Record<string, ChainAnswer> =
      typeof answer === "object" ? answer : { [ADDR]: answer, [ADDR2]: answer };
    if (Object.values(byAddr).includes("dead")) throw new Error(`chain ${chainId} did not answer`);
    // The real read is one batched `map`/`try` over every requested address —
    // the stub mirrors that row shape (`exists` false IS "no row", which is
    // what the in-Pact `try` fallback produces).
    const data = Object.entries(byAddr).map(([account, v]) =>
      v === "empty"
        ? { account, balance: 0, exists: false }
        : { account, balance: v, exists: true },
    );
    return { result: { data } } as never;
  });
}

beforeEach(() => {
  setPactReader(async () => ({ result: { data: [] } }) as never);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function ReadyGate() {
  const { isReady } = useCodex();
  return <span data-testid="ready">{isReady ? "yes" : "no"}</span>;
}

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

/** Mirrors `ui-chainweb-panel.test.tsx`'s own mobile harness (the seam
 *  medallions only render on mobile, under a `CodexUiRoot`). */
class FakeResizeObserver {
  callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    this.callback(
      [{ contentRect: { width: FakeResizeObserver.nextWidth } } as unknown as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
    void target;
  }
  unobserve() {}
  disconnect() {}
  static nextWidth = 390;
}

async function renderPanelMobile(seeds: IStoaChainSeed[] = oneAccountSeed) {
  FakeResizeObserver.nextWidth = 390;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <ReadyGate />
      <Seeder seeds={seeds} />
      <CodexUiRoot>
        <ChainwebPanel id="chainweb" ctx={{ opaque: true }} />
      </CodexUiRoot>
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByTestId("ready").textContent).toBe("yes"));
  return utils;
}

/** Desktop `StoaAccountsTab`, standalone (its own inline Stoa/UrStoa/Unity
 *  pill, uncontrolled) — the Unity read is gated on the toggle actually
 *  being on Unity, so every spec below clicks it, exactly as the UrStoa
 *  specs in `ui-stoa-accounts-tab.test.tsx` do. */
async function renderUnityTab(seeds: IStoaChainSeed[] = oneAccountSeed) {
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <Seeder seeds={seeds} />
      <StoaAccountsTab />
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByText(/Total Addresses/i)).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Unity" }));
  return utils;
}

const rowOf = (container: HTMLElement, address = ADDR) =>
  container.querySelector(`[data-stoa-address="${address}"]`) as HTMLElement;

/* ─────────────── D4 — three segments, not a cycling state ─────────────── */

describe("Unity balance column — D4: the balance toggle is three independent segments", () => {
  it("renders Stoa | UrStoa | Unity as three always-visible, individually enabled segments of ONE pill", async () => {
    await renderPanelMobile();
    const pill = (await screen.findByTitle("Stoa")).parentElement as HTMLElement;
    const segments = within(pill).getAllByRole("button");
    // Regression this catches: adding Unity as a cycling state on the
    // existing two-segment control (round 7's rejected design) — the pill
    // would still have two buttons, or Unity would only appear after a tap.
    expect(segments.map((b) => b.getAttribute("title"))).toEqual(["Stoa", "UrStoa", "Unity"]);
    expect(segments.every((b) => !b.hasAttribute("disabled"))).toBe(true);
  });

  it("tapping Unity selects it DIRECTLY (solid fill moves, nothing disappears) and tapping Stoa goes straight back", async () => {
    await renderPanelMobile();
    const stoaBtn = await screen.findByTitle("Stoa");
    const urBtn = screen.getByTitle("UrStoa");
    const unityBtn = screen.getByTitle("Unity");
    expect(stoaBtn.style.backgroundColor).toBe("rgb(206, 172, 95)"); // #ceac5f — active
    expect(unityBtn.style.backgroundColor).toBe("transparent");

    fireEvent.click(unityBtn);
    expect(unityBtn.style.backgroundColor).toBe("rgb(206, 172, 95)");
    expect(stoaBtn.style.backgroundColor).toBe("transparent");
    expect(urBtn.style.backgroundColor).toBe("transparent");
    // All three still on screen — a pick, not a cycle.
    expect(screen.getByTitle("Stoa")).toBeTruthy();
    expect(screen.getByTitle("UrStoa")).toBeTruthy();

    // Straight back to Stoa in ONE tap (a cycling control would need two).
    fireEvent.click(stoaBtn);
    expect(stoaBtn.style.backgroundColor).toBe("rgb(206, 172, 95)");
    expect(unityBtn.style.backgroundColor).toBe("transparent");
  });

  it("the Codex/Watched medallion — the SAME component — still has exactly two segments, one divider, and still picks either directly", async () => {
    await renderPanelMobile();
    const codexBtn = await screen.findByTitle("Codex 1");
    const pill = codexBtn.parentElement as HTMLElement;
    // Regression this catches: generalizing `SplitSeamMedallion` to N
    // segments and changing the two-segment rendering while doing it (an
    // extra divider, a reordered child list, a third empty segment).
    const segments = within(pill).getAllByRole("button");
    expect(segments.map((b) => b.getAttribute("title"))).toEqual(["Codex 1", "Watched 0"]);
    expect(pill.childElementCount).toBe(3); // button · divider · button

    fireEvent.click(screen.getByTitle("Watched 0"));
    expect(await screen.findByText(/no watched addresses/i)).toBeTruthy();
    expect(screen.getByTitle("Codex 1")).toBeTruthy();
  });

  it("selecting Unity on the medallion actually sets StoaAccountsTab's balance mode (the controlled prop is threaded end to end)", async () => {
    unityReader({ "0": 2.5 });
    await renderPanelMobile();
    expect(screen.queryByTestId("unity-fleet-total")).toBeNull();
    fireEvent.click(await screen.findByTitle("Unity"));
    // Regression this catches: a third segment wired to ChainwebPanel's own
    // state but never widening `BalanceMode`/the prop, so the tab keeps
    // showing Stoa while the toggle says Unity.
    expect(await screen.findByTestId("unity-fleet-total")).toBeTruthy();
  });
});

describe("Unity balance column — D4: the tab's own inline balance pill offers the same three modes", () => {
  it("adds Unity alongside Stoa and UrStoa, all three pressable, and selecting it sets the mode", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    render(
      <CodexProvider adapter={adapter}>
        <Seeder seeds={oneAccountSeed} />
        <StoaAccountsTab />
      </CodexProvider>,
    );
    await waitFor(() => expect(screen.getByText(/Total Addresses/i)).toBeTruthy());
    const unityBtn = screen.getByRole("button", { name: "Unity" });
    // Regression this catches: wiring Unity only into ChainwebPanel's
    // medallion and leaving this component's OWN (uncontrolled-fallback)
    // pill two-segment — a standalone mount could then never reach Unity.
    expect(screen.getByRole("button", { name: "Stoa" }).getAttribute("aria-pressed")).toBe("true");
    expect(unityBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(unityBtn);
    await waitFor(() => expect(unityBtn.getAttribute("aria-pressed")).toBe("true"));
    expect(screen.getByRole("button", { name: "Stoa" }).getAttribute("aria-pressed")).toBe("false");
  });
});

/* ─────────────── D1 — the glyph and the colour ─────────────── */

describe("Unity balance column — D1: the emblem is a DALOS|CHARSET glyph in #22d3ee", () => {
  /**
   * ASSERT MEMBERSHIP AND INDEX, NOT A CODEPOINT.
   *
   * Three glyphs were wrong before this one, and a codepoint assertion would
   * have passed for every one of them:
   *   `Ṳ` U+1E72 — the consumer's value; not the explorer's mark at all, and
   *                pinned green in its repo for weeks by exactly such a test.
   *   `Ụ` U+1EE4 — the explorer's mark, and what codex 1.10.0 SHIPPED.
   *                Correct against the explorer, ABSENT from DALOS|CHARSET.
   *   `Ů` U+016E — index 119 of the DALOS set. The owner's ruling: Unity's
   *                mark must exist in `DALOS|CHARSET`, because that 256-glyph
   *                set is what every on-chain Ouronet name is built from, so a
   *                mark outside it can never be written on chain beside the
   *                asset it marks.
   *
   * So the assertion is against `dalosGlyphs.ts` — this package's
   * byte-for-byte port of DALOS_Crypto's `CharacterMatrix.go` — rather than
   * against a number typed into a test. A charset change now fails here
   * instead of silently swapping the mark, and a wrong glyph cannot pass by
   * being spelled confidently.
   */
  it("renders a glyph that EXISTS IN DALOS|CHARSET, at its canonical index", async () => {
    unityReader({ "0": 1 });
    await renderUnityTab();
    const emblem = await screen.findByTestId("unity-emblem");
    const glyph = emblem.textContent ?? "";
    expect(glyph).toHaveLength(1);
    // The constraint itself, not a restatement of the answer.
    expect(isDalosGlyph(glyph)).toBe(true);
    expect(DALOS_GLYPHS.indexOf(glyph)).toBe(119);
    // The two values that are NOT in the set, named so a regression to either
    // fails with the reason rather than a bare codepoint mismatch.
    expect(isDalosGlyph(String.fromCodePoint(0x1ee4))).toBe(false);
    expect(isDalosGlyph(String.fromCodePoint(0x1e72))).toBe(false);
    expect(glyph).not.toBe(String.fromCodePoint(0x1ee4));
    expect(glyph).not.toBe(String.fromCodePoint(0x1e72));
  });

  it("leaves ❖ and ✦ OUTSIDE the DALOS set on purpose — they must not be 'fixed' by analogy", () => {
    // Explicit request from the consumer, and correct: U+2756 and U+2726 are
    // typographic UNIT MARKS, never part of a DALOS name. Only Unity's glyph
    // had to be DALOS-valid, because only it is written on chain beside the
    // asset. Pinned so the next reader who discovers the charset rule does not
    // "complete" it across all three emblems.
    expect(isDalosGlyph("❖")).toBe(false);
    expect(isDalosGlyph("✦")).toBe(false);
    expect(BALANCE_EMBLEM.stoa.glyph).toBe("❖");
    expect(BALANCE_EMBLEM.urstoa.glyph).toBe("✦");
  });

  it("colours Unity #22d3ee — not #4eb3e8 (screenshot-sampled) and not #8c6329 (the photographed-gold EMBLEM colour)", async () => {
    unityReader({ "0": 1 });
    await renderUnityTab();
    const emblem = await screen.findByTestId("unity-emblem");
    // Regression this catches: substituting either of the two values the
    // consumer's handoff proposed. #22d3ee is the explorer's dark-mode
    // Tailwind `cyan-400`, a DECISION recorded in the code; both rejected
    // values are named here so a swap fails loudly instead of quietly
    // changing what the column means.
    expect(emblem.style.color).toBe("rgb(34, 211, 238)"); // #22d3ee
    expect(emblem.style.color).not.toBe("rgb(78, 179, 232)"); // #4eb3e8
    expect(emblem.style.color).not.toBe("rgb(140, 99, 41)"); // #8c6329
  });
});

/* ─────────────── D3 — "Empty" and "unknown" are different facts ─────────────── */

describe("Unity balance column — D3: Empty, unknown, and the sum across chains", () => {
  it("sums a key's Unity across every chain that holds it (two of ten)", async () => {
    unityReader({ "3": 1.5, "7": 2.25 });
    const { container } = await renderUnityTab();
    // Regression this catches: reading only chain 0 (UNITY|HOME-CHAIN is
    // wrap/vault only — the LEDGER is per-chain), or rendering the
    // per-chain figure instead of the cross-chain total.
    await waitFor(() => expect(rowOf(container).textContent).toContain("3.750000000000"));
    expect(rowOf(container).textContent).not.toContain("Empty");
  });

  it("reads \"Empty\" — never 0.000000000000 — when every chain answered and none has a row", async () => {
    unityReader({});
    const { container } = await renderUnityTab();
    // Regression this catches: formatting an honest zero as a figure. Most
    // keys hold no Unity, so this is the common case, and a column of
    // 0.000000000000 is both noise and indistinguishable from a real zero
    // balance (D3: "Empty" is a label, not a zero).
    await waitFor(() => expect(rowOf(container).textContent).toContain("Empty"));
    expect(rowOf(container).textContent).not.toContain("0.000000000000");
  });

  it("a single unanswered chain does NOT make a key read Empty — it discloses the shortfall instead", async () => {
    unityReader({ "4": "dead" });
    const { container } = await renderUnityTab();
    // Regression this catches the design calls out explicitly: a silent
    // chain collapsing into the same shape as "no row", so a key with a
    // dead chain reads Empty and the user believes they hold nothing.
    await waitFor(() => expect(rowOf(container).textContent).toContain("across 9 of 10 chains"));
    expect(rowOf(container).textContent).not.toContain("Empty");
  });

  it("shows the total AND the shortfall when some chains answered with value and one did not answer at all", async () => {
    unityReader({ "0": 5, "4": "dead" });
    const { container } = await renderUnityTab();
    // Regression this catches: summing the unknown chain as zero and
    // presenting the understated total as complete.
    await waitFor(() => expect(rowOf(container).textContent).toContain("5.000000000000"));
    expect(rowOf(container).textContent).toContain("across 9 of 10 chains");
  });
});

/* ─────────────── D5 — the fleet-wide total ─────────────── */

describe("Unity balance column — D5: the fleet-wide total", () => {
  it("totals Unity across every key — the question nothing else in the system answers", async () => {
    unityReader({ "0": { [ADDR]: 2, [ADDR2]: 3 }, "5": { [ADDR]: 0.5, [ADDR2]: "empty" } });
    await renderUnityTab(twoAccountSeed);
    const fleet = await screen.findByTestId("unity-fleet-total");
    // Regression this catches: a "fleet" total that is really just the
    // selected/first key's own total, or one that double-counts a chain.
    await waitFor(() => expect(fleet.textContent).toContain("5.500000000000"));
  });

  it("excludes an unanswered chain from the fleet total and SAYS SO", async () => {
    unityReader({ "0": { [ADDR]: 2, [ADDR2]: 3 }, "5": "dead" });
    await renderUnityTab(twoAccountSeed);
    const fleet = await screen.findByTestId("unity-fleet-total");
    // Regression this catches: the same silent-understatement defect one
    // level up — a fleet total that quietly omits a dead chain.
    await waitFor(() => expect(fleet.textContent).toContain("5.000000000000"));
    expect(fleet.textContent).toContain("across 9 of 10 chains");
  });
});

/* ─────────────── Unity is StoaChain-only ─────────────── */

describe("Unity balance column — the Unity segment is unreachable in Kadena mode", () => {
  function NetworkHarness() {
    const [network, setNetwork] = React.useState<"stoa" | "kadena">("stoa");
    return (
      <>
        <button data-testid="to-kadena" onClick={() => setNetwork("kadena")}>to kadena</button>
        <StoaAccountsTab activeNetwork={network} />
      </>
    );
  }

  it("disables Unity in Kadena mode and bounces an already-selected Unity back to Stoa", async () => {
    unityReader({ "0": 7 });
    const adapter = new MemoryCodexAdapter("dev");
    render(
      <CodexProvider adapter={adapter}>
        <Seeder seeds={oneAccountSeed} />
        <NetworkHarness />
      </CodexProvider>,
    );
    await waitFor(() => expect(screen.getByText(/Total Addresses/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Unity" }));
    expect(await screen.findByTestId("unity-fleet-total")).toBeTruthy();

    fireEvent.click(screen.getByTestId("to-kadena"));
    // Regression this catches: `stoa-ns.UNITY` exists only on StoaChain, so a
    // Unity column left standing under a "Kadena" network switch is the
    // two-surfaces-contradict defect — and ten StoaChain reads nobody asked
    // for. The pre-existing guard only knew about "urstoa".
    await waitFor(() => expect(screen.queryByTestId("unity-fleet-total")).toBeNull());
    expect(screen.getByRole("button", { name: "Unity" }).hasAttribute("disabled")).toBe(true);
  });
});

/* ─────────────── the per-chain breakdown ─────────────── */

describe("Unity balance column — the per-chain breakdown keeps the three states apart", () => {
  class FakeRO {
    callback: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) { this.callback = cb; }
    observe() {
      this.callback([{ contentRect: { width: 390 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  }

  it("marks an unanswered chain as \"?\" (never 0.0) and shows Unity's own per-chain grid, not UrStoa's vault trio", async () => {
    unityReader({ "0": 4, "4": "dead" });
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
    fireEvent.click(screen.getByRole("button", { name: "Unity" }));
    const row = (await waitFor(() => {
      const r = container.querySelector(`[data-stoa-address="${ADDR}"]`);
      expect(r).toBeTruthy();
      return r;
    })) as HTMLElement;
    // The first row is selected by default, so one tap opens the full screen.
    fireEvent.click(row.firstElementChild as HTMLElement);
    await screen.findByTestId("stoa-address-fullscreen");

    // Regression this catches twice over: (a) the mode split was
    // `mode === "stoa" ? perChain : vaultTrio`, so Unity silently rendered
    // UrStoa's Liquid/Staked/Earnings; (b) an unanswered chain rendering as
    // "0.0" — the exact "unknown presented as zero" defect D3 exists to end.
    expect(screen.queryByText("Liquid")).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId("fullscreen-chain-row-0").textContent).toContain("4.000000000000"),
    );
    const dead = screen.getByTestId("fullscreen-chain-row-4");
    expect(dead.textContent).toContain("?");
    expect(dead.textContent).not.toContain("0.0");
    expect(within(dead).getByTitle(/did not answer/i)).toBeTruthy();
  });
});
