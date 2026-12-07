/**
 * storage.test.ts — the persistent, streaming-safe per-transaction storage
 * layer (`createLocalPermawebStorage`).
 *
 * Every test here guards a specific real-world failure mode the design doc
 * calls out directly: a large-upload test is only honest if chunks really
 * land at their own byte offsets (not an append-ordered list, which would
 * silently corrupt any upload whose chunks arrive out of order or get
 * retried); a restore test is only honest if deletion/listing reflect real
 * disk state, not an in-memory illusion that forgets everything on reload.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createLocalPermawebStorage, type LocalPermawebStorage } from "../src/storage.js";

let dataDir: string;
let storage: LocalPermawebStorage;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "local-permaweb-storage-"));
  storage = createLocalPermawebStorage(dataDir);
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

const OWNER = "a".repeat(683); // structurally-shaped stand-in modulus; derivation itself is covered elsewhere

describe("beginTx + writeFullData + getMeta + getDataStream", () => {
  it("round-trips a small payload byte-for-byte via the single-/tx/-call path", async () => {
    storage.beginTx({ id: "tx-small", owner: OWNER, tags: [{ name: "App", value: "Codex" }] });
    const payload = new TextEncoder().encode("hello, local permaweb");
    storage.writeFullData("tx-small", payload);

    const meta = storage.getMeta("tx-small");
    expect(meta).not.toBeNull();
    expect(meta!.byteSize).toBe(payload.byteLength);
    expect(meta!.ownerAddress).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const stream = storage.getDataStream("tx-small");
    expect(stream).not.toBeNull();
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream!) {
      chunks.push(chunk as Uint8Array);
    }
    const roundTripped = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    expect(roundTripped.equals(Buffer.from(payload))).toBe(true);
  });

  it("throws when beginTx is called twice for the same id", () => {
    storage.beginTx({ id: "tx-dup", owner: OWNER, tags: [] });
    expect(() => storage.beginTx({ id: "tx-dup", owner: OWNER, tags: [] })).toThrow();
  });
});

describe("writeDataChunk", () => {
  it("reconstructs the correct full byte sequence when chunks are written out of order", () => {
    storage.beginTx({ id: "tx-chunked", owner: OWNER, tags: [] });

    // Two 4-byte chunks. `offset` is each chunk's own LAST-byte index (the real
    // wire convention, matching localDryRunGateway.ts), so chunk 1 occupies
    // bytes [0,4) with offset=4, chunk 2 occupies bytes [4,8) with offset=8.
    const chunk1 = new Uint8Array([1, 2, 3, 4]);
    const chunk2 = new Uint8Array([5, 6, 7, 8]);

    // Written OUT OF ORDER: chunk 2 (the later offset) lands first.
    storage.writeDataChunk("tx-chunked", 8, chunk2);
    storage.writeDataChunk("tx-chunked", 4, chunk1);

    const full = readFileSync(join(dataDir, "tx-chunked", "data.bin"));
    expect([...full]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("does not corrupt the file when the same offset is written twice", () => {
    storage.beginTx({ id: "tx-repeat", owner: OWNER, tags: [] });
    const chunk = new Uint8Array([9, 9, 9, 9]);

    storage.writeDataChunk("tx-repeat", 4, chunk);
    storage.writeDataChunk("tx-repeat", 4, chunk); // retry of the SAME chunk/offset

    const full = readFileSync(join(dataDir, "tx-repeat", "data.bin"));
    expect([...full]).toEqual([9, 9, 9, 9]);
  });

  it("throws when writing a chunk for an id that never had beginTx called", () => {
    expect(() => storage.writeDataChunk("tx-never-begun", 4, new Uint8Array([1, 2, 3, 4]))).toThrow();
  });
});

describe("resolveIdByDataRoot", () => {
  it("resolves the id beginTx recorded for a given dataRoot", () => {
    storage.beginTx({ id: "tx-with-root", owner: OWNER, tags: [], dataRoot: "root-abc" });
    expect(storage.resolveIdByDataRoot("root-abc")).toBe("tx-with-root");
  });

  it("returns null for a dataRoot no beginTx ever carried", () => {
    expect(storage.resolveIdByDataRoot("never-seen-root")).toBeNull();
  });
});

describe("height", () => {
  it("increases strictly across successive beginTx calls on the same storage instance", () => {
    storage.beginTx({ id: "tx-h1", owner: OWNER, tags: [] });
    storage.beginTx({ id: "tx-h2", owner: OWNER, tags: [] });
    storage.beginTx({ id: "tx-h3", owner: OWNER, tags: [] });

    const h1 = storage.getMeta("tx-h1")!.height;
    const h2 = storage.getMeta("tx-h2")!.height;
    const h3 = storage.getMeta("tx-h3")!.height;

    expect(h2).toBeGreaterThan(h1);
    expect(h3).toBeGreaterThan(h2);
  });
});

describe("listAll / deleteOne / deleteAll", () => {
  it("lists every created tx newest-first", () => {
    let tick = 0;
    const tickingStorage = createLocalPermawebStorage(dataDir, { now: () => (tick += 1000) });

    tickingStorage.beginTx({ id: "tx-first", owner: OWNER, tags: [] });
    tickingStorage.beginTx({ id: "tx-second", owner: OWNER, tags: [] });
    tickingStorage.beginTx({ id: "tx-third", owner: OWNER, tags: [] });

    const all = tickingStorage.listAll();
    expect(all.map((entry) => entry.id)).toEqual(["tx-third", "tx-second", "tx-first"]);
  });

  it("deleteOne removes only the targeted tx and leaves the others intact", () => {
    storage.beginTx({ id: "tx-keep", owner: OWNER, tags: [] });
    storage.beginTx({ id: "tx-remove", owner: OWNER, tags: [] });

    const existed = storage.deleteOne("tx-remove");
    expect(existed).toBe(true);

    expect(storage.getMeta("tx-remove")).toBeNull();
    expect(storage.getMeta("tx-keep")).not.toBeNull();
  });

  it("deleteOne returns false for an id that was never created", () => {
    expect(storage.deleteOne("tx-ghost")).toBe(false);
  });

  it("deleteAll empties every stored tx", () => {
    storage.beginTx({ id: "tx-a", owner: OWNER, tags: [] });
    storage.beginTx({ id: "tx-b", owner: OWNER, tags: [] });

    storage.deleteAll();

    expect(storage.listAll()).toEqual([]);
    expect(storage.getMeta("tx-a")).toBeNull();
    expect(storage.getMeta("tx-b")).toBeNull();
  });
});

describe("unknown id", () => {
  it("getMeta returns null for an id that was never created", () => {
    expect(storage.getMeta("tx-unknown")).toBeNull();
  });

  it("getDataStream returns null for an id that was never created", () => {
    expect(storage.getDataStream("tx-unknown")).toBeNull();
  });
});

// Review finding (local-permaweb-testbed, CRITICAL): `node:path`'s `join`
// does not confine a `../`-laden second argument to its first — an
// unvalidated client-supplied id could otherwise read/write files anywhere
// the server process has filesystem access. Every path this module builds
// now routes through `txDir`'s allow-list + resolved-prefix check.
describe("path-traversal guard", () => {
  const TRAVERSAL_IDS = [
    "../escape",
    "../../etc/passwd",
    "a/../../b",
    "nested/path",
  ];

  it.each(TRAVERSAL_IDS)("getMeta treats a traversal-shaped id %s exactly like an unknown one (null, never throws)", (id) => {
    expect(() => storage.getMeta(id)).not.toThrow();
    expect(storage.getMeta(id)).toBeNull();
  });

  it.each(TRAVERSAL_IDS)("getDataStream treats a traversal-shaped id %s exactly like an unknown one (null, never throws)", (id) => {
    expect(() => storage.getDataStream(id)).not.toThrow();
    expect(storage.getDataStream(id)).toBeNull();
  });

  it.each(TRAVERSAL_IDS)("deleteOne treats a traversal-shaped id %s exactly like an unknown one (false, never throws)", (id) => {
    expect(() => storage.deleteOne(id)).not.toThrow();
    expect(storage.deleteOne(id)).toBe(false);
  });

  it("beginTx REFUSES a traversal-shaped id outright (throws, writes nothing outside dataDir)", () => {
    expect(() => storage.beginTx({ id: "../escape-write", owner: OWNER, tags: [] })).toThrow(
      /invalid tx id/,
    );
    // Prove nothing escaped: dataDir's own parent gained no new sibling.
    const parentDir = join(dataDir, "..");
    expect(readdirSync(parentDir)).not.toContain("escape-write");
  });

  it("a genuinely safe id containing no path separators still round-trips normally (the guard does not over-reject)", () => {
    storage.beginTx({ id: "tx-safe_ID-123", owner: OWNER, tags: [] });
    storage.writeFullData("tx-safe_ID-123", new Uint8Array([1, 2, 3]));
    expect(storage.getMeta("tx-safe_ID-123")).not.toBeNull();
  });
});
