/**
 * server-explorer-integration.test.ts — the explorer page + its three
 * `/_explorer/api/uploads` routes, driven through the REAL `createServer`
 * end to end (`docs/work/local-permaweb-testbed/plan-local-permaweb-explorer.md`'s
 * Wave 2 T2), proving `server.ts`'s dispatch genuinely serves `GET
 * /_explorer` as real HTML and routes the three JSON API calls to Wave 1's
 * `explorer.ts` handlers — not just that each handler works in isolation
 * (already covered by `routes-explorer.test.ts`) but that the real wiring,
 * in the real route order, does the right thing.
 *
 * The specific regression this file exists to catch (topic 1's own review
 * finding G, for `/graphql`, now re-proven here for `/_explorer`): a
 * single-path-segment `GET /_explorer` could be silently swallowed by the
 * `GET /:id` catch-all — which is ALSO single-segment — and answered with a
 * 404 "unknown id" response instead of the real explorer page, if the new
 * routes were ever dispatched after the catch-all instead of before it.
 * This file asserts the POSITIVE (real 200 HTML) rather than merely the
 * absence of a 404, since a 404 for an unrelated reason would otherwise
 * also "pass" a purely negative check.
 *
 * NOTE on "the seeded tx's id" in `GET /_explorer`'s own body: per this
 * task's own file-level contract, `server.ts` serves `EXPLORER_PAGE_HTML`
 * verbatim — a static, pre-built string — never templated with per-request
 * data (that would make it no longer "self-contained"/build-step-free, and
 * `explorerPage.ts` exports a plain `string`, not a function of upload
 * data). A static document therefore can never literally contain a
 * dynamically-seeded tx id. What *can* and must be proven end to end is
 * that the real page (a) is genuinely reachable/real HTML at `GET
 * /_explorer`, not shadowed by the catch-all, (b) textually calls the exact
 * `/_explorer/api/uploads` endpoint its data comes from, and (c) that real
 * endpoint — reached through the SAME real dispatcher — actually carries
 * the seeded id. Together these prove the real page would show the real
 * upload in a real browser, which is the only thing a non-rendering
 * (no-jsdom) integration test can honestly assert about a client-rendered
 * static page.
 */

import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createServer } from "../src/server.js";

function b64url(bytes: Uint8Array | Buffer): string {
  return Buffer.from(bytes).toString("base64url");
}

// Structurally-shaped stand-in RSA modulus — same convention
// `server-integration.test.ts`/`routes-explorer.test.ts` already use.
const OWNER = "e".repeat(683);

// A canonical 43-char base64url id.
const TX_ID = "tx-explorer-integration".padEnd(43, "0");

let dataDir: string;
let server: Server;
let baseUrl: string;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "local-permaweb-explorer-integration-"));
  server = createServer({ dataDir });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dataDir, { recursive: true, force: true });
});

async function seedUpload(): Promise<void> {
  const payload = new TextEncoder().encode("explorer integration payload");
  const txRes = await fetch(`${baseUrl}/tx`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: TX_ID,
      owner: OWNER,
      data_root: "explorer-integration-root",
      data: b64url(payload),
      tags: [],
    }),
  });
  expect(txRes.status).toBe(200);
}

describe("createServer — explorer page + API, wired through the real dispatcher", () => {
  it("serves GET /_explorer as real HTML, with the regression's own negative check: not a 404 'unknown id' response", async () => {
    const res = await fetch(`${baseUrl}/_explorer`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);

    const body = await res.text();
    expect(body).toMatch(/<html/i);
    expect(body).toMatch(/LOCAL TESTBED/i);
    // The negative this test guards against: a shadowed route would answer
    // with this server's own generic 404 text instead of a 200 HTML body.
    expect(body).not.toMatch(/no route for/i);
    // The page must call the exact API endpoint it depends on.
    expect(body).toMatch(/\/_explorer\/api\/uploads/);
  });

  it("lists a real seeded upload via GET /_explorer/api/uploads, deletes it through the real DELETE route, and the deletion is reflected on a follow-up list", async () => {
    await seedUpload();

    const listRes = await fetch(`${baseUrl}/_explorer/api/uploads`);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { uploads: Array<{ id: string }> };
    expect(listBody.uploads.map((u) => u.id)).toContain(TX_ID);

    const deleteRes = await fetch(`${baseUrl}/_explorer/api/uploads/${TX_ID}`, { method: "DELETE" });
    expect(deleteRes.status).toBe(200);
    const deleteBody = (await deleteRes.json()) as { deleted: boolean };
    expect(deleteBody.deleted).toBe(true);

    const afterRes = await fetch(`${baseUrl}/_explorer/api/uploads`);
    const afterBody = (await afterRes.json()) as { uploads: Array<{ id: string }> };
    expect(afterBody.uploads.map((u) => u.id)).not.toContain(TX_ID);
  });

  it("clears every upload via the real DELETE /_explorer/api/uploads route", async () => {
    await seedUpload();

    const clearRes = await fetch(`${baseUrl}/_explorer/api/uploads`, { method: "DELETE" });
    expect(clearRes.status).toBe(200);
    const clearBody = (await clearRes.json()) as { deleted: string };
    expect(clearBody.deleted).toBe("all");

    const afterRes = await fetch(`${baseUrl}/_explorer/api/uploads`);
    const afterBody = (await afterRes.json()) as { uploads: unknown[] };
    expect(afterBody.uploads).toEqual([]);
  });

  // Review finding (local-permaweb-testbed, CRITICAL): a malformed percent
  // escape in the delete-one path (e.g. a lone "%") used to throw a
  // synchronous, uncaught URIError straight out of server.ts's dispatcher —
  // crashing the WHOLE real process, not just failing this one request. The
  // only honest proof this is fixed is against the REAL server, on a REAL
  // port, with the REAL request — exactly like this.
  it("a malformed percent-encoded id on DELETE /_explorer/api/uploads/:id responds 400 and the real server stays alive for the next request", async () => {
    const malformedRes = await fetch(`${baseUrl}/_explorer/api/uploads/%`, { method: "DELETE" });
    expect(malformedRes.status).toBe(400);

    // If the earlier request had actually crashed the process, this would
    // hang or refuse to connect rather than resolve normally.
    const followUp = await fetch(`${baseUrl}/tx_anchor`);
    expect(followUp.status).toBe(200);
  });
});
