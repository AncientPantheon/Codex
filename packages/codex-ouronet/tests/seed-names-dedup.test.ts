/**
 * The seed-naming helpers are ONE implementation, shared by both UI packages.
 *
 * ## Why this file exists
 *
 * `src/ui/internal/seedNames.ts` and `keySource.ts` existed TWICE — once in
 * codex-ouronet, once in codex-ui — differing only by an import path and, in
 * seedNames' case, by a stale doc comment its own code already contradicted.
 * The naming defect this topic fixes was live in both copies, and fixing one
 * would have left it live in half the product. That is exactly how the
 * duplication became a bug rather than merely a smell.
 *
 * So the lock is REFERENCE IDENTITY, not behavioural agreement: asserting that
 * the two copies answer the same today would still pass the moment someone
 * re-forks the file and keeps it in sync by hand — the state the product was
 * already in. `toBe` on the function object can only pass while there is
 * literally one function.
 *
 * ## Dedup direction
 *
 * codex-ui owns the implementation; codex-ouronet re-exports it. The runtime
 * package edge already runs that way — `@ancientpantheon/codex-ui` is in
 * codex-ouronet's `dependencies` and is imported at VALUE level from 37 call
 * sites, while codex-ouronet appears in codex-ui's `devDependencies` as a
 * TYPE-ONLY edge (enforced by `structural-guards.test.ts`). codex-core, the
 * leaf both depend on, is where the naming RULE itself already lives
 * (`masterChainwebSeedName`); these two modules are the UI-shaped adapters
 * over it, so they belong one layer up, in the package both UIs share.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
  resolveMasterChainwebSeed,
  type CodexMasterSeed,
  type MigrationProgress,
} from "@ancientpantheon/codex-core";
import type { IStoaChainSeed } from "../src/types/entities.js";

import * as ouronetSeedNames from "../src/ui/internal/seedNames.js";
import * as ouronetKeySource from "../src/ui/internal/keySource.js";
import * as sharedSeedNames from "@ancientpantheon/codex-ui/ui/internal";

// ── A. ONE implementation ───────────────────────────────────────────────────

describe("seedNames / keySource — ONE implementation across both UI packages", () => {
  it("re-exports the SAME function objects codex-ui owns (a re-fork cannot pass)", () => {
    expect(ouronetSeedNames.getSeedDisplayName).toBe(sharedSeedNames.getSeedDisplayName);
    expect(ouronetSeedNames.sortSeeds).toBe(sharedSeedNames.sortSeeds);
    expect(ouronetKeySource.identifyKeySource).toBe(sharedSeedNames.identifyKeySource);
    expect(ouronetKeySource.normalizeSeedType).toBe(sharedSeedNames.normalizeSeedType);
    expect(ouronetKeySource.addrColor).toBe(sharedSeedNames.addrColor);
    expect(ouronetKeySource.SEED_COLORS).toBe(sharedSeedNames.SEED_COLORS);
    expect(ouronetKeySource.ADDRESS_COLORS).toBe(sharedSeedNames.ADDRESS_COLORS);
  });

  it.each(["seedNames.ts", "keySource.ts"])(
    "keeps codex-ouronet's src/ui/internal/%s a pure re-export — no second copy of the rule",
    (file) => {
      // The companion to the identity check above, and the one that names the
      // offending FILE rather than a mismatched reference: a re-fork would
      // re-introduce a function body here. Reading the source is the same
      // technique `structural-guards.test.ts` uses for the package-graph lock.
      const src = readFileSync(resolve(__dirname, "../src/ui/internal", file), "utf8");
      expect(src).not.toMatch(/\bexport function\b/);
      expect(src).not.toMatch(/\bInitial Seed\b/);
    },
  );
});

// ── B. identifyKeySource threads the settled identity ───────────────────────

function seed(over: Partial<IStoaChainSeed> & { id: string }): IStoaChainSeed {
  return {
    name: undefined,
    seedType: "stoic",
    version: "1.0",
    index: 0,
    secret: "ct",
    main: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    accounts: [],
    ...over,
  };
}

const LEGACY_KEY = "a".repeat(64);
const MASTER_KEY = "b".repeat(64);

/** Position 0, `isPrime`, AND literally named "Initial Seed" — the owner's
 *  real post-migration shape, all three wrong signals at once. */
const LEGACY_PRIME = seed({
  id: "seed-legacy",
  name: "Initial Seed",
  isPrime: true,
  accounts: [{ index: 0, publicKey: LEGACY_KEY, derivationPath: "m/0" }],
});
const SETTLED_MASTER = seed({
  id: "seed-master",
  name: "Omega",
  accounts: [{ index: 0, publicKey: MASTER_KEY, derivationPath: "m/0" }],
});
const SEEDS = [LEGACY_PRIME, SETTLED_MASTER];

const MASTER_ROW: CodexMasterSeed = {
  ouroAccountId: "acc-hodler",
  chainwebSeedId: "seed-master",
  establishedAt: "2026-11-01T00:00:00.000Z",
  formerChainwebSeedIds: ["seed-legacy"],
};
const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
  appliedAt: "2026-11-02T00:00:00.000Z",
};

/** Built the way the real call sites must build it: the RESOLVED seed id (the
 *  dangling-id fall-through lives in the resolver), gated on the seal. */
const SETTLED_IDENTITY = {
  settledMasterChainwebSeedId:
    resolveMasterChainwebSeed<IStoaChainSeed>(SEEDS, MASTER_ROW.chainwebSeedId)?.id ?? null,
  masterSeedRow: MASTER_ROW,
  migrationProgress: SEALED,
};

describe("identifyKeySource — the key label follows the SETTLED master", () => {
  it("labels the settled master's key under the master designation, not the displaced seed's", () => {
    // This label is what the ZBOM signing/auth surfaces print beside a key the
    // user is about to sign with. Before the fix a migrated codex labelled the
    // DISPLACED seed's key "Master Chainweb Seed #0" and the real master's key
    // "Omega #0" — a funds-adjacent misattribution of which seed a signature
    // comes from.
    expect(ouronetKeySource.identifyKeySource(`k:${MASTER_KEY}`, SEEDS, [], SETTLED_IDENTITY).label)
      .toBe(`${MASTER_CHAINWEB_SEED} #0`);
    expect(ouronetKeySource.identifyKeySource(`k:${LEGACY_KEY}`, SEEDS, [], SETTLED_IDENTITY).label)
      .toBe(`${FORMER_MASTER_CHAINWEB_SEED} #0`);
  });

  it("labels a NEVER-MIGRATED codex exactly as it does today when no identity is threaded", () => {
    expect(ouronetKeySource.identifyKeySource(`k:${LEGACY_KEY}`, SEEDS, []).label).toBe(
      `${MASTER_CHAINWEB_SEED} #0`,
    );
    expect(ouronetKeySource.identifyKeySource(`k:${MASTER_KEY}`, SEEDS, []).label).toBe("Omega #0");
  });
});
