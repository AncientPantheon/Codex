/**
 * `deleteStoaChainSeed` and the SETTLED Master Chainweb Seed — the funds-
 * adjacent hole in the Chainweb face's delete guard.
 *
 * ## What was reachable
 *
 * The action guarded exactly two things (store.ts, before this change):
 *
 *   if (target?.isPrime) throw new CodexPrimeSeedProtectedError(id);
 *   const held = get().masterKeyLocks.find((l) => l.seedId === id);
 *   if (held) throw new CodexMasterKeyLockedError(id, null, held.reason);
 *
 * Neither names the settled master:
 *
 *  - `isPrime` is PROVENANCE. On a codex whose `primeAlignment` is already
 *    `"aligned"`, `ensurePrimeSeedAccountPairingAndPromote` REFUSES to run
 *    (store.ts:2702, the lock-in rule), so the flag never moves: the
 *    DISPLACED legacy seed keeps it and the seed the wizard settled as master
 *    never gets it. The protected seed and the master seed are different
 *    rows.
 *  - `masterKeyLocks` only names the seeds whose positions
 *    `secureMasterAccount` managed to match the master's payment/guard public
 *    keys back to (`masterKeyLockDelta.ts`, `positionsHolding`). A key it
 *    could not resolve is reported as `unmatchedKeys` and locks nothing, and
 *    `addMasterKeyLocks` has no production caller at all — so the registry is
 *    an incidental, best-effort set, never the codex's identity.
 *
 * So `deleteStoaChainSeed(settledMasterSeedId)` succeeded on a migrated
 * codex, and it does not stop at the seed: it CASCADE-deletes every derived
 * ouro account whose `parentSeedId` names it (store.ts:2075-2080), keeping
 * only those flagged `isPrime`. Those keys control funds. `SeedWordsTab` now
 * hides the control, but `@ancientpantheon/codex` is a published package and
 * a hub consumer calls store actions directly — so the guard has to be in the
 * action.
 *
 * ## Why survival is asserted, not just the throw
 *
 * The cascade is the actual damage. A guard that threw AFTER the `set()` —
 * or a future refactor that reorders them — would still pass a throw-only
 * test while the accounts were already gone. Each case therefore checks the
 * seed, its derived accounts, AND the persisted snapshot through the real
 * `MemoryCodexAdapter`, because on-disk is where the loss becomes permanent.
 */

import { describe, it, expect } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter, CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import {
  CodexMasterKeyLockedError,
  CodexPrimeSeedProtectedError,
} from "@ancientpantheon/codex-ouronet/errors";
import type { IOuroAccount, IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import type { MasterKeyLock } from "@ancientpantheon/codex-core";

// ---------------------------------------------------------------------------
// Fixtures — the shape `state-locked-entities-parity.test.ts` already uses,
// so both files drive the store off the same kind of hydrated snapshot and
// no `addX` auto-prime rule gets to decide what a test is about.
// ---------------------------------------------------------------------------

const keyAt = (index: number) => ({
  index,
  publicKey: `${index}`.repeat(64).slice(0, 64),
  derivationPath: `m'/44'/626'/${index}'`,
});

const seed = (
  id: string,
  indices: number[],
  overrides: Partial<IStoaChainSeed> = {},
): IStoaChainSeed => ({
  id,
  name: "Seed " + id,
  seedType: "stoic",
  version: "1.0.0",
  index: 0,
  secret: "ciphertext",
  main: "",
  createdAt: "2026-11-01T10:00:00.000Z",
  accounts: indices.map(keyAt),
  ...overrides,
});

const ouro = (id: string, parentSeedId: string, overrides: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id,
  name: "Ouro " + id,
  version: "1.0.0",
  isSmart: false,
  address: "Ѻ." + id,
  guard: null,
  stoaChainLedger: null,
  publicKey: "pk-" + id,
  secret: "secret-" + id,
  backup: "backup-" + id,
  parentSeedId,
  ...overrides,
});

async function storeWith(overrides: Partial<CodexSnapshot>) {
  const snap: CodexSnapshot = { ...emptySnapshot("dev"), schemaVersion: 1, ...overrides };
  const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll(snap);
  const store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
  return { store, adapter };
}

