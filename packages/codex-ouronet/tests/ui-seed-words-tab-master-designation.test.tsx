/**
 * SeedWordsTab — WHICH seed row is GOLD, BADGED, FIRST and PROTECTED on a
 * codex that has settled (and APPLIED) a master.
 *
 * The seed half of the owner's own reported bug. `prime-identity-display`
 * fixed it for the accounts face — *"the Ouronet Codex Master had to become
 * prime and yellow instead of Initial Seed"* — and the companion
 * `ui-seed-words-tab-settled-master.test.tsx` then threaded the settled
 * identity into this tab's NAMING. The gold, the 🔒 Prime badge and the row
 * ORDER were left behind, all three still reading the purely positional
 * `seed.isPrime === true || index === 0`:
 *
 *   * `const isPrime = seed.isPrime === true || index === 0` — the gold
 *     border, the gold name colour, the leading Lock glyph and the badge;
 *   * `seeds.find((s) => s.isPrime === true) ?? seeds[0]` — the pin.
 *
 * `isPrime` is PROVENANCE (a non-deletion flag stamped on the seed that
 * kickstarted the codex, which nothing on this side ever clears), so on a
 * sealed codex the row reading "Former Master Chainweb Seed" was pinned
 * FIRST, gold-bordered and badged while the row reading "Master Chainweb
 * Seed" sat below it, grey and unpinned — the label and the gold
 * contradicting each other on the same screen.
 *
 * ## What these specs assert, and why it is the RENDERED result
 *
 * A spec that only read the labels would have passed with the gold still on
 * the wrong row, which is the entire bug. So every case below asserts the
 * paint: which row's name span carries `#ceac5f`, which row's card carries
 * the gold border, which row contains the `🔒 Prime` pill, and the actual DOM
 * order of `[data-seed-id]`.
 *
 * ## The three concerns that must NOT be collapsed back together
 *
 * That one `isPrime` variable was doing three unrelated jobs, and each one
 * has its own cases here:
 *
 *  1. **identity** — gold, badge, pin. Follows the SETTLED master.
 *  2. **delete protection** — covers the master AND the displaced legacy
 *     prime: the former master still holds keys funds depend on, so making it
 *     deletable because it lost a designation would be a funds-loss
 *     regression. Owner: *"Such Protected Seeds or account should have a lock
 *     medalion with protected, and delete button should not be available for
 *     them."*
 *  3. **key-position locks** (`chainwebKeyPositionLock`) — provenance +
 *     registry, meaning UNCHANGED. The master-key-lock cases below are
 *     "preserve", not "fix": they pass before the designation change as well
 *     as after, which is the point of having them.
 *
 * The never-migrated and finalized-but-unsealed describes are the other
 * load-bearing half: they must pass BEFORE the fix too, which is what proves
 * the change is confined to codices that genuinely sealed a settlement.
 */

import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, cleanup, act } from "@testing-library/react";

import { CodexProvider, useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useStoaChainSeeds } from "@ancientpantheon/codex-ouronet/hooks";
import { SeedWordsTab } from "@ancientpantheon/codex-ouronet/ui";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import { CodexUiRoot } from "@ancientpantheon/codex-ui/ui";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
} from "@ancientpantheon/codex-core";
import type { CodexMasterSeed, MigrationProgress } from "@ancientpantheon/codex-core";

/** The gold every prime surface in this codebase paints the master with
 *  (`#ceac5f`), as jsdom serialises an inline style. */
const GOLD = "rgb(206, 172, 95)";
/** An ordinary seed row's name colour (`#d2d3d4`) — neither gold nor muted. */
const PLAIN_NAME = "rgb(210, 211, 212)";
/** The seed card's own two borders: `#ceac5f40` (gold, master) and `#262626`
 *  (neutral, everything else), as jsdom serialises them. */
