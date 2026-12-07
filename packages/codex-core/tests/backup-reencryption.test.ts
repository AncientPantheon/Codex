/**
 * `reencryptBackupSecretFields` — the SANCTIONED backup-upload field
 * re-encryption seam (`codex-backup-envelope-encryption` T2).
 *
 * This is the function that lets a codex-backup upload swap every individual
 * secret-ciphertext field (today encrypted under the user's local password)
 * for the SAME plaintext re-encrypted under a per-upload DEK — WITHOUT
 * hand-parsing the export JSON (IMPORT_EXPORT_CONTRACT.md §1). It reuses the
 * real `deserializeCodex`/`serializeCodex` fixture-building convention from
 * `codec-arweaveseeds-allowlist.test.ts`/`codec-1-3-matrix.test.ts` — a real,
 * multi-keyring `PlaintextCodex` built via `buildCodexExport`'s own writer,
 * never a hand-typed JSON literal that could silently drift from the real
 * wire shape.
 *
 * Why each case matters:
 *   (1) proves the function actually reaches and transforms all THREE
 *       documented secret-field types (IMPORT_EXPORT_CONTRACT.md §2) — a
 *       regression here means a real backup upload leaves a field under the
 *       OLD key, defeating the whole envelope-encryption scheme silently.
 *   (2) proves the transform is surgical — touching anything else (an id, a
 *       label, a timestamp, the envelope `version`) would corrupt a user's
 *       restore or silently rename/misplace an entry.
 *   (3) proves the output is still a valid, restorable backup — producing
 *       ciphertext nobody can ever read back in is a funds-loss regression,
 *       not a cosmetic one.
 *   (4) proves the callbacks run exactly once per field — calling twice
 *       double-encrypts (unrestorable); calling zero times for a present
 *       field silently leaves the OLD key in place.
 *   (5) proves an omitted keyring (a real, valid state per
 *       IMPORT_EXPORT_CONTRACT.md §2's "Omitted when" column) doesn't throw
 *       or get treated as if it had phantom entries.
 *   (6) proves the contract end-to-end with REAL AES-GCM crypto (not label
 *       stubs) — decrypting the function's own output with the NEW key must
 *       recover exactly the plaintext that was encrypted under the OLD key,
 *       the actual real-world shape of the backup-upload re-encryption step.
 *
 * Pure unit tests — no fs, no network. Case (6) uses real WebCrypto
 * (Node's global `crypto.subtle`), everything else uses deterministic stub
 * callbacks so the call-count/field-identity assertions stay exact.
 */

import { describe, it, expect, vi } from "vitest";
import {
  serializeCodex,
  deserializeCodex,
  type ForeignKeyEntry,
  type PureKeypairEntry,
  type PlaintextCodex,
} from "../src";
import { reencryptBackupSecretFields } from "../src/codex/backupReencryption.js";

// ─── Fixtures ──────────────────────────────────────────────────────────────

const arweaveSeedA = {
  id: "seed-a",
  name: "Prime Arweave Seed",
  secret: "ENC::arweave-seed-ciphertext-A",
  createdAt: "2025-01-01T00:00:00.000Z",
  isPrime: true,
};
const arweaveSeedB = {
  id: "seed-b",
  secret: "ENC::arweave-seed-ciphertext-B",
  createdAt: "2025-01-02T00:00:00.000Z",
};

const foreignKeyA: ForeignKeyEntry = {
  id: "fk-a",
  label: "AR key A",
  chainId: "arweave:mainnet",
  encryptedKeyfile: "ENC::keyfile-ciphertext-A",
};
const foreignKeyB: ForeignKeyEntry = {
  id: "fk-b",
  chainId: "arweave:mainnet",
  encryptedKeyfile: "ENC::keyfile-ciphertext-B",
  seedId: "seed-a",
  index: 0,
};

const pureKeypairA: PureKeypairEntry = {
  id: "pk-a",
  label: "Pact key A",
  publicKey: "a".repeat(64),
  encryptedPrivateKey: "ENC::pure-ciphertext-A",
  createdAt: "2025-01-03T00:00:00.000Z",
};
const pureKeypairB: PureKeypairEntry = {
  id: "pk-b",
  publicKey: "b".repeat(64),
  encryptedPrivateKey: "ENC::pure-ciphertext-B",
  createdAt: "2025-01-04T00:00:00.000Z",
};

