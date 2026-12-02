/**
 * `buildSnapshotFromRestoredExport` — the exact reverse of
 * `buildBackupPayload`'s snapshot→export field mapping
 * (`packages/codex-ui/src/hooks/useCodexBackup.ts:104-127`). Nothing in this
 * codebase turns a parsed export back into a live-codex-shaped snapshot
 * today; this suite pins the reverse mapping field-for-field.
 *
 * Covers (permaweb-restore-unlock-and-inject, T1):
 *   1. A full "1.3" export round-trips: `kadenaWallets`→`kadenaSeeds`,
 *      `ouronetWallets`→`ouroAccounts`, `foreignKeys` BLOCK unwrapped back
 *      to its bare `keys` array.
 *   2. A minimal "1.3" export (every optional field OMITTED) defaults the
 *      four array-shaped optional fields to `[]` — never `undefined` — while
 *      the four genuinely-optional object/string fields stay `undefined`.
 *   3. `consumerSettings`/`codexIdentity` are always `{}`/`undefined` — a
 *      privacy decision (`codec.ts`'s own `codexIdentity` allow-list
 *      comment) no fixture can override.
 *   4. `lastUpdatedAt` is stamped fresh at call time, never carried over
 *      from the export's own `exportedAt`.
 *   5. A "1.2" export throws `CodexError` — the two-DEK backup envelope only
 *      ever wraps a "1.3" export, so a "1.2" input is a shape the restore
 *      path must never silently guess at.
 *
 * Pure unit tests — no WebCrypto, no fs, no network.
 */

import { describe, it, expect } from "vitest";
import {
  buildSnapshotFromRestoredExport,
  buildCodexExport,
  deserializeCodex,
  CodexError,
  type CodexExportV1_2,
  type CodexExportV1_3,
} from "../src";

type KS = { id: string; name: string };
type OA = { id: string; address: string };
type AB = { id: string; label: string };
type UI = { dockPosition: string };

function fullExportFixture(): CodexExportV1_3<KS, OA, AB, UI> {
  return {
    version: "1.3",
    exportedAt: "2020-01-01T00:00:00.000Z",
    kadenaWallets: [{ id: "seed-a", name: "Main seed" }],
    ouronetWallets: [{ id: "acct-1", address: "ouro:AB" }],
    addressBook: [{ id: "ab-1", label: "Friend" }],
    uiSettings: { dockPosition: "left" },
    foreignKeys: {
      schemaVersion: 2,
      keys: [
        {
          id: "fk-1",
          chainId: "arweave:mainnet",
          encryptedKeyfile: "enc:keyfile-1",
        },
      ],
    },
    pureKeypairs: [
      {
        id: "pk-1",
        publicKey: "pub-1",
        encryptedPrivateKey: "enc:priv-1",
        createdAt: "2020-01-01T00:00:00.000Z",
      },
    ],
    arweaveSeeds: [
      {
        id: "as-1",
        secret: "enc:arweave-secret-1",
        createdAt: "2020-01-01T00:00:00.000Z",
      },
    ],
    watchList: [
      {
        id: "wl-1",
        label: "Watched",
        address: "arweave:XYZ",
        type: "arweave",
        createdAt: "2020-01-01T00:00:00.000Z",
      },
    ],
    Codex_Shape_Version: "1.0.0",
    masterKeyLocks: [{ seedId: "seed-a", position: 0, reason: "master-payment-key" }],
    codexMasterSeed: {
      stoaChainSeedId: "seed-a",
      ouroAccountId: "acct-1",
      arweaveSeedId: "as-1",
    } as unknown as CodexExportV1_3<KS, OA, AB, UI>["codexMasterSeed"],
    migrationProgress: {
      stage: "sealed",
    } as unknown as CodexExportV1_3<KS, OA, AB, UI>["migrationProgress"],
  };
}

function minimalExportFixture(): CodexExportV1_3<KS, OA, AB, UI> {
  return {
    version: "1.3",
    exportedAt: "2020-01-01T00:00:00.000Z",
    kadenaWallets: [],
    ouronetWallets: [],
    addressBook: [],
    uiSettings: { dockPosition: "left" },
    // pureKeypairs, arweaveSeeds, watchList, foreignKeys, masterKeyLocks,
    // codexMasterSeed, migrationProgress, Codex_Shape_Version: all absent.
  };
}

