/**
 * The codex-backup upload's ENCRYPTION MARKER — `Codex-Encrypted: "true"`
 * stamped alongside `Codex-Backup-Encryption-Version`, instead of the
 * `Codex-Encryptor` + `Codex-Encryption-Version` pair.
 *
 * WHY THIS FILE EXISTS. `uploadCodexBackup` passed `encrypted: false`, so
 * every codex-backup ever posted carries `Codex-Encrypted: "false"` — and,
 * because the version tag is only emitted alongside `encrypted === true`, no
 * `Codex-Encryption-Version` either — on an upload whose bytes ARE
 * ciphertext (the dual-DEK envelope, `ARWEAVE_TAG_SCHEMA.md` §4). Its
 * justification ("the payload is already ciphertext from the codex's own
 * export cipher") expired when that envelope landed: the posted blob is now
 * undifferentiated ciphertext under a per-upload EDEK, and `LibraryArea`'s
 * decrypt-on-download keys off `Codex-Encrypted === "true"`, so "download"
 * handed the user an opaque blob as though it were plaintext.
 *
 * THE FIX, and the reason it is not a flag flip: `Codex-Encrypted` answers
 * "are these content bytes ciphertext" (§2 row 12) — a fact about the bytes,
 * for which `"true"` is simply the honest value. What made `"true"`
 * unreachable is that it FORCED `Codex-Encryptor` + `Codex-Encryption-Version`,
 * which together assert something different and false: "encrypted by §3's
 * account-encryption procedure, under Ouronet account X". A backup envelope
 * has no encrypting account, and fabricating one would also pollute
 * `checkAccountEncryptedArweaveUploads` (the non-removable-account safety net
 * queries exactly `Codex-Encryptor`), permanently, for an account that never
 * touched the upload.
 *
 * So the two concerns are decoupled: `Codex-Encrypted` states that the bytes
 * are ciphertext, and the PROCEDURE is stated by exactly one of two mutually
 * exclusive stamps — `Codex-Encryption-Version` (+ `Codex-Encryptor`) for §3,
 * or `Codex-Backup-Encryption-Version` for §4. The latter tag is not new: §4
 * already specifies it as posted, and this module already owned its name and
 * its pinned `"1"`.
 *
 * ALREADY-POSTED BLOBS STAY INTERPRETABLE, which is non-negotiable (they
 * exist and can never be re-tagged). The reader rule is "`Codex-Backup-
 * Encryption-Version` present ⇒ these bytes are §4 ciphertext, whatever
 * `Codex-Encrypted` says" — and that tag has been emitted on every
 * codex-backup upload since the envelope shipped, so it is present on the old
 * blobs too. An old blob reads `"false"` + version-present (the stale lie,
 * overridden); a new one reads `"true"` + version-present (agreeing). The
 * pre-envelope era has no codex-backup uploads at all (the previous
 * `Codex-Backup-Recovery-Key` mechanism was never used for a real backup —
 * §4's own "now-fully-removed prior mechanism" note).
 */

import { describe, it, expect } from "vitest";
import type Transaction from "arweave/node/lib/transaction";

import {
  buildUploadTags,
  TAG_CODEX_ENCRYPTED,
  TAG_CODEX_ENCRYPTOR,
  TAG_CODEX_ENCRYPTION_VERSION,
  TAG_CODEX_BACKUP_ENCRYPTION_VERSION,
  CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
  CODEX_ENCRYPTION_VERSION_CURRENT,
  type Tag,
} from "../src/upload/tags.js";
import { InvalidUploadParamsError } from "../src/upload/errors.js";
import { uploadCodexBackup, type UploadCodexBackupParams } from "../src/upload/codexBackup.js";
import { createGatewayPool } from "../src/gateway/pool.js";
import type {
  ChunkedUploader,
  UploadGatewayApi,
  UploadGatewayApiFactory,
} from "../src/upload/nativeUpload.js";
import { TEST_KEYFILE } from "./fixtures/test-keyfile.js";

const OWNER = "tzXauR_QBlPW3ZRey3xBzaiDqPqLfiqWk1SWmk2BjM4";
const CAP = 1_000_000_000_000n;
const ANCHOR = "abcdEFGHijkLMNopQRSTuvWXyz0123456789_-ABCDEF".slice(0, 43);
const PRICE = "1000000000";

function params(overrides: Partial<Parameters<typeof buildUploadTags>[0]> = {}) {
  return {
    ownerAddress: OWNER,
    contentType: "application/json",
    itemId: "item-123",
    ...overrides,
  };
}

function nameOf(tags: Tag[]): string[] {
  return tags.map((t) => t.name);
}