function fullMultiKeyringCodex(overrides: Partial<PlaintextCodex> = {}): PlaintextCodex {
  return {
    kadenaWallets: [
      { id: "kw-1", name: "Koala seed", secret: "ENC::kadena-seed", seedType: "koala" },
    ],
    ouronetWallets: [
      { id: "oa-1", address: "ouro:ABC", secret: "ENC::ouro-acct" },
    ],
    addressBook: [{ id: "ab-1", label: "Friend", address: "ouro:FRIEND" }],
    pureKeypairs: [pureKeypairA, pureKeypairB],
    uiSettings: { dockPosition: "left", zbomExecutePosition: "top" },
    schemaVersion: 1,
    lastUpdatedAt: "2026-04-22T00:00:00Z",
    lastUpdatedDevice: "main",
    arweaveSeeds: [arweaveSeedA, arweaveSeedB],
    foreignKeys: [foreignKeyA, foreignKeyB],
    ...overrides,
  };
}

// Deterministic, order-visible stub transform: lets every assertion below
// check EXACTLY which ciphertext went in and what came out, without needing
// real crypto for the call-count / field-identity cases.
function makeStubOpts() {
  const decryptField = vi.fn(async (ciphertext: string) => `PLAIN(${ciphertext})`);
  const encryptField = vi.fn(async (plaintext: string) => `REENC(${plaintext})`);
  return { decryptField, encryptField };
}

function expectedTransform(originalCiphertext: string): string {
  return `REENC(PLAIN(${originalCiphertext}))`;
}

// ─── (1) ALL THREE SECRET-FIELD TYPES TRANSFORMED ──────────────────────────

describe("(1) reencryptBackupSecretFields — transforms all three documented secret-field types", () => {
  it("transforms arweaveSeeds[].secret, foreignKeys.keys[].encryptedKeyfile, and pureKeypairs[].encryptedPrivateKey", async () => {
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const { decryptField, encryptField } = makeStubOpts();

    const outputJson = await reencryptBackupSecretFields(exportJson, { decryptField, encryptField });
    const output = JSON.parse(outputJson) as {
      arweaveSeeds: Array<{ id: string; secret: string }>;
      foreignKeys: { keys: Array<{ id: string; encryptedKeyfile: string }> };
      pureKeypairs: Array<{ id: string; encryptedPrivateKey: string }>;
    };

    expect(output.arweaveSeeds[0].secret).toBe(expectedTransform(arweaveSeedA.secret));
    expect(output.arweaveSeeds[1].secret).toBe(expectedTransform(arweaveSeedB.secret));
    expect(output.foreignKeys.keys[0].encryptedKeyfile).toBe(expectedTransform(foreignKeyA.encryptedKeyfile));
    expect(output.foreignKeys.keys[1].encryptedKeyfile).toBe(expectedTransform(foreignKeyB.encryptedKeyfile));
    expect(output.pureKeypairs[0].encryptedPrivateKey).toBe(expectedTransform(pureKeypairA.encryptedPrivateKey));
    expect(output.pureKeypairs[1].encryptedPrivateKey).toBe(expectedTransform(pureKeypairB.encryptedPrivateKey));

    // Genuinely different from the input ciphertext — not a no-op passthrough.
    expect(output.arweaveSeeds[0].secret).not.toBe(arweaveSeedA.secret);
    expect(output.foreignKeys.keys[0].encryptedKeyfile).not.toBe(foreignKeyA.encryptedKeyfile);
    expect(output.pureKeypairs[0].encryptedPrivateKey).not.toBe(pureKeypairA.encryptedPrivateKey);
  });
});

// ─── (2) EVERY OTHER FIELD UNCHANGED ───────────────────────────────────────

