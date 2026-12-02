/**
 * `chainwebSeedLock` and the SETTLED Master Chainweb Seed.
 *
 * ## The lie this file pins shut
 *
 * `chainwebSeedLock` predates settled master identities. It took the seed and
 * the lock registry and nothing else, so it answered the Chainweb face's
 * identity question with `isPrime` alone — and `isPrime` is PROVENANCE: the
 * flag on the seed that kickstarted the codex, which the eligibility
 * migration's promotion moves off the legacy seed only in the ouro/seed
 * promotion sense while the DISPLACED seed keeps reading as "the master" to
 * this predicate.
 *
 * Two consequences, both owner-visible, both fixed here:
 *
 *  1. the DISPLACED kickstart prime — the row the seeds tab now labels
 *     `FORMER_MASTER_CHAINWEB_SEED` — got the live master's sentence
 *     ("This seed is your codex's Master Chainweb Seed and cannot be
 *     deleted"), so the row contradicted its own title;
 *  2. the SETTLED master seed, when it is neither `isPrime` nor holding a
 *     registry lock, got NO lock at all — and `deleteStoaChainSeed` reads
 *     this same rule, which is how the funds-bearing master seed stayed
 *     deletable (see
 *     `codex-ouronet/tests/state-delete-settled-master-chainweb-seed.test.ts`).
 *
 * The new parameter mirrors `arweaveSeedLock(seed, settledArweaveSeedId)` —
 * the ArWeave-face twin of this same question, one extra codex fact passed
 * positionally — rather than `ouronetAccountLock`'s opts bag, which exists
 * because that face needs TWO facts. It is OPTIONAL, so every call site that
 * has not been threaded yet keeps today's answer exactly.
 */

import { describe, it, expect } from "vitest";
import { chainwebSeedLock } from "../src/codex/lockedEntities.js";
import type { EntityLock } from "../src/codex/lockedEntities.js";
import type { MasterKeyLock } from "../src/codex/masterKeyLocks.js";
import {
  FORMER_MASTER_CHAINWEB_SEED,
  MASTER_CHAINWEB_SEED,
} from "../src/codex/masterNames.js";

/** Same helper as `locked-entities.test.ts`: every lock must name a reason
 *  AND carry owner-facing words, because a medallion with an empty tooltip is
 *  the silent failure all over again. */
const reasonOf = (lock: EntityLock | null): string | null => {
  if (lock === null) return null;
  expect(lock.label.length).toBeGreaterThan(0);
  return lock.reason;
};

const LOCKS: readonly MasterKeyLock[] = [
  { seedId: "seed-A", position: 3, reason: "master-guard-key" },
  { seedId: "seed-B", position: 0, reason: "master-payment-key" },
];

describe("chainwebSeedLock + the settled Master Chainweb Seed", () => {
  it("locks the SETTLED master seed by identity, even with no isPrime flag and no registry lock", () => {
    // THE funds-adjacent case. On a migrated codex the settled master is
    // typically NOT `isPrime` (that flag stayed with the displaced legacy
    // seed) and holds a registry lock only if `secureMasterAccount` happened
    // to resolve the master's payment/guard keys back to it. So without this
    // rule the seed whose keys control the master account's funds is the one
    // seed nothing protects.
    expect(reasonOf(chainwebSeedLock({ id: "seed-M" }, [], "seed-M"))).toBe(
      "prime-chainweb-seed",
    );
    expect(chainwebSeedLock({ id: "seed-M" }, [], "seed-M")?.label).toContain(
      MASTER_CHAINWEB_SEED,
    );
  });

  it("gives the DISPLACED kickstart prime its own reason, not the live master's", () => {
    // The owner-visible contradiction: the seeds tab renders this row's title
    // as "Former Master Chainweb Seed" (`masterChainwebSeedName`) while the
    // medallion beside it claimed "This seed is your codex's Master Chainweb
    // Seed". One row, two mutually exclusive claims.
    const displaced = chainwebSeedLock({ id: "seed-P", isPrime: true }, [], "seed-M");
    expect(reasonOf(displaced)).toBe("former-master-chainweb-seed");
    expect(displaced?.label).toContain(FORMER_MASTER_CHAINWEB_SEED);
    // Distinguishable from the live master's, which is the whole point.
    const live = chainwebSeedLock({ id: "seed-M" }, [], "seed-M");
    expect(displaced?.reason).not.toBe(live?.reason);
    expect(displaced?.label).not.toBe(live?.label);
  });

  it("keeps the displaced prime LOCKED — losing a designation never makes it deletable", () => {
    // It still holds every key ever derived from it. A funds-loss regression
    // dressed up as a rename is exactly what a "swap" instead of a UNION
    // would produce.
    expect(chainwebSeedLock({ id: "seed-P", isPrime: true }, [], "seed-M")).not.toBeNull();
  });

  it("still calls a prime seed that is ALSO the settled master the live master", () => {
    // The ordinary codex that re-ran the wizard and settled on the seed it
    // already had. Nothing was displaced, so nothing is "former".
    expect(reasonOf(chainwebSeedLock({ id: "seed-P", isPrime: true }, [], "seed-P"))).toBe(
      "prime-chainweb-seed",
    );
  });

  it("leaves an ORDINARY seed deletable on a settled codex", () => {
    // The guard must not become a blanket refusal: a codex with a settled
    // master still has to be able to delete its other seeds.
    expect(chainwebSeedLock({ id: "seed-X" }, [], "seed-M")).toBeNull();
    expect(chainwebSeedLock({ id: "seed-X", isPrime: false }, [], "seed-M")).toBeNull();
  });

  it("is byte-identical to today's answer when no settled id is supplied", () => {
    // Every un-threaded call site, and every never-migrated codex, reads this
    // column. `undefined`, `null` and `""` are all "not settled" — a
    // half-written row is not an identity (`arweaveSeedLock`'s own rule).
    for (const settled of [undefined, null, ""] as const) {
      expect(reasonOf(chainwebSeedLock({ id: "seed-C", isPrime: true }, LOCKS, settled))).toBe(
        "prime-chainweb-seed",
      );
      expect(chainwebSeedLock({ id: "seed-C", isPrime: true }, LOCKS, settled)?.label).toBe(
        `This seed is your codex's ${MASTER_CHAINWEB_SEED} and cannot be deleted.`,
      );
      expect(reasonOf(chainwebSeedLock({ id: "seed-A" }, LOCKS, settled))).toBe(
        "master-guard-key",
      );
      expect(reasonOf(chainwebSeedLock({ id: "seed-B" }, LOCKS, settled))).toBe(
        "master-payment-key",
      );
      expect(chainwebSeedLock({ id: "seed-C" }, LOCKS, settled)).toBeNull();
      expect(chainwebSeedLock(undefined, LOCKS, settled)).toBeNull();
    }
  });

  it("reports IDENTITY before the registry when both apply", () => {
    // The module's own stated order — "identity first, registry second" — and
    // the order `deleteStoaChainSeed` throws in. A settled master that also
    // holds a lock is refused as the master: that reason is the one with no
    // remedy, so offering "re-run Secure Master Account" would send the owner
    // chasing a release that cannot happen.
    expect(reasonOf(chainwebSeedLock({ id: "seed-A" }, LOCKS, "seed-A"))).toBe(
      "prime-chainweb-seed",
    );
  });
});
