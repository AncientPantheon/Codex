/**
 * server-integration.test.ts — the whole server wired together as ONE real
 * running process, proving `createServer`'s dispatch genuinely routes a real
 * client's real requests to the real Wave 1/2 handlers — not just that each
 * handler function works in isolation (already covered by
 * `routes-write.test.ts`/`routes-read.test.ts`) but that `server.ts`'s own
 * method+pathname dispatch table sends each real route to the right handler,
 * with the `GET /:id` catch-all correctly placed LAST so it never shadows
 * `/tx_anchor`, `/price/:bytes`, `/tx`, `/chunk`, or `/graphql`.
 *
 * Everything below is real: a real `http.Server` on a real ephemeral port,
 * real `fetch()` calls, a real `createLocalPermawebStorage` over a real temp
 * directory (built internally by `createServer`), and (for the GraphQL
 * check) the real, shipped `queryOwnerUploads` through a real
 * `createGatewayPool` pointed at this server over real HTTP — the same
 * "stronger" strategy `routes-read.test.ts` already established: a wrong
 * cursor/shape/owner-filter regression here would make a REAL production
 * consumer throw, not just fail a hand-read shape assertion.
 */

import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createGatewayPool,
  queryOwnerUploads,
  TAG_APP_NAME,
  TAG_CODEX_OWNER,
  DEFAULT_APP_NAME,
} from "@ancientpantheon/arweave-core";

import { deriveAddressFromOwner } from "../src/arweaveAddress.js";
import { createServer } from "../src/server.js";

const instantSleep = async (): Promise<void> => {};

function b64url(bytes: Uint8Array | Buffer): string {
  return Buffer.from(bytes).toString("base64url");
}

function b64urlStr(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

// Structurally-shaped stand-in RSA modulus — same convention
// `routes-write.test.ts`/`routes-read.test.ts` already use; the derivation
// itself is cross-checked elsewhere (`arweave-address.test.ts`).
const OWNER = "c".repeat(683);
const OWNER_ADDRESS = deriveAddressFromOwner(OWNER);

// A canonical 43-char base64url id — `queryOwnerUploads`'s real `parsePage`
// rejects anything shorter/non-conforming via `isCanonicalAddress`.
const TX_ID = "tx-server-integration".padEnd(43, "0");

let dataDir: string;
let server: Server;
let baseUrl: string;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "local-permaweb-server-integration-"));
  server = createServer({ dataDir });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dataDir, { recursive: true, force: true });
});

describe("createServer — full real server, real requests", () => {
  it("routes a real small-payload /tx POST, /tx_anchor, /price, GET /:id, and /graphql all correctly through one dispatcher", async () => {
    const payload = new TextEncoder().encode("the whole local permaweb server, wired together");

    const txRes = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: TX_ID,
        owner: OWNER,
        data_root: "server-integration-root",
        data: b64url(payload),
        tags: [
          { name: b64urlStr(TAG_APP_NAME), value: b64urlStr(DEFAULT_APP_NAME) },
          { name: b64urlStr(TAG_CODEX_OWNER), value: b64urlStr(OWNER_ADDRESS) },
        ],
      }),
    });
    expect(txRes.status).toBe(200);

    const anchorRes = await fetch(`${baseUrl}/tx_anchor`);
    expect(anchorRes.status).toBe(200);
    expect(await anchorRes.text()).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const priceRes = await fetch(`${baseUrl}/price/100`);
    expect(priceRes.status).toBe(200);
    expect(await priceRes.text()).toMatch(/^\d+$/);

    const byIdRes = await fetch(`${baseUrl}/${TX_ID}`);
    expect(byIdRes.status).toBe(200);
    const bytes = new Uint8Array(await byIdRes.arrayBuffer());
    expect(Buffer.from(bytes).equals(Buffer.from(payload))).toBe(true);

    const pool = createGatewayPool({ endpoints: [baseUrl], sleep: instantSleep });
    const records = await queryOwnerUploads(pool, OWNER_ADDRESS);
    expect(records.map((r) => r.id)).toContain(TX_ID);
  });

  it("responds 404 for an unmatched method against a known path (the catch-all never swallows it)", async () => {
    const res = await fetch(`${baseUrl}/tx_anchor`, { method: "PUT" });
    expect(res.status).toBe(404);
  });

  // Debug session (the bare root had no route at all, so a browser visiting
  // `http://localhost:<port>` directly — the natural thing to do, and what
  // the LocalHost dashboard's own generic "open" link always points at,
  // since it has no concept of a sub-path — got a 404 plain-text response
  // that reads as "nothing appeared"). `GET /` now redirects to the real,
  // human-browsable page at `/_explorer` instead of 404ing.
  it("GET / redirects to /_explorer instead of 404ing", async () => {
    const res = await fetch(`${baseUrl}/`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/_explorer");
  });

  // Review finding (local-permaweb-testbed): this file's OWN doc comment
  // already claimed to prove `/chunk` is dispatched correctly through the
  // real server, but no test here ever actually requested `/chunk` — only
  // `routes-write.test.ts` exercised `handlePostChunk`, through ITS OWN
  // hand-built local dispatcher, never through `server.ts`'s real
  // `createServer` dispatch table. A real wiring bug in `/chunk`'s branch
  // (swapped, dropped, or shadowed by the `GET /:id` catch-all) would have
  // passed this whole suite untouched. This test closes that gap.
  it("routes a real zero-data /tx POST + real /chunk POSTs through the ACTUAL createServer dispatcher, reconstructing the payload", async () => {
    const chunk1 = new Uint8Array([10, 20, 30, 40]);
    const chunk2 = new Uint8Array([50, 60, 70, 80]);
    const dataRoot = "server-integration-chunked-root";
    const chunkedId = "tx-server-integration-chunked".padEnd(43, "0");

    const txRes = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: chunkedId,
        owner: OWNER,
        data_root: dataRoot,
        data: "",
        tags: [],
      }),
    });
    expect(txRes.status).toBe(200);

    // Out of order and through the REAL /chunk route — not the test-local
    // dispatcher `routes-write.test.ts` uses for the same scenario.
    const chunkRes2 = await fetch(`${baseUrl}/chunk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data_root: dataRoot, data_size: "8", data_path: "", chunk: b64url(chunk2), offset: 8 }),
    });
    expect(chunkRes2.status).toBe(200);

    const chunkRes1 = await fetch(`${baseUrl}/chunk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data_root: dataRoot, data_size: "8", data_path: "", chunk: b64url(chunk1), offset: 4 }),
    });
    expect(chunkRes1.status).toBe(200);

    const byIdRes = await fetch(`${baseUrl}/${chunkedId}`);
    expect(byIdRes.status).toBe(200);
    const reconstructed = new Uint8Array(await byIdRes.arrayBuffer());
    expect(Buffer.from(reconstructed).equals(Buffer.concat([Buffer.from(chunk1), Buffer.from(chunk2)]))).toBe(true);
  });
});