describe("(2) reencryptBackupSecretFields — every non-secret field is byte-for-byte unchanged", () => {
  it("leaves ids, labels, addresses, timestamps, version, and non-secret structure untouched", async () => {
    const codex = fullMultiKeyringCodex();
    const exportJson = serializeCodex(codex);
    const inputParsed = JSON.parse(exportJson) as Record<string, unknown>;
    const { decryptField, encryptField } = makeStubOpts();

    const outputJson = await reencryptBackupSecretFields(exportJson, { decryptField, encryptField });
    const outputParsed = JSON.parse(outputJson) as Record<string, unknown>;

    expect(outputParsed.version).toBe(inputParsed.version);
    expect(outputParsed.exportedAt).toBe(inputParsed.exportedAt);
    // `kadenaWallets[].secret` / `ouronetWallets[].secret` are now
    // DELIBERATELY re-encrypted too (2026-12-06 full-coverage fix), so these
    // arrays are no longer byte-equal. What must still hold is that only the
    // SECRET leaves moved — every non-secret field on the same entries is
    // untouched, which is what this case is actually about.
    const stripSecrets = (entries: unknown): unknown =>
      (entries as Array<Record<string, unknown>>).map(
        ({ secret: _s, backup: _b, wordsSecret: _w, ...rest }) => rest,
      );
    expect(stripSecrets(outputParsed.kadenaWallets)).toEqual(stripSecrets(inputParsed.kadenaWallets));
    expect(stripSecrets(outputParsed.ouronetWallets)).toEqual(stripSecrets(inputParsed.ouronetWallets));
    expect(outputParsed.addressBook).toEqual(inputParsed.addressBook);
    expect(outputParsed.uiSettings).toEqual(inputParsed.uiSettings);

    const inArweave = (inputParsed.arweaveSeeds as Array<Record<string, unknown>>);
    const outArweave = (outputParsed.arweaveSeeds as Array<Record<string, unknown>>);
    outArweave.forEach((entry, i) => {
      expect(entry.id).toBe(inArweave[i].id);
      expect(entry.createdAt).toBe(inArweave[i].createdAt);
      expect(entry.name).toBe(inArweave[i].name);
      expect(entry.isPrime).toBe(inArweave[i].isPrime);
    });

    const inForeign = (inputParsed.foreignKeys as { schemaVersion: number; keys: Array<Record<string, unknown>> });
    const outForeign = (outputParsed.foreignKeys as { schemaVersion: number; keys: Array<Record<string, unknown>> });
    expect(outForeign.schemaVersion).toBe(inForeign.schemaVersion);
    outForeign.keys.forEach((entry, i) => {
      expect(entry.id).toBe(inForeign.keys[i].id);
      expect(entry.chainId).toBe(inForeign.keys[i].chainId);
      expect(entry.label).toBe(inForeign.keys[i].label);
      expect(entry.seedId).toBe(inForeign.keys[i].seedId);
      expect(entry.index).toBe(inForeign.keys[i].index);
    });

    const inPure = (inputParsed.pureKeypairs as Array<Record<string, unknown>>);
    const outPure = (outputParsed.pureKeypairs as Array<Record<string, unknown>>);
    outPure.forEach((entry, i) => {
      expect(entry.id).toBe(inPure[i].id);
      expect(entry.label).toBe(inPure[i].label);
      expect(entry.publicKey).toBe(inPure[i].publicKey);
      expect(entry.createdAt).toBe(inPure[i].createdAt);
    });
  });
});

// ─── (3) OUTPUT RE-PARSES CLEAN ─────────────────────────────────────────────

describe("(3) reencryptBackupSecretFields — the output re-parses through deserializeCodex with no shape errors", () => {
  it("deserializeCodex accepts the transformed output and preserves array lengths", async () => {
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const { decryptField, encryptField } = makeStubOpts();

    const outputJson = await reencryptBackupSecretFields(exportJson, { decryptField, encryptField });

    let parsed: ReturnType<typeof deserializeCodex> | undefined;
    expect(() => {
      parsed = deserializeCodex(outputJson);
    }).not.toThrow();
    expect(parsed?.version).toBe("1.3");
    const asRecord = parsed as unknown as {
      arweaveSeeds: unknown[];
      foreignKeys: { keys: unknown[] };
      pureKeypairs: unknown[];
    };
    expect(asRecord.arweaveSeeds).toHaveLength(2);
    expect(asRecord.foreignKeys.keys).toHaveLength(2);
    expect(asRecord.pureKeypairs).toHaveLength(2);
  });
});

// ─── (4) CALLBACKS CALLED EXACTLY ONCE PER PRESENT FIELD ───────────────────