describe("buildSnapshotFromRestoredExport", () => {
  it("(1) round-trips kadenaSeeds/ouroAccounts from kadenaWallets/ouronetWallets, and unwraps foreignKeys to its bare keys array", () => {
    const fixture = fullExportFixture();
    const result = buildSnapshotFromRestoredExport(fixture, { lastUpdatedDevice: "dev" });

    expect(result.kadenaSeeds).toBe(fixture.kadenaWallets);
    expect(result.ouroAccounts).toBe(fixture.ouronetWallets);
    expect(result.kadenaSeeds).toEqual(fixture.kadenaWallets);
    expect(result.ouroAccounts).toEqual(fixture.ouronetWallets);

    // foreignKeys is the BARE keys array, not the { schemaVersion, keys } block.
    expect(result.foreignKeys).toEqual(fixture.foreignKeys!.keys);
    expect(result.foreignKeys).not.toHaveProperty("schemaVersion");
  });

  it("(2) a minimal export with every optional field omitted defaults the four array fields to [] (never undefined), and leaves the other four genuinely undefined", () => {
    const fixture = minimalExportFixture();
    const result = buildSnapshotFromRestoredExport(fixture, { lastUpdatedDevice: "main" });

    expect(result.pureKeypairs).toEqual([]);
    expect(result.arweaveSeeds).toEqual([]);
    expect(result.watchList).toEqual([]);
    expect(result.foreignKeys).toEqual([]);

    expect(result.masterKeyLocks).toBeUndefined();
    expect(result.codexMasterSeed).toBeUndefined();
    expect(result.migrationProgress).toBeUndefined();
    expect(result.Codex_Shape_Version).toBeUndefined();
  });

  it("(3) consumerSettings is always {} and codexIdentity is always undefined, regardless of fixture content", () => {
    const full = buildSnapshotFromRestoredExport(fullExportFixture(), { lastUpdatedDevice: "dev" });
    const minimal = buildSnapshotFromRestoredExport(minimalExportFixture(), { lastUpdatedDevice: "dev" });

    expect(full.consumerSettings).toEqual({});
    expect(full.codexIdentity).toBeUndefined();
    expect(minimal.consumerSettings).toEqual({});
    expect(minimal.codexIdentity).toBeUndefined();
  });

  it("(4) lastUpdatedAt is a fresh timestamp stamped at call time, never the export's own stale exportedAt", () => {
    // fixture.exportedAt is deliberately stale (2020) — a passthrough bug
    // would be caught by the closeness assertion below, not just inequality.
    const fixture = fullExportFixture();
    const before = Date.now();
    const result = buildSnapshotFromRestoredExport(fixture, { lastUpdatedDevice: "dev" });
    const after = Date.now();

    expect(result.lastUpdatedAt).not.toBe(fixture.exportedAt);
    const stamped = new Date(result.lastUpdatedAt!).getTime();
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(after);
  });

  it("(5) a version: \"1.2\" export throws CodexError rather than guessing at fields that shape never had", () => {
    const legacy: CodexExportV1_2<KS, OA, AB, UI> = {
      version: "1.2",
      exportedAt: "2020-01-01T00:00:00.000Z",
      kadenaWallets: [],
      ouronetWallets: [],
      addressBook: [],
      uiSettings: { dockPosition: "left" },
    };

    expect(() => buildSnapshotFromRestoredExport(legacy, { lastUpdatedDevice: "dev" })).toThrow(
      CodexError,
    );
  });

  it("(6) is a genuine inverse of the REAL forward writer (buildCodexExport/serializeCodex), not just self-consistent against a hand-rolled fixture — review finding: every prior test fed this function independently-authored literals on both sides, the exact drift risk that has already silently bitten this codebase twice (the documented Prime-Arweave-Seed-vanishes and watch-list incidents)", () => {
    // Not given an explicit PlaintextCodex<...> annotation — TS infers every
    // generic param from this literal, and buildCodexExport(live) below is
    // called with that same inference, so there is no risk of this
    // fixture's shape silently drifting from what buildCodexExport actually
    // accepts.
    const live = {
      kadenaWallets: [{ id: "seed-live", name: "Live seed" }],
      ouronetWallets: [{ id: "acct-live", address: "ouro:LIVE" }],
      addressBook: [{ id: "ab-live", label: "Live friend" }],
      uiSettings: { dockPosition: "right" },
      pureKeypairs: [
        {
          id: "pk-live",
          publicKey: "pub-live",
          encryptedPrivateKey: "ENC::priv-live",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      arweaveSeeds: [
        { id: "as-live", secret: "ENC::arweave-live", createdAt: "2026-01-01T00:00:00.000Z" },
      ],
      foreignKeys: [{ id: "fk-live", chainId: "arweave:mainnet", encryptedKeyfile: "ENC::keyfile-live" }],
      watchList: [
        {
          id: "wl-live",
          label: "Live watch",
          address: "arweave:LIVE",
          type: "arweave",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      schemaVersion: 3,
      lastUpdatedAt: "2026-01-01T00:00:00.000Z",
      lastUpdatedDevice: "main" as const,
    };

    // The REAL forward path: build the export, serialize it, parse it back
    // — exactly what the backup/upload flow actually does, not a
    // re-implementation.
    const exportJson = JSON.stringify(buildCodexExport(live));
    const reparsed = deserializeCodex<KS, OA, AB, UI>(exportJson);
    expect(reparsed.version).toBe("1.3");

    // Now the function under test, on REAL writer output.
    const result = buildSnapshotFromRestoredExport(reparsed, { lastUpdatedDevice: "main" });

    expect(result.kadenaSeeds).toEqual(live.kadenaWallets);
    expect(result.ouroAccounts).toEqual(live.ouronetWallets);
    expect(result.addressBook).toEqual(live.addressBook);
    expect(result.uiSettings).toEqual(live.uiSettings);
    expect(result.pureKeypairs).toEqual(live.pureKeypairs);
    expect(result.arweaveSeeds).toEqual(live.arweaveSeeds);
    // foreignKeys round-trips through the writer's block-wrap and this
    // function's own block-unwrap back to the original bare array.
    expect(result.foreignKeys).toEqual(live.foreignKeys);
    expect(result.watchList).toEqual(live.watchList);
  });
});
