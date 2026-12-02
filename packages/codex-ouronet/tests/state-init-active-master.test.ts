/**
 * What `init()` opens ON — the active Ouronet account and the active
 * StoaChain seed a freshly loaded codex lands with.
 *
 * Both defaults used to be ARRAY POSITION (`ouroAccounts[0]`,
 * `kadenaSeeds[0]`). On a settled codex — one whose eligibility wizard has
 * run and written `codexMasterSeed` — position 0 is the DISPLACED legacy
 * prime ("Initial Seed"), so every load of the owner's real codex opened on
 * the demoted account instead of the Codex Ouronet Master. This is in the
 * STORE, not a view, so it mis-selects for every surface that reads the
 * active ids at once.
 *
 * The regression these cases catch is therefore: the active ids drifting
 * back to position, OR someone bolting a seal gate onto the resolution (the
 * master must answer on an unsealed codex too — see
 * `codex-core/src/codex/masterOuronetAccount.ts`'s "This function does NOT
 * apply the seal gate").
 *
 * Fixture/setup shape mirrors `state-codex-master-seed-row.test.ts`:
 * `MemoryCodexAdapter` + `emptySnapshot`, persisted at
 * `CURRENT_SCHEMA_VERSION` so no migration rewrites the rows under test.
 */

import { describe, it, expect } from "vitest";
import { createCodexStore, CURRENT_SCHEMA_VERSION } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter, CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { IStoaChainSeed, IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

const seedRow = (id: string, overrides: Partial<IStoaChainSeed> = {}): IStoaChainSeed => ({
  id,
  name: "Seed " + id,
  seedType: "koala",
  version: "1.0.0",
  index: 0,
  secret: "encrypted-secret-" + id,
  main: "k:" + "0".repeat(64),
  createdAt: "2026-05-24T10:00:00.000Z",
  accounts: [],
  ...overrides,
});

const accountRow = (id: string, overrides: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id,
  name: "Account " + id,
  version: "1.0.0",
  isSmart: false,
  address: "Ѻ." + id,
  guard: null,
  stoaChainLedger: null,
  publicKey: "pk-" + id,
  secret: "secret-" + id,
  backup: "backup-" + id,
  ...overrides,
});

/** Persist `snapshot` through a fresh adapter and init a fresh store off it,
 *  returning the resulting state. */
async function initFrom(snapshot: Partial<CodexSnapshot>) {
  const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    ...snapshot,
  });
  const store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
  return store.getState();
}

/** A settled codex: the legacy prime still sits at index 0 of both lists,
 *  while `codexMasterSeed` names the accounts/seed the wizard settled on. */
const SETTLED: Partial<CodexSnapshot> = {
  ouroAccounts: [accountRow("legacy-prime", { isPrime: true }), accountRow("settled-master")],
  kadenaSeeds: [seedRow("legacy-seed", { isPrime: true }), seedRow("settled-seed")],
  codexMasterSeed: {
    ouroAccountId: "settled-master",
    chainwebSeedId: "settled-seed",
    establishedAt: "2026-10-28T10:00:00.000Z",
  },
};

describe("init() — the active ids follow the settled master, not position", () => {
  it("opens on the settled Codex Ouronet Master when it is NOT at index 0", async () => {
    const state = await initFrom(SETTLED);
    expect(state.activeOuroAccountId).toBe("settled-master");
  });

  it("opens on the settled Master Chainweb Seed when it is NOT at index 0", async () => {
    const state = await initFrom(SETTLED);
    expect(state.activeStoaChainWalletId).toBe("settled-seed");
  });

  it("resolves the settled master on an UNSEALED codex — no seal gate", async () => {
    // `SETTLED` carries no `migrationProgress` at all, so this codex is
    // finalized-but-never-sealed. A seal gate copied in from the accounts
    // tab's gold/badge rule would pin both ids right back to position 0.
    const state = await initFrom(SETTLED);
    expect(state.migrationProgress).toBeUndefined();
    expect([state.activeOuroAccountId, state.activeStoaChainWalletId]).toEqual([
      "settled-master",
      "settled-seed",
    ]);
  });
});

describe("init() — the legacy fallbacks are untouched", () => {
  it("follows isPrime on a codex that never settled a master", async () => {
    const state = await initFrom({
      ouroAccounts: [accountRow("added-later"), accountRow("kickstart", { isPrime: true })],
      kadenaSeeds: [seedRow("added-later"), seedRow("kickstart", { isPrime: true })],
    });
    expect(state.activeOuroAccountId).toBe("kickstart");
    expect(state.activeStoaChainWalletId).toBe("kickstart");
  });

  it("falls back to position 0 when nothing carries isPrime either", async () => {
    const state = await initFrom({
      ouroAccounts: [accountRow("first"), accountRow("second")],
      kadenaSeeds: [seedRow("first"), seedRow("second")],
    });
    expect(state.activeOuroAccountId).toBe("first");
    expect(state.activeStoaChainWalletId).toBe("first");
  });

  it("falls through a DANGLING settled id rather than opening on nothing", async () => {
    // A half-restored codex: the row names ids no longer in either list.
    // Opening with `null` would leave every consuming surface with no
    // selection at all, which is worse than the positional answer.
    const state = await initFrom({
      ouroAccounts: [accountRow("kickstart", { isPrime: true })],
      kadenaSeeds: [seedRow("kickstart", { isPrime: true })],
      codexMasterSeed: {
        ouroAccountId: "deleted-account",
        chainwebSeedId: "deleted-seed",
        establishedAt: "2026-10-28T10:00:00.000Z",
      },
    });
    expect(state.activeOuroAccountId).toBe("kickstart");
    expect(state.activeStoaChainWalletId).toBe("kickstart");
  });

  it("opens on nothing at all for an empty codex", async () => {
    const state = await initFrom({});
    expect(state.activeOuroAccountId).toBeNull();
    expect(state.activeStoaChainWalletId).toBeNull();
  });
});
