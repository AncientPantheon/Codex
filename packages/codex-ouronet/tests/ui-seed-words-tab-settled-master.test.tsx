/**
 * SeedWordsTab — WHICH seed row reads "Master Chainweb Seed" on a codex that
 * has settled (and APPLIED) a master.
 *
 * The defect these specs exist to kill, owner-reported: `isPrime` is
 * PROVENANCE — a non-deletion flag stamped on the seed that kickstarted the
 * codex, which nothing on the Chainweb side ever clears. The seeds tab named
 * rows with `masterChainwebSeedName(index, isPrime, seed.name)`, i.e. the
 * purely positional/`isPrime` rule, so after the eligibility wizard settled a
 * DIFFERENT seed as the Master Chainweb Seed the DISPLACED seed still at
 * position 0 kept reading "Master Chainweb Seed" while the real master read
 * only its stored name. Inverted, on the half of the screen a user reaches for
 * when they want to reveal or protect the master's words.
 *
 * The naming RULE itself stays in codex-core (`masterChainwebSeedName` +
 * `resolveMasterChainwebSeed` + the seal-gated `isFormerMasterChainwebSeed`);
 * what is asserted here is that this surface FEEDS it the codex's settled
 * identity — and that it feeds it the RESOLVED master id, so a dangling
 * settled id cannot hand the name to nobody.
 *
 * The companion `ui-seed-words-tab.test.tsx` keeps the never-migrated
 * positional behaviour pinned; the last describe block below re-pins it
 * through THIS file's own fixtures too, because "the fix changed nothing for
 * a codex that never ran the wizard" is the load-bearing half of the change.
 */

import * as React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, waitFor, within, cleanup } from "@testing-library/react";

import { CodexProvider, useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useStoaChainSeeds } from "@ancientpantheon/codex-ouronet/hooks";
import { SeedWordsTab } from "@ancientpantheon/codex-ouronet/ui";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
} from "@ancientpantheon/codex-core";
import type { CodexMasterSeed, MigrationProgress } from "@ancientpantheon/codex-core";

const ESTABLISHED_AT = "2026-11-17T00:00:00.000Z";
const APPLIED_AT = "2026-11-18T09:30:00.000Z";

/** A SEALED migration — `appliedAt` set, which is the seal and is permanent. */
const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: ESTABLISHED_AT,
  updatedAt: APPLIED_AT,
  appliedAt: APPLIED_AT,
};

/** FINALIZED but never APPLIED: `codexMasterSeed` is already written (that is
 *  the finalize's own Write 2) while `appliedAt` is not, which is exactly why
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

/** The same settlement with NO displacement history — a row written before
 *  `formerChainwebSeedIds` existed. The displaced row then has nothing
 *  honest to read but its own stored name. */
const SETTLED_WITHOUT_HISTORY: CodexMasterSeed = {
  ouroAccountId: "o1",
  chainwebSeedId: "koala",
  establishedAt: ESTABLISHED_AT,
};

const seedFx = (over: Partial<IStoaChainSeed> = {}): IStoaChainSeed => ({
  id: over.id ?? "s1",
  name: over.name ?? "My Seed",
  seedType: "koala",
  version: "1.0.0",
  index: 0,
  secret: "enc-secret",
  main: "k:" + "0".repeat(64),
  createdAt: "2026-05-25T10:00:00.000Z",
  accounts: [],
  ...over,
});

/**
 * The two seeds of the reported codex, in codex (insertion) order: the
 * kickstart seed STILL carrying `isPrime` at position 0, and the seed the
 * wizard settled on second. `SeedWordsTab` pins the `isPrime` one first, so
 * position 0 and the displaced holder are the same row — which is what makes
 * the positional rule and the settled identity disagree here.
 */
const codexSeeds = (): IStoaChainSeed[] => [
  seedFx({ id: "legacy", name: "Initial Seed", seedType: "stoic", isPrime: true }),
  seedFx({ id: "koala", name: "My Koala Seed" }),
];

/** Seeds the master row + the seal straight onto the per-mount store (the
 *  same display-only seeding `ui-ouronet-accounts-tab.test.tsx` uses: there is
 *  no form for either row, and `setCodexMasterSeed` would demand a real
 *  settlement this naming spec has no use for), BEFORE any seed, so no row
 *  ever renders against a half-seeded store. */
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

async function renderTab(
  seeds: IStoaChainSeed[],
  masterSeed?: CodexMasterSeed,
  progress?: MigrationProgress,
) {
  const utils = render(
    <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
      <Seeder seeds={seeds} masterSeed={masterSeed} progress={progress} />
      <SeedWordsTab />
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(document.querySelectorAll("[data-seed-id]").length).toBe(seeds.length),
  );
  return utils;
}

const rowOf = (id: string) => document.querySelector(`[data-seed-id="${id}"]`) as HTMLElement;

afterEach(() => cleanup());