function valueOf(tags: Tag[], name: string): string | undefined {
  return tags.find((t) => t.name === name)?.value;
}

class FakeChunkedUploader implements ChunkedUploader {
  private done = false;
  get isComplete(): boolean {
    return this.done;
  }
  async uploadChunk(): Promise<void> {
    this.done = true;
  }
}

function makeFakeFactory(): { factory: UploadGatewayApiFactory; uploaderTxs: Transaction[] } {
  const uploaderTxs: Transaction[] = [];
  const factory: UploadGatewayApiFactory = (): UploadGatewayApi => ({
    async getAnchor() {
      return ANCHOR;
    },
    async getPrice() {
      return PRICE;
    },
    async getUploader(tx: Transaction) {
      uploaderTxs.push(tx);
      return new FakeChunkedUploader();
    },
  });
  return { factory, uploaderTxs };
}

function txTagValue(tx: Transaction, name: string): string | undefined {
  return tx.tags
    .find((t) => t.get("name", { decode: true, string: true }) === name)
    ?.get("value", { decode: true, string: true });
}

describe("buildUploadTags — the backup-envelope procedure stamp (a second, mutually exclusive encryption axis)", () => {
  it("emits Codex-Encrypted: true + Codex-Backup-Encryption-Version, and NEITHER Codex-Encryptor NOR Codex-Encryption-Version", () => {
    const tags = buildUploadTags(
      params({
        encrypted: true,
        backupEncryptionVersion: CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
      }),
    );

    expect(valueOf(tags, TAG_CODEX_ENCRYPTED)).toBe("true");
    expect(valueOf(tags, TAG_CODEX_BACKUP_ENCRYPTION_VERSION)).toBe(
      CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
    );
    // The §3 account-encryption pair asserts an encrypting Ouronet account
    // and the per-file procedure — neither is true of a backup envelope, and
    // a fabricated `Codex-Encryptor` would permanently implicate an account
    // in `checkAccountEncryptedArweaveUploads`'s own chain query.
    expect(valueOf(tags, TAG_CODEX_ENCRYPTOR)).toBeUndefined();
    expect(valueOf(tags, TAG_CODEX_ENCRYPTION_VERSION)).toBeUndefined();
  });

  it("emits the backup stamp immediately after Codex-Encrypted, in the canonical optional-tag order", () => {
    const tags = buildUploadTags(
      params({
        category: "codex-backup",
        encrypted: true,
        backupEncryptionVersion: CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
      }),
    );

    expect(nameOf(tags)).toEqual([
      "App-Name",
      "Content-Type",
      "Codex-Item-Id",
      "Codex-Owner",
      "Codex-Tag-Schema-Version",
      "Codex-Upload-Id",
      "Codex-Item-Type",
      "Codex-Category",
      "Codex-Encrypted",
      "Codex-Backup-Encryption-Version",
    ]);
  });

  it("rejects the backup stamp without encrypted === true — the same two-way implication the §3 pair already has", () => {
    expect(() =>
      buildUploadTags(params({ backupEncryptionVersion: CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT })),
    ).toThrow(InvalidUploadParamsError);
    expect(() =>
      buildUploadTags(
        params({
          encrypted: false,
          backupEncryptionVersion: CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
        }),
      ),
    ).toThrow(InvalidUploadParamsError);
  });

  it("rejects an empty-string backup stamp — an encrypted upload with a blank procedure version is the permanent-data risk the stamp exists to close", () => {
    expect(() =>
      buildUploadTags(params({ encrypted: true, backupEncryptionVersion: "" })),
    ).toThrow(InvalidUploadParamsError);
  });

  it("rejects the backup stamp ALONGSIDE the §3 pair — one upload's bytes were produced by ONE procedure, and a reader must never have to choose", () => {
    expect(() =>
      buildUploadTags(
        params({
          encrypted: true,
          encryptorAddress: OWNER,
          encryptionVersion: CODEX_ENCRYPTION_VERSION_CURRENT,
          backupEncryptionVersion: CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
        }),
      ),
    ).toThrow(InvalidUploadParamsError);
    // Also rejected one-sided, so neither half can sneak through.
    expect(() =>
      buildUploadTags(
        params({
          encrypted: true,
          encryptorAddress: OWNER,
          backupEncryptionVersion: CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
        }),
      ),
    ).toThrow(InvalidUploadParamsError);
  });

  it("names the offending field in the structured error for each refusal", () => {
    try {
      buildUploadTags(params({ backupEncryptionVersion: "1" }));
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as InvalidUploadParamsError).field).toBe("backupEncryptionVersion");
    }
  });

  it("NO REGRESSION: encrypted === true with no procedure stamp of either kind still throws, naming encryptorAddress", () => {
    try {
      buildUploadTags(params({ encrypted: true }));
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidUploadParamsError);
      expect((err as InvalidUploadParamsError).field).toBe("encryptorAddress");
    }
  });

  it("NO REGRESSION: the §3 account-encryption pair still emits exactly as before when no backup stamp is supplied", () => {
    const tags = buildUploadTags(
      params({
        encrypted: true,
        encryptorAddress: OWNER,
        encryptionVersion: CODEX_ENCRYPTION_VERSION_CURRENT,
      }),
    );
    expect(valueOf(tags, TAG_CODEX_ENCRYPTED)).toBe("true");
    expect(valueOf(tags, TAG_CODEX_ENCRYPTOR)).toBe(OWNER);
    expect(valueOf(tags, TAG_CODEX_ENCRYPTION_VERSION)).toBe(CODEX_ENCRYPTION_VERSION_CURRENT);
    expect(valueOf(tags, TAG_CODEX_BACKUP_ENCRYPTION_VERSION)).toBeUndefined();
  });

  it("reserves the backup stamp's tag name against appMetadata — the procedure version is structural, never a forgeable metadata entry", () => {
    expect(() =>
      buildUploadTags(
        params({
          appMetadata: [{ name: TAG_CODEX_BACKUP_ENCRYPTION_VERSION, value: "99" }],
        }),
      ),
    ).toThrow(InvalidUploadParamsError);
  });
});

