/**
 * COVERAGE GUARD for `reencryptBackupSecretFields`.
 *
 * WHY THIS FILE EXISTS (owner-reported, 2026-12-06): the backup envelope
 * re-encrypted only the three paths `IMPORT_EXPORT_CONTRACT.md` §6 named,
 * while a scan of a real codex export found EIGHT paths holding 105 encrypted
 * fields. 99 of them travelled into the backup still sealed under the
 * uploading codex's password — breaking restore-under-a-new-password, and
 * seeding mixed-password stragglers that `rekeyCodex` later SKIPS (it keeps
 * what it cannot decrypt), which is how the whole thing eventually surfaced as
 * a bare `AES-GCM auth-tag failure` from deep inside the upload.
 *
 * The gap survived because three separate things were allowed to disagree:
 * the contract doc, the implementation, and the data. Two guards here, aimed
 * at exactly that:
 *
 *   (1) NO SECRET LEFT BEHIND — every secret-bearing field in a maximal
 *       export is marked, and the output must contain no surviving marker.
 *       Catches an implementation that walks fewer fields than exist.
 *
 *   (2) DOC/CODE PARITY — `BACKUP_SECRET_FIELD_PATHS` must equal the table in
 *       `IMPORT_EXPORT_CONTRACT.md` §6, parsed from the markdown itself.
 *       Catches the doc and the code drifting apart again.
 *
 * Note on why this cannot simply reuse `iterateCodexSecretRefs`: that
 * enumeration lives in `codex-ouronet` and walks a SNAPSHOT, while this walks
 * an EXPORT; core sits below ouronet in the dependency order and cannot import
 * it. The two shapes also differ (`kadenaWallets` vs `kadenaSeeds`,
 * `foreignKeys.keys[]` vs `foreignKeys[]`), so no shared walker is possible —
 * hence a test, not shared code.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { serializeCodex, type PlaintextCodex } from "../src";
import {
  reencryptBackupSecretFields,
  BACKUP_SECRET_FIELD_PATHS,
} from "../src/codex/backupReencryption.js";

const MARKER = "SECRET-MARKER::";

/** An export carrying a UNIQUELY MARKED value in every secret-bearing field
 *  this codex shape can hold. Every marker must be gone from the output. */
function maximalSecretCodex(): PlaintextCodex {
  return {
    schemaVersion: 1,
    lastUpdatedAt: "2026-12-06T00:00:00Z",
    lastUpdatedDevice: "main",
    uiSettings: { dockPosition: "left", zbomExecutePosition: "top" },
    addressBook: [{ id: "ab-1", label: "Friend", address: "ouro:FRIEND" }],
    kadenaWallets: [
      {
        id: "kw-1",
        name: "Koala",
        seedType: "koala",
        secret: `${MARKER}kadenaWallets[].secret`,
        wordsSecret: `${MARKER}kadenaWallets[].wordsSecret`,
      },
    ],
    ouronetWallets: [
      {
        id: "oa-1",
        address: "ouro:ABC",
        secret: `${MARKER}ouronetWallets[].secret`,
        backup: `${MARKER}ouronetWallets[].backup`,
      },
    ],
    pureKeypairs: [
      {
        id: "pk-1",
        publicKey: "a".repeat(64),
        encryptedPrivateKey: `${MARKER}pureKeypairs[].encryptedPrivateKey`,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    arweaveSeeds: [
      {
        id: "as-1",
        name: "Prime Arweave Seed",
        isPrime: true,
        secret: `${MARKER}arweaveSeeds[].secret`,
        wordsSecret: `${MARKER}arweaveSeeds[].wordsSecret`,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    foreignKeys: [
      {
        id: "fk-1",
        chainId: "arweave:mainnet",
        encryptedKeyfile: `${MARKER}foreignKeys.keys[].encryptedKeyfile`,
      },
    ],
  } as unknown as PlaintextCodex;
}

/** Every `"<path>"` string still carrying the marker, anywhere in the tree. */
function survivingMarkers(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") {
    if (node.startsWith(MARKER)) out.push(node.slice(MARKER.length));
  } else if (Array.isArray(node)) {
    for (const v of node) survivingMarkers(v, out);
  } else if (node !== null && typeof node === "object") {
    for (const v of Object.values(node)) survivingMarkers(v, out);
  }
  return out;
}

describe("(1) no secret left behind", () => {
  it("transforms EVERY marked secret field — a surviving marker names the path that was missed", async () => {
    const outputJson = await reencryptBackupSecretFields(
      serializeCodex(maximalSecretCodex()),
      {
        decryptField: async (c) => c,
        encryptField: async () => "RE-ENCRYPTED",
      },
    );

    const missed = survivingMarkers(JSON.parse(outputJson));
    // The failure message IS the list of unprotected paths.
    expect(missed).toEqual([]);
  });

  it("reports a progress total equal to the number of marked fields", async () => {
    const codex = maximalSecretCodex();
    const expected = survivingMarkers(JSON.parse(serializeCodex(codex))).length;
    let total = -1;

    await reencryptBackupSecretFields(serializeCodex(codex), {
      decryptField: async (c) => c,
      encryptField: async () => "RE-ENCRYPTED",
      onProgress: (_d, t) => {
        total = t;
      },
    });

    expect(total).toBe(expected);
  });
});

describe("(2) contract/code parity", () => {
  const contractPath = resolve(__dirname, "../../codex/IMPORT_EXPORT_CONTRACT.md");

  it("IMPORT_EXPORT_CONTRACT.md §6's table lists exactly the paths the code re-encrypts", () => {
    if (!existsSync(contractPath)) {
      throw new Error(
        `IMPORT_EXPORT_CONTRACT.md not found at ${contractPath} — this guard is ` +
          `the only thing keeping §6 and the implementation in agreement; if the ` +
          `doc moved, update this path rather than deleting the check.`,
      );
    }
    const md = readFileSync(contractPath, "utf8");

    // §6's table rows look like: | `arweaveSeeds[].secret` | `arweaveSeeds` … |
    // Collect the first backticked cell of every row that names a path with a
    // `[]` or `.` in it, scoped to the §6 section.
    const section = md.slice(md.indexOf("## 6."));
    const rows = [...section.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((m) => m[1]);
    const documented = rows.filter((r) => r.includes("[]"));

    expect(new Set(documented)).toEqual(new Set(BACKUP_SECRET_FIELD_PATHS));
  });
});