const GOLD_BORDER = "1px solid rgba(206, 172, 95, 0.25)";
const NEUTRAL_BORDER = "1px solid rgb(38, 38, 38)";

const ESTABLISHED_AT = "2026-11-17T00:00:00.000Z";
const APPLIED_AT = "2026-11-18T09:30:00.000Z";

/** A SEALED migration — `appliedAt` set, which is the seal and is permanent. */
const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: ESTABLISHED_AT,
  updatedAt: APPLIED_AT,
  appliedAt: APPLIED_AT,
};

/** FINALIZED but never APPLIED: `codexMasterSeed` is already written (the
 *  finalize's own Write 2) while `appliedAt` is not — which is exactly why
 *  the gate cannot be "has a master row". */
const FINALIZED_UNSEALED: MigrationProgress = {
  stage: "executing",
  startedAt: ESTABLISHED_AT,
  updatedAt: "2026-11-17T10:00:00.000Z",
  pending: { finalizedAt: "2026-11-17T10:00:00.000Z", accountId: "o1" },
};

/** The codex settled on "koala" and displaced "legacy" — the real shape a
 *  wizard finalize leaves behind (`recordFormerMasterIds` appends the
 *  outgoing holder to `formerChainwebSeedIds`). */
const SETTLED_ON_KOALA: CodexMasterSeed = {
  ouroAccountId: "o1",
  chainwebSeedId: "koala",
  establishedAt: ESTABLISHED_AT,
  formerChainwebSeedIds: ["legacy"],
};

const key = (index: number) => ({
  index,
  publicKey: String.fromCharCode(97 + index).repeat(64),
  derivationPath: `m'/44'/626'/${index}'`,
});

const seedFx = (over: Partial<IStoaChainSeed> = {}): IStoaChainSeed => ({
  id: over.id ?? "s1",
  name: over.name ?? "My Seed",
  seedType: "koala",
  version: "1.0.0",
  index: 0,
  secret: "enc-secret",
  main: "k:" + "0".repeat(64),
  createdAt: "2026-05-25T10:00:00.000Z",
  accounts: over.accounts ?? [key(0), key(1)],
  ...over,
});

/**
 * The two seeds of the reported codex, in codex (insertion) order: the
 * kickstart seed STILL carrying `isPrime`, and the seed the wizard later
 * settled on. Both carry two key positions so the key-position locks can be
 * read on either row.
 */
const codexSeeds = (): IStoaChainSeed[] => [
  seedFx({ id: "legacy", name: "Initial Seed", isPrime: true }),
  seedFx({ id: "koala", name: "My Koala Seed" }),
];

/** Seeds the master row + the seal straight onto the per-mount store (the
 *  same display-only seeding `ui-seed-words-tab-settled-master.test.tsx`
 *  uses: there is no form for either row, and `setCodexMasterSeed` would
 *  demand a real settlement these display specs have no use for), BEFORE any
 *  seed, so no row ever renders against a half-seeded store. */