/** The outcome of one delete attempt, in memory AND on disk. */
async function attemptDelete(
  built: Awaited<ReturnType<typeof storeWith>>,
  id: string,
) {
  const { store, adapter } = built;
  let error: Error | null = null;
  try {
    await store.getState().actions.deleteStoaChainSeed(id);
  } catch (e) {
    error = e as Error;
  }
  const persisted = await adapter.loadAll();
  return {
    error,
    seedSurvived: store.getState().kadenaSeeds.some((s) => s.id === id),
    accountsOn: (seedId: string) =>
      store.getState().ouroAccounts.filter((a) => a.parentSeedId === seedId).map((a) => a.id),
    persistedSeedSurvived: (persisted.kadenaSeeds ?? []).some((s) => s.id === id),
    persistedAccountsOn: (seedId: string) =>
      (persisted.ouroAccounts ?? []).filter((a) => a.parentSeedId === seedId).map((a) => a.id),
  };
}

// ---------------------------------------------------------------------------
// A SETTLED codex, in the state the owner reported: the legacy prime seed
// still carries `isPrime` at position 0, and the seed the wizard settled as
// master sits at position 1 carrying nothing at all.
// ---------------------------------------------------------------------------

const LEGACY_PRIME = seed("kseed-legacy", [0], { isPrime: true });
const MASTER = seed("kseed-master", [0, 1]);
const ORDINARY = seed("kseed-plain", [0]);

const MASTER_ROW = {
  ouroAccountId: "ouro-master",
  chainwebSeedId: "kseed-master",
  establishedAt: "2026-11-01T09:00:00.000Z",
  formerChainwebSeedIds: ["kseed-legacy"],
  formerOuroAccountIds: ["ouro-legacy"],
  legacyPrimeOuroAccountId: "ouro-legacy",
} as const;

const SETTLED_SNAPSHOT: Partial<CodexSnapshot> = {
  kadenaSeeds: [LEGACY_PRIME, MASTER, ORDINARY],
  ouroAccounts: [
    // The master's own account. `isPrime` here because the migration's
    // promotion sets it — which is exactly why the cascade SPARES it while
    // destroying its siblings.
    ouro("ouro-master", "kseed-master", { isPrime: true }),
    // A second account derived from the master seed. Nothing flags it, so
    // the cascade takes it.
    ouro("ouro-master-2", "kseed-master"),
    ouro("ouro-legacy", "kseed-legacy"),
    ouro("ouro-plain", "kseed-plain"),
  ],
  codexMasterSeed: MASTER_ROW,
};

describe("deleteStoaChainSeed on a SETTLED codex", () => {
  it("refuses the settled Master Chainweb Seed, and nothing derived from it is lost", async () => {
    const built = await storeWith(SETTLED_SNAPSHOT);
    // Pre-flight: the case is only about what it says if the master seed is
    // genuinely neither `isPrime` nor at position 0 nor registry-held.
    const live = built.store.getState().kadenaSeeds;
    expect(live[0]?.id).toBe("kseed-legacy");
    expect(live.find((s) => s.id === "kseed-master")?.isPrime).toBeUndefined();
    expect(built.store.getState().masterKeyLocks).toEqual([]);

    const out = await attemptDelete(built, "kseed-master");

    expect(out.error).toBeInstanceOf(CodexPrimeSeedProtectedError);
    expect(out.seedSurvived).toBe(true);
    expect(out.persistedSeedSurvived).toBe(true);
    // The cascade: both derived accounts, in memory and on disk.
    expect(out.accountsOn("kseed-master")).toEqual(["ouro-master", "ouro-master-2"]);
    expect(out.persistedAccountsOn("kseed-master")).toEqual(["ouro-master", "ouro-master-2"]);
  });

  it("still refuses the DISPLACED legacy prime — a UNION, never a swap", async () => {
    // It holds every key ever derived from it, so protecting the new master
    // must not un-protect the old one. GREEN before this change (`isPrime`
    // covered it) and it must STAY green: that is the regression this case
    // exists to catch.
    const built = await storeWith(SETTLED_SNAPSHOT);
    const out = await attemptDelete(built, "kseed-legacy");

    expect(out.error).toBeInstanceOf(CodexPrimeSeedProtectedError);
    expect(out.seedSurvived).toBe(true);
    expect(out.persistedSeedSurvived).toBe(true);
    expect(out.accountsOn("kseed-legacy")).toEqual(["ouro-legacy"]);
  });

  it("still deletes an ORDINARY seed, cascade intact", async () => {
    // The guard must not have become a blanket refusal on settled codices.
    const built = await storeWith(SETTLED_SNAPSHOT);
    const out = await attemptDelete(built, "kseed-plain");

    expect(out.error).toBeNull();
    expect(out.seedSurvived).toBe(false);
    expect(out.persistedSeedSurvived).toBe(false);
    expect(out.accountsOn("kseed-plain")).toEqual([]);
    expect(out.persistedAccountsOn("kseed-plain")).toEqual([]);
    // Everything else untouched.
    expect(built.store.getState().kadenaSeeds.map((s) => s.id)).toEqual([
      "kseed-legacy",
      "kseed-master",
    ]);
  });
});

