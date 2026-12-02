// @vitest-environment node
/**
 * What a posted codex-backup SAYS ABOUT ITSELF — the composition side of the
 * encryption-marker fix (`arweave-core`'s own rules are pinned in
 * `arweave-core/tests/upload-backup-encryption-marker.test.ts`).
 *
 * `// @vitest-environment node` for the same reason `e3-library-flow.test.ts`
 * carries the pragma (the `arweave` browser build cannot take a plain-string
 * payload).
 *
 * Two things are load-bearing here and nowhere else:
 *
 *  1. The posted blob is ciphertext and is TAGGED as ciphertext. Before this
 *     fix every codex-backup carried `Codex-Encrypted: "false"` — permanent,
 *     unmodifiable, and false — which is what made `LibraryArea`'s
 *     decrypt-on-download hand the user a raw opaque blob as though it were
 *     their plaintext codex.
 *  2. `Codex-Backup-Encryption-Version` is emitted EXACTLY ONCE. It used to
 *     ride `appMetadata` from this flow; it is now structural (hardcoded
 *     inside `uploadCodexBackup`, reserved against metadata forgery). Two
 *     copies on one permanent upload would leave a reader reconciling two
 *     procedure stamps, so "exactly once" is the assertion, not "present".
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
  TAG_CODEX_BACKUP_ENCRYPTION_VERSION,
  TAG_CODEX_BACKUP_IDEK_MASTERSEED_DEFAULT,
  TAG_CODEX_BACKUP_EDEK_MASTERSEED_DEFAULT,
  TAG_CODEX_BACKUP_IDEK_STANDARDAPOLLO_DEFAULT,
  TAG_CODEX_BACKUP_EDEK_STANDARDAPOLLO_DEFAULT,
  TAG_CODEX_ENCRYPTED,
  TAG_CODEX_ENCRYPTOR,
  TAG_CODEX_ENCRYPTION_VERSION,
  TAG_CODEX_FORM_VERSION,
  type Tag,
} from "@ancientpantheon/arweave-core";

import { MemoryLibraryStore } from "../src/library/memoryStore.js";
import { backupCodexToLibrary } from "../src/library/flow.js";
import {
  CAP,
  CODEX_PASSWORD,
  MASTER_SEED_BITSTRING,
  OWNER,
  STANDARD_APOLLO_BITSTRING,
  buildMinimalExportJson,
  keyAwareFakeSeam,
  makeUploadPool,
} from "./backup-envelope-helpers.js";
import { makeRecordingUploadApi, throwawayJwk } from "./e3-helpers";

describe("backupCodexToLibrary — the posted backup declares its own bytes to be ciphertext", () => {
  let store: MemoryLibraryStore;
  beforeEach(() => {
    store = new MemoryLibraryStore();
  });

  async function postOne(): Promise<{ tags: Tag[]; entryTags: readonly Tag[] }> {
    const { apiFactory, calls } = makeRecordingUploadApi();
    await backupCodexToLibrary(buildMinimalExportJson(), {
      store,
      pool: makeUploadPool(),
      jwk: throwawayJwk,
      maxRewardWinston: CAP,
      apiFactory,
      codexPassword: CODEX_PASSWORD,
      primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
      standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
      cryptoSeam: keyAwareFakeSeam,
    });
    expect(calls).toHaveLength(1);
    const list = await store.list(OWNER);
    // The tags read off the SIGNED transaction, not just the resolved result
    // — those are the bytes that become permanent.
    return { tags: calls[0].tags, entryTags: list[0].tags };
  }

  it('posts Codex-Encrypted: "true" — the posted payload is an opaque EDEK blob, and the tag that drives every reader\'s decrypt decision must not claim otherwise', async () => {
    const { tags, entryTags } = await postOne();

    expect(tags.find((t) => t.name === TAG_CODEX_ENCRYPTED)?.value).toBe("true");
    // The locally-appended Library entry agrees, before any rebuild-from-chain.
    expect(entryTags.find((t) => t.name === TAG_CODEX_ENCRYPTED)?.value).toBe("true");
  });

  it("stamps the backup-envelope procedure version EXACTLY ONCE, with the pinned value — never a duplicate pair for a reader to reconcile", async () => {
    const { tags } = await postOne();

    const stamps = tags.filter((t) => t.name === TAG_CODEX_BACKUP_ENCRYPTION_VERSION);
    expect(stamps).toHaveLength(1);
    expect(stamps[0].value).toBe(CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT);
  });

  it("posts NO Codex-Encryptor and NO Codex-Encryption-Version — a backup envelope has no encrypting Ouronet account, and naming one would permanently implicate it in the non-removable-account chain query", async () => {
    const { tags } = await postOne();

    expect(tags.find((t) => t.name === TAG_CODEX_ENCRYPTOR)).toBeUndefined();
    expect(tags.find((t) => t.name === TAG_CODEX_ENCRYPTION_VERSION)).toBeUndefined();
  });

  it("still carries the 4 wrapped-key tags and Codex-Form-Version via appMetadata — only the procedure stamp moved to the structural tag set", async () => {
    const { tags } = await postOne();

    for (const name of [
      TAG_CODEX_BACKUP_IDEK_MASTERSEED_DEFAULT,
      TAG_CODEX_BACKUP_EDEK_MASTERSEED_DEFAULT,
      TAG_CODEX_BACKUP_IDEK_STANDARDAPOLLO_DEFAULT,
      TAG_CODEX_BACKUP_EDEK_STANDARDAPOLLO_DEFAULT,
      TAG_CODEX_FORM_VERSION,
    ]) {
      expect(tags.filter((t) => t.name === name)).toHaveLength(1);
    }
  });

  it("the full posted tag-name sequence is exactly this, in this order — the one place a permanent upload's whole metadata envelope is pinned", async () => {
    const { tags } = await postOne();

    expect(tags.map((t) => t.name)).toEqual([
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
      "Codex-Backup-IDEK-MasterSeed-Default",
      "Codex-Backup-EDEK-MasterSeed-Default",
      "Codex-Backup-IDEK-StandardApollo-Default",
      "Codex-Backup-EDEK-StandardApollo-Default",
      "Codex-Form-Version",
    ]);
  });
});