describe("uploadCodexBackup — the encryption marker is hardcoded, like the category", () => {
  it("posts Codex-Encrypted: true and the pinned Codex-Backup-Encryption-Version, with no Codex-Encryptor and no Codex-Encryption-Version", async () => {
    const { factory, uploaderTxs } = makeFakeFactory();
    const pool = createGatewayPool({ endpoints: ["https://a.example"], sleep: async () => {} });

    const result = await uploadCodexBackup(
      pool,
      { jwk: TEST_KEYFILE, exportJson: "opaque-ciphertext-blob", maxRewardWinston: CAP },
      { apiFactory: factory },
    );

    const tx = uploaderTxs[0];
    expect(txTagValue(tx, TAG_CODEX_ENCRYPTED)).toBe("true");
    expect(txTagValue(tx, TAG_CODEX_BACKUP_ENCRYPTION_VERSION)).toBe(
      CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
    );
    expect(txTagValue(tx, TAG_CODEX_ENCRYPTOR)).toBeUndefined();
    expect(txTagValue(tx, TAG_CODEX_ENCRYPTION_VERSION)).toBeUndefined();

    expect(valueOf(result.tags, TAG_CODEX_ENCRYPTED)).toBe("true");
    expect(valueOf(result.tags, TAG_CODEX_BACKUP_ENCRYPTION_VERSION)).toBe(
      CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
    );
  });

  it("emits the stamp EXACTLY ONCE even when a caller also passes it through appMetadata — the structural tag is the only one, never a duplicate pair a reader would have to reconcile", async () => {
    const { factory } = makeFakeFactory();
    const pool = createGatewayPool({ endpoints: ["https://a.example"], sleep: async () => {} });

    await expect(
      uploadCodexBackup(
        pool,
        {
          jwk: TEST_KEYFILE,
          exportJson: "opaque-ciphertext-blob",
          maxRewardWinston: CAP,
          appMetadata: [{ name: TAG_CODEX_BACKUP_ENCRYPTION_VERSION, value: "1" }],
        },
        { apiFactory: factory },
      ),
    ).rejects.toBeInstanceOf(InvalidUploadParamsError);
  });

  it("has no caller-facing field for either marker — a backup's encryption stamp cannot be overridden any more than its category can", () => {
    const backupParams: UploadCodexBackupParams = {
      jwk: TEST_KEYFILE,
      exportJson: "{}",
      maxRewardWinston: CAP,
    };
    expect("encrypted" in backupParams).toBe(false);
    expect("backupEncryptionVersion" in backupParams).toBe(false);
  });
});

// TYPE-LEVEL: the two markers are absent from the caller-facing params, so a
// caller cannot state them at all (the same guarantee the existing
// `category` assertion in `upload-codex-backup.test.ts` makes).
type ParamsHasNoEncryptedField = "encrypted" extends keyof UploadCodexBackupParams ? never : true;
const _assertNoEncryptedField: ParamsHasNoEncryptedField = true;
void _assertNoEncryptedField;
type ParamsHasNoBackupVersionField = "backupEncryptionVersion" extends keyof UploadCodexBackupParams
  ? never
  : true;
const _assertNoBackupVersionField: ParamsHasNoBackupVersionField = true;
void _assertNoBackupVersionField;
