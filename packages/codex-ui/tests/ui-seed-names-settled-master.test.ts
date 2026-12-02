/**
 * seedNames — the SETTLED-master Chainweb seed NAMING and ORDERING rule.
 *
 * ## The defect these cases pin
 *
 * `getSeedDisplayName`/`sortSeeds` identified the Master Chainweb Seed with
 *
 *     seed.isPrime || idx === 0 || seed.name === "Initial Seed"
 *
 * All three clauses describe the LEGACY prime seed, and on a codex the owner
 * has actually migrated all three are simultaneously TRUE of the DISPLACED
 * seed: `isPrime` is provenance that nothing on this side clears, the
 * displaced seed still sits at position 0, and `"Initial Seed"` is literally
 * its stored name. So the designation went to the displaced seed while the
 * real settled master read only its own stored name — inverted on exactly the
 * codices that migrated. `sortSeeds` then PINNED the wrong seed first, which
 * is the second half of the owner's one report: *"after the migration the
 * former CodexPrime Ouronet account is called Initial Seed and isn't ordered
 * alphabetically"*.
 *
 * The fix threads the codex's settled identity in from the callers (the
 * helpers are pure, and must stay pure) and delegates the whole precedence to
 * codex-core's `masterChainwebSeedName` — the rule that already governs the
 * Ouronet/ArWeave faces. Nothing here re-implements it.
 *
 * ## Why the never-migrated block matters as much as the settled one
 *
 * Every codex in the field is never-migrated. The `isPrime`/index-0/
 * `"Initial Seed"` acceptance and the `"Seed #N"` / `id.slice(0, 8)` fallbacks
 * are what those codices read by TODAY, so they are pinned here verbatim: they
 * must be GREEN before the fix and GREEN after it. A fix that moved a
 * never-migrated codex's names would be a worse bug than the one being fixed.
 */

import { describe, it, expect } from "vitest";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
  resolveMasterChainwebSeed,
  type CodexMasterSeed,
  type MigrationProgress,
} from "@ancientpantheon/codex-core";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import { getSeedDisplayName, sortSeeds } from "../src/ui/internal/seedNames.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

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

/**
 * The owner's real post-migration data shape: position 0 is the DISPLACED
 * legacy prime and carries ALL THREE wrong signals at once — `isPrime: true`,
 * index 0, and the literal stored name `"Initial Seed"`.
 */
const LEGACY_PRIME = seed({ id: "seed-legacy", name: "Initial Seed", isPrime: true });
/** The seed the eligibility wizard actually settled on. Not at position 0. */
const SETTLED_MASTER = seed({ id: "seed-master", name: "Omega" });
const ZETA = seed({ id: "seed-zeta", name: "Zeta" });
const ALPHA = seed({ id: "seed-alpha", name: "Alpha" });

const SETTLED_SEEDS: IStoaChainSeed[] = [LEGACY_PRIME, ZETA, SETTLED_MASTER, ALPHA];

const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
  appliedAt: "2026-11-02T00:00:00.000Z",
};

/** The same run FINALIZED but never applied — no seal, so no designation may
 *  move. `isFormerMasterChainwebSeed` fails closed on this. */
const UNSEALED: MigrationProgress = {
  stage: "executing",
  startedAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
};

/** The master row AFTER a displacement — the Chainweb former-holder history
 *  names the legacy prime, which is how it earns "Former Master Chainweb
 *  Seed" rather than keeping the live designation. */
const MASTER_ROW: CodexMasterSeed = {
  ouroAccountId: "acc-hodler",
  chainwebSeedId: "seed-master",
  establishedAt: "2026-11-01T00:00:00.000Z",
  formerChainwebSeedIds: ["seed-legacy"],
};

/** The same row with NO former-holder history — a settled codex whose master
 *  was established without displacing a recorded predecessor. */
const MASTER_ROW_NO_HISTORY: CodexMasterSeed = {
  ouroAccountId: "acc-hodler",
  chainwebSeedId: "seed-master",
  establishedAt: "2026-11-01T00:00:00.000Z",
};

/**
 * The identity a caller threads in, built exactly the way the four real call
 * sites must build it: the RESOLVED seed id, never the row's raw
 * `chainwebSeedId` (the dangling-id fall-through lives in the resolver, which
 * the pure name helper cannot see), and gated on the SEAL.
 */
