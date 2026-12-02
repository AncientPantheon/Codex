/**
 * `<AddressBookPicker addressType="stoa">` — the Chainweb-seed face of the
 * settled-master naming rule, asserted on the RENDERED list.
 *
 * The picker groups the user's StoaChain addresses BY SEED, labelling each
 * group with `getSeedDisplayName` and ordering the groups with `sortSeeds`.
 * So one read of the rendered group headers proves both halves of the owner's
 * report at once — *"after the migration the former CodexPrime Ouronet
 * account is called Initial Seed and isn't ordered alphabetically"*: the
 * header TEXTS are the naming rule, their DOM ORDER is the sorting rule.
 *
 * Why assert here and not only on the pure helpers: these two helpers are
 * pure by design and cannot reach `codexMasterSeed`, so the fix threads the
 * codex's settled identity in from the call sites. A unit test of the helpers
 * passes perfectly well while the caller forgets to thread it — which is the
 * defect, not a detail. This file is the test that the WIRING exists.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`, so
 * `toBeInTheDocument()` et al. throw "Invalid Chai property" here. Plain
 * `textContent` / `queryByText(...) === null` checks only (the same note
 * `zbom-master-name-pickers.test.tsx` carries).
 */

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
} from "@ancientpantheon/codex-core";
import type { CodexMasterSeed, MigrationProgress } from "@ancientpantheon/codex-core";
import AddressBookPicker from "../src/zbom/cfm/AddressBookPicker.js";

afterEach(() => cleanup());

// ── Fixtures ────────────────────────────────────────────────────────────────

const ESTABLISHED_AT = "2026-11-17T00:00:00.000Z";
const APPLIED_AT = "2026-11-18T09:30:00.000Z";

function seedFx(over: Partial<IStoaChainSeed> & { id: string; key: string }): IStoaChainSeed {
  const { key, ...rest } = over;
  return {
    name: undefined,
    seedType: "chainweaver",
    version: "1.0.0",
    index: 0,
    secret: "enc-secret",
    main: "",
    createdAt: "2026-05-25T10:00:00.000Z",
    accounts: [{ index: 0, publicKey: key, derivationPath: "m/0" }],
    ...rest,
  };
}

/**
 * Position 0 is the DISPLACED legacy prime, carrying all three of the signals
 * the broken rule matched on at once: `isPrime === true`, index 0, and the
 * literal stored name `"Initial Seed"`. This is the owner's real data shape.
 */
const LEGACY_PRIME = seedFx({
  id: "seed-legacy",
  key: "a".repeat(64),
  name: "Initial Seed",
  seedType: "stoic",
  isPrime: true,
});
/** The seed the eligibility wizard actually settled on — NOT at position 0. */
const SETTLED_MASTER = seedFx({ id: "seed-master", key: "b".repeat(64), name: "Omega" });
const ZETA = seedFx({ id: "seed-zeta", key: "c".repeat(64), name: "Zeta" });
const ALPHA = seedFx({ id: "seed-alpha", key: "d".repeat(64), name: "Alpha" });

/** Codex (insertion) order — deliberately NOT alphabetical. */
const SEEDS = [LEGACY_PRIME, ZETA, SETTLED_MASTER, ALPHA];

/** The row a finalize leaves behind: the settled holder plus the outgoing one
 *  appended to `formerChainwebSeedIds` by `recordFormerMasterIds`. */
const SETTLED_ON_MASTER: CodexMasterSeed = {
  ouroAccountId: "acc-hodler",
  chainwebSeedId: "seed-master",
  establishedAt: ESTABLISHED_AT,
  formerChainwebSeedIds: ["seed-legacy"],
};

const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: ESTABLISHED_AT,
  updatedAt: APPLIED_AT,
  appliedAt: APPLIED_AT,
};

/** FINALIZED but never APPLIED — the master row is already written (that is
 *  the finalize's own write) while the seal is not, which is why the gate
 *  cannot be "has a master row". */
const FINALIZED_UNSEALED: MigrationProgress = {
  stage: "executing",
  startedAt: ESTABLISHED_AT,
  updatedAt: "2026-11-17T10:00:00.000Z",
};

async function openStoaPicker(opts: {
  masterSeed?: CodexMasterSeed;
  progress?: MigrationProgress;
}): Promise<void> {
  const adapter = new MemoryCodexAdapter("dev");
  const base = emptySnapshot("dev");
  await adapter.saveAll({
    ...base,
    kadenaSeeds: SEEDS,
    codexMasterSeed: opts.masterSeed,
    migrationProgress: opts.progress,
  });
  render(
    <CodexProvider adapter={adapter}>
      <AddressBookPicker addressType="stoa" onSelect={() => {}} />
    </CodexProvider>,
  );
  fireEvent.click(await screen.findByTitle("Address Book"));
  // The options only appear once the adapter snapshot has hydrated the store.
  await waitFor(() => expect(groupHeaders().length).toBe(SEEDS.length));
}

/**
 * The group-header TEXTS in DOM order — the picker's one seed group per seed,
 * labelled with the seed's display name and emitted in `sortSeeds` order.
 *
 * Read structurally off the popover rather than by text query, so the ORDER
 * assertion cannot be satisfied by the headers happening to exist somewhere:
 * the popover's children are [header, ...groupDivs], and each group div's
 * first child is its label.
 */
