/**
 * StoaAccountsTab — WHICH seed GROUP heading reads "Master Chainweb Seed" on
 * a codex that has settled (and APPLIED) a master.
 *
 * Same defect, same root cause, different surface as
 * `ui-seed-words-tab-settled-master.test.tsx`: the group headings were built
 * with the purely positional `masterChainwebSeedName(i, isPrime, seed.name)`,
 * and `isPrime` is PROVENANCE that nothing on the Chainweb side ever clears —
 * so after a settlement the DISPLACED seed's group kept the master heading
 * while the real master's group read its stored name.
 *
 * Why it matters HERE specifically: this tab is the one a user reads addresses
 * and balances off, and the heading is the only thing that says which seed a
 * `k:` address belongs to. A wrong heading sends funds-relevant attention to
 * the wrong seed.
 */

import * as React from "react";
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";

import { CodexProvider, useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useStoaChainSeeds } from "@ancientpantheon/codex-ouronet/hooks";
import { StoaAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
// One `exists: false` row per requested address — the faithful all-empty
// answer for a batched `map`/`try` balance read, which is what the chain
// really returns. A `{ data: [] }` stub is a FAILED read (the three-state
// classifier calls it `unknown`), not an empty account: see the helper's own
// doc comment and docs/work/unity-balance-column/design.md D2.
import { setEmptyPactReader } from "./fixtures/pactReadStubs.js";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
} from "@ancientpantheon/codex-core";
import type { CodexMasterSeed, MigrationProgress } from "@ancientpantheon/codex-core";

// The tab's live-balance effect goes through stoa-core's `pactRead` seam,
// which defaults to the REAL NETWORK — stubbed (never `vi.mock`ed) exactly as
// `ui-stoa-accounts-tab.test.tsx` does, so these specs stay hermetic.
beforeEach(() => {
  setEmptyPactReader();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] }));
});
afterEach(() => cleanup());

const ESTABLISHED_AT = "2026-11-17T00:00:00.000Z";
const APPLIED_AT = "2026-11-18T09:30:00.000Z";

const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: ESTABLISHED_AT,
  updatedAt: APPLIED_AT,
  appliedAt: APPLIED_AT,
};

const FINALIZED_UNSEALED: MigrationProgress = {
  stage: "executing",
  startedAt: ESTABLISHED_AT,
  updatedAt: "2026-11-17T10:00:00.000Z",
  pending: { finalizedAt: "2026-11-17T10:00:00.000Z", accountId: "o1" },
};

const SETTLED_ON_KOALA: CodexMasterSeed = {
  ouroAccountId: "o1",
  chainwebSeedId: "koala",
  establishedAt: ESTABLISHED_AT,
  formerChainwebSeedIds: ["legacy"],
};

const LEGACY_KEY = "a".repeat(64);
const KOALA_KEY = "b".repeat(64);

const seedFx = (over: Partial<IStoaChainSeed> = {}): IStoaChainSeed => ({
  id: over.id ?? "s1",
  name: over.name ?? "My Seed",
  seedType: "koala",
  version: "1.0.0",
  index: 0,
  secret: "enc",
  main: "k:" + "0".repeat(64),
  createdAt: "2026-05-25T10:00:00.000Z",
  accounts: over.accounts ?? [],
  ...over,
});

/** The displaced kickstart seed (still `isPrime`, still first) and the seed
 *  the wizard settled on, each with one key so each group is identifiable by
 *  the address it renders rather than by its own heading. */
const codexSeeds = (): IStoaChainSeed[] => [
  seedFx({
    id: "legacy",
    name: "Initial Seed",
    seedType: "stoic",
    isPrime: true,
    accounts: [{ index: 0, publicKey: LEGACY_KEY, derivationPath: "m/0" }],
  }),
  seedFx({
    id: "koala",
    name: "My Koala Seed",
    accounts: [{ index: 0, publicKey: KOALA_KEY, derivationPath: "m/0" }],
  }),
];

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
  render(
    <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
      <Seeder seeds={seeds} masterSeed={masterSeed} progress={progress} />
      <StoaAccountsTab />
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(document.querySelectorAll("[data-stoa-address]").length).toBe(seeds.length),
  );
}