function Seeder({
  seeds,
  masterSeed,
  progress,
}: {
  seeds: IStoaChainSeed[];
  masterSeed?: CodexMasterSeed;
  progress?: MigrationProgress;
}) {
  const { addSeed } = useStoaChainSeeds();
  const { isReady } = useCodex();
  const store = useCodexStore();
  React.useEffect(() => {
    if (!isReady) return;
    if (masterSeed) store.setState({ codexMasterSeed: masterSeed });
    if (progress) store.setState({ migrationProgress: progress });
    seeds.forEach((s) => void addSeed(s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);
  return null;
}

/** Reaches the real store inside the provider, to seed `masterKeyLocks`
 *  through its OWN `addMasterKeyLocks` action rather than faking the registry
 *  the UI reads — the same handle `ui-seed-words-tab.test.tsx`'s own medallion
 *  specs use. */
let store: ReturnType<typeof useCodexStore> | null = null;
function GrabStore() {
  store = useCodexStore();
  return null;
}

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
  static nextWidth = 1024;
}

async function renderTab(
  seeds: IStoaChainSeed[],
  opts: {
    masterSeed?: CodexMasterSeed;
    progress?: MigrationProgress;
    locks?: { seedId: string; position: number; reason: "master-payment-key" | "master-guard-key" }[];
    mobile?: boolean;
  } = {},
) {
  if (opts.mobile) {
    FakeResizeObserver.nextWidth = 390;
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  }
  const tab = <SeedWordsTab />;
  const utils = render(
    <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
      <GrabStore />
      <Seeder seeds={seeds} masterSeed={opts.masterSeed} progress={opts.progress} />
      {opts.mobile ? <CodexUiRoot>{tab}</CodexUiRoot> : tab}
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(document.querySelectorAll("[data-seed-id]").length).toBe(seeds.length),
  );
  if (opts.locks?.length) {
    await act(async () => {
      await store!.getState().actions.addMasterKeyLocks(opts.locks!);
    });
  }
  return utils;
}

const rowOf = (id: string) => document.querySelector(`[data-seed-id="${id}"]`) as HTMLElement;

/** Rendered row order, top to bottom. */
const rowOrder = () =>
  Array.from(document.querySelectorAll("[data-seed-id]")).map((el) =>
    el.getAttribute("data-seed-id"),
  );

/**
 * Every row whose CARD is painted the master's gold.
 *
 * Deliberately read off each row's OWN border — the one gold signal that
 * exists on every row element (`[data-seed-id]`) whether or not it claims the
 * role, and in BOTH header trees — so "exactly one gold row" is an assertion
 * about the whole screen rather than only about the rows that already admit
 * to being the master. The name colour is asserted per row beside it, where
 * the spec knows which label that row should be reading.
 */
const goldRowIds = () =>
  Array.from(document.querySelectorAll("[data-seed-id]"))
    .filter((row) => (row as HTMLElement).style.border === GOLD_BORDER)
    .map((row) => row.getAttribute("data-seed-id"));

/** Every row wearing the `🔒 Prime` pill. The Locked medallion deliberately
 *  renders a Lock SVG rather than the `🔒` character, so this cannot collide
 *  with it. */
const badgedRowIds = () =>
  Array.from(document.querySelectorAll("[data-seed-id]"))
    .filter((row) => /🔒\s*Prime/.test(row.textContent ?? ""))
    .map((row) => row.getAttribute("data-seed-id"));

/** Lucide's `Lock`, the glyph that REPLACES the expand chevron on the master
 *  row. The Locked medallion's own glyph is a hand-rolled SVG with no lucide
 *  class, so this names only the row's leading icon. */
const hasLeadingLockGlyph = (row: HTMLElement) => !!row.querySelector("svg.lucide-lock");

/** Opens a row's actions menu, reports whether it offers a Delete, and
 *  toggles it closed again — the menu is portaled to `document.body`, so a
 *  menu left open would be visible to the NEXT row's query. */
const offersDelete = (row: HTMLElement): boolean => {
  const trigger = within(row).getByRole("button", { name: /seed actions/i });
  fireEvent.click(trigger);
  const present = screen.queryAllByRole("button", { name: /^delete$/i }).length > 0;
  fireEvent.click(trigger);
  return present;
};

/** Expands a (desktop) seed row by clicking the name it is reading under. */
const expandRow = (row: HTMLElement, name: string) =>
  fireEvent.click(within(row).getByText(name));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  store = null;
});

