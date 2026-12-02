// @vitest-environment node
/**
 * `backupCodexToLibrary`'s PRE-POST ROUND-TRIP SELF-CHECK.
 *
 * `// @vitest-environment node` for the same reason `e3-library-flow.test.ts`
 * carries the pragma (the `arweave` browser build cannot take a plain-string
 * payload).
 *
 * WHY THIS FILE EXISTS. The shape gate (`backup-envelope-wrap-shape.test.ts`)
 * closes the failure modes somebody enumerated: a truncated/padded/non-binary
 * bitstring. It cannot close the ones nobody has thought of — a seam that
 * silently returns something unopenable, a wrap keyed under the wrong
 * spelling, a tag value that does not survive the trip, a DEK that unwraps to
 * a *different* key without throwing. Every one of those produces a blob that
 * is permanently unrecoverable the instant it confirms on chain, and Arweave
 * offers no re-tag, no edit, and no delete.
 *
 * The only check that covers an unenumerated failure mode is to actually DO
 * the restore, before posting, on exactly the bytes and exactly the tags
 * about to be posted — through the SAME `restoreCodexFromBackupEnvelope` a
 * real restorer will run years later — and refuse to post unless it hands
 * back the pre-envelope plaintext export, for BOTH wrap sources. It is pure
 * crypto: no network, no gateway, no fee.
 *
 * Every refusal spec below asserts BOTH that the call rejects AND that zero
 * upload attempts were made and no Library entry was appended — "refused" is
 * only a safety property if nothing reached the chain.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import type { CryptoSeam } from "@ancientpantheon/codex-core";
import {
  TAG_CODEX_BACKUP_IDEK_MASTERSEED_DEFAULT,
  TAG_CODEX_BACKUP_EDEK_MASTERSEED_DEFAULT,
  TAG_CODEX_BACKUP_IDEK_STANDARDAPOLLO_DEFAULT,
  TAG_CODEX_BACKUP_EDEK_STANDARDAPOLLO_DEFAULT,
  type Tag,
} from "@ancientpantheon/arweave-core";

import { MemoryLibraryStore } from "../src/library/memoryStore.js";
import {
  backupCodexToLibrary,
  restoreCodexFromBackupEnvelope,
  BackupEnvelopeSelfCheckError,
} from "../src/library/flow.js";
import {
  CAP,
  CODEX_PASSWORD,
  MASTER_SEED_BITSTRING,
  ORIGINAL_SECRET_PLAINTEXT,
  OWNER,
  STANDARD_APOLLO_BITSTRING,
  buildMinimalExportJson,
  buildThreeSecretFieldExportJson,
  keyAwareFakeSeam,
  makeUploadPool,
} from "./backup-envelope-helpers.js";
import { makeRecordingUploadApi, throwawayJwk } from "./e3-helpers";

/** The two default wrap-source scalar spellings, re-derived independently of
 *  `flow.ts` so a restore assertion below is a genuine second opinion. */
const BASE49_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLM";
function base49(n: bigint): string {
  if (n === 0n) return "0";
  const digits: string[] = [];
  let x = n;
  while (x > 0n) {
    digits.push(BASE49_ALPHABET[Number(x % 49n)]);
    x /= 49n;
  }
  return digits.reverse().join("");
}

/**
 * A `CryptoSeam` that wraps CORRECTLY except for the key spellings
 * `corruptFor` matches, where it emits a value no `decrypt` can ever read
 * back. This is the honest stand-in for the whole class of wrap-side faults
 * that produce a permanently unopenable blob (a seam bug, a wrong-spelling
 * wrap, a tag value mangled on its way out) — the self-check must catch ANY
 * of them, which is exactly why it re-runs the real restore rather than
 * re-asserting the write path's own arithmetic.
 */
function makeCorruptingSeam(corruptFor: (key: string) => boolean): CryptoSeam {
  return {
    encrypt: async (plaintext: string, key: string) =>
      corruptFor(key)
        ? "corrupted-wrapped-key-tag-value"
        : keyAwareFakeSeam.encrypt(plaintext, key),
    decrypt: (ciphertext: string, key: string) => keyAwareFakeSeam.decrypt(ciphertext, key),
  };
}

/**
 * A seam whose `decrypt` returns a DIFFERENT, perfectly well-formed 32-byte
 * AES key than the one `encrypt` was handed, for the matching spellings — a
 * "plausible-looking wrong success": every unwrap step completes without
 * throwing, and only actually decrypting the payload reveals that the key is
 * wrong. Pins that the self-check verifies the restored CONTENT, not merely
 * that no step threw.
 */