describe("(4) reencryptBackupSecretFields — decryptField/encryptField run exactly once per secret field present", () => {
  it("calls each callback exactly 8 times — 2 arweaveSeeds + 2 foreignKeys + 2 pureKeypairs + the 2 wallet secrets", async () => {
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const { decryptField, encryptField } = makeStubOpts();

    await reencryptBackupSecretFields(exportJson, { decryptField, encryptField });

    // 8, not 6: `kadenaWallets[].secret` and `ouronetWallets[].secret` are
    // covered as of the 2026-12-06 full-coverage fix. Before it, 99 of a real
    // codex's 105 encrypted fields rode into the backup still sealed under
    // the uploading codex's password.
    expect(decryptField).toHaveBeenCalledTimes(8);
    expect(encryptField).toHaveBeenCalledTimes(8);

    const decryptedArgs = decryptField.mock.calls.map((c) => c[0]);
    expect(decryptedArgs).toContain(arweaveSeedA.secret);
    expect(decryptedArgs).toContain(arweaveSeedB.secret);
    expect(decryptedArgs).toContain(foreignKeyA.encryptedKeyfile);
    expect(decryptedArgs).toContain(foreignKeyB.encryptedKeyfile);
    expect(decryptedArgs).toContain(pureKeypairA.encryptedPrivateKey);
    expect(decryptedArgs).toContain(pureKeypairB.encryptedPrivateKey);

    // encryptField always receives decryptField's OWN output, never the raw
    // ciphertext directly — proves the pipeline is decrypt-THEN-encrypt, not
    // encrypt-the-ciphertext-again.
    const encryptedArgs = encryptField.mock.calls.map((c) => c[0]);
    encryptedArgs.forEach((arg) => expect(arg.startsWith("PLAIN(")).toBe(true));
  });
});

// ─── (5) OMITTED KEYRING — ZERO ENTRIES HANDLED WITHOUT ERROR ──────────────

describe("(5) reencryptBackupSecretFields — an omitted keyring is handled without error or phantom calls", () => {
  it("does not call the callbacks for pureKeypairs when the codex carries none (IMPORT_EXPORT_CONTRACT.md §2 omission)", async () => {
    const codex = fullMultiKeyringCodex({ pureKeypairs: [] });
    const exportJson = serializeCodex(codex);
    const inputParsed = JSON.parse(exportJson) as Record<string, unknown>;
    expect(inputParsed).not.toHaveProperty("pureKeypairs");

    const { decryptField, encryptField } = makeStubOpts();
    const outputJson = await reencryptBackupSecretFields(exportJson, { decryptField, encryptField });
    const outputParsed = JSON.parse(outputJson) as Record<string, unknown>;

    expect(outputParsed).not.toHaveProperty("pureKeypairs");
    // 2 arweaveSeeds + 2 foreignKeys + the 2 wallet secrets the fixture
    // always carries. `pureKeypairs` contributes nothing — that is the point.
    expect(decryptField).toHaveBeenCalledTimes(6);
    expect(encryptField).toHaveBeenCalledTimes(6);
  });

  it("handles a codex with NONE of the three keyrings at all without throwing", async () => {
    // Wallets emptied too: with full coverage they are secret-bearing
    // slices like any other, so leaving them populated would no longer test
    // "a codex with nothing to transform".
    const codex = fullMultiKeyringCodex({
      pureKeypairs: [],
      arweaveSeeds: undefined,
      foreignKeys: undefined,
      kadenaWallets: [],
      ouronetWallets: [],
    });
    const exportJson = serializeCodex(codex);
    const { decryptField, encryptField } = makeStubOpts();

    let outputJson: string | undefined;
    await expect(
      (async () => {
        outputJson = await reencryptBackupSecretFields(exportJson, { decryptField, encryptField });
      })(),
    ).resolves.not.toThrow();

    expect(decryptField).not.toHaveBeenCalled();
    expect(encryptField).not.toHaveBeenCalled();
    expect(() => deserializeCodex(outputJson as string)).not.toThrow();
  });
});

// ─── (6) REAL AES-GCM ROUND-TRIP (not faked callbacks) ─────────────────────

// A minimal, self-contained AES-GCM helper — mirrors the real shape of
// "decrypt under the old key, re-encrypt under the new key" without
// depending on any other package's crypto module (keeps this test isolated
// to codex-core, which has no WebCrypto cipher helper of its own). Typed via
// `Awaited<ReturnType<...importKey>>` (always resolves to a single
// `CryptoKey`, never the `generateKey`-only `CryptoKeyPair` union) rather
// than the bare `CryptoKey` name — this package's `tsconfig` lib is
// `ES2023` (no `dom`), so the global `CryptoKey` type identifier is not in
// scope even though `globalThis.crypto` itself is (Node's own ambient
// WebCrypto typings).
type AesGcmKey = Awaited<ReturnType<typeof globalThis.crypto.subtle.importKey>>;

async function aesGcmEncrypt(key: AesGcmKey, plaintext: string): Promise<string> {
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  const packed = new Uint8Array(iv.length + ciphertext.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(ciphertext), iv.length);
  return Buffer.from(packed).toString("base64");
}

