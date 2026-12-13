/**
 * `actions.resetCodex()` — the supported "start fresh" path (Gap 3 of the
 * 2026-12-13 incident).
 *
 * `LocalStorageCodexAdapter.clearAll()` removes all 19 codex keys and, before
 * this action existed, was called from TESTS ONLY — in any repo. A consumer
 * that wanted to create a genuinely new codex on a device that already held
 * one had no supported way to say so, which is how a hand-built "new" codex
 * came up holding the previous codex's keys.
 *
 * What these cases would catch: a `resetCodex` that empties memory but leaves
 * the adapter loaded (so the next `init()` resurrects everything), or one
 * that empties the adapter but leaves a slice live in memory (so the next
 * whole-snapshot write puts it straight back — exactly how
 * `buildForeignKeySnapshot` carried the stale slices onto disk in the first
 * place).
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter, CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import { DEFAULT_UI_SETTINGS } from "@ancientpantheon/codex-ouronet/types";

/** A codex with something in EVERY slice `resetCodex` claims to empty. */
function fullCodex(): CodexSnapshot {
  return {
    kadenaSeeds: [
      {
        id: "s1", name: "Seed", seedType: "koala", version: "2", index: 0,
        secret: "enc-mnemonic", main: "k:" + "0".repeat(64), createdAt: "t",
        accounts: [], isPrime: true,
      },
    ],
    ouroAccounts: [
      {
        id: "o1", name: "Ouro", version: "2", isSmart: false, address: "Ѻ.o1",
        guard: null, stoaChainLedger: null, publicKey: "pk-o1", secret: "enc-secret",
        backup: "", isPrime: true, parentSeedId: "s1",
      },
    ],
    pureKeypairs: [
      {
        id: "bunny", label: "BunnyRabit", publicKey: "b".repeat(64),
        encryptedPrivateKey: "legacy-bunny-ciphertext", createdAt: "t",
      },
    ],
    addressBook: [{ id: "ab1", name: "Old", address: "Ѻ.old", type: "ouronet", createdAt: "t", updatedAt: "t" }],
    watchList: [{ id: "wl1", label: "W", address: "k:" + "c".repeat(64), type: "stoa", createdAt: "t" }],
    uiSettings: {
      ...DEFAULT_UI_SETTINGS,
      passwordCacheMinutes: 42,
      observationalCodexId: { enabled: true },
    },
    consumerSettings: {
      OuronetUI: {
        consumerName: "OuronetUI", consumerVersion: "1.0.0", schemaVersion: 1,
        settings: { x: 1 }, lastUpdatedAt: "t",
      },
    },
    codexIdentity: {
      formatted: "x", standardPublicKey: "x", smartPublicKey: "x",
      encryptedSeedWords: "x", encryptedStandardBitstring: "x", encryptedSmartBitstring: "x",
      encryptedStandardBase10: "x", encryptedSmartBase10: "x",
      encryptedStandardBase49: "x", encryptedSmartBase49: "x",
      totalWordCount: 12, splitIndex: 6, createdAt: "t",
    },
    arweaveSeeds: [
      { id: "ar1", name: "Ar", secret: "enc-arweave", createdAt: "t", isPrime: false } as unknown as
        NonNullable<CodexSnapshot["arweaveSeeds"]>[number],
    ],
    foreignKeys: [
      {
        id: "fk1", chainId: "arweave", label: "K", address: "addr",
        encryptedKeyfile: "enc-keyfile", createdAt: "t",
      } as unknown as NonNullable<CodexSnapshot["foreignKeys"]>[number],
    ],
    masterKeyLocks: [{ seedId: "s1", position: 0, reason: "master-payment-key" }],
    codexMasterSeed: {
      ouroAccountId: "o1", chainwebSeedId: "s1", arweaveSeedId: undefined,
    } as unknown as CodexSnapshot["codexMasterSeed"],
    migrationProgress: { startedAt: "t", stage: "selection" } as unknown as
      CodexSnapshot["migrationProgress"],
    Codex_Shape_Version: "1.0.0",
    schemaVersion: 3,
    lastUpdatedAt: "2024-01-01T00:00:00.000Z",
    lastUpdatedDevice: "dev",
  } as CodexSnapshot;
}

let adapter: CodexAdapter;
let store: ReturnType<typeof createCodexStore>;

