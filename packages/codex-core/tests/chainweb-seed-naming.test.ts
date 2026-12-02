/**
 * THE CHAINWEB FACE OF THE TWO-NAME MODEL — which StoaChain seed wears
 * "Master Chainweb Seed", and which one reads "Former Master Chainweb Seed".
 *
 * The defect these tests were written against: `masterChainwebSeedName` named
 * the seed carrying `isPrime` (or sitting at position 0) the master
 * UNCONDITIONALLY, with no settled branch at all — while
 * `resolveOuronetAccountName` had grown one. So on a settled codex the
 * DISPLACED kickstart seed read "Master Chainweb Seed" and the real settled
 * master read only its stored name: the exact inversion the owner reported on
 * the accounts tab, still live on the seed half.
 *
 * The three-argument contract (every call site today, and every codex that
 * never ran the eligibility wizard) is pinned separately in
 * `master-names.test.ts`, deliberately in a file that imports nothing new, so
 * it can be shown green while these tests are red.
 */

import { describe, it, expect } from "vitest";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
  masterChainwebSeedName,
} from "../src/codex/masterNames.js";
import { resolveMasterChainwebSeed } from "../src/codex/masterChainwebSeed.js";
import type { CodexMasterSeed } from "../src/codex/masterSeed.js";
import type { MigrationProgress } from "../src/codex/migrationProgress.js";

/** Applied. `appliedAt` IS the seal — monotone, permanent, no un-seal. */
const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: "2026-11-18T09:00:00.000Z",
  updatedAt: "2026-11-18T10:00:00.000Z",
  appliedAt: "2026-11-18T11:00:00.000Z",
};

/** Finalize wrote the master row; Apply never happened. The row exists, so a
 *  predicate that only read the row would already move the designation. */
const FINALIZED_NOT_APPLIED: MigrationProgress = {
  stage: "done",
  startedAt: "2026-11-18T09:00:00.000Z",
  updatedAt: "2026-11-18T10:00:00.000Z",
};

/**
 * The owner's settled codex, as it actually looks: the kickstart seed still
 * carries `isPrime === true` and still sits at position 0 (nothing clears it
 * on the Chainweb side), while the master has MOVED to `s3` at position 2.
 */
const SEEDS = [
  { id: "s1", isPrime: true, name: "Initial Seed" },
  { id: "s2", isPrime: false, name: "Ouronet Dispenser" },
  { id: "s3", isPrime: false, name: "AncientHodler" },
] as const;

const settledRow: CodexMasterSeed = {
  ouroAccountId: "ouro-2",
  chainwebSeedId: "s3",
  establishedAt: "2026-11-18T10:00:00.000Z",
};

/** The same codex after the displacement was recorded. */
const displacedRow: CodexMasterSeed = {
  ...settledRow,
  formerChainwebSeedIds: ["s1"],
};

/** Name every row of `SEEDS` under one set of shared options. */
function nameAll(
  shared: {
    readonly settledMasterChainwebSeedId?: string | null;
    readonly masterSeedRow?: CodexMasterSeed | null;
    readonly migrationProgress?: MigrationProgress | null;
  },
): readonly string[] {
  return SEEDS.map((seed, index) =>
    masterChainwebSeedName(index, seed.isPrime, seed.name, { ...shared, seedId: seed.id }),
  );
}

describe("masterChainwebSeedName on a SETTLED codex", () => {
  it("gives the master designation to the settled seed, whatever its position", () => {
    // Defect 1: the settled master read only its stored name, so the codex
    // appeared to have no Master Chainweb Seed at all.
    expect(
      masterChainwebSeedName(2, false, "AncientHodler", {
        seedId: "s3",
        settledMasterChainwebSeedId: "s3",
      }),
    ).toBe(MASTER_CHAINWEB_SEED);
  });

  it("takes it OFF the isPrime seed at position 0", () => {
    // Defect 2, and the worse half: `isPrime` is PROVENANCE (a non-deletion
    // flag whose stamp predates the master concept), never "is the master".
    // Once a master is settled the positional/isPrime fallback is DISABLED
    // outright - two seeds reading as the master at once would be worse than
    // naming the wrong one.
    expect(
      masterChainwebSeedName(0, true, "Initial Seed", {
        seedId: "s1",
        settledMasterChainwebSeedId: "s3",
      }),
    ).toBe("Initial Seed");
    // ...and a displaced seed with no stored name of its own falls all the
    // way through to the numbered label rather than clinging to the master.
    expect(
      masterChainwebSeedName(0, true, undefined, {
        seedId: "s1",
        settledMasterChainwebSeedId: "s3",
      }),
    ).toBe("Seed #1");
  });

  it("leaves EXACTLY ONE seed wearing the golden designation", () => {
    // The seeds area's invariant, and the whole point of disabling the
    // fallback: before the settled branch existed this list held the master
    // designation twice over on a settled codex (position 0 by the flag, and
    // nobody by identity).
    const names = nameAll({ settledMasterChainwebSeedId: "s3" });
    expect(names.filter((name) => name === MASTER_CHAINWEB_SEED)).toHaveLength(1);
    expect(names).toEqual(["Initial Seed", "Ouronet Dispenser", MASTER_CHAINWEB_SEED]);
  });

  it("gives it to NOBODY when the caller cannot identify the row", () => {
    // A call site that has the settled id but not the row's own id gets its
    // stored name, never a guess - mirroring `resolveOuronetAccountName`.
    expect(
      masterChainwebSeedName(0, true, "Initial Seed", {
        settledMasterChainwebSeedId: "s3",
      }),
    ).toBe("Initial Seed");
  });

  it("still applies the positional rule when the row settled no Chainweb face", () => {
    // A half-written row (empty id) is not an identity: a falsy settled id
    // counts as NOT SETTLED, the same reading `resolveMasterChainwebSeed`
    // gives it, so the codex keeps the master it has always had.
    for (const settledMasterChainwebSeedId of [undefined, null, ""]) {
      expect(
        masterChainwebSeedName(0, true, "Initial Seed", {
          seedId: "s1",
          settledMasterChainwebSeedId,
        }),
      ).toBe(MASTER_CHAINWEB_SEED);
    }
  });
});