async function aesGcmDecrypt(key: AesGcmKey, packedBase64: string): Promise<string> {
  const packed = new Uint8Array(Buffer.from(packedBase64, "base64"));
  const iv = packed.slice(0, 12);
  const ciphertext = packed.slice(12);
  const plaintext = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

describe("(6) reencryptBackupSecretFields — REAL AES-GCM round-trip, not faked callbacks", () => {
  it("decrypting the function's output under the NEW key recovers exactly the original plaintext", async () => {
    const oldKey = (await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
      "encrypt",
      "decrypt",
    ])) as AesGcmKey;
    const newKey = (await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
      "encrypt",
      "decrypt",
    ])) as AesGcmKey;

    const originalSecretPlaintext = "1600-bit-arweave-seed-bitstring-material";
    const originalKeyfilePlaintext = "{\"kty\":\"RSA\",\"n\":\"...\"}";
    const originalPrivateKeyPlaintext = "pact-ed25519-private-key-hex";

    const realArweaveSeed = {
      id: "real-seed",
      secret: await aesGcmEncrypt(oldKey, originalSecretPlaintext),
      createdAt: "2025-02-01T00:00:00.000Z",
    };
    const realForeignKey: ForeignKeyEntry = {
      id: "real-fk",
      chainId: "arweave:mainnet",
      encryptedKeyfile: await aesGcmEncrypt(oldKey, originalKeyfilePlaintext),
    };
    const realPureKeypair: PureKeypairEntry = {
      id: "real-pk",
      publicKey: "c".repeat(64),
      encryptedPrivateKey: await aesGcmEncrypt(oldKey, originalPrivateKeyPlaintext),
      createdAt: "2025-02-02T00:00:00.000Z",
    };

    // The wallet slices are covered too as of the 2026-12-06 full-coverage
    // fix, so they must carry REAL ciphertext here — the default fixture's
    // `"ENC::…"` placeholders would (correctly) fail the decrypt now. Sealing
    // them for real also makes this case prove the NEW coverage round-trips,
    // not just the original three paths.
    const originalWalletPlaintext = "kadena-seed-bitstring-material";
    const originalAccountPlaintext = "ouronet-account-secret-material";
    const originalAccountBackupPlaintext = "ouronet-account-backup-material";

    const codex = fullMultiKeyringCodex({
      arweaveSeeds: [realArweaveSeed],
      foreignKeys: [realForeignKey],
      pureKeypairs: [realPureKeypair],
      kadenaWallets: [
        {
          id: "real-kw",
          name: "Koala seed",
          secret: await aesGcmEncrypt(oldKey, originalWalletPlaintext),
          seedType: "koala",
        },
      ],
      ouronetWallets: [
        {
          id: "real-oa",
          address: "ouro:ABC",
          secret: await aesGcmEncrypt(oldKey, originalAccountPlaintext),
          backup: await aesGcmEncrypt(oldKey, originalAccountBackupPlaintext),
        },
      ],
    } as Partial<PlaintextCodex>);
    const exportJson = serializeCodex(codex);

    const outputJson = await reencryptBackupSecretFields(exportJson, {
      decryptField: (ciphertext) => aesGcmDecrypt(oldKey, ciphertext),
      encryptField: (plaintext) => aesGcmEncrypt(newKey, plaintext),
    });

    const output = deserializeCodex(outputJson) as unknown as {
      arweaveSeeds: Array<{ secret: string }>;
      foreignKeys: { keys: Array<{ encryptedKeyfile: string }> };
      pureKeypairs: Array<{ encryptedPrivateKey: string }>;
    };

    // The OLD key can no longer decrypt the output (it is genuinely re-keyed) —
    // and the NEW key recovers exactly the original plaintext.
    await expect(aesGcmDecrypt(newKey, output.arweaveSeeds[0].secret)).resolves.toBe(originalSecretPlaintext);
    await expect(aesGcmDecrypt(newKey, output.foreignKeys.keys[0].encryptedKeyfile)).resolves.toBe(
      originalKeyfilePlaintext,
    );
    await expect(aesGcmDecrypt(newKey, output.pureKeypairs[0].encryptedPrivateKey)).resolves.toBe(
      originalPrivateKeyPlaintext,
    );
    await expect(aesGcmDecrypt(oldKey, output.arweaveSeeds[0].secret)).rejects.toThrow();

    // The newly-covered wallet slices round-trip under real crypto too — the
    // whole point of the full-coverage fix is that a restore under a new key
    // can read THESE, not just the original three paths.
    const walletOut = output as unknown as {
      kadenaWallets: Array<{ secret: string }>;
      ouronetWallets: Array<{ secret: string; backup: string }>;
    };
    await expect(aesGcmDecrypt(newKey, walletOut.kadenaWallets[0].secret)).resolves.toBe(
      originalWalletPlaintext,
    );
    await expect(aesGcmDecrypt(newKey, walletOut.ouronetWallets[0].secret)).resolves.toBe(
      originalAccountPlaintext,
    );
    await expect(aesGcmDecrypt(newKey, walletOut.ouronetWallets[0].backup)).resolves.toBe(
      originalAccountBackupPlaintext,
    );
    await expect(aesGcmDecrypt(oldKey, walletOut.ouronetWallets[0].secret)).rejects.toThrow();
  });
});

