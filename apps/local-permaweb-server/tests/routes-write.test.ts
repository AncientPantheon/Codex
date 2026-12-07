/**
 * routes-write.test.ts — the write-side HTTP route handlers
 * (`handleTxAnchor`/`handlePrice`/`handlePostTx`/`handlePostChunk`).
 *
 * Driven against a REAL `http.createServer` bound to an ephemeral port
 * (`listen(0)`) and real `fetch()` calls, never hand-built fake
 * `IncomingMessage`/`ServerResponse` objects: these handlers' only real job is
 * to parse a genuine HTTP request the same way arweave-js's own client sends
 * one (JSON body, `content-type: application/json`, see
 * `node_modules/arweave/node/lib/api.js`) and respond with the exact status
 * codes `transaction-uploader.js` checks for — a real request/response round
 * trip exercises that parsing honestly, where a fake `req`/`res` pair would
 * risk silently matching whatever shape the handler happens to read rather
 * than what a real client actually sends over the wire.
 *
 * Storage is a REAL `createLocalPermawebStorage` instance over a fresh
 * `fs.mkdtempSync` temp directory per test — never mocked — since this route
 * layer's only real job is correctly calling the real storage layer.
 */

import { mkdtempSync, rmSync } from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createLocalPermawebStorage, type LocalPermawebStorage } from "../src/storage.js";
import { handlePostChunk, handlePostTx, handlePrice, handleTxAnchor } from "../src/routes/write.js";

// Structurally-shaped stand-in RSA modulus (any valid base64url string decodes
// fine for `deriveAddressFromOwner` — the derivation itself is covered by
// Wave 1's own `arweave-address.test.ts`, not re-tested here).
const OWNER = "a".repeat(683);

function b64url(bytes: Uint8Array | Buffer): string {
  return Buffer.from(bytes).toString("base64url");
}

function b64urlStr(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

/** A minimal method+path dispatcher wired ONLY to this task's four write
 *  handlers plus a 404 fallback — the real dispatch across ALL routes
 *  (including the read side) is Wave 3's `server.ts`, not this task's scope. */
function createTestServer(storage: LocalPermawebStorage): http.Server {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/tx_anchor") {
      handleTxAnchor(req, res);
      return;
    }
    if (req.method === "GET" && url.pathname.startsWith("/price/")) {
      handlePrice(req, res);
      return;
    }
    if (req.method === "POST" && url.pathname === "/tx") {
      void handlePostTx(req, res, storage);
      return;
    }
    if (req.method === "POST" && url.pathname === "/chunk") {
      void handlePostChunk(req, res, storage);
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
  dataDir = mkdtempSync(join(tmpdir(), "local-permaweb-routes-write-"));
  storage = createLocalPermawebStorage(dataDir);
  server = createTestServer(storage);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dataDir, { recursive: true, force: true });
});

async function readStreamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