beforeEach(async () => {
  adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll(fullCodex());
  store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
  // The sidecar too — `clearAll` is the only thing that can reach it.
  await adapter.saveUiSettingsEncrypted(
    { ...DEFAULT_UI_SETTINGS, observationalCodexId: { enabled: true } },
    "pw",
  );
});

describe("actions.resetCodex", () => {
  it("empties every codex-content slice in memory", async () => {
    expect(store.getState().kadenaSeeds).toHaveLength(1);

    await store.getState().actions.resetCodex();

    const s = store.getState();
    expect(s.kadenaSeeds).toEqual([]);
    expect(s.ouroAccounts).toEqual([]);
    expect(s.pureKeypairs).toEqual([]);
    expect(s.addressBook).toEqual([]);
    expect(s.watchList).toEqual([]);
    expect(s.arweaveSeeds).toEqual([]);
    expect(s.foreignKeys).toEqual([]);
    expect(s.masterKeyLocks).toEqual([]);
    expect(s.consumerSettings).toEqual({});
    expect(s.uiSettings).toEqual(DEFAULT_UI_SETTINGS);
    expect(s.codexIdentity).toBeUndefined();
    expect(s.codexMasterSeed).toBeUndefined();
    expect(s.migrationProgress).toBeUndefined();
    expect(s.Codex_Shape_Version).toBeUndefined();
    expect(s.activeStoaChainWalletId).toBeNull();
    expect(s.activeOuroAccountId).toBeNull();
  });

  it("the adapter reports nothing on reload — the data is gone from storage, not just from memory", async () => {
    await store.getState().actions.resetCodex();

    const reloaded = createCodexStore();
    await reloaded.getState().actions.init(adapter, "dev");

    const s = reloaded.getState();
    expect(s.kadenaSeeds).toEqual([]);
    expect(s.ouroAccounts).toEqual([]);
    expect(s.pureKeypairs).toEqual([]);
    expect(s.addressBook).toEqual([]);
    expect(s.watchList).toEqual([]);
    expect(s.arweaveSeeds).toEqual([]);
    expect(s.foreignKeys).toEqual([]);
    expect(s.masterKeyLocks).toEqual([]);
    expect(s.consumerSettings).toEqual({});
    expect(s.uiSettings).toEqual(DEFAULT_UI_SETTINGS);
    expect(s.codexIdentity).toBeUndefined();
    expect(s.codexMasterSeed).toBeUndefined();
    expect(s.migrationProgress).toBeUndefined();
    expect(s.Codex_Shape_Version).toBeUndefined();
  });

  it("clears the encrypted uiSettings sidecar too (nothing else can reach it)", async () => {
    expect(await adapter.loadUiSettingsEncrypted("pw")).not.toBeNull();

    await store.getState().actions.resetCodex();

    expect(await adapter.loadUiSettingsEncrypted("pw")).toBeNull();
  });

  it("leaves the codex kickstartable — the v0.3 pre-flight no longer refuses", async () => {
    await store.getState().actions.resetCodex();

    // Before the reset this codex has a seed, an account AND an identity, so
    // every existence-marker branch of the pre-flight would fire. After it,
    // none do: this is the supported "clear, then create" sequence.
    const s = store.getState();
    expect(s.kadenaSeeds).toHaveLength(0);
    expect(s.ouroAccounts).toHaveLength(0);
    expect(s.codexIdentity).toBeUndefined();
    expect(s.pureKeypairs.some((k) => k.isCodexGuard)).toBe(false);
  });

  it("leaves the SESSION alone — a reset is a data wipe, not a logout", async () => {
    store.getState().actions.authenticate("pw", 60);

    await store.getState().actions.resetCodex();

    // Load-bearing: the consumer's `resetCodex() -> kickstartCodex()`
    // sequence needs the captured password to seal the new codex's secrets.
    // Consumers wanting the session gone call `lock()` as well.
    expect(store.getState().locked).toBe(false);
    expect(store.getState().actions.getPassword()).toBe("pw");
  });

  it("is a no-op-safe call on a store with no adapter wired", async () => {
    const bare = createCodexStore();
    await expect(bare.getState().actions.resetCodex()).resolves.toBeUndefined();
    expect(bare.getState().kadenaSeeds).toEqual([]);
  });
});