// ─── (7) A FAILING decryptField NAMES THE FIELD IT FAILED ON ───────────────

/**
 * Owner-reported bug: a real codex backup died with nothing but
 * `AES-GCM auth-tag failure` — the bare crypto-primitive message, with no
 * indication of WHICH of the (potentially dozens of) secret fields could not
 * be decrypted, and therefore no way to act on it.
 *
 * Confirmed root cause of that failure: one secret field in that codex is a
 * well-formed ciphertext sealed under a DIFFERENT password than the codex's
 * current one — the `skip-not-drop` straggler `rekeyCodex` deliberately
 * leaves behind (and records in its own `skipped[]`) when a password change
 * cannot decrypt a field. `store.ts`'s own `changeCodexPassword` comment
 * already predicts this exact downstream symptom.
 *
 * The defect THIS function owns is not the straggler — it is that the
 * failure arrives unattributable: `decryptField` receives only a bare
 * ciphertext string, and the three keyring walks run under `Promise.all`, so
 * even the code cannot say which entry rejected. This case pins the fix: the
 * walker, which is the one place that knows a field's identity, must attach
 * it to the error — while preserving the original error as `cause` so a
 * caller that wants the typed crypto error (e.g. `WrongPasswordError`) can
 * still reach it.
 */
/** Awaits a promise that MUST reject, returning its typed Error. Fails loudly
 *  if it resolves instead — so these cases can never silently pass by
 *  asserting against a resolved value. */
async function rejectionOf(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected the promise to reject, but it resolved");
}

describe("(7) reencryptBackupSecretFields — a failing decryptField names the field it failed on", () => {
  it("identifies the slice, entry id, and field name when an arweaveSeeds[].secret cannot be decrypted", async () => {
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const original = new Error("AES-GCM auth-tag failure");
    const decryptField = vi.fn(async (ciphertext: string) => {
      if (ciphertext === arweaveSeedB.secret) throw original;
      return `PLAIN(${ciphertext})`;
    });

    const thrown = await rejectionOf(
      reencryptBackupSecretFields(exportJson, {
        decryptField,
        encryptField: async (p) => `ENC2(${p})`,
      }),
    );

    // The identity a user (or a developer reading a bug report) actually
    // needs: which keyring, which entry, which field.
    expect(thrown.message).toContain("arweaveSeeds");
    expect(thrown.message).toContain(arweaveSeedB.id);
    expect(thrown.message).toContain("secret");
    // The original crypto message is still carried, not swallowed.
    expect(thrown.message).toContain("AES-GCM auth-tag failure");
    // ...and the original error object itself remains reachable, so a caller
    // can still do `instanceof WrongPasswordError` on the cause.
    expect((thrown as Error & { cause?: unknown }).cause).toBe(original);
  });

  it("names a failing foreignKeys.keys[].encryptedKeyfile the same way", async () => {
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const decryptField = vi.fn(async (ciphertext: string) => {
      if (ciphertext === foreignKeyA.encryptedKeyfile) {
        throw new Error("AES-GCM auth-tag failure");
      }
      return `PLAIN(${ciphertext})`;
    });

    const thrown = await rejectionOf(
      reencryptBackupSecretFields(exportJson, {
        decryptField,
        encryptField: async (p) => `ENC2(${p})`,
      }),
    );

    expect(thrown.message).toContain("foreignKeys");
    expect(thrown.message).toContain(foreignKeyA.id);
    expect(thrown.message).toContain("encryptedKeyfile");
  });

  it("names a failing pureKeypairs[].encryptedPrivateKey the same way", async () => {
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const decryptField = vi.fn(async (ciphertext: string) => {
      if (ciphertext === pureKeypairA.encryptedPrivateKey) {
        throw new Error("AES-GCM auth-tag failure");
      }
      return `PLAIN(${ciphertext})`;
    });

    const thrown = await rejectionOf(
      reencryptBackupSecretFields(exportJson, {
        decryptField,
        encryptField: async (p) => `ENC2(${p})`,
      }),
    );

    expect(thrown.message).toContain("pureKeypairs");
    expect(thrown.message).toContain(pureKeypairA.id);
    expect(thrown.message).toContain("encryptedPrivateKey");
  });

  it("leaves a SUCCESSFUL run's behaviour completely unchanged — no wrapping, no extra calls", async () => {
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const { decryptField, encryptField } = makeStubOpts();

    await expect(
      reencryptBackupSecretFields(exportJson, { decryptField, encryptField }),
    ).resolves.toBeTypeOf("string");
    expect(decryptField).toHaveBeenCalledTimes(8);
    expect(encryptField).toHaveBeenCalledTimes(8);
  });
});

