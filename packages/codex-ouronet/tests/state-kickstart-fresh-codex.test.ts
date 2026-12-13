/**
 * "A created codex must contain nothing from before it."
 *
 * Production incident (2026-12-13): a user created a brand-new codex and it
 * came up holding TWO PURE KEYPAIRS from their previous codex (`BunnyRabit`,
 * `WetWeasel` — identical public keys verified across 28 historical exports),
 * with `uiSettings.observationalCodexId.enabled` still `true` so the "Preview
 * Observational CodexID" toggle was ticked on a codex that had never had it
 * switched on.
 *
 * The consumer app's own bug (it builds a codex by hand, never calls
 * `adapter.clearAll()`, never resets this store, and the stale slices then
 * ride OUR `buildForeignKeySnapshot` onto disk) is fixed on its side. These
 * specs pin the STRUCTURAL gap that made it possible at all: `kickstartCodex`
 * wrote only four slices (`kadenaSeeds`, `pureKeypairs`, `ouroAccounts`,
 * `codexIdentity`) and left TWELVE persisted slices untouched, so the next
 * `init()` re-loaded them verbatim from the PREVIOUS codex.
 *
 * What each case here would catch if it regressed: a codex created on a
 * device that already held another codex's residue silently inheriting that
 * residue — keys the new owner cannot account for, an address book of
 * someone else's counterparties, and UI toggles nobody set.
 *
 * `encryptStringV2` (PBKDF2-SHA512/600k) makes each kickstart slow — every
 * spec opts into a generous timeout.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter, CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import { DEFAULT_UI_SETTINGS } from "@ancientpantheon/codex-ouronet/types";
import type { IStoaChainSeed, IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import type { KickstartArgsV3 } from "@ancientpantheon/codex-ouronet/codex-identity";

const PW = "fresh-codex-test-password";
const T = { timeout: 120_000 };

const WORDS_12 =
  "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";

const V3_ARGS: KickstartArgsV3 = {
  codexIdSeed: { mode: "words", value: WORDS_12 },
  codexPrimeSeed: { source: "reuse-codexid-whole" },
  duoPrime: { mode: "auto-pure-keys" },
};

/**
 * The residue of the PREVIOUS codex, exactly as the incident presented it:
 * the two plain (UNFLAGGED — neither `isCodexGuard` nor `isDuoPurePrime`)
 * pure keypairs, plus one entry in every other slice kickstart never wrote.
 *
 * Deliberately carries NO `kadenaSeeds`, NO `ouroAccounts`, NO
 * `codexIdentity` and NO guard-flagged keypair: those four are what the
 * empty-codex pre-flight actually rejects on, so this is precisely the state
 * that COUNTED AS EMPTY and let a kickstart through.
 */
