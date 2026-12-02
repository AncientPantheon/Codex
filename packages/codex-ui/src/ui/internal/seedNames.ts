/**
 * Seed display-name helpers — THE one copy, shared by both UI packages.
 *
 * Originally ported 1:1 from OuronetUI's `src/lib/seed-utils.ts` so the
 * packaged CodexUI labels seeds identically to the legacy My Codex page, and
 * then copied verbatim into codex-ouronet. The two copies drifted only in a
 * doc comment and a module path — but the naming defect below was live in
 * BOTH, and fixing one would have left it live in half the product. So
 * codex-ouronet's `src/ui/internal/seedNames.ts` now re-exports this module,
 * and `tests/seed-names-dedup.test.ts` locks that by FUNCTION IDENTITY
 * (behavioural agreement would still pass on a re-fork).
 *
 * ## The naming rule, and what was wrong with it
 *
 * This surface used to answer "which seed is the Master Chainweb Seed" with
 *
 *     seed.isPrime || idx === 0 || seed.name === "Initial Seed"
 *
 * Every one of those three clauses describes the seed that KICKSTARTED the
 * codex, not the seed that currently HOLDS the master role — and on a codex
 * the owner has migrated, all three are simultaneously true of the DISPLACED
 * seed: `isPrime` is provenance that nothing on the Chainweb side clears, the
 * displaced seed still sits at position 0, and `"Initial Seed"` is literally
 * its stored name. So the designation went to the displaced seed while the
 * real settled master read only its own stored name, and {@link sortSeeds}
 * pinned the wrong one first. Inverted on exactly the codices that migrated.
 *
 * The rule itself is NOT re-implemented here. codex-core's
 * `masterChainwebSeedName` owns the whole precedence (settled id > the
 * seal-gated former-holder history > `isPrime`/position), as it does for the
 * Ouronet and ArWeave faces of the same Codex Master Seed; this module only
 * adapts it to this surface's argument shape and fallback chain.
 *
 * ## Why the identity is a PARAMETER
 *
 * These two functions are PURE and take only seeds. They are called from a
 * non-component (`keySource.ts`) as well as from components, so they can
 * neither read a store nor call a hook. The callers that CAN reach
 * `codexMasterSeed` thread {@link MasterChainwebSeedIdentity} in instead. It
 * is OPTIONAL throughout: a caller that cannot supply it reproduces today's
 * behaviour exactly, which is what every never-migrated codex in the field
 * reads by.
 *
 * ## Why the seed type is STRUCTURAL
 *
 * Both functions used to be typed over codex-ouronet's `IStoaChainSeed`. Once
 * codex-ouronet consumes them back THROUGH codex-ui, that is a round trip:
 * codex-ui's emitted `.d.ts` refers to the codex-ouronet entity types, and the
 * circular-pair bootstrap (`scripts/build-circular-pair.mjs`) deletes
 * codex-ouronet's own `dist` before rebuilding it — so during that window the
 * reference resolves to nothing, the seed type silently degrades to `any`, and
 * `sortSeeds(...)` hands its caller untyped rows. It surfaced as
 * `AddressBookPicker.tsx: error TS7006: Parameter 'acc' implicitly has an
 * 'any' type` on a `verify:release`, which `npm run typecheck` cannot catch
 * (there the `paths` mapping resolves straight to source).
 *
 * {@link SeedNameCandidate} removes the round trip: the rule reads three
 * fields, so it says so, and {@link sortSeeds} is generic in the caller's own
 * row type and gives it back unchanged. The same discipline codex-core states
 * on `MasterChainwebSeedCandidate` — "Structural on purpose" — for the
 * resolver this module delegates to.
 */

import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
  masterChainwebSeedName,
  type CodexMasterSeed,
  type MigrationProgress,
} from "@ancientpantheon/codex-core";

/**
 * The historical stored name of the seed that kickstarted an older codex.
 *
 * Still ACCEPTED as a claim to the master designation, but only on a codex
 * that has settled no master — see {@link seedDesignation}. Written out here
 * once so the one place it is still consulted is findable, and so it reads as
 * what it is: a legacy datum, not a rule.
 *
 * Note `ui/internal/seedDashboard.ts` tests the same literal for the OPPOSITE
 * purpose — there it identifies the legacy prime deliberately
 * (`isLegacyPrimeMarked`), which is correct and must not be changed.
 */
const LEGACY_PRIME_STORED_NAME = "Initial Seed";

/**
 * The three fields the seed-naming rule reads. Structural on purpose — see
 * the header for the build-time reason, and codex-core's
 * `MasterChainwebSeedCandidate` for the same choice one layer down.
 *
 * Satisfied by codex-ouronet's `IStoaChainSeed` without a cast, so every
 * existing call site passes its real rows unchanged.
 */
export interface SeedNameCandidate {
  readonly id: string;
  readonly name?: string;
  /** The Prime Codex Seed marker — PROVENANCE, not "is the master". Nothing
   *  on this side ever clears it, which is why it may not outrank a settled
   *  identity; see the header. */
  readonly isPrime?: boolean;
}

/**
 * Who this codex settled on as its Master Chainweb Seed, threaded in from a
 * caller that can reach the codex state. The UI-side twin of codex-core's
 * `MasterChainwebSeedOpts`, minus the per-seed `seedId` these helpers already
 * have in hand.
 *
 * Every field is optional and an absent identity means "settled nothing",
 * because that is the honest reading for a caller with no access to the
 * codex's master row AND for a codex that genuinely has none.
 */
