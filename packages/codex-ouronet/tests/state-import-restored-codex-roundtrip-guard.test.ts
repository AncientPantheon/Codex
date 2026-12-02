/**
 * `actions.importRestoredCodex()`'s content round-trip check (review
 * finding, `permaweb-restore-unlock-and-inject`): the only prior
 * verification after re-encryption was `deserializeCodex`'s own shape
 * check — proof the re-encrypted JSON is still well-formed, never proof
 * that any individual secret actually decrypts back to its own original
 * plaintext under the new password. A bug producing well-shaped-but-wrong
 * ciphertext (e.g. an index mix-up in a batched re-encryption) would have
 * let the restore report success while silently corrupting funds-critical
 * secret material — discovered only later, at first use.
 *
 * This file mocks `@stoachain/stoa-core/crypto`'s `smartDecrypt` to return
 * a WRONG value for exactly one field, simulating that exact corruption,
 * and asserts the action refuses loudly (CodexImportError, stage
 * "decrypt") BEFORE ever persisting — rather than silently reporting
 * success. A separate file from `state-import-restored-codex.test.ts`
 * because that file deliberately uses the REAL `smartDecrypt`/
 * `encryptStringV2` throughout to prove genuine encryption happens; mocking
 * `smartDecrypt` module-wide here would defeat that file's own purpose if
 * combined into one.
 */

import { describe, it, expect, vi } from "vitest";

const encryptStringV2Mock = vi.fn<(plaintext: string, key: string) => Promise<string>>(
  async (plaintext) => `encrypted::${plaintext}`,
);
const smartDecryptMock = vi.fn<(ciphertext: string, key: string) => Promise<string>>(async (ciphertext) => {
  // Deliberately WRONG for the one field this test corrupts — every other
  // call decrypts correctly via the real (fake, but consistent) scheme.
  if (ciphertext === "encrypted::plaintext-arweave-secret-words") {
    return "WRONG-DECRYPTED-VALUE";
  }
  const prefix = "encrypted::";
  return ciphertext.startsWith(prefix) ? ciphertext.slice(prefix.length) : ciphertext;
});

vi.mock("@stoachain/stoa-core/crypto", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    encryptStringV2: (plaintext: string, key: string) => encryptStringV2Mock(plaintext, key),
    smartDecrypt: (ciphertext: string, key: string) => smartDecryptMock(ciphertext, key),
  };
});

// Imported AFTER the mock so the store picks it up.
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { CodexImportError } from "../src/errors/types.js";

const NEW_PASSWORD = "new-password";

function plaintextExportFixture(): string {
  return JSON.stringify({
    version: "1.3",
    exportedAt: "2020-01-01T00:00:00.000Z",
    kadenaWallets: [],
    ouronetWallets: [],
    addressBook: [],
    uiSettings: {},
    arweaveSeeds: [
      { id: "as-1", secret: "plaintext-arweave-secret-words", createdAt: "2020-01-01T00:00:00.000Z" },
    ],
  });
}

describe("actions.importRestoredCodex() — content round-trip guard", () => {
  it("refuses with CodexImportError('decrypt', ...) BEFORE persisting when a re-encrypted secret does NOT decrypt back to its original plaintext", async () => {
    const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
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
    expect((caught as InstanceType<typeof CodexImportError>).stage).toBe("decrypt");
    expect(String((caught as Error).message)).toContain("did not round-trip");
    // Nothing was persisted or mirrored into state — the corruption was
    // caught before any write, never discovered later at first use.
    expect(saveAll).not.toHaveBeenCalled();
    expect(s.getState().arweaveSeeds).toHaveLength(0);
  });
});
