/**
 * `actions.importRestoredCodex()` — the first-ever caller of both
 * `buildSnapshotFromRestoredExport` (codex-core, T1 of this topic) and the
 * already-defined, previously-zero-callers `CodexImportError`
 * (`../src/errors/types.js` — NOT the same-named class `@ancientpantheon/
 * codex-ui` exports and this package's own `/errors` barrel re-exports for
 * the backup hook's unrelated throw site; that class only has "parse"/"shape"
 * stages and would make `instanceof` assertions below silently fail against
 * the real thrown error, so this file imports the real one directly).
 *
 * Covers (permaweb-restore-unlock-and-inject, T2):
 *   1. A successful import into an empty codex: the live slices mirror the
 *      fixture's (renamed) data, the three secret-ciphertext paths are
 *      REAL ciphertext under the NEW password (round-tripped via a real
 *      `smartDecrypt` call back to the exact original plaintext — proving
 *      genuine re-encryption, not a passthrough), and `schemaVersion` is
 *      stamped to `CURRENT_SCHEMA_VERSION` (never the restore transform's
 *      own device-local "0" sentinel, which codex-core has no authority to
 *      call "current").
 *   2. A non-empty codex refuses BEFORE any adapter write (`saveAll` spy
 *      never called) — restore is a from-nothing recovery path, never a
 *      merge, mirroring `recoverCodexFromMnemonic`'s refuse-on-conflict
 *      precedent (stricter: ANY existing entity, not just a conflicting id).
 *   3. Malformed JSON fails at the "parse" stage.
 *   4. A successful import leaves the codex UNLOCKED under the new password
 *      immediately — `getPassword()` resolves without a separate
 *      `authenticate()` call from the test.
 */

import { describe, it, expect, vi } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { CURRENT_SCHEMA_VERSION } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { CodexImportError } from "../src/errors/types.js";
import { smartDecrypt } from "@stoachain/stoa-core/crypto";

const NEW_PASSWORD = "new-password";

/** A real "1.3" export, plaintext throughout (this action's whole input
 *  contract — `restoreCodexFromBackupEnvelope` has already decrypted
 *  everything by the time this is called). `arweaveSeeds[0].secret` and
 *  `pureKeypairs[0].encryptedPrivateKey` are arbitrary plaintext strings,
 *  not ciphertext of any shape — the test proves re-encryption happens
 *  AFTER the action resolves, via a real `encryptStringV2`/`smartDecrypt`
 *  round trip, never by pre-encrypting the fixture. */
function plaintextExportFixture(): string {
  return JSON.stringify({
    version: "1.3",
    exportedAt: "2020-01-01T00:00:00.000Z",
    kadenaWallets: [
      {
        id: "seed-restored-1",
        seedType: "stoic",
        version: "1.0",
        index: 0,
        secret: "plaintext-kadena-seed-words",
        main: "deadbeef",
        createdAt: "2020-01-01T00:00:00.000Z",
        accounts: [],
        isPrime: true,
      },
    ],
    ouronetWallets: [
      {
        id: "ouro-restored-1",
        version: "1.0",
        isSmart: false,
        address: "ouro:AAA",
        guard: null,
        stoaChainLedger: "k:deadbeef",
        publicKey: "pub-restored-1",
        secret: "plaintext-ouro-secret",
        backup: "plaintext-ouro-backup",
        isPrime: true,
      },
    ],
    addressBook: [],
    uiSettings: { dockPosition: "left" },
    pureKeypairs: [
      {
        id: "pk-restored-1",
        publicKey: "pub-pk-restored-1",
        encryptedPrivateKey: "plaintext-pure-privkey-words",
        createdAt: "2020-01-01T00:00:00.000Z",
      },
    ],
    arweaveSeeds: [
      {
        id: "as-restored-1",
        secret: "plaintext-arweave-secret-words",
        createdAt: "2020-01-01T00:00:00.000Z",
      },
    ],
  });
}

async function emptyStore(): Promise<{
  s: ReturnType<typeof createCodexStore>;
  adapter: CodexAdapter;
}> {
  const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
  const s = createCodexStore();
  await s.getState().actions.init(adapter, "dev");
  return { s, adapter };
}