describe("<SeedWordsTab> — SEALED codex: the gold, the badge and the pin follow the SETTLED master", () => {
  it("pins the settled master FIRST, paints it gold and badges it — the displaced legacy prime is none of those", async () => {
    await renderTab(codexSeeds(), { masterSeed: SETTLED_ON_KOALA, progress: SEALED });

    // The pin: the row reading "Master Chainweb Seed" is the first one on
    // screen. It was LAST, below the row reading "Former Master Chainweb
    // Seed", because the pin read the provenance flag.
    expect(rowOrder()).toEqual(["koala", "legacy"]);

    const master = rowOf("koala");
    expect(within(master).getByText(MASTER_CHAINWEB_SEED).style.color).toBe(GOLD);
    expect(master.style.border).toBe(GOLD_BORDER);
    expect(within(master).getByText(/🔒\s*Prime/)).toBeTruthy();
    expect(hasLeadingLockGlyph(master)).toBe(true);

    const displaced = rowOf("legacy");
    expect(within(displaced).getByText(FORMER_MASTER_CHAINWEB_SEED).style.color).toBe(PLAIN_NAME);
    expect(displaced.style.border).toBe(NEUTRAL_BORDER);
    expect(within(displaced).queryByText(/🔒\s*Prime/)).toBeNull();
    expect(hasLeadingLockGlyph(displaced)).toBe(false);
  });

  it("gives the gold and the badge to EXACTLY ONE row each, across the whole screen", async () => {
    // The invariant a half-fix breaks: moving the gold without moving the
    // badge (or the border without the name colour) leaves two rows claiming
    // the role, which is worse than claiming the wrong one.
    await renderTab(codexSeeds(), { masterSeed: SETTLED_ON_KOALA, progress: SEALED });

    expect(goldRowIds()).toEqual(["koala"]);
    expect(badgedRowIds()).toEqual(["koala"]);
    // ...and the two names that could disagree with it: the master's is
    // gold, the displaced holder's is the ordinary row colour.
    expect(within(rowOf("koala")).getByText(MASTER_CHAINWEB_SEED).style.color).toBe(GOLD);
    expect(within(rowOf("legacy")).getByText(FORMER_MASTER_CHAINWEB_SEED).style.color).toBe(PLAIN_NAME);
  });

  it("MOBILE: the same one identity drives the gold name, the lock glyph and the order in the mobile tree too", async () => {
    // This file has two real header trees (mobile vs desktop), so a fix
    // applied to one silently misses the other. Mobile carries no text pill
    // at all — the designation is colour + the leading lock glyph.
    await renderTab(codexSeeds(), { masterSeed: SETTLED_ON_KOALA, progress: SEALED, mobile: true });

    expect(rowOrder()).toEqual(["koala", "legacy"]);
    expect(goldRowIds()).toEqual(["koala"]);
    expect(within(rowOf("koala")).getByText(MASTER_CHAINWEB_SEED).style.color).toBe(GOLD);
    expect(hasLeadingLockGlyph(rowOf("koala"))).toBe(true);
    expect(hasLeadingLockGlyph(rowOf("legacy"))).toBe(false);
    expect(within(rowOf("legacy")).getByText(FORMER_MASTER_CHAINWEB_SEED).style.color).toBe(PLAIN_NAME);
  });

  it("protects BOTH the master and the displaced legacy prime from deletion, with a Locked medallion on each", async () => {
    // The funds-loss half. The displaced seed still holds every key derived
    // from it, so losing a designation must not make it deletable; and the
    // master was DELETABLE before this change, since protection read the same
    // positional flag the gold did. Owner: "Such Protected Seeds or account
    // should have a lock medalion ... and delete button should not be
    // available for them."
    await renderTab(
      [...codexSeeds(), seedFx({ id: "plain", name: "Disposable Seed" })],
      { masterSeed: SETTLED_ON_KOALA, progress: SEALED },
    );

    expect(within(rowOf("koala")).getByTestId("seed-locked-koala")).toBeTruthy();
    expect(offersDelete(rowOf("koala"))).toBe(false);

    expect(within(rowOf("legacy")).getByTestId("seed-locked-legacy")).toBeTruthy();
    expect(offersDelete(rowOf("legacy"))).toBe(false);

    // The control: protection is a claim about two specific rows, not a
    // blanket. An ordinary seed keeps its live Delete and wears no medallion.
    expect(within(rowOf("plain")).queryByTestId("seed-locked-plain")).toBeNull();
    expect(offersDelete(rowOf("plain"))).toBe(true);
    // ...and it is neither gold nor badged.
    expect(goldRowIds()).toEqual(["koala"]);
    expect(badgedRowIds()).toEqual(["koala"]);
  });

  it("keeps Key #0 of BOTH rows locked, while every other position keeps its live delete", async () => {
    // Concern 3, PRESERVED: `chainwebKeyPositionLock`'s provenance rule
    // ("position 0 of the prime seed") is untouched — the displaced prime
    // keeps its own first-key lock through its `isPrime` flag, and the master
    // now carries one because it is the row at position 0. No position that
    // was locked becomes removable.
    await renderTab(codexSeeds(), { masterSeed: SETTLED_ON_KOALA, progress: SEALED });

    for (const [id, label] of [
      ["koala", MASTER_CHAINWEB_SEED],
      ["legacy", FORMER_MASTER_CHAINWEB_SEED],
    ] as const) {
      const row = rowOf(id);
      expandRow(row, label);
      const first = await within(row).findByTestId(`key-row-${id}-0`);
      expect(within(first).getByTestId(`key-locked-${id}-0`)).toBeTruthy();
      expect(within(first).queryByTitle("Delete")).toBeNull();

      const second = within(row).getByTestId(`key-row-${id}-1`);
      expect(within(second).queryByTestId(`key-locked-${id}-1`)).toBeNull();
      expect(within(second).getByTitle("Delete")).toBeTruthy();
    }
  });

  it("leaves the master-key-lock registry saying exactly what it said before: the held POSITION, on a seed that is neither gold nor badged", async () => {
    // Concern 3's other half — the registry rule, the one the STORE actually
    // enforces (`updateStoaChainSeed`). It is not about designations at all,
    // so settling a master must not widen it (every position of the holder)
    // nor narrow it (the held position losing its medallion).
    await renderTab(
      [...codexSeeds(), seedFx({ id: "held", name: "Guard Holder" })],
      {
        masterSeed: SETTLED_ON_KOALA,
        progress: SEALED,
        locks: [{ seedId: "held", position: 1, reason: "master-payment-key" }],
      },
    );

    const holder = rowOf("held");
    // The seed-level medallion names the registry's own remedy, unchanged.
    expect(within(holder).getByTestId("seed-locked-held").getAttribute("title")).toMatch(
      /re-running Secure Master Account/,
    );
    expect(offersDelete(holder)).toBe(false);
    // Not the master, so not gold and not badged.
    expect(goldRowIds()).toEqual(["koala"]);
    expect(badgedRowIds()).toEqual(["koala"]);

    expandRow(holder, "Guard Holder");
    const held = await within(holder).findByTestId("key-row-held-1");
    expect(within(held).getByTestId("key-locked-held-1")).toBeTruthy();
    expect(within(held).queryByTitle("Delete")).toBeNull();
    // Position 0 of a seed that is neither prime nor the master stays free —
    // the provenance rule is not a property of holding a registry lock.
    const free = within(holder).getByTestId("key-row-held-0");
    expect(within(free).queryByTestId("key-locked-held-0")).toBeNull();
    expect(within(free).getByTitle("Delete")).toBeTruthy();
  });
});