function identityOf(
  seeds: IStoaChainSeed[],
  row: CodexMasterSeed | null,
  progress: MigrationProgress | null,
) {
  const sealed = !!progress?.appliedAt;
  return {
    settledMasterChainwebSeedId: sealed
      ? (resolveMasterChainwebSeed<IStoaChainSeed>(seeds, row?.chainwebSeedId)?.id ?? null)
      : null,
    masterSeedRow: row,
    migrationProgress: progress,
  };
}

const SETTLED_IDENTITY = identityOf(SETTLED_SEEDS, MASTER_ROW, SEALED);

/** Every seed's display name, by id — so an assertion can never be satisfied
 *  by a DIFFERENT seed that happens to carry the expected text. */
function namesById(
  seeds: IStoaChainSeed[],
  identity?: Parameters<typeof getSeedDisplayName>[2],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of seeds) out[s.id] = getSeedDisplayName(s, seeds, identity);
  return out;
}

// ── A. SETTLED codex — the inversion ────────────────────────────────────────

describe("getSeedDisplayName — SETTLED codex, master NOT at position 0", () => {
  it("gives the designation to the SETTLED seed, not to the isPrime/index-0/'Initial Seed' one", () => {
    // The regression: before the fix every one of the three signals on
    // `seed-legacy` crowned IT, so `seed-master` (the real master) read
    // "Omega" and the owner saw the master name on the displaced seed.
    const names = namesById(SETTLED_SEEDS, SETTLED_IDENTITY);
    expect(names["seed-master"]).toBe(MASTER_CHAINWEB_SEED);
    expect(names["seed-legacy"]).not.toBe(MASTER_CHAINWEB_SEED);
  });

  it("lets EXACTLY ONE seed wear the designation", () => {
    // Two seeds reading as the master at once would be worse than naming the
    // wrong one — the invariant codex-core's precedence exists to hold.
    const wearers = SETTLED_SEEDS.filter(
      (s) => getSeedDisplayName(s, SETTLED_SEEDS, SETTLED_IDENTITY) === MASTER_CHAINWEB_SEED,
    ).map((s) => s.id);
    expect(wearers).toEqual(["seed-master"]);
  });

  it("reads the displaced legacy prime as FORMER_MASTER_CHAINWEB_SEED, not its stored 'Initial Seed'", () => {
    // The owner's actual complaint — *"the former CodexPrime … is called
    // Initial Seed"*. The retired designation comes from
    // `isFormerMasterChainwebSeed` (seal-gated, inside codex-core); this
    // module adds no gate of its own.
    const names = namesById(SETTLED_SEEDS, SETTLED_IDENTITY);
    expect(names["seed-legacy"]).toBe(FORMER_MASTER_CHAINWEB_SEED);
  });

  it("leaves the ordinary seeds on their own stored names", () => {
    const names = namesById(SETTLED_SEEDS, SETTLED_IDENTITY);
    expect(names["seed-zeta"]).toBe("Zeta");
    expect(names["seed-alpha"]).toBe("Alpha");
  });

  it("falls the position-0 seed through to its stored name when nothing was displaced", () => {
    // A settled codex with no Chainweb former-holder history: `seed-legacy`
    // earns no "Former" title, so it reads its own stored name. The point is
    // that `"Initial Seed"` is a NAME here and no longer a claim to the
    // designation — the string match is dead on a settled codex.
    const identity = identityOf(SETTLED_SEEDS, MASTER_ROW_NO_HISTORY, SEALED);
    const names = namesById(SETTLED_SEEDS, identity);
    expect(names["seed-master"]).toBe(MASTER_CHAINWEB_SEED);
    expect(names["seed-legacy"]).toBe("Initial Seed");
  });

  it("moves NOTHING on a finalized-but-unapplied codex (the seal, not the finalize)", () => {
    // Fails CLOSED: with no `appliedAt` the caller threads a null settled id,
    // so the pre-settlement rule applies verbatim and no golden designation
    // moves on an Apply that never happened.
    const names = namesById(SETTLED_SEEDS, identityOf(SETTLED_SEEDS, MASTER_ROW, UNSEALED));
    expect(names["seed-legacy"]).toBe(MASTER_CHAINWEB_SEED);
    expect(names["seed-master"]).toBe("Omega");
  });
});