export interface MasterChainwebSeedIdentity {
  /**
   * The id of the seed that currently HOLDS the master role, or null/empty on
   * a codex that has not settled one.
   *
   * Pass `resolveMasterChainwebSeed(seeds, codexMasterSeed?.chainwebSeedId)?.id`,
   * never the row's raw `chainwebSeedId`: the "a dangling settled id falls
   * THROUGH to the next-best seed" rule lives in that resolver, which this
   * pure helper cannot see, and handing the raw id through would leave such a
   * codex with no master seed at all.
   *
   * Callers gate it on the SEAL (`isMigrationSealed(migrationProgress)`),
   * mirroring the account face in `OuronetAccountsTab`: the master row is
   * written at finalize and is re-writable until Apply, so a
   * finalized-but-unapplied codex must move no designation.
   */
  readonly settledMasterChainwebSeedId?: string | null;
  /** The codex's `codexMasterSeed`. Read ONLY for the former-holder history —
   *  the master question above is already answered. */
  readonly masterSeedRow?: CodexMasterSeed | null;
  /** The codex's `migrationProgress`, i.e. the seal. Required by codex-core's
   *  `isFormerMasterChainwebSeed`, which fails CLOSED without it. */
  readonly migrationProgress?: MigrationProgress | null;
}

/**
 * The golden DESIGNATION `seed` reads under, or `undefined` when it reads
 * under a name of its own. The ONE place the rule is consulted, so
 * {@link getSeedDisplayName} and {@link sortSeeds} can never disagree about
 * which seed is the master.
 *
 * The seed's STORED NAME is deliberately withheld from codex-core's helper
 * here: this function needs to distinguish "wears a designation" from "falls
 * through to its own name", and passing the stored name would make a seed
 * literally named "Master Chainweb Seed" indistinguishable from the one
 * actually holding the role. The fallback chain is applied by the caller
 * below instead, in one place, exactly as it always was.
 */
function seedDesignation(
  seed: SeedNameCandidate,
  idx: number,
  identity?: MasterChainwebSeedIdentity,
): string | undefined {
  const settled = identity?.settledMasterChainwebSeedId;
  // The historical name acceptance, and the ONLY clause of the old rule that
  // survives as a literal. Gated on "settled nothing": on a settled codex
  // this string is the DISPLACED seed's stored name, so honouring it there is
  // precisely the inversion being fixed.
  if (!settled && seed.name === LEGACY_PRIME_STORED_NAME) return MASTER_CHAINWEB_SEED;

  const designated = masterChainwebSeedName(idx, seed.isPrime, undefined, {
    seedId: seed.id,
    settledMasterChainwebSeedId: settled,
    masterSeedRow: identity?.masterSeedRow,
    migrationProgress: identity?.migrationProgress,
  });
  return designated === MASTER_CHAINWEB_SEED || designated === FORMER_MASTER_CHAINWEB_SEED
    ? designated
    : undefined;
}

/**
 * The display name of `seed`, given either its index or the list it belongs
 * to (`indexOf`, hence `-1` for a seed that is not in the list at all).
 *
 * With no `identity` the answer is byte-identical to the pre-settlement one:
 * the designation for an `isPrime`/index-0/{@link LEGACY_PRIME_STORED_NAME}
 * seed, then the stored name, then `"Seed #N"`, then the id prefix.
 */
export function getSeedDisplayName(
  seed: SeedNameCandidate,
  seedIndexOrSeeds: number | readonly SeedNameCandidate[],
  identity?: MasterChainwebSeedIdentity,
): string {
  // Discriminated on the NUMBER, not via `Array.isArray`: that predicate
  // narrows to the mutable `any[]`, so it cannot exclude a `readonly` array
  // from the other branch of this union.
  const idx =
    typeof seedIndexOrSeeds === "number"
      ? seedIndexOrSeeds
      : seedIndexOrSeeds.indexOf(seed);

  const designation = seedDesignation(seed, idx, identity);
  if (designation !== undefined) return designation;

  // The fallback chain, unchanged. `id.slice(0, 8)` rather than codex-core's
  // positional last resort for a seed that is not in the list, where
  // `Seed #${idx + 1}` would read "Seed #0".
  return seed.name || (idx >= 0 ? `Seed #${idx + 1}` : seed.id.slice(0, 8));
}

/**
 * The Master Chainweb Seed first, the rest alphabetically by DISPLAY name.
 * Returns a new array; does not mutate the input.
 *
 * The pinned seed is whichever one {@link seedDesignation} says wears the
 * live designation — the same question {@link getSeedDisplayName} asks, so
 * the row pinned first is always the row rendered as the master. That is the
 * second half of the owner's report: before this, the positional/`isPrime`
 * answer pinned the DISPLACED seed on every migrated codex.
 */
export function sortSeeds<T extends SeedNameCandidate>(
  seeds: T[],
  identity?: MasterChainwebSeedIdentity,
): T[] {
  if (seeds.length <= 1) return seeds;
  const primeIdx = seeds.findIndex(
    (s, i) => seedDesignation(s, i, identity) === MASTER_CHAINWEB_SEED,
  );
  const prime = seeds[primeIdx >= 0 ? primeIdx : 0];
  const rest = seeds.filter((s) => s !== prime);
  const sorted = [...rest].sort((a, b) =>
    getSeedDisplayName(a, seeds, identity).toLowerCase().localeCompare(
      getSeedDisplayName(b, seeds, identity).toLowerCase(),
    ),
  );
  return [prime, ...sorted];
}