describe("actions.importRestoredCodex()", () => {
  it("(1) imports a plaintext '1.3' export into an empty codex, re-encrypting the secret fields under the NEW password and stamping CURRENT_SCHEMA_VERSION", async () => {
    const { s } = await emptyStore();

    await s.getState().actions.importRestoredCodex(plaintextExportFixture(), NEW_PASSWORD);

    expect(s.getState().kadenaSeeds).toHaveLength(1);
    expect(s.getState().kadenaSeeds[0].id).toBe("seed-restored-1");
    expect(s.getState().ouroAccounts).toHaveLength(1);
    expect(s.getState().ouroAccounts[0].id).toBe("ouro-restored-1");

    // Real re-encryption under the REAL new password — never a passthrough:
    // the live field is no longer the fixture's own plaintext string, and
    // decrypting it under the actual new password recovers the exact
    // original plaintext.
    const liveArweaveSecret = s.getState().arweaveSeeds[0].secret;
    expect(liveArweaveSecret).not.toBe("plaintext-arweave-secret-words");
    const decryptedArweaveSecret = await smartDecrypt(liveArweaveSecret, NEW_PASSWORD);
    expect(decryptedArweaveSecret).toBe("plaintext-arweave-secret-words");

    const livePureKey = s.getState().pureKeypairs[0].encryptedPrivateKey;
    expect(livePureKey).not.toBe("plaintext-pure-privkey-words");
    const decryptedPureKey = await smartDecrypt(livePureKey, NEW_PASSWORD);
    expect(decryptedPureKey).toBe("plaintext-pure-privkey-words");

    // The restored export is current-shape by construction — stamped as
    // such, never left at the restore transform's own device-local "0"
    // sentinel.
    expect(s.getState().schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(s.getState().schemaVersion).not.toBe(0);
  });

  it("(2) refuses a non-empty codex with CodexImportError('shape', ...) BEFORE touching the adapter", async () => {
    const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
    await adapter.saveAll({
      ...emptySnapshot("dev"),
      kadenaSeeds: [
        {
          id: "existing-seed",
          seedType: "stoic",
          version: "1.0",
          index: 0,
          secret: "whatever",
          main: "deadbeef",
          createdAt: "2020-01-01T00:00:00.000Z",
          accounts: [],
          isPrime: true,
        },
      ],
    });
    const s = createCodexStore();
    await s.getState().actions.init(adapter, "dev");
    const saveAll = vi.spyOn(adapter, "saveAll");

    let caught: unknown;
    try {
      await s.getState().actions.importRestoredCodex(plaintextExportFixture(), NEW_PASSWORD);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(CodexImportError);
    expect((caught as InstanceType<typeof CodexImportError>).stage).toBe("shape");
    expect(saveAll).not.toHaveBeenCalled();
  });

  it("(3) a malformed JSON string throws CodexImportError('parse', ...)", async () => {
    const { s } = await emptyStore();

    let caught: unknown;
    try {
      await s.getState().actions.importRestoredCodex("{ not valid json", NEW_PASSWORD);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(CodexImportError);
    expect((caught as InstanceType<typeof CodexImportError>).stage).toBe("parse");
  });

  it("(4) a successful import leaves the codex unlocked under the new password immediately — no separate authenticate() call", async () => {
    const { s } = await emptyStore();

    await s.getState().actions.importRestoredCodex(plaintextExportFixture(), NEW_PASSWORD);

    expect(s.getState().actions.getPassword()).toBe(NEW_PASSWORD);
  });

  it("(5) refuses a codex holding ONLY Arweave seeds/pure keypairs (kadenaSeeds and ouroAccounts both EMPTY) — review finding: the guard used to check only those two fields while the overwrite clobbers thirteen", async () => {
    const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
    await adapter.saveAll({
      ...emptySnapshot("dev"),
      // kadenaSeeds/ouroAccounts deliberately EMPTY — reachable in
      // production (addArweaveSeed/addPureKeypair have no precondition on
      // either), and exactly the case the old guard let through.
      arweaveSeeds: [
        { id: "existing-arweave-seed", secret: "whatever", createdAt: "2020-01-01T00:00:00.000Z" },
      ],
      pureKeypairs: [
        {
          id: "existing-pk",
          publicKey: "pub",
          encryptedPrivateKey: "whatever",
          createdAt: "2020-01-01T00:00:00.000Z",
        },
      ],
    });
    const s = createCodexStore();
    await s.getState().actions.init(adapter, "dev");
    const saveAll = vi.spyOn(adapter, "saveAll");

    let caught: unknown;
    try {
      await s.getState().actions.importRestoredCodex(plaintextExportFixture(), NEW_PASSWORD);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(CodexImportError);
    expect((caught as InstanceType<typeof CodexImportError>).stage).toBe("shape");
    expect(saveAll).not.toHaveBeenCalled();
    // The pre-existing data survived untouched — the whole point of the fix.
    expect(s.getState().arweaveSeeds).toHaveLength(1);
    expect(s.getState().arweaveSeeds[0].id).toBe("existing-arweave-seed");
  });

  it("(6) a second importRestoredCodex call started before the first resolves is refused immediately (TOCTOU race closed) — review finding", async () => {
    const { s } = await emptyStore();

    const first = s.getState().actions.importRestoredCodex(plaintextExportFixture(), NEW_PASSWORD);
    // Started synchronously, before `first`'s own in-flight flag is ever
    // cleared (it's set at the very top of the action, before any await) —
    // this is exactly the race window the fix closes.
    let secondCaught: unknown;
    try {
      await s.getState().actions.importRestoredCodex(plaintextExportFixture(), "a-different-password");
    } catch (e) {
      secondCaught = e;
    }

    expect(secondCaught).toBeInstanceOf(CodexImportError);
    expect((secondCaught as InstanceType<typeof CodexImportError>).stage).toBe("shape");
    expect(String((secondCaught as Error).message)).toContain("already in progress");

    // The FIRST call still completes successfully and unlocked under ITS
    // OWN password — the guard only blocks the second, overlapping call.
    await first;
    expect(s.getState().actions.getPassword()).toBe(NEW_PASSWORD);
  });
});
