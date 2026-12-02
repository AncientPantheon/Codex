/**
 * RED matrix for `findCodexBackupUploads` — the Codex-specific findability
 * function layered over `queryOwnerUploads` (T3, `permaweb-restore-findability`).
 *
 * `queryOwnerUploads` is mocked at the module boundary (the SAME
 * `vi.mock("@ancientpantheon/arweave-core", ...)` idiom
 * `e5-send-arweave-modal.test.tsx` already uses to fake one named export while
 * passing every other real export through via `importOriginal`) — this spec
 * never touches a real gateway.
 *
 * Pins the contract the design calls out explicitly:
 *   - only `Codex-Category: codex-backup` records survive the filter — a
 *     plain file upload sharing the same owner must never show up in a
 *     restore search, which would offer the user the wrong kind of upload
 *     to "restore" from;
 *   - results are sorted newest-confirmed-first, by `timestamp` DESC, even
 *     when the fixture (mimicking an un-pinned or non-compliant gateway)
 *     hands them back out of order — the defensive sort this function exists
 *     to guarantee, independent of T1's `sort: HEIGHT_DESC` query argument;
 *   - an unconfirmed upload (`timestamp: null`) sorts LAST, never first —
 *     surfacing it as "the newest backup" would be a false signal;
 *   - zero backup matches resolves an empty array, not a thrown error — a
 *     valid address with nothing backed up yet is an ordinary, not
 *     exceptional, outcome.
 *
 * FAILS RED because `../src/library/findCodexBackupUploads` does not exist yet.
 */

import { describe, it, expect, vi } from "vitest";

import type { OwnerUploadRecord } from "@ancientpantheon/arweave-core";

import { makeHealthPool } from "./e3-helpers.js";

const OWNER_ADDRESS = "tzXauR_QBlPW3ZRey3xBzaiDqPqLfiqWk1SWmk2BjM4";

const queryOwnerUploadsMock = vi.fn<
  (...args: unknown[]) => Promise<OwnerUploadRecord[]>
>();
vi.mock("@ancientpantheon/arweave-core", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    queryOwnerUploads: (...args: unknown[]) => queryOwnerUploadsMock(...args),
  };
});

// Imported AFTER the mock above so it picks up the mocked `queryOwnerUploads`.
import { findCodexBackupUploads } from "../src/library/findCodexBackupUploads.js";

function backupRecord(id: string, timestamp: number | null): OwnerUploadRecord {
  return {
    id,
    tags: [
      { name: "Codex-Category", value: "codex-backup" },
      { name: "App-Name", value: "ancient-codex" },
    ],
    timestamp,
    height: timestamp === null ? null : timestamp,
  };
}

function nonBackupRecord(id: string, timestamp: number | null): OwnerUploadRecord {
  return {
    id,
    tags: [
      { name: "Codex-Category", value: "general" },
      { name: "App-Name", value: "ancient-codex" },
    ],
    timestamp,
    height: timestamp === null ? null : timestamp,
  };
}

describe("findCodexBackupUploads", () => {
  it("returns ONLY the Codex-Category: codex-backup records, dropping plain uploads from the same owner", async () => {
    const pool = makeHealthPool();
    queryOwnerUploadsMock.mockResolvedValueOnce([
      nonBackupRecord("plain-upload-1", 100),
      backupRecord("backup-1", 200),
      nonBackupRecord("plain-upload-2", 300),
    ]);

    const result = await findCodexBackupUploads(pool, OWNER_ADDRESS);

    expect(result.map((r) => r.id)).toEqual(["backup-1"]);
    expect(queryOwnerUploadsMock).toHaveBeenCalledWith(pool, OWNER_ADDRESS);
  });

  it("sorts codex-backup matches newest-first by timestamp, independent of fixture order", async () => {
    const pool = makeHealthPool();
    queryOwnerUploadsMock.mockResolvedValueOnce([
      backupRecord("ts-100", 100),
      backupRecord("ts-300", 300),
      backupRecord("ts-200", 200),
    ]);

    const result = await findCodexBackupUploads(pool, OWNER_ADDRESS);

    expect(result.map((r) => r.id)).toEqual(["ts-300", "ts-200", "ts-100"]);
  });

  it("sorts an unconfirmed (timestamp: null) match LAST, never first", async () => {
    const pool = makeHealthPool();
    queryOwnerUploadsMock.mockResolvedValueOnce([
      backupRecord("unconfirmed", null),
      backupRecord("confirmed-500", 500),
    ]);

    const result = await findCodexBackupUploads(pool, OWNER_ADDRESS);

    expect(result.map((r) => r.id)).toEqual(["confirmed-500", "unconfirmed"]);
  });

  it("sorts an unconfirmed (timestamp: null) match LAST even against a confirmed match whose timestamp is at or below -1 — a null-coalescing sentinel of -1 would tie or invert this", async () => {
    const pool = makeHealthPool();
    queryOwnerUploadsMock.mockResolvedValueOnce([
      backupRecord("unconfirmed", null),
      backupRecord("confirmed-negative", -5),
    ]);

    const result = await findCodexBackupUploads(pool, OWNER_ADDRESS);

    expect(result.map((r) => r.id)).toEqual(["confirmed-negative", "unconfirmed"]);
  });

  it("resolves an empty array (not an error) when zero codex-backup matches exist, even with other uploads present", async () => {
    const pool = makeHealthPool();
    queryOwnerUploadsMock.mockResolvedValueOnce([
      nonBackupRecord("plain-upload-1", 100),
      nonBackupRecord("plain-upload-2", 300),
    ]);

    await expect(findCodexBackupUploads(pool, OWNER_ADDRESS)).resolves.toEqual([]);
  });
});