function makeWrongKeySeam(wrongFor: (key: string) => boolean): CryptoSeam {
  const otherKeyBase64 = Buffer.alloc(32, 7).toString("base64");
  return {
    encrypt: (plaintext: string, key: string) => keyAwareFakeSeam.encrypt(plaintext, key),
    decrypt: async (ciphertext: string, key: string) =>
      wrongFor(key) ? otherKeyBase64 : keyAwareFakeSeam.decrypt(ciphertext, key),
  };
}

/** Counts every seam operation, so the self-check's real cost is asserted in
 *  the unit that dominates it: one PBKDF2-SHA512/600k V2 derivation per call
 *  (~200ms measured, in Node, with the real cipher). */
function makeCountingSeam(inner: CryptoSeam): {
  seam: CryptoSeam;
  counts: { encrypt: number; decrypt: number };
} {
  const counts = { encrypt: 0, decrypt: 0 };
  return {
    counts,
    seam: {
      encrypt: (plaintext: string, key: string) => {
        counts.encrypt += 1;
        return inner.encrypt(plaintext, key);
      },
      decrypt: (ciphertext: string, key: string) => {
        counts.decrypt += 1;
        return inner.decrypt(ciphertext, key);
      },
    },
  };
}

describe("backupCodexToLibrary — pre-post round-trip self-check (refuse rather than post an unopenable blob)", () => {
  let store: MemoryLibraryStore;
  beforeEach(() => {
    store = new MemoryLibraryStore();
  });

  function baseOptions(
    apiFactory: ReturnType<typeof makeRecordingUploadApi>["apiFactory"],
    cryptoSeam: CryptoSeam = keyAwareFakeSeam,
  ) {
    return {
      store,
      pool: makeUploadPool(),
      jwk: throwawayJwk,
      maxRewardWinston: CAP,
      apiFactory,
      codexPassword: CODEX_PASSWORD,
      primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
      standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
      cryptoSeam,
    };
  }

  it("a CORRUPTED Master Seed IDEK wrapped-key tag is caught before posting: the call rejects, nothing is uploaded, no entry is appended, onSuccess never fires", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    const onSuccess = vi.fn();
    const masterBase49 = base49(BigInt(`0b${MASTER_SEED_BITSTRING}`));

    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), {
        ...baseOptions(apiFactory, makeCorruptingSeam((key) => key === masterBase49)),
        onSuccess,
      }),
    ).rejects.toBeInstanceOf(BackupEnvelopeSelfCheckError);

    expect(calls).toHaveLength(0);
    expect(await store.list(OWNER)).toHaveLength(0);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("a CORRUPTED Master Seed EDEK (whole-blob) wrapped-key tag is caught too — the other DEK role of the same source", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    const masterBase10 = BigInt(`0b${MASTER_SEED_BITSTRING}`).toString(10);

    await expect(
      backupCodexToLibrary(
        buildMinimalExportJson(),
        baseOptions(apiFactory, makeCorruptingSeam((key) => key === masterBase10)),
      ),
    ).rejects.toBeInstanceOf(BackupEnvelopeSelfCheckError);

    expect(calls).toHaveLength(0);
  });

  it("corrupting ONLY the Standard Apollo pair is still caught — BOTH sources are verified, not just the first (either source alone must be able to restore)", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    const apolloBase49 = base49(BigInt(`0b${STANDARD_APOLLO_BITSTRING}`));

    await expect(
      backupCodexToLibrary(
        buildMinimalExportJson(),
        baseOptions(apiFactory, makeCorruptingSeam((key) => key === apolloBase49)),
      ),
    ).rejects.toThrow(/standardApollo/i);

    expect(calls).toHaveLength(0);
    expect(await store.list(OWNER)).toHaveLength(0);
  });

  it("a wrapped key that unwraps to a DIFFERENT well-formed AES key — every step succeeding, nothing throwing — is still caught: the check compares the restored CONTENT, not just the absence of errors", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    const apolloBase10 = BigInt(`0b${STANDARD_APOLLO_BITSTRING}`).toString(10);

    await expect(
      backupCodexToLibrary(
        buildMinimalExportJson(),
        baseOptions(apiFactory, makeWrongKeySeam((key) => key === apolloBase10)),
      ),
    ).rejects.toBeInstanceOf(BackupEnvelopeSelfCheckError);

    expect(calls).toHaveLength(0);
  });

  it("the refusal names the source that failed and says plainly that nothing was posted", async () => {
    const { apiFactory } = makeRecordingUploadApi();
    const masterBase49 = base49(BigInt(`0b${MASTER_SEED_BITSTRING}`));

    let message = "";
    try {
      await backupCodexToLibrary(
        buildMinimalExportJson(),
        baseOptions(apiFactory, makeCorruptingSeam((key) => key === masterBase49)),
      );
      expect.unreachable("a corrupted wrapped-key tag must refuse to post");
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }

    expect(message).toMatch(/masterSeed/i);
    expect(message).toMatch(/not posted|refus/i);
    // Never leaks the wrap material it was checking.
    expect(message).not.toContain(MASTER_SEED_BITSTRING.slice(0, 64));
    expect(message).not.toContain(CODEX_PASSWORD);
    expect(message).not.toContain(ORIGINAL_SECRET_PLAINTEXT);
  });

  it("a CONFORMANT backup still posts exactly once — and the posted tags + blob genuinely restore, via EITHER source, to the fully plaintext export with all THREE secret fields decrypted", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();

    const result = await backupCodexToLibrary(
      buildThreeSecretFieldExportJson(),
      baseOptions(apiFactory),
    );

    expect(calls).toHaveLength(1);
    const tags = (result as unknown as { tags: Tag[] }).tags;
    const opaqueBlob = Buffer.from(calls[0].data).toString("utf8");

    // An independent, outside-the-function restore of the REAL posted
    // artifact — the property a user depends on years from now.
    const viaMasterSeed = await restoreCodexFromBackupEnvelope({
      tags,
      opaqueBlob,
      source: "masterSeed",
      bitstring: MASTER_SEED_BITSTRING,
      cryptoSeam: keyAwareFakeSeam,
    });
    const viaStandardApollo = await restoreCodexFromBackupEnvelope({
      tags,
      opaqueBlob,
      source: "standardApollo",
      bitstring: STANDARD_APOLLO_BITSTRING,
      cryptoSeam: keyAwareFakeSeam,
    });

    expect(viaStandardApollo).toBe(viaMasterSeed);

    const restored = JSON.parse(viaMasterSeed) as {
      arweaveSeeds: Array<{ secret: string }>;
      foreignKeys: { keys: Array<{ encryptedKeyfile: string }> };
      pureKeypairs: Array<{ encryptedPrivateKey: string }>;
    };
    expect(restored.arweaveSeeds[0].secret).toBe(ORIGINAL_SECRET_PLAINTEXT);
    expect(restored.foreignKeys.keys[0].encryptedKeyfile).toBe(
      '{"kty":"RSA","n":"fake-keyfile-plaintext"}',
    );
    expect(restored.pureKeypairs[0].encryptedPrivateKey).toBe("pure-private-key-plaintext");
    // All four wrapped-key tags are present and were the ones verified.
    for (const name of [
      TAG_CODEX_BACKUP_IDEK_MASTERSEED_DEFAULT,
      TAG_CODEX_BACKUP_EDEK_MASTERSEED_DEFAULT,
      TAG_CODEX_BACKUP_IDEK_STANDARDAPOLLO_DEFAULT,
      TAG_CODEX_BACKUP_EDEK_STANDARDAPOLLO_DEFAULT,
    ]) {
      expect(tags.find((t) => t.name === name)).toBeDefined();
    }
  });

  it("costs exactly 4 extra seam DECRYPTS (2 per source) and zero extra seam encrypts or uploads — the self-check never re-decrypts a secret field under the codex password, and never re-derives anything", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    const { seam, counts } = makeCountingSeam(keyAwareFakeSeam);

    await backupCodexToLibrary(buildMinimalExportJson(), baseOptions(apiFactory, seam));

    // encrypts: 4 DEK wraps (2 sources x 2 DEKs). The per-field IDEK
    // re-encryption is plain AES-GCM, not a seam call.
    expect(counts.encrypt).toBe(4);
    // decrypts: 1 secret field under the codex password + the self-check's
    // 4 unwraps (IDEK + EDEK, per source). Each is ONE PBKDF2-SHA512/600k
    // derivation with the real V2 cipher (~200ms measured in Node), so this
    // is the honest cost ceiling: +4 derivations per backup, no network.
    expect(counts.decrypt).toBe(5);
    expect(calls).toHaveLength(1);
  });
});