function previousCodexResidue(): CodexSnapshot {
  return {
    kadenaSeeds: [],
    ouroAccounts: [],
    pureKeypairs: [
      {
        id: "bunny", label: "BunnyRabit", publicKey: "b".repeat(64),
        encryptedPrivateKey: "legacy-bunny-ciphertext", createdAt: "2024-01-01T00:00:00.000Z",
      },
      {
        id: "weasel", label: "WetWeasel", publicKey: "w".repeat(64),
        encryptedPrivateKey: "legacy-weasel-ciphertext", createdAt: "2024-01-02T00:00:00.000Z",
      },
    ],
    addressBook: [
      { id: "ab1", name: "Old Counterparty", address: "Ѻ.old", type: "ouronet", createdAt: "t", updatedAt: "t" },
    ],
    watchList: [
      { id: "wl1", label: "Old Watch", address: "k:" + "c".repeat(64), type: "stoa", createdAt: "t" },
    ],
    uiSettings: {
      ...DEFAULT_UI_SETTINGS,
      passwordCacheMinutes: 42,
      // The user-visible symptom: a consumer-extra UI toggle from the
      // previous codex, still ticked on the new one.
      observationalCodexId: { enabled: true },
    },
    consumerSettings: {
      OuronetUI: {
        consumerName: "OuronetUI", consumerVersion: "1.0.0", schemaVersion: 1,
        settings: { previousCodex: true }, lastUpdatedAt: "t",
      },
    },
    arweaveSeeds: [
      {
        id: "ar1", name: "Old Arweave Seed", secret: "legacy-arweave-ciphertext",
        createdAt: "t", isPrime: false,
      } as unknown as NonNullable<CodexSnapshot["arweaveSeeds"]>[number],
    ],
    foreignKeys: [
      {
        id: "fk1", chainId: "arweave", label: "Old Arweave Key",
        address: "old-arweave-address", encryptedKeyfile: "legacy-keyfile-ciphertext",
        createdAt: "t",
      } as unknown as NonNullable<CodexSnapshot["foreignKeys"]>[number],
    ],
    masterKeyLocks: [{ seedId: "gone", position: 0, reason: "master-payment-key" }],
    codexMasterSeed: {
      ouroAccountId: "gone-ouro", chainwebSeedId: "gone-seed", arweaveSeedId: undefined,
    } as unknown as CodexSnapshot["codexMasterSeed"],
    migrationProgress: {
      startedAt: "t", stage: "selection",
    } as unknown as CodexSnapshot["migrationProgress"],
    // The PREVIOUS codex's shape stamp. Nothing in the new codex may inherit
    // it — a stamp is a claim about THIS data's shape.
    Codex_Shape_Version: "0.9.0-previous",
    schemaVersion: 0,
    lastUpdatedAt: "2024-01-01T00:00:00.000Z",
    lastUpdatedDevice: "dev",
  } as CodexSnapshot;
}

/** Every slice the residue above occupies, asserted blank. Used against both
 *  live state and a reloaded store so neither can pass alone. */
function expectNoResidue(s: {
  pureKeypairs: { label?: string }[];
  addressBook: unknown[];
  watchList: unknown[];
  uiSettings: Record<string, unknown>;
  consumerSettings: Record<string, unknown>;
  arweaveSeeds: unknown[];
  foreignKeys: unknown[];
  masterKeyLocks: unknown[];
  codexMasterSeed: unknown;
  migrationProgress: unknown;
}): void {
  const labels = s.pureKeypairs.map((k) => k.label);
  expect(labels).not.toContain("BunnyRabit");
  expect(labels).not.toContain("WetWeasel");
  expect(s.addressBook).toEqual([]);
  expect(s.watchList).toEqual([]);
  expect(s.consumerSettings).toEqual({});
  expect(s.arweaveSeeds).toEqual([]);
  expect(s.foreignKeys).toEqual([]);
  expect(s.masterKeyLocks).toEqual([]);
  expect(s.codexMasterSeed).toBeUndefined();
  expect(s.migrationProgress).toBeUndefined();
  expect(s.uiSettings.passwordCacheMinutes).toBe(DEFAULT_UI_SETTINGS.passwordCacheMinutes);
}

let adapter: CodexAdapter;
let store: ReturnType<typeof createCodexStore>;

beforeEach(async () => {
  adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll(previousCodexResidue());
  store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
});

/** A second store over the SAME adapter — the save/load round trip. */
async function reload(): Promise<ReturnType<typeof createCodexStore>> {
  const next = createCodexStore();
  await next.getState().actions.init(adapter, "dev");
  return next;
}