// ---------------------------------------------------------------------------
// A NEVER-MIGRATED codex — no `codexMasterSeed` row at all. Byte-identical
// behaviour is the whole requirement here, so these stay GREEN through the
// RED phase above.
// ---------------------------------------------------------------------------

describe("deleteStoaChainSeed on a never-migrated codex", () => {
  const NEVER: Partial<CodexSnapshot> = {
    kadenaSeeds: [seed("kseed-1", [0], { isPrime: true }), seed("kseed-2", [0, 1]), seed("kseed-3", [0])],
    ouroAccounts: [ouro("ouro-1", "kseed-1", { isPrime: true }), ouro("ouro-3", "kseed-3")],
  };
  const LOCKS: MasterKeyLock[] = [
    { seedId: "kseed-2", position: 1, reason: "master-guard-key" },
  ];

  it("refuses the prime seed with CodexPrimeSeedProtectedError", async () => {
    const out = await attemptDelete(await storeWith(NEVER), "kseed-1");
    expect(out.error).toBeInstanceOf(CodexPrimeSeedProtectedError);
    expect(out.seedSurvived).toBe(true);
  });

  it("refuses a registry-held seed with CodexMasterKeyLockedError, reason intact", async () => {
    const out = await attemptDelete(
      await storeWith({ ...NEVER, masterKeyLocks: LOCKS }),
      "kseed-2",
    );
    expect(out.error).toBeInstanceOf(CodexMasterKeyLockedError);
    expect((out.error as CodexMasterKeyLockedError).reason).toBe("master-guard-key");
    expect((out.error as CodexMasterKeyLockedError).position).toBeNull();
    expect(out.seedSurvived).toBe(true);
  });

  it("deletes an unheld seed and cascades its derived accounts", async () => {
    const built = await storeWith({ ...NEVER, masterKeyLocks: LOCKS });
    const out = await attemptDelete(built, "kseed-3");
    expect(out.error).toBeNull();
    expect(out.seedSurvived).toBe(false);
    expect(out.persistedSeedSurvived).toBe(false);
    expect(out.accountsOn("kseed-3")).toEqual([]);
    expect(out.persistedAccountsOn("kseed-3")).toEqual([]);
    expect(built.store.getState().ouroAccounts.map((a) => a.id)).toEqual(["ouro-1"]);
  });

  it("deletes a seed the codex has not settled on, on a codex that HAS a master row", async () => {
    // The settled id must protect ONE seed by identity, never "any seed on a
    // migrated codex". Pinned separately from the ordinary-seed case above
    // because this is the blanket-refusal failure mode.
    const built = await storeWith({
      kadenaSeeds: [seed("kseed-1", [0], { isPrime: true }), seed("kseed-9", [0])],
      codexMasterSeed: {
        ouroAccountId: "ouro-master",
        chainwebSeedId: "kseed-1",
        establishedAt: "2026-11-01T09:00:00.000Z",
      },
    });
    const out = await attemptDelete(built, "kseed-9");
    expect(out.error).toBeNull();
    expect(out.seedSurvived).toBe(false);
  });
});