// ─── (8) FULL COVERAGE — every codex-password ciphertext, not just §6's three ──
//
// Owner-reported, 2026-12-06. A scan of the owner's real export found 105 V2
// envelopes across EIGHT paths; the implementation re-encrypted only THREE of
// them (6 of 105 fields). The other 99 rode into the backup still sealed under
// the codex password the user had at upload time — so a restore under a NEW
// password leaves them unreadable, and a later `rekeyCodex` SKIPS them (it
// skips what it cannot decrypt), silently manufacturing the mixed-password
// straggler state that produces `AES-GCM auth-tag failure` much later.
//
// codex-core cannot import the consumer's wallet types (`StoaChainSeed`/
// `OuroAccount` are generic `unknown` here by design), so these entries are
// walked STRUCTURALLY by field name. That is why the coverage test in
// `backup-reencryption-coverage.test.ts` exists: it detects envelopes rather
// than trusting this list.

describe("(8) reencryptBackupSecretFields — covers EVERY codex-password ciphertext field", () => {
  function fullSecretCodex(): PlaintextCodex {
    return fullMultiKeyringCodex({
      kadenaWallets: [
        {
          id: "kw-1",
          name: "Koala seed",
          secret: "ENC::kadena-secret",
          wordsSecret: "ENC::kadena-words",
          seedType: "koala",
        },
      ],
      ouronetWallets: [
        {
          id: "oa-1",
          address: "ouro:ABC",
          secret: "ENC::ouro-secret",
          backup: "ENC::ouro-backup",
        },
      ],
      arweaveSeeds: [{ ...arweaveSeedA, wordsSecret: "ENC::arweave-words" }],
    } as Partial<PlaintextCodex>);
  }

  it("re-encrypts kadenaWallets[].secret and [].wordsSecret", async () => {
    const { decryptField, encryptField } = makeStubOpts();
    const out = JSON.parse(
      await reencryptBackupSecretFields(serializeCodex(fullSecretCodex()), {
        decryptField,
        encryptField,
      }),
    ) as { kadenaWallets: Array<{ secret: string; wordsSecret: string }> };

    expect(out.kadenaWallets[0].secret).toBe(expectedTransform("ENC::kadena-secret"));
    expect(out.kadenaWallets[0].wordsSecret).toBe(expectedTransform("ENC::kadena-words"));
  });

  it("re-encrypts ouronetWallets[].secret and [].backup", async () => {
    const { decryptField, encryptField } = makeStubOpts();
    const out = JSON.parse(
      await reencryptBackupSecretFields(serializeCodex(fullSecretCodex()), {
        decryptField,
        encryptField,
      }),
    ) as { ouronetWallets: Array<{ secret: string; backup: string }> };

    expect(out.ouronetWallets[0].secret).toBe(expectedTransform("ENC::ouro-secret"));
    expect(out.ouronetWallets[0].backup).toBe(expectedTransform("ENC::ouro-backup"));
  });

  it("re-encrypts arweaveSeeds[].wordsSecret alongside its .secret", async () => {
    const { decryptField, encryptField } = makeStubOpts();
    const out = JSON.parse(
      await reencryptBackupSecretFields(serializeCodex(fullSecretCodex()), {
        decryptField,
        encryptField,
      }),
    ) as { arweaveSeeds: Array<{ secret: string; wordsSecret: string }> };

    expect(out.arweaveSeeds[0].secret).toBe(expectedTransform(arweaveSeedA.secret));
    expect(out.arweaveSeeds[0].wordsSecret).toBe(expectedTransform("ENC::arweave-words"));
  });

  it("leaves non-secret neighbours on those same entries untouched", async () => {
    // The structural walk addresses fields by NAME on an opaque entry, so the
    // risk it introduces is clobbering a sibling. Pin that it does not.
    const { decryptField, encryptField } = makeStubOpts();
    const out = JSON.parse(
      await reencryptBackupSecretFields(serializeCodex(fullSecretCodex()), {
        decryptField,
        encryptField,
      }),
    ) as {
      kadenaWallets: Array<{ id: string; name: string; seedType: string }>;
      ouronetWallets: Array<{ id: string; address: string }>;
    };

    expect(out.kadenaWallets[0].id).toBe("kw-1");
    expect(out.kadenaWallets[0].name).toBe("Koala seed");
    expect(out.kadenaWallets[0].seedType).toBe("koala");
    expect(out.ouronetWallets[0].id).toBe("oa-1");
    expect(out.ouronetWallets[0].address).toBe("ouro:ABC");
  });

  it("does not invent fields that were absent — an entry with no wordsSecret stays without one", async () => {
    const { decryptField, encryptField } = makeStubOpts();
    const out = JSON.parse(
      await reencryptBackupSecretFields(serializeCodex(fullMultiKeyringCodex()), {
        decryptField,
        encryptField,
      }),
    ) as { kadenaWallets: Array<Record<string, unknown>> };

    expect("wordsSecret" in out.kadenaWallets[0]).toBe(false);
  });
});