describe("sortSeeds — SETTLED codex", () => {
  it("pins the SETTLED master first and keeps the remainder alphabetical by DISPLAY name", () => {
    // Before the fix `seed-legacy` was pinned (same root cause, second
    // symptom). The remainder orders by the name actually on screen:
    // "Alpha" < "Former Master Chainweb Seed" < "Zeta".
    const sorted = sortSeeds(SETTLED_SEEDS, SETTLED_IDENTITY).map((s) => s.id);
    expect(sorted).toEqual(["seed-master", "seed-alpha", "seed-legacy", "seed-zeta"]);
  });

  it("does not mutate its input", () => {
    const before = [...SETTLED_SEEDS];
    sortSeeds(SETTLED_SEEDS, SETTLED_IDENTITY);
    expect(SETTLED_SEEDS).toEqual(before);
  });
});

// ── B. NEVER-MIGRATED codex — byte-identical to today ───────────────────────

describe("NEVER-MIGRATED codex — names and order unchanged", () => {
  // Three seeds, each exercising one clause of the historical acceptance, plus
  // the two fallbacks. This whole block must be GREEN before the fix lands.
  const FIRST = seed({ id: "first-0123456789", name: "CodexPrime" });
  const NAMELESS = seed({ id: "nameless-0123456789" });
  const FLAGGED = seed({ id: "flagged-0123456789", name: "Beta", isPrime: true });
  const HISTORICAL = seed({ id: "historical-0123456789", name: "Initial Seed" });
  const PLAIN = seed({ id: "plain-0123456789", name: "Aardvark" });
  const LEGACY_SEEDS = [FIRST, NAMELESS, FLAGGED, HISTORICAL, PLAIN];

  it("accepts all three historical master signals (index 0, isPrime, 'Initial Seed')", () => {
    const names = namesById(LEGACY_SEEDS);
    expect(names["first-0123456789"]).toBe(MASTER_CHAINWEB_SEED);
    expect(names["flagged-0123456789"]).toBe(MASTER_CHAINWEB_SEED);
    expect(names["historical-0123456789"]).toBe(MASTER_CHAINWEB_SEED);
  });

  it("keeps the 'Seed #N' fallback for an unnamed seed that IS in the list", () => {
    // 1-based, from the seed's position — `NAMELESS` is at index 1.
    expect(getSeedDisplayName(NAMELESS, LEGACY_SEEDS)).toBe("Seed #2");
    expect(getSeedDisplayName(NAMELESS, 3)).toBe("Seed #4");
  });

  it("keeps the id.slice(0, 8) fallback for an unnamed seed that is NOT in the list", () => {
    // `indexOf` yields -1, where `Seed #${idx + 1}` would read "Seed #0" —
    // which is why this surface has always shown the id prefix instead.
    const outsider = seed({ id: "outsider-0123456789" });
    expect(getSeedDisplayName(outsider, LEGACY_SEEDS)).toBe("outsider");
    expect(getSeedDisplayName(outsider, -1)).toBe("outsider");
  });

  it("keeps a plain seed on its stored name", () => {
    expect(getSeedDisplayName(PLAIN, LEGACY_SEEDS)).toBe("Aardvark");
  });

  it("answers identically whether the identity is absent or carries a null settled id", () => {
    // A caller that cannot reach the codex's master row must reproduce today's
    // behaviour exactly, and so must one that reaches it on a codex that has
    // settled nothing.
    const none = namesById(LEGACY_SEEDS);
    const nulled = namesById(LEGACY_SEEDS, {
      settledMasterChainwebSeedId: null,
      masterSeedRow: null,
      migrationProgress: null,
    });
    expect(nulled).toEqual(none);
  });

  it("keeps today's sort order — index-0 pinned, remainder alphabetical by display name", () => {
    // Today's `findIndex` matches index 0 FIRST, so `FIRST` is pinned even
    // though `FLAGGED` carries `isPrime`. Remainder display names:
    // "Master Chainweb Seed" (FLAGGED), "Master Chainweb Seed" (HISTORICAL),
    // "Seed #2" (NAMELESS), "Aardvark" (PLAIN) → Aardvark, the two masters
    // (stable), then Seed #2.
    const sorted = sortSeeds(LEGACY_SEEDS).map((s) => s.id);
    expect(sorted).toEqual([
      "first-0123456789",
      "plain-0123456789",
      "flagged-0123456789",
      "historical-0123456789",
      "nameless-0123456789",
    ]);
  });

  it("returns a single-seed list untouched", () => {
    const one = [PLAIN];
    expect(sortSeeds(one)).toBe(one);
  });
});