describe("GET /tx_anchor", () => {
  it("responds 200 text/plain with a fixed 43-char base64url-alphabet string", async () => {
    const res = await fetch(`${baseUrl}/tx_anchor`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const body = await res.text();
    expect(body).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("GET /price/:bytes", () => {
  it("responds 200 text/plain with a decimal Winston string that grows with byte count", async () => {
    const small = await fetch(`${baseUrl}/price/10`);
    expect(small.status).toBe(200);
    expect(small.headers.get("content-type")).toContain("text/plain");
    const smallBody = await small.text();
    expect(smallBody).toMatch(/^\d+$/);

    const large = await fetch(`${baseUrl}/price/1000000`);
    const largeBody = await large.text();
    expect(largeBody).toMatch(/^\d+$/);

    // A real caller's fee-cap logic depends on price actually scaling with
    // size — a hardcoded flat quote would make a bigger upload look free.
    expect(BigInt(largeBody)).toBeGreaterThan(BigInt(smallBody));
  });
});

describe("POST /tx — small payload (data included)", () => {
  it("round-trips byte-for-byte via storage.getDataStream and decodes tags", async () => {
    const payload = new TextEncoder().encode("hello, local permaweb");

    const res = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "tx-small",
        owner: OWNER,
        data_root: "root-small",
        data: b64url(payload),
        tags: [{ name: b64urlStr("App-Name"), value: b64urlStr("Codex") }],
      }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});

    const stream = storage.getDataStream("tx-small");
    expect(stream).not.toBeNull();
    const roundTripped = await readStreamToBuffer(stream!);
    expect(roundTripped.equals(Buffer.from(payload))).toBe(true);

    const meta = storage.getMeta("tx-small");
    expect(meta!.tags).toEqual([{ name: "App-Name", value: "Codex" }]);
  });
});

describe("POST /tx (zero data) + POST /chunk", () => {
  it("reconstructs the full payload via storage.getDataStream from chunked /chunk POSTs", async () => {
    const chunk1 = new Uint8Array([1, 2, 3, 4]);
    const chunk2 = new Uint8Array([5, 6, 7, 8]);
    const dataRoot = "root-chunked";

    const txRes = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "tx-chunked",
        owner: OWNER,
        data_root: dataRoot,
        data: "",
        tags: [],
      }),
    });
    expect(txRes.status).toBe(200);

    // Posted out of order, mirroring a real uploader's lack of ordering
    // guarantees — `offset` is each chunk's own last-byte index.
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

    const stream = storage.getDataStream("tx-chunked");
    const full = await readStreamToBuffer(stream!);
    expect([...full]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe("POST /chunk — unknown data_root", () => {
  it("responds 400, not 500 or a crash, and the server keeps serving requests afterward", async () => {
    const res = await fetch(`${baseUrl}/chunk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        data_root: "never-posted-root",
        data_size: "4",
        data_path: "",
        chunk: b64url(new Uint8Array([1, 2, 3, 4])),
        offset: 4,
      }),
    });

    expect(res.status).toBe(400);

    // Prove the process is still healthy, not merely that this one response
    // happened to carry 400 before a crash.
    const anchorRes = await fetch(`${baseUrl}/tx_anchor`);
    expect(anchorRes.status).toBe(200);
  });
});

describe("POST /tx — duplicate id", () => {
  it("responds 400 with the thrown beginTx message, never a 500", async () => {
    const body = JSON.stringify({
      id: "tx-dup",
      owner: OWNER,
      data_root: "root-dup",
      data: "",
      tags: [],
    });

    const first = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    expect(first.status).toBe(200);

    const second = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    expect(second.status).toBe(400);
    const secondJson = (await second.json()) as { error: string };
    expect(secondJson.error).toMatch(/tx-dup/);
  });
});

describe("POST /tx — tag decoding", () => {
  it("round-trips a real multi-byte (non-ASCII) tag value correctly", async () => {
    const nonAsciiValue = "héllo wörld 日本語";

    const res = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "tx-unicode-tag",
        owner: OWNER,
        data_root: "root-unicode",
        data: "",
        tags: [{ name: b64urlStr("Codex-Label"), value: b64urlStr(nonAsciiValue) }],
      }),
    });
    expect(res.status).toBe(200);

    const meta = storage.getMeta("tx-unicode-tag");
    expect(meta!.tags).toEqual([{ name: "Codex-Label", value: nonAsciiValue }]);
  });
});

// Review finding (local-permaweb-testbed, CRITICAL, 3-lens agreement):
// previously only the `storage.beginTx` call inside `handlePostTx` was
// wrapped in try/catch — a malformed JSON body (or any other failure in
// the rest of the handler) threw out of an unawaited async call
// (`server.ts`'s own `void handlePostTx(...)`), becoming an unhandled
// promise rejection that is FATAL by default on Node >=20, crashing the
// whole long-lived server for every other request, not just the bad one.
// Both handlers now wrap their entire body. The real proof this test
// needs is not just "the response is 400" — it's that the SERVER PROCESS
// ITSELF is still alive and serving other requests afterward.
describe("malformed request bodies never crash the server", () => {
  it("POST /tx with invalid JSON responds 400 and the server stays up for the next request", async () => {
    const res = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ this is not valid json",
    });
    expect(res.status).toBe(400);

    // If the earlier request had crashed the process, this would hang/refuse
    // to connect rather than resolve normally.
    const followUp = await fetch(`${baseUrl}/tx_anchor`);
    expect(followUp.status).toBe(200);
  });

  it("POST /chunk with invalid JSON responds 400 and the server stays up for the next request", async () => {
    const res = await fetch(`${baseUrl}/chunk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ also not valid json",
    });
    expect(res.status).toBe(400);

    const followUp = await fetch(`${baseUrl}/tx_anchor`);
    expect(followUp.status).toBe(200);
  });

  it("POST /tx with a non-string tag field responds 400 instead of throwing out of the handler", async () => {
    const res = await fetch(`${baseUrl}/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "tx-bad-tag",
        owner: OWNER,
        data_root: "root-bad-tag",
        data: "",
        tags: [{ name: 12345, value: "whatever" }],
      }),
    });
    expect(res.status).toBe(400);

    const followUp = await fetch(`${baseUrl}/tx_anchor`);
    expect(followUp.status).toBe(200);
  });
});
