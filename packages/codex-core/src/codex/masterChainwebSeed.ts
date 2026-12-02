// resolveMasterChainwebSeed — WHICH StoaChain (Chainweb) seed is the codex's
// Master Chainweb Seed.
//
// The Chainweb face's twin of `./masterOuronetAccount.ts`'s
// `resolveMasterOuronetAccount` and `codex-arweave`'s
// `resolveMasterArweaveSeed`, deliberately carrying the SAME three-step
// precedence — so the three faces of the one Codex Master Seed can never be
// resolved by three different conventions.
//
// ## Why it lives in codex-core
//
// It was born module-local in `codex-ouronet/src/state/store.ts`, on the
// stated grounds that "the Chainweb face was the one face with no resolver at
// all and `init()` is its only caller". That is no longer true: the ZBOM
// activation modals (`ActivateStandardAccountModal`,
// `ActivateSmartAccountModal`) have to answer the same question to pick the
// keys a brand-new account is GUARDED by, and they must not answer it with a
// second copy of the rule. It moved here rather than becoming a public export
// of the store module because
//
//   * `resolveMasterOuronetAccount`, its exact twin, is already here and is
//     already structural over an entity (`IOuroAccount`) that codex-ouronet
//     owns — so "the package that owns the entity hosts the resolver" was
//     never how the Ouronet face was organised either; and
//   * codex-core is a leaf dependency of both `state/` and `zbom/`, which both
//     already import from it, so no new package edge and no cycle appears —
//     whereas reaching into `state/store.ts` for a value would drag the whole
//     Zustand store (crypto, rekey, dalos-crypto) into a modal's import graph
//     to fetch five lines of pure precedence.
//
// ## This function does NOT apply the seal gate
//
// For exactly the reason `resolveMasterOuronetAccount` carries none: "which
// seed is the master" must still answer on an unsealed and never-migrated
// codex, so gating here would strip every such codex of its master seed. A
// caller that renders the golden designation applies the gate itself.

/** The two fields the master-seed rule reads. Structural on purpose, so the
 *  helper is usable from a unit test without building a whole
 *  `IStoaChainSeed` (secret, derived accounts, word list included) per case. */
export interface MasterChainwebSeedCandidate {
  readonly id: string;
  /** `IStoaChainSeed.isPrime` — the Prime Codex Seed that kickstarted the
   *  codex, NOT "is the master". See the header. */
  readonly isPrime?: boolean;
}

/**
 * The codex's Master Chainweb Seed among `seeds`, or `undefined` when there
 * are no seeds at all. Returns the ELEMENT ITSELF, never a copy, so callers
 * can compare rows against it by identity.
 *
 * Precedence, highest first:
 *
 *   1. `masterSeedId` (`codexMasterSeed.chainwebSeedId`) when it is set AND
 *      names a seed actually in the list. A dangling id — a seed since
 *      deleted, a half-restored codex — falls THROUGH rather than leaving the
 *      caller with no master seed at all. A falsy id counts as NOT SETTLED: a
 *      half-written row is not an identity.
 *   2. The seed flagged `isPrime === true` — the Prime Codex Seed that
 *      kickstarted the codex. That flag is PROVENANCE (and a non-deletion
 *      marker), so it must never outrank a settled identity; see
 *      `resolveMasterOuronetAccount`'s header for the full argument.
 *   3. Position: the first seed. The last-resort fallback for a codex that
 *      never migrated and carries no `isPrime` stamp on any seed — it exists
 *      for backwards compatibility alone, and is never a rule about settled
 *      codices.
 */
export function resolveMasterChainwebSeed<T extends MasterChainwebSeedCandidate>(
  seeds: readonly T[],
  masterSeedId?: string | null,
): T | undefined {
  if (masterSeedId) {
    const settled = seeds.find((seed) => seed.id === masterSeedId);
    if (settled !== undefined) return settled;
  }
  return seeds.find((seed) => seed.isPrime === true) ?? seeds[0];
}