describe("<SeedWordsTab> — the gold, the badge and the pin follow the SEAL, not the finalize", () => {
  it("FINALIZED but not applied: everything stays on the isPrime row — only Apply moves it", async () => {
    // `codexMasterSeed` is written by finalize, is non-fatal on failure and
    // is re-writable by a later finalize; `appliedAt` is monotone and
    // permanent. Gold that moved at finalize would be showing a role change
    // the Apply never made.
    await renderTab(codexSeeds(), { masterSeed: SETTLED_ON_KOALA, progress: FINALIZED_UNSEALED });

    expect(rowOrder()).toEqual(["legacy", "koala"]);
    expect(goldRowIds()).toEqual(["legacy"]);
    expect(badgedRowIds()).toEqual(["legacy"]);
    expect(within(rowOf("legacy")).getByText(MASTER_CHAINWEB_SEED).style.color).toBe(GOLD);
    // The settled-but-unapplied seed is still an ordinary row, Delete
    // included — a protection that moved before the seal would be a
    // capability withdrawn for a settlement that never landed.
    expect(within(rowOf("koala")).queryByTestId("seed-locked-koala")).toBeNull();
    expect(offersDelete(rowOf("koala"))).toBe(true);
  });
});

describe("<SeedWordsTab> — never-migrated codex: gold, badge, order and protection byte-for-byte", () => {
  // Everything in this describe must pass BEFORE the designation change as
  // well as after: it is what proves the fix is confined to codices that
  // genuinely sealed a settlement.
  it("no codexMasterSeed row at all: the isPrime seed is pinned first, gold, badged and protected", async () => {
    await renderTab(codexSeeds());

    expect(rowOrder()).toEqual(["legacy", "koala"]);
    expect(goldRowIds()).toEqual(["legacy"]);
    expect(badgedRowIds()).toEqual(["legacy"]);
    expect(within(rowOf("legacy")).getByText(MASTER_CHAINWEB_SEED).style.color).toBe(GOLD);
    expect(within(rowOf("koala")).getByText("My Koala Seed").style.color).toBe(PLAIN_NAME);

    expect(within(rowOf("legacy")).getByTestId("seed-locked-legacy")).toBeTruthy();
    expect(offersDelete(rowOf("legacy"))).toBe(false);
    expect(within(rowOf("koala")).queryByTestId("seed-locked-koala")).toBeNull();
    expect(offersDelete(rowOf("koala"))).toBe(true);
  });

  it("no codexMasterSeed row at all: Key #0 of the isPrime seed is locked and the other seed's is not", async () => {
    await renderTab(codexSeeds());

    const prime = rowOf("legacy");
    expandRow(prime, MASTER_CHAINWEB_SEED);
    expect(within(await within(prime).findByTestId("key-row-legacy-0")).getByTestId("key-locked-legacy-0")).toBeTruthy();
    expect(within(within(prime).getByTestId("key-row-legacy-1")).getByTitle("Delete")).toBeTruthy();

    const other = rowOf("koala");
    expandRow(other, "My Koala Seed");
    const free = await within(other).findByTestId("key-row-koala-0");
    expect(within(free).queryByTestId("key-locked-koala-0")).toBeNull();
    expect(within(free).getByTitle("Delete")).toBeTruthy();
  });

  it("a single seed carrying NO isPrime stamp is still gold, badged and undeletable from position alone — and wears no medallion, exactly as today", async () => {
    // The positional fallback, and the one case that pins the seal gate on
    // the PROTECTION side: a seed the store itself would not refuse
    // (`deleteStoaChainSeed` checks `isPrime`, which this seed lacks) must
    // not start claiming a Locked medallion just because the master identity
    // resolves to it. Today it shows no medallion and no Delete; that is
    // exactly what it must keep showing.
    await renderTab([seedFx({ id: "only", name: "Some Name", isPrime: false })]);

    expect(goldRowIds()).toEqual(["only"]);
    expect(badgedRowIds()).toEqual(["only"]);
    expect(within(rowOf("only")).getByText(MASTER_CHAINWEB_SEED).style.color).toBe(GOLD);
    expect(within(rowOf("only")).getByText(MASTER_CHAINWEB_SEED)).toBeTruthy();
    expect(within(rowOf("only")).queryByTestId("seed-locked-only")).toBeNull();
    expect(offersDelete(rowOf("only"))).toBe(false);
  });
});
