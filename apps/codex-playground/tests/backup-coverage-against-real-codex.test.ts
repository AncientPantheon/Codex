/**
 * REAL-CODEX coverage check for the backup re-encryption walk.
 *
 * WHY THIS FILE EXISTS — the 2026-12-06 miss, stated plainly. The
 * full-coverage fix (`reencryptBackupSecretFields` growing from 3 secret
 * paths to 8) shipped with a full suite of passing tests. Every one of them
 * built its fixture by sealing each field with the SAME key, so every field
 * opened with that key and the walk looked correct. The owner's real codex
 * had one field — `arweaveSeeds[].wordsSecret` — sealed under a DIFFERENT
 * password, created months earlier by a structural migration that ran while
 * the codex was unlocked with a one-character password typo. The newly-added
 * coverage touched that field for the first time and the backup died on it.
 *
 * Synthetic fixtures cannot find that class of defect: they encode the
 * assumption under test. Only real data carries the history. This file runs
 * the REAL walk against REAL exports when they are available locally.
 *
 * SECRET HYGIENE — this test never commits, prints, or writes a secret:
 *   - The exports live OUTSIDE the repo and are never copied into it.
 *   - The password comes from an environment variable, never a literal.
 *   - Failures report field PATHS only (`arweaveSeeds[<id>].wordsSecret`) —
 *     never a ciphertext, never a plaintext, never the password. That is
 *     `IMPORT_EXPORT_CONTRACT.md` §2's own rule, which the codec validators
 *     already follow.
 *
 * SKIPPED, not failed, when the exports or the password are absent — a CI
 * runner has neither, and that is an environment fact rather than a code
 * defect. This mirrors `codex-ouronet/tests/pact-signatures.test.ts`'s own
 * "sibling tree not checked out → skip" convention in this same repo.
 *
 * To run it — WITHOUT putting the password in your shell history. The inline
 * `CODEX_REAL_EXPORT_PASSWORD='…' npx vitest …` form would write the key to
 * all 105 of this codex's secret fields into `~/.bash_history` in cleartext,
 * where it long outlives the test run (review finding, secret-hygiene lens):
 *
 *   read -rs CODEX_REAL_EXPORT_PASSWORD && export CODEX_REAL_EXPORT_PASSWORD
 *   npx vitest run tests/backup-coverage-against-real-codex.test.ts
 *   unset CODEX_REAL_EXPORT_PASSWORD
 *
 * (`read -rs` echoes nothing and, being a shell builtin with no arguments,
 * records no password in history.) A gitignored, `chmod 600` env file that
 * you `source` works equally well.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { smartDecrypt } from "@stoachain/stoa-core/crypto";
import { reencryptBackupSecretFields } from "@ancientpantheon/codex-core";

/** Where real codex exports live on a developer machine. Outside the repo,
 *  always — overridable for anyone whose layout differs. */
const EXPORTS_DIR =
  process.env.CODEX_REAL_EXPORTS_DIR ??
  resolve(homedir(), "ClaudeWS/Miscellaneous/_Codices");

const PASSWORD = process.env.CODEX_REAL_EXPORT_PASSWORD;

function realExports(): string[] {
  if (!existsSync(EXPORTS_DIR)) return [];
  return readdirSync(EXPORTS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => join(EXPORTS_DIR, f));
}


/** True when `password` opens at least one secret in this export — i.e. this
 *  export belongs to the codex the password is for. Used to skip unrelated
 *  codices in a shared exports folder rather than report them as failures. */
async function openssAtLeastOneField(exportJson: string): Promise<boolean> {
  let opened = false;
  await reencryptBackupSecretFields(exportJson, {
    decryptField: async (ciphertext) => {
      const plain = await smartDecrypt(ciphertext, PASSWORD as string);
      opened = true;
      return plain;
    },
    encryptField: async (plaintext) => plaintext,
  }).catch(() => {
    /* a mid-walk failure still tells us whether anything opened */
  });
  return opened;
}

const available = PASSWORD !== undefined && PASSWORD !== "" && realExports().length > 0;

describe.skipIf(!available)("backup re-encryption — against REAL codex exports", () => {
  it("every secret field in every local export opens under its codex password", async () => {
    const failures: string[] = [];

    for (const path of realExports()) {
      const exportJson = readFileSync(path, "utf8");
      const name = path.split("/").pop() ?? path;

      // RELEVANCE GATE. The directory holds exports from several different
      // codices and several eras, and only some were sealed under THIS
      // password. Running every file against one password would report a
      // wall of "failures" that are simply other people's codices — noise
      // that would get this whole check ignored. So: if the password opens
      // NOTHING in a file, that file is not this codex and is skipped. If it
      // opens something, then it is this codex and EVERY field must open —
      // which is exactly the condition that was violated. Same three-state
      // reasoning as `verifyCodexPassword`'s correct/wrong/indeterminate.
      if (!(await openssAtLeastOneField(exportJson))) continue;

      // The REAL walk, with the REAL cipher. `encryptField` is identity: this
      // case is about whether every field DECRYPTS, not about the re-seal.
      await reencryptBackupSecretFields(exportJson, {
        decryptField: async (ciphertext) => smartDecrypt(ciphertext, PASSWORD as string),
        encryptField: async (plaintext) => plaintext,
      }).catch((err: unknown) => {
        // The attributed message already names the field and nothing else —
        // see `reencryptOneField`. Recording it verbatim leaks no secret.
        failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    // The failure message IS the finding: which export, which field path.
    expect(failures).toEqual([]);
  }, 600_000);

  it("the walk reaches every field the export actually carries", async () => {
    // Guards the inverse risk: a walk that "passes" because it silently
    // visited nothing. Counts the V2 envelopes present and compares against
    // the progress total the walk itself reports.
    for (const path of realExports()) {
      const exportJson = readFileSync(path, "utf8");
      if (!(await openssAtLeastOneField(exportJson))) continue;
      const parsed = JSON.parse(exportJson) as unknown;

      let envelopes = 0;
      const countEnvelopes = (node: unknown): void => {
        if (typeof node === "string") {
          try {
            if ((JSON.parse(Buffer.from(node, "base64").toString()) as { v?: number }).v === 2) {
              envelopes += 1;
            }
          } catch {
            /* not an envelope */
          }
        } else if (Array.isArray(node)) {
          node.forEach(countEnvelopes);
        } else if (node !== null && typeof node === "object") {
          Object.values(node).forEach(countEnvelopes);
        }
      };
      countEnvelopes(parsed);

      let reportedTotal = 0;
      await reencryptBackupSecretFields(exportJson, {
        decryptField: async (ciphertext) => smartDecrypt(ciphertext, PASSWORD as string),
        encryptField: async (plaintext) => plaintext,
        onProgress: (_done, total) => {
          reportedTotal = total;
        },
      }).catch(() => {
        /* covered by the case above; this one is about reach, not success */
      });

      expect(reportedTotal).toBe(envelopes);
    }
  }, 600_000);
});