describe("kickstartCodex v0.3 — a created codex contains nothing from before it", () => {
  it("the residue IS loaded into state before kickstart (the case is real, not vacuous)", async () => {
    const s = store.getState();
    expect(s.pureKeypairs.map((k) => k.label)).toEqual(["BunnyRabit", "WetWeasel"]);
    expect(s.addressBook).toHaveLength(1);
    expect(s.uiSettings.observationalCodexId).toEqual({ enabled: true });
  });

  it("wipes every inherited slice in state", T, async () => {
    store.getState().actions.authenticate(PW, 60);
    await store.getState().actions.kickstartCodex(V3_ARGS);

    const s = store.getState();
    expectNoResidue(s);
    // The new codex's OWN entities are there: [CodexGuard, duo payment, duo guard].
    expect(s.pureKeypairs).toHaveLength(3);
    expect(s.pureKeypairs[0].isCodexGuard).toBe(true);
    expect(s.ouroAccounts).toHaveLength(1);
  });

  it("wipes every inherited slice on disk too (save/load round trip)", T, async () => {
    store.getState().actions.authenticate(PW, 60);
    await store.getState().actions.kickstartCodex(V3_ARGS);

    const reloaded = await reload();
    expectNoResidue(reloaded.getState());
    expect(reloaded.getState().pureKeypairs).toHaveLength(3);
  });

  it("uiSettings.observationalCodexId — the user-visible symptom — is gone, in state AND after a reload", T, async () => {
    store.getState().actions.authenticate(PW, 60);
    await store.getState().actions.kickstartCodex(V3_ARGS);

    // Absent (DEFAULT_UI_SETTINGS has no such key) or, if a consumer ever
    // makes it first-class, explicitly disabled. Never ticked.
    const assertOff = (ui: Record<string, unknown>): void => {
      const flag = ui.observationalCodexId as { enabled?: boolean } | undefined;
      expect(flag?.enabled ?? false).toBe(false);
    };
    assertOff(store.getState().uiSettings);
    assertOff((await reload()).getState().uiSettings);
  });

  it("stamps Codex_Shape_Version as the NEW codex's value and PERSISTS it (store.ts:1782 was in-memory only)", T, async () => {
    store.getState().actions.authenticate(PW, 60);
    await store.getState().actions.kickstartCodex(V3_ARGS);

    expect(store.getState().Codex_Shape_Version).toBe("1.0.0");
    // The bug: nothing wrote the stamp, so a reload re-read the PREVIOUS
    // codex's "0.9.0-previous" and silently regressed the in-memory fix.
    expect((await reload()).getState().Codex_Shape_Version).toBe("1.0.0");
  });
});

describe("_kickstartV2Legacy — a created codex contains nothing from before it", () => {
  const v2Seed: Omit<IStoaChainSeed, "isPrime"> = {
    id: "new-seed", name: "New Seed", seedType: "koala", version: "2", index: 0,
    secret: "new-enc-mnemonic", main: "k:" + "0".repeat(64),
    createdAt: "2026-12-13T00:00:00.000Z",
    accounts: [{ index: 0, publicKey: "a".repeat(64), derivationPath: "m/44'/626'/0'/0/0" }],
  };
  const v2Ouro: Omit<IOuroAccount, "isPrime" | "parentSeedId"> = {
    id: "new-ouro", name: "New Ouro", version: "2", isSmart: false, address: "Ѻ.new",
    guard: null, stoaChainLedger: null, publicKey: "pk-new", secret: "new-enc-secret",
    backup: "",
  };

  it("wipes every inherited slice, INCLUDING pureKeypairs, in state and after a reload", async () => {
    await store.getState().actions.kickstartCodex({ seed: v2Seed, primeOuroAccount: v2Ouro });

    const s = store.getState();
    expectNoResidue(s);
    // A v0.2 codex has no pure keypairs at all (F-004 pure-passthrough), so
    // the correct reset here is the EMPTY slice — the legacy path previously
    // never touched `pureKeypairs`, which is how both inherited keys arrived.
    expect(s.pureKeypairs).toEqual([]);
    expect(s.kadenaSeeds).toHaveLength(1);
    expect(s.ouroAccounts).toHaveLength(1);

    const reloaded = await reload();
    expectNoResidue(reloaded.getState());
    expect(reloaded.getState().pureKeypairs).toEqual([]);
  });

  it("does NOT inherit the previous codex's shape stamp", async () => {
    await store.getState().actions.kickstartCodex({ seed: v2Seed, primeOuroAccount: v2Ouro });

    // A v0.2 codex is LEGACY-shaped by construction (no identity, no
    // CodexGuard), so `undefined` — "unstamped, the structural migration
    // still has work to do here" — is the truthful value. Inheriting
    // "0.9.0-previous" would be a false claim about this codex's data, and
    // inheriting "1.0.0" would make the structural upgrade skip the very
    // codex that needs it.
    expect(store.getState().Codex_Shape_Version).toBeUndefined();
    expect((await reload()).getState().Codex_Shape_Version).toBeUndefined();
  });
});
