/**
 * routes-read.test.ts — the read-side HTTP route handlers (`handleGetById`,
 * `handleGraphQL`).
 *
 * STRATEGY — the STRONGER of the two options T3's plan line offers: rather
 * than hand-asserting this server's JSON output against a literal reading of
 * `query.ts`'s doc comment, this file runs a REAL `http.Server` wrapping
 * these two handlers on an ephemeral port, then drives it with the REAL,
 * shipped `queryOwnerUploads`/`queryUploadsByTag` (both exported from
 * `@ancientpantheon/arweave-core`'s public barrel) and `queryUploadById`
 * (NOT exported from the barrel — reached via the same relative-source-path
 * convention `tests/arweave-address.test.ts` already established for
 * `TEST_KEYFILE`) through a REAL `createGatewayPool` pointed at that real
 * server over real HTTP. If this server's GraphQL responses did not satisfy
 * `parsePage`'s real validation, these real production functions would
 * throw — proving genuine wire compatibility, not just a hand-read shape
 * match.
 *
 * Every regression this guards is user-visible: a wrong cursor convention
 * silently drops or duplicates restored uploads; a leaked owner filter
 * exposes another account's backup to a restore; a non-streaming `GET /:id`
 * would reintroduce the exact memory-growth bug the design doc calls out for
 * large payloads.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createGatewayPool,
  queryOwnerUploads,
  queryUploadsByTag,
  TAG_APP_NAME,
  TAG_CODEX_OWNER,
  DEFAULT_APP_NAME,
} from "@ancientpantheon/arweave-core";
// `queryUploadById` is NOT re-exported from the package's public barrel
// (its `exports` map only exposes `dist/index.js`) — reached the same way
// `tests/arweave-address.test.ts` already reaches `TEST_KEYFILE`: a direct
// relative path into the sibling package's own source tree.
import { queryUploadById } from "../../../packages/arweave-core/src/rebuild/query.js";

import { createLocalPermawebStorage, type LocalPermawebStorage } from "../src/storage.js";
import { deriveAddressFromOwner } from "../src/arweaveAddress.js";
import { handleGetById, handleGraphQL } from "../src/routes/read.js";

const instantSleep = async (): Promise<void> => {};

/** A structurally-plausible 683-char stand-in RSA modulus — the derivation
 *  itself is cross-checked elsewhere (`tests/arweave-address.test.ts`); this
 *  file only needs two OWNERS that derive to two DIFFERENT addresses. */
const OWNER_1 = "a".repeat(683);
const OWNER_2 = "b".repeat(683);
const OWNER_ADDRESS_1 = deriveAddressFromOwner(OWNER_1);
const OWNER_ADDRESS_2 = deriveAddressFromOwner(OWNER_2);

/** A canonical 43-char base64url id (`[A-Za-z0-9_-]{43}`) — `parsePage`'s
 *  real `isCanonicalAddress` gate rejects anything shorter/non-conforming,
 *  so every seeded tx id must actually satisfy it. */
const id = (label: string): string => label.padEnd(43, "0");

let dataDir: string;
let storage: LocalPermawebStorage;
let server: Server;
let baseUrl: string;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "local-permaweb-read-"));
  storage = createLocalPermawebStorage(dataDir);

  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.pathname === "/graphql") {
      void handleGraphQL(req, res, storage);
      return;
    }
    handleGetById(req, res, storage);
  });

  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dataDir, { recursive: true, force: true });
});

function pool() {
  return createGatewayPool({ endpoints: [baseUrl], sleep: instantSleep });
}