describe("<SeedWordsTab> — SEALED codex: the SETTLED seed wears the master name", () => {
  it("names the settled seed Master Chainweb Seed, and the displaced isPrime seed at position 0 is not", async () => {
    await renderTab(codexSeeds(), SETTLED_ON_KOALA, SEALED);

    // The seed the wizard settled on — whatever position it sits at.
    expect(within(rowOf("koala")).getByText(MASTER_CHAINWEB_SEED)).toBeTruthy();

    // ...and the one that still carries `isPrime` at position 0 does NOT read
    // the master name any more. Before this, it did — and the row above read
    // "My Koala Seed".
    expect(within(rowOf("legacy")).queryByText(MASTER_CHAINWEB_SEED)).toBeNull();
  });

  it("reads the DISPLACED holder as the Former Master Chainweb Seed", async () => {
    await renderTab(codexSeeds(), SETTLED_ON_KOALA, SEALED);

    expect(within(rowOf("legacy")).getByText(FORMER_MASTER_CHAINWEB_SEED)).toBeTruthy();
    // Its own stored name is not what it reads under — the designation is.
    expect(within(rowOf("legacy")).queryByText("Initial Seed")).toBeNull();
  });

  it("falls back to the displaced seed's own stored name when the row recorded no displacement", async () => {
    // No `formerChainwebSeedIds` ⇒ nothing says this seed ever HELD the role,
    // so inventing the "Former" designation for it would be a claim the codex
    // cannot support. It reads its own name, like any other seed.
    await renderTab(codexSeeds(), SETTLED_WITHOUT_HISTORY, SEALED);

    expect(within(rowOf("legacy")).getByText("Initial Seed")).toBeTruthy();
    expect(within(rowOf("legacy")).queryByText(FORMER_MASTER_CHAINWEB_SEED)).toBeNull();
    expect(within(rowOf("koala")).getByText(MASTER_CHAINWEB_SEED)).toBeTruthy();
  });

  it("gives the golden designation to EXACTLY ONE seed on the whole screen", async () => {
    // The invariant a half-fix breaks: two rows both reading "Master Chainweb
    // Seed" is worse than naming the wrong one, because nothing on screen then
    // tells them apart. Asserted over every rendered row, not just the master's.
    await renderTab(codexSeeds(), SETTLED_ON_KOALA, SEALED);

    expect(screen.getAllByText(MASTER_CHAINWEB_SEED)).toHaveLength(1);
    expect(
      rowOf("koala").contains(screen.getByText(MASTER_CHAINWEB_SEED)),
    ).toBe(true);
  });

  it("still names a master whose settled id DANGLES, by resolving it against the seed list", async () => {
    // The resolver's fall-through (`resolveMasterChainwebSeed`): a settled id
    // naming a seed that is no longer in the list — deleted seed, codex
    // restored from an older backup — must not leave the codex with NO master
    // seed. The pure per-row name helper cannot see that (it has no seed
    // list), which is why the resolved id, never the raw `chainwebSeedId`, is
    // what this surface feeds it.
    await renderTab(
      codexSeeds(),
      { ...SETTLED_ON_KOALA, chainwebSeedId: "deleted-seed", formerChainwebSeedIds: [] },
      SEALED,
    );

    expect(screen.getAllByText(MASTER_CHAINWEB_SEED)).toHaveLength(1);
    // Precedence 2: the seed flagged `isPrime` is the next-best answer.
    expect(within(rowOf("legacy")).getByText(MASTER_CHAINWEB_SEED)).toBeTruthy();
  });
});

describe("<SeedWordsTab> — the designation follows the SEAL, not the finalize", () => {
  it("keeps the master name on the isPrime seed while the migration is finalized but NOT applied", async () => {
    // `codexMasterSeed` is written by finalize, is non-fatal on failure and is
    // re-writable by a later finalize; `appliedAt` is monotone and permanent.
    // A designation that moved at finalize would be showing a role change the
    // Apply never made.
    await renderTab(codexSeeds(), SETTLED_ON_KOALA, FINALIZED_UNSEALED);

    expect(within(rowOf("legacy")).getByText(MASTER_CHAINWEB_SEED)).toBeTruthy();
    expect(within(rowOf("koala")).getByText("My Koala Seed")).toBeTruthy();
    // Nor does the FORMER designation appear before the seal, even though the
    // finalize already recorded the displacement.
    expect(screen.queryByText(FORMER_MASTER_CHAINWEB_SEED)).toBeNull();
  });
});

describe("<SeedWordsTab> — never-migrated codex: the positional rule, byte-for-byte", () => {
  // These two must pass BEFORE the fix as well as after: they are what proves
  // the change is confined to codices that genuinely settled a master.
  it("no codexMasterSeed row at all: the isPrime seed reads the master name and the rest read their own", async () => {
    await renderTab(codexSeeds());

    expect(within(rowOf("legacy")).getByText(MASTER_CHAINWEB_SEED)).toBeTruthy();
    expect(within(rowOf("koala")).getByText("My Koala Seed")).toBeTruthy();
    expect(screen.getAllByText(MASTER_CHAINWEB_SEED)).toHaveLength(1);
    expect(screen.queryByText(FORMER_MASTER_CHAINWEB_SEED)).toBeNull();
  });

  it("a single seed with no isPrime stamp at all still reads the master name, from position alone", async () => {
    await renderTab([seedFx({ id: "only", name: "Some Name" })]);

    expect(within(rowOf("only")).getByText(MASTER_CHAINWEB_SEED)).toBeTruthy();
    expect(screen.queryByText("Some Name")).toBeNull();
  });
});