// ─── (9) PROGRESS REPORTING ────────────────────────────────────────────────
//
// With full coverage the walk becomes ~105 PBKDF2-SHA512/600k derivations on
// a real codex (~194 ms each natively; each field carries its own salt, so a
// derivation cannot be shared). That is minutes of apparent hang with no
// feedback, which is why progress is part of THIS task and not a later polish
// pass.

describe("(9) reencryptBackupSecretFields — per-field progress", () => {
  it("reports a total that matches the number of fields actually transformed", async () => {
    const { decryptField, encryptField } = makeStubOpts();
    const seen: Array<{ done: number; total: number }> = [];

    await reencryptBackupSecretFields(serializeCodex(fullMultiKeyringCodex()), {
      decryptField,
      encryptField,
      onProgress: (done, total) => seen.push({ done, total }),
    });

    expect(seen.length).toBe(encryptField.mock.calls.length);
    expect(seen.every((s) => s.total === seen.length)).toBe(true);
  });

  it("counts 1..total exactly once each, so a bar never stalls or overshoots", async () => {
    const { decryptField, encryptField } = makeStubOpts();
    const done: number[] = [];

    await reencryptBackupSecretFields(serializeCodex(fullMultiKeyringCodex()), {
      decryptField,
      encryptField,
      onProgress: (d) => done.push(d),
    });

    // Pinned to the KNOWN field count first. Building the expected array from
    // `done.length` (as this did) made it self-referential: zero emissions
    // compared [] to [] and passed, so the one assertion that would catch
    // "progress stopped being reported" could not (review finding).
    expect(done).toHaveLength(8);
    expect([...done].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 8 }, (_, i) => i + 1),
    );
  });

  it("names the field being worked on, so the UI can say more than a percentage", async () => {
    const { decryptField, encryptField } = makeStubOpts();
    const stages: string[] = [];

    await reencryptBackupSecretFields(serializeCodex(fullMultiKeyringCodex()), {
      decryptField,
      encryptField,
      onProgress: (_d, _t, stage) => stages.push(stage),
    });

    expect(stages.some((s) => s.includes("arweaveSeeds"))).toBe(true);
    expect(stages.some((s) => s.includes("foreignKeys"))).toBe(true);
    expect(stages.some((s) => s.includes("pureKeypairs"))).toBe(true);
    // Never leaks a secret into a progress label (contract §2's rule).
    expect(stages.every((s) => !s.includes("ENC::"))).toBe(true);
  });

  it("is entirely optional — the output is IDENTICAL with and without onProgress", async () => {
    // Previously this only asserted `JSON.parse(output)` was truthy, which
    // any non-empty JSON satisfies — the stated claim ("changes nothing")
    // was never exercised because nothing was run WITH a callback to compare
    // against (review finding).
    const exportJson = serializeCodex(fullMultiKeyringCodex());
    const a = makeStubOpts();
    const withCallback = await reencryptBackupSecretFields(exportJson, {
      ...a,
      onProgress: () => {},
    });
    const b = makeStubOpts();
    const withoutCallback = await reencryptBackupSecretFields(exportJson, b);

    expect(withoutCallback).toBe(withCallback);
    expect(b.encryptField.mock.calls.length).toBe(a.encryptField.mock.calls.length);
  });
});