describe("the FORMER Master Chainweb Seed designation", () => {
  it("is the derived structural twin of the ArWeave one", () => {
    // Pinned by literal as well as by derivation, exactly like
    // FORMER_MASTER_ARWEAVE_SEED: a re-wording of the live name must break a
    // test before it can silently re-word this.
    expect(FORMER_MASTER_CHAINWEB_SEED).toBe("Former Master Chainweb Seed");
    expect(FORMER_MASTER_CHAINWEB_SEED).toBe(`Former ${MASTER_CHAINWEB_SEED}`);
  });

  it("is what the displaced holder reads on a SEALED codex", () => {
    // Owner: "We use Former for displacements". Before this, the displaced
    // seed read its own stored name with nothing marking the history, so the
    // codex could not say which seed used to be its master.
    expect(
      masterChainwebSeedName(0, true, "Initial Seed", {
        seedId: "s1",
        settledMasterChainwebSeedId: "s3",
        masterSeedRow: displacedRow,
        migrationProgress: SEALED,
      }),
    ).toBe(FORMER_MASTER_CHAINWEB_SEED);
  });

  it("is NOT shown on a finalized-but-unapplied codex", () => {
    // "The designation follows the SEAL, not the finalize." The master row is
    // written at finalize and is re-writable while unsealed; only `appliedAt`
    // is permanent. A codex whose Apply never happened must show no former
    // designation at all - it shows the seed's own stored name.
    for (const migrationProgress of [FINALIZED_NOT_APPLIED, undefined, null]) {
      expect(
        masterChainwebSeedName(0, true, "Initial Seed", {
          seedId: "s1",
          settledMasterChainwebSeedId: "s3",
          masterSeedRow: displacedRow,
          migrationProgress,
        }),
      ).toBe("Initial Seed");
    }
  });

  it("never lands on a seed that is wearing the LIVE designation", () => {
    // The history is append-only, so a seed that regained the role is still
    // listed. Rendering both designations on one row, or the former one on
    // the current master, would be the same double-designation bug the
    // settled branch exists to prevent.
    const regained: CodexMasterSeed = {
      ...settledRow,
      chainwebSeedId: "s1",
      formerChainwebSeedIds: ["s1", "s3"],
    };
    const names = nameAll({
      settledMasterChainwebSeedId: "s1",
      masterSeedRow: regained,
      migrationProgress: SEALED,
    });
    expect(names).toEqual([
      MASTER_CHAINWEB_SEED,
      "Ouronet Dispenser",
      FORMER_MASTER_CHAINWEB_SEED,
    ]);
  });

  it("is not reachable at all through the three-argument call", () => {
    // Every call site today passes three positional arguments, and a codex
    // that never migrated has no history to read. No seed may acquire a
    // "Former" designation by default.
    for (const [index, seed] of SEEDS.entries()) {
      expect(masterChainwebSeedName(index, seed.isPrime, seed.name)).not.toBe(
        FORMER_MASTER_CHAINWEB_SEED,
      );
    }
  });
});

describe("a DANGLING settled Chainweb seed id", () => {
  it("leaves the codex a master seed rather than none", () => {
    // `codexMasterSeed.chainwebSeedId` can name a seed that is no longer in
    // the list (deleted seed, codex restored from an older backup). The
    // fall-through lives in `resolveMasterChainwebSeed`, which is the id a
    // caller passes as `settledMasterChainwebSeedId` - so the composition,
    // not the name helper, is what must not strand the codex without a
    // master. This test IS that contract, for the wave that threads it.
    const resolved = resolveMasterChainwebSeed(SEEDS, "ghost-seed");
    expect(resolved?.id).toBe("s1");
    const names = nameAll({ settledMasterChainwebSeedId: resolved?.id });
    expect(names).toEqual([MASTER_CHAINWEB_SEED, "Ouronet Dispenser", "AncientHodler"]);
  });

  it("does not let the stale row demote the seed it fell back to", () => {
    // The stale row still names `s3` as the master and `s1` as former. The
    // live designation wins: `s1` is the master in effect now, and a row
    // reading "Former Master Chainweb Seed" while nothing read the live one
    // would be the dangling bug with extra confusion on top.
    const stale: CodexMasterSeed = { ...displacedRow, chainwebSeedId: "s3" };
    const seedsWithoutS3 = SEEDS.filter((seed) => seed.id !== "s3");
    const resolved = resolveMasterChainwebSeed(seedsWithoutS3, stale.chainwebSeedId);
    expect(resolved?.id).toBe("s1");
    expect(
      masterChainwebSeedName(0, true, "Initial Seed", {
        seedId: "s1",
        settledMasterChainwebSeedId: resolved?.id,
        masterSeedRow: stale,
        migrationProgress: SEALED,
      }),
    ).toBe(MASTER_CHAINWEB_SEED);
  });
});