describe("handleGetById", () => {
  it("returns 404 for an id that was never created", async () => {
    const response = await fetch(`${baseUrl}/${id("unknown-tx")}`);
    expect(response.status).toBe(404);
  });

  it("streams back a known id's content byte-for-byte", async () => {
    storage.beginTx({ id: id("tx-bytes"), owner: OWNER_1, tags: [] });
    const payload = new TextEncoder().encode("local permaweb read-side bytes");
    storage.writeFullData(id("tx-bytes"), payload);

    const response = await fetch(`${baseUrl}/${id("tx-bytes")}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    const body = new Uint8Array(await response.arrayBuffer());
    expect(Buffer.from(body).equals(Buffer.from(payload))).toBe(true);
  });
});

describe("handleGraphQL — the three real arweave-core query shapes", () => {
  beforeEach(() => {
    // Three uploads for OWNER_1 (so pagination has something to paginate
    // over), all carrying the SAME App-Name + Codex-Owner tag pair
    // `queryOwnerUploads` itself always filters by. One of them ALSO carries
    // a `Shared-Tag` tag value shared with an OWNER_2 upload, so
    // `queryUploadsByTag`'s cross-owner reach can be proven distinct from
    // `queryOwnerUploads`'s owner-scoped one.
    storage.beginTx({
      id: id("tx-owner1-a"),
      owner: OWNER_1,
      tags: [
        { name: TAG_APP_NAME, value: DEFAULT_APP_NAME },
        { name: TAG_CODEX_OWNER, value: OWNER_ADDRESS_1 },
        { name: "Shared-Tag", value: "shared-value" },
      ],
    });
    storage.beginTx({
      id: id("tx-owner1-b"),
      owner: OWNER_1,
      tags: [
        { name: TAG_APP_NAME, value: DEFAULT_APP_NAME },
        { name: TAG_CODEX_OWNER, value: OWNER_ADDRESS_1 },
      ],
    });
    storage.beginTx({
      id: id("tx-owner1-c"),
      owner: OWNER_1,
      tags: [
        { name: TAG_APP_NAME, value: DEFAULT_APP_NAME },
        { name: TAG_CODEX_OWNER, value: OWNER_ADDRESS_1 },
      ],
    });
    // A DIFFERENT owner's upload, carrying the same Shared-Tag value but a
    // DIFFERENT Codex-Owner tag value — must never surface in OWNER_1's
    // `queryOwnerUploads` results.
    storage.beginTx({
      id: id("tx-owner2-a"),
      owner: OWNER_2,
      tags: [
        { name: TAG_APP_NAME, value: DEFAULT_APP_NAME },
        { name: TAG_CODEX_OWNER, value: OWNER_ADDRESS_2 },
        { name: "Shared-Tag", value: "shared-value" },
      ],
    });
  });

  it("queryUploadById resolves the real stored tx by id, including its tags", async () => {
    const record = await queryUploadById(pool(), id("tx-owner1-a"));
    expect(record).not.toBeNull();
    expect(record!.id).toBe(id("tx-owner1-a"));
    expect(record!.tags).toEqual(
      expect.arrayContaining([{ name: "Shared-Tag", value: "shared-value" }]),
    );
  });

  it("queryUploadById resolves null for an id that was never created", async () => {
    const record = await queryUploadById(pool(), id("tx-never-created"));
    expect(record).toBeNull();
  });

  it(
    "queryOwnerUploads paginates across multiple small pages (forcing real " +
      "first/after cursor traffic) and returns exactly this owner's three uploads",
    async () => {
      const records = await queryOwnerUploads(pool(), OWNER_ADDRESS_1, { pageSize: 1 });

      expect(records).toHaveLength(3);
      expect(new Set(records.map((r) => r.id))).toEqual(
        new Set([id("tx-owner1-a"), id("tx-owner1-b"), id("tx-owner1-c")]),
      );
    },
  );

  it("queryOwnerUploads never leaks a different owner's upload", async () => {
    const records = await queryOwnerUploads(pool(), OWNER_ADDRESS_1, { pageSize: 10 });
    expect(records.find((r) => r.id === id("tx-owner2-a"))).toBeUndefined();
  });

  it("queryUploadsByTag returns matches from MULTIPLE owners (no owner filter applied)", async () => {
    const records = await queryUploadsByTag(pool(), "Shared-Tag", "shared-value", { first: 10 });

    const ids = records.map((r) => r.id);
    expect(ids).toEqual(
      expect.arrayContaining([id("tx-owner1-a"), id("tx-owner2-a")]),
    );
  });
});