/**
 * The `k:` addresses rendered under the group headed `heading`.
 *
 * Read DOWNWARD from the heading (its own `<span>`'s parent is the header row,
 * whose parent is the group card) rather than by asking a row which heading it
 * sits under: these specs are about which SEED each heading belongs to, so the
 * assertion has to tie a heading to the addresses it actually covers. Throws —
 * deliberately — when no group carries that heading at all.
 */
function addressesUnder(heading: string): string[] {
  const card = screen.getByText(heading).closest("div")!.parentElement as HTMLElement;
  return Array.from(card.querySelectorAll("[data-stoa-address]")).map(
    (el) => el.getAttribute("data-stoa-address") ?? "",
  );
}

const LEGACY_ADDR = `k:${LEGACY_KEY}`;
const KOALA_ADDR = `k:${KOALA_KEY}`;

describe("<StoaAccountsTab> — SEALED codex: the SETTLED seed's group wears the master heading", () => {
  it("heads the settled seed's group with the master name and the displaced isPrime seed's group with its designation", async () => {
    await renderTab(codexSeeds(), SETTLED_ON_KOALA, SEALED);

    expect(addressesUnder(MASTER_CHAINWEB_SEED)).toEqual([KOALA_ADDR]);
    // The displaced holder — recorded in `formerChainwebSeedIds` and the codex
    // is sealed, so codex-core's own seal-gated predicate designates it.
    expect(addressesUnder(FORMER_MASTER_CHAINWEB_SEED)).toEqual([LEGACY_ADDR]);
  });

  it("heads EXACTLY ONE group with the golden designation", async () => {
    await renderTab(codexSeeds(), SETTLED_ON_KOALA, SEALED);

    expect(screen.getAllByText(MASTER_CHAINWEB_SEED)).toHaveLength(1);
  });

  it("falls back to the displaced seed's stored name when no displacement was recorded", async () => {
    await renderTab(
      codexSeeds(),
      { ouroAccountId: "o1", chainwebSeedId: "koala", establishedAt: ESTABLISHED_AT },
      SEALED,
    );

    expect(addressesUnder(MASTER_CHAINWEB_SEED)).toEqual([KOALA_ADDR]);
    expect(addressesUnder("Initial Seed")).toEqual([LEGACY_ADDR]);
  });

  it("still names exactly one master when the settled id DANGLES — the resolved id, never the raw one", async () => {
    await renderTab(
      codexSeeds(),
      { ouroAccountId: "o1", chainwebSeedId: "deleted-seed", establishedAt: ESTABLISHED_AT },
      SEALED,
    );

    expect(screen.getAllByText(MASTER_CHAINWEB_SEED)).toHaveLength(1);
    expect(addressesUnder(MASTER_CHAINWEB_SEED)).toEqual([LEGACY_ADDR]);
  });
});

describe("<StoaAccountsTab> — the designation follows the SEAL, not the finalize", () => {
  it("leaves both headings positional while the migration is finalized but NOT applied", async () => {
    await renderTab(codexSeeds(), SETTLED_ON_KOALA, FINALIZED_UNSEALED);

    expect(addressesUnder(MASTER_CHAINWEB_SEED)).toEqual([LEGACY_ADDR]);
    expect(addressesUnder("My Koala Seed")).toEqual([KOALA_ADDR]);
  });
});

describe("<StoaAccountsTab> — never-migrated codex: the positional rule, byte-for-byte", () => {
  it("no codexMasterSeed row at all: the isPrime seed heads the master group, the rest their own", async () => {
    await renderTab(codexSeeds());

    expect(addressesUnder(MASTER_CHAINWEB_SEED)).toEqual([LEGACY_ADDR]);
    expect(addressesUnder("My Koala Seed")).toEqual([KOALA_ADDR]);
    expect(screen.queryByText(FORMER_MASTER_CHAINWEB_SEED)).toBeNull();
  });

  it("a single seed with no isPrime stamp still heads the master group, from position alone", async () => {
    await renderTab([
      seedFx({
        id: "only",
        name: "Some Name",
        accounts: [{ index: 0, publicKey: KOALA_KEY, derivationPath: "m/0" }],
      }),
    ]);

    expect(addressesUnder(MASTER_CHAINWEB_SEED)).toEqual([KOALA_ADDR]);
  });
});
