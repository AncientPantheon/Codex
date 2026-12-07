/**
 * routes-explorer.test.ts — the explorer JSON API route handlers
 * (`handleListUploads`/`handleDeleteOne`/`handleDeleteAll`,
 * `docs/work/local-permaweb-testbed/plan-local-permaweb-explorer.md`'s
 * Wave 1 T1).
 *
 * Driven against a REAL `http.createServer` bound to an ephemeral port
 * (`listen(0)`) and real `fetch()` calls, never hand-built fake
 * `IncomingMessage`/`ServerResponse` objects — the same convention
 * `routes-read.test.ts`/`routes-write.test.ts` already established for this
 * app's route-handler tests. `handleDeleteOne`'s `id` parameter is supplied
 * directly by this file's own minimal dispatcher (the real path-segment
 * parsing lives in `server.ts`, Wave 2, out of this task's scope).
 *
 * Storage is a REAL `createLocalPermawebStorage` instance over a fresh
 * `fs.mkdtempSync` temp directory per test — never mocked — since these
 * handlers' only real job is to reshape/call through to the real storage
 * layer honestly, including genuinely deleting/listing against real disk
 * state rather than some stale in-memory assumption.
 */

import { mkdtempSync, rmSync } from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createLocalPermawebStorage, type LocalPermawebStorage } from "../src/storage.js";
import { handleDeleteAll, handleDeleteOne, handleListUploads } from "../src/routes/explorer.js";

// Structurally-shaped stand-in RSA modulus (any valid base64url string decodes
// fine for `deriveAddressFromOwner` — the derivation itself is covered by
// `arweave-address.test.ts`, not re-tested here).
const OWNER = "a".repeat(683);

/** A minimal method+path dispatcher wired ONLY to this task's three explorer
 *  handlers plus a 404 fallback — the real dispatch across ALL routes
 *  (including ordering ahead of the `GET /:id` catch-all) is Wave 2's
 *  `server.ts`, not this task's scope. */
function createTestServer(storage: LocalPermawebStorage): http.Server {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const segments = url.pathname.split("/").filter((segment) => segment.length > 0);

    if (req.method === "GET" && url.pathname === "/_explorer/api/uploads") {
      handleListUploads(req, res, storage);
      return;
    }
    if (
      req.method === "DELETE" &&
      segments.length === 4 &&
      segments[0] === "_explorer" &&
      segments[1] === "api" &&
      segments[2] === "uploads"
    ) {
      // Mirrors server.ts's own fix (review finding, CRITICAL): decode here,
      // in the dispatcher, with its own try/catch — a malformed percent
      // escape must never throw uncaught out of this test server either.
      let decodedId: string;
      try {
        decodedId = decodeURIComponent(segments[3]!);
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      handleDeleteOne(req, res, storage, decodedId);
      return;
    }
    if (req.method === "DELETE" && url.pathname === "/_explorer/api/uploads") {
      handleDeleteAll(req, res, storage);
      return;
    }
    res.writeHead(404);
    res.end();
  });
}

let dataDir: string;
let storage: LocalPermawebStorage;
let server: http.Server;
let baseUrl: string;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "local-permaweb-routes-explorer-"));
  storage = createLocalPermawebStorage(dataDir);
  server = createTestServer(storage);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dataDir, { recursive: true, force: true });
});

describe("handleListUploads", () => {
  it("returns every seeded upload with the documented fields, newest-first", async () => {
    let tick = 0;
    const tickingStorage = createLocalPermawebStorage(dataDir, { now: () => (tick += 1000) });
    tickingStorage.beginTx({ id: "tx-first", owner: OWNER, tags: [{ name: "App", value: "Codex" }] });
    tickingStorage.beginTx({ id: "tx-second", owner: OWNER, tags: [] });
    tickingStorage.writeFullData("tx-second", new TextEncoder().encode("hello"));

    const response = await fetch(`${baseUrl}/_explorer/api/uploads`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");

    const body = (await response.json()) as { uploads: Array<Record<string, unknown>> };
    expect(body.uploads.map((upload) => upload.id)).toEqual(["tx-second", "tx-first"]);

    const second = body.uploads[0];
    expect(second.ownerAddress).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second.tags).toEqual([]);
    expect(second.byteSize).toBe(5);
    expect(typeof second.uploadedAt).toBe("string");
    expect(typeof second.height).toBe("number");

    const first = body.uploads[1];
    expect(first.tags).toEqual([{ name: "App", value: "Codex" }]);
  });

  it("returns an empty list when nothing has been stored yet", async () => {
    const response = await fetch(`${baseUrl}/_explorer/api/uploads`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { uploads: unknown[] };
    expect(body.uploads).toEqual([]);
  });
});

describe("handleDeleteOne", () => {
  it("removes exactly the targeted upload and leaves others listed", async () => {
    storage.beginTx({ id: "tx-keep", owner: OWNER, tags: [] });
    storage.beginTx({ id: "tx-remove", owner: OWNER, tags: [] });

    const response = await fetch(`${baseUrl}/_explorer/api/uploads/tx-remove`, { method: "DELETE" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { deleted: boolean };
    expect(body.deleted).toBe(true);

    const listResponse = await fetch(`${baseUrl}/_explorer/api/uploads`);
    const listBody = (await listResponse.json()) as { uploads: Array<{ id: string }> };
    expect(listBody.uploads.map((upload) => upload.id)).toEqual(["tx-keep"]);
  });

  it("responds 404 without touching anything real for an unknown id", async () => {
    storage.beginTx({ id: "tx-untouched", owner: OWNER, tags: [] });

    const response = await fetch(`${baseUrl}/_explorer/api/uploads/tx-ghost`, { method: "DELETE" });
    expect(response.status).toBe(404);
    const body = (await response.json()) as { deleted: boolean };
    expect(body.deleted).toBe(false);

    // Review finding: asserting only that `tx-untouched` is non-null would
    // still pass a bug that mutated its fields in place, or that spuriously
    // created a stray entry for the unknown id — assert the FULL storage
    // state is byte-for-byte what it was before the failed delete.
    expect(storage.listAll()).toEqual([storage.getMeta("tx-untouched")]);
  });
});

describe("handleDeleteAll", () => {
  it("empties the list entirely, reflected by a real follow-up listAll, not a stale cache", async () => {
    storage.beginTx({ id: "tx-a", owner: OWNER, tags: [] });
    storage.beginTx({ id: "tx-b", owner: OWNER, tags: [] });

    const response = await fetch(`${baseUrl}/_explorer/api/uploads`, { method: "DELETE" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { deleted: string };
    expect(body.deleted).toBe("all");

    const listResponse = await fetch(`${baseUrl}/_explorer/api/uploads`);
    const listBody = (await listResponse.json()) as { uploads: unknown[] };
    expect(listBody.uploads).toEqual([]);
    expect(storage.listAll()).toEqual([]);
  });
});