function groupHeaders(): string[] {
  const toggle = screen.queryByTitle("Address Book");
  const popover = toggle?.parentElement?.children[1];
  if (!popover) return [];
  return Array.from(popover.children)
    .slice(1)
    .map((groupDiv) => groupDiv.children[0]?.textContent ?? "");
}

/**
 * The picker's own `truncAddr` applied to a seed's one derived address — the
 * ANCHOR that identifies a seed's option REGARDLESS of the name it is
 * rendered under.
 *
 * This is the discipline `zbom-master-name-pickers.test.tsx` states for the
 * account face and it matters doubly here: in the broken state the FIRST
 * group header already reads "Master Chainweb Seed" (worn by the displaced
 * seed), so a name-only assertion on the header list passes while the
 * designation sits on the wrong seed. Anchoring to the address is what makes
 * "WHICH seed wears the designation" actually assertable.
 */
function anchorOf(seed: IStoaChainSeed): string {
  const addr = `k:${seed.accounts[0].publicKey}`;
  return addr.slice(0, 8) + "…" + addr.slice(-6);
}

/** The group label above `seed`'s OWN option, reached from that option's
 *  address line: addressDiv → inner div → option button → group div. */
function labelOfSeedGroup(seed: IStoaChainSeed): string {
  const addrEl = screen.getByText(anchorOf(seed));
  const groupDiv = addrEl.parentElement!.parentElement!.parentElement!;
  return groupDiv.children[0]?.textContent ?? "";
}

/** Every seed's rendered group label, by seed id. */
function labelsById(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of SEEDS) out[s.id] = labelOfSeedGroup(s);
  return out;
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe("AddressBookPicker (stoa) — SETTLED codex", () => {
  it("renders the designation on the SETTLED seed's own group, not the 'Initial Seed' one", async () => {
    // Anchored by address, so this cannot be satisfied by the displaced seed
    // carrying the expected text — which is exactly what it did before the
    // fix (the header list's FIRST entry read "Master Chainweb Seed" either
    // way; only WHICH seed sat under it differed).
    await openStoaPicker({ masterSeed: SETTLED_ON_MASTER, progress: SEALED });

    expect(labelsById()).toEqual({
      "seed-master": MASTER_CHAINWEB_SEED,
      "seed-legacy": FORMER_MASTER_CHAINWEB_SEED,
      "seed-zeta": "Zeta",
      "seed-alpha": "Alpha",
    });
  });

  it("pins the SETTLED seed's group first, remainder alphabetical by display name", async () => {
    await openStoaPicker({ masterSeed: SETTLED_ON_MASTER, progress: SEALED });

    expect(groupHeaders()).toEqual([
      MASTER_CHAINWEB_SEED,
      "Alpha",
      FORMER_MASTER_CHAINWEB_SEED,
      "Zeta",
    ]);
    // ...and the first group is the MASTER's, not merely a group whose label
    // reads that way.
    expect(labelOfSeedGroup(SETTLED_MASTER)).toBe(groupHeaders()[0]);
  });

  it("lets EXACTLY ONE group read as the Master Chainweb Seed", async () => {
    await openStoaPicker({ masterSeed: SETTLED_ON_MASTER, progress: SEALED });

    expect(groupHeaders().filter((h) => h === MASTER_CHAINWEB_SEED)).toHaveLength(1);
  });

  it("names the master's own address options under the master designation", async () => {
    // The option label is `${displayName} / acc ${index}` — the line the user
    // actually clicks, so it has to move with the group header.
    await openStoaPicker({ masterSeed: SETTLED_ON_MASTER, progress: SEALED });

    expect(screen.queryByText(`${MASTER_CHAINWEB_SEED} / acc 0`)).not.toBeNull();
    expect(screen.queryByText("Omega / acc 0")).toBeNull();
    expect(screen.queryByText("Initial Seed / acc 0")).toBeNull();
  });

  it("moves NOTHING on a finalized-but-unapplied codex (the seal, not the finalize)", async () => {
    // Fails CLOSED: no `appliedAt`, so the picker threads no settled id and
    // the pre-settlement rule applies verbatim. A designation must never move
    // on an Apply that never happened.
    await openStoaPicker({ masterSeed: SETTLED_ON_MASTER, progress: FINALIZED_UNSEALED });

    expect(labelsById()).toEqual({
      "seed-legacy": MASTER_CHAINWEB_SEED,
      "seed-master": "Omega",
      "seed-zeta": "Zeta",
      "seed-alpha": "Alpha",
    });
    expect(groupHeaders()).toEqual([MASTER_CHAINWEB_SEED, "Alpha", "Omega", "Zeta"]);
  });
});

describe("AddressBookPicker (stoa) — NEVER-MIGRATED codex", () => {
  it("renders exactly today's labels and order", async () => {
    // No master row and no seal: the index-0/`isPrime`/"Initial Seed" seed
    // keeps the designation and the remainder stays alphabetical by display
    // name. This case must be GREEN both before and after the fix.
    await openStoaPicker({});

    expect(labelsById()).toEqual({
      "seed-legacy": MASTER_CHAINWEB_SEED,
      "seed-master": "Omega",
      "seed-zeta": "Zeta",
      "seed-alpha": "Alpha",
    });
    expect(groupHeaders()).toEqual([MASTER_CHAINWEB_SEED, "Alpha", "Omega", "Zeta"]);
    expect(screen.queryByText("Initial Seed / acc 0")).toBeNull();
  });
});
