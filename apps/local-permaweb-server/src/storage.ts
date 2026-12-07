/**
 * `createLocalPermawebStorage` — persistent, streaming-safe per-transaction
 * disk storage, the foundation the whole local permaweb server is built on
 * (`docs/work/local-permaweb-testbed/design.md`'s "Persistence, for real
 * stress-testing of large uploads" section).
 *
 * LAYOUT: one subdirectory per tx id under `dataDir`
 * (`{dataDir}/{id}/meta.json` + `{dataDir}/{id}/data.bin`). The payload is
 * ALWAYS a plain file on disk, written via explicit-position
 * `fs.openSync`/`fs.writeSync` (chunked path) or a single `fs.writeFileSync`
 * (small-payload path) — never buffered whole in this module's own memory,
 * and read back via `fs.createReadStream` — so a 100GB test upload costs
 * disk, never Node heap, on either side of the round trip.
 *
 * OFFSET-ADDRESSED CHUNK WRITES: `writeDataChunk`'s `offset` is the real wire
 * convention each `/chunk` POST body already self-describes — the chunk's
 * own LAST-byte index, confirmed against
 * `packages/arweave-core/src/upload/localDryRunGateway.ts`'s identical
 * finding for the same real shape — so the chunk's actual start position on
 * disk is `offset - bytes.byteLength`. Writing directly at that position
 * (rather than appending) means chunks may arrive in any order and a retried
 * chunk re-written at an offset already written is a no-op overwrite, never
 * corruption — the same real-gateway semantics `localDryRunGateway.ts`
 * documents.
 *
 * `data_root` vs. `id` indirection: a `/chunk` POST body carries only
 * `data_root`, never the tx `id` (the same real wire shape
 * `localDryRunGateway.ts` found), so `beginTx` records `meta.dataRoot` (when
 * present) into an internal `Map<dataRoot, id>` `resolveIdByDataRoot` reads
 * back — lost on process restart, which is fine: an in-flight chunked
 * upload's `data_root` is only ever looked up while the SAME server process
 * that accepted its `/tx` POST is still running.
 *
 * PATH-TRAVERSAL GUARD (review finding, local-permaweb-testbed): every path
 * this module builds routes through `txDir`, which validates `id` against
 * `SAFE_ID_PATTERN` AND confirms the resolved directory is still strictly
 * inside `dataDir` before returning it — `node:path`'s `join` does NOT
 * confine a `../`-laden second argument to the first, so an unvalidated
 * client-supplied `id` (reachable, unsanitized, from both `POST /tx`'s body
 * and `GET /:id`'s URL-decoded path segment) could otherwise read/write
 * files anywhere the server process has filesystem access. `getMeta`/
 * `getDataStream`/`deleteOne` treat an invalid id exactly like an absent one
 * (return `null`/`false`, never throw) — an attacker probing with a
 * traversal id sees the same honest "not found" a real unknown id gets,
 * revealing nothing about WHY it failed.
 */

import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";

import { deriveAddressFromOwner } from "./arweaveAddress.js";

/** Thrown by `txDir` (and everything built on it) for an `id` that is either
 *  outside the allow-list shape or would resolve outside `dataDir` — review
 *  finding, local-permaweb-testbed: `getMeta`/`getDataStream`/`deleteOne`
 *  catch this and treat it exactly like "not found," never surfacing it as
 *  a distinct error a caller could use to probe what shapes are rejected. */
export class InvalidTxIdError extends Error {
  constructor(public readonly id: string) {
    super(`local-permaweb-server: invalid tx id "${id}"`);
    this.name = "InvalidTxIdError";
  }
}

/** A single Arweave tx tag, decoded to plain strings. */
export interface TxTag {
  name: string;
  value: string;
}

/** The input `beginTx` accepts — exactly what a real `/tx` POST body carries
 *  that this storage layer needs to persist. */
export interface BeginTxMeta {
  id: string;
  owner: string;
  tags: TxTag[];
  dataRoot?: string;
}

/** `meta.json`'s on-disk shape: the input `beginTx` meta plus the fields this
 *  storage layer derives itself. */
export interface StoredTxMeta extends BeginTxMeta {
  /** Derived via `deriveAddressFromOwner(owner)` — never recomputed elsewhere. */
  ownerAddress: string;
  /** ISO timestamp from the (possibly injected) `now()` at `beginTx` time. */
  uploadedAt: string;
  /** This storage instance's own monotonic counter, incremented once per `beginTx`. */
  height: number;
}

/** `getMeta`'s/`listAll`'s return shape: stored meta plus the payload's
 *  current on-disk byte size. */
export interface TxDetails extends StoredTxMeta {
  byteSize: number;
}

export interface CreateLocalPermawebStorageOptions {
  /** Injectable clock for deterministic `uploadedAt` timestamps in tests.
   *  Defaults to `Date.now`. */
  now?: () => number;
}

export interface LocalPermawebStorage {
  beginTx(meta: BeginTxMeta): void;
  resolveIdByDataRoot(dataRoot: string): string | null;
  writeDataChunk(id: string, offset: number, bytes: Uint8Array): void;
  writeFullData(id: string, bytes: Uint8Array): void;
  getMeta(id: string): TxDetails | null;
  getDataStream(id: string): NodeJS.ReadableStream | null;
  listAll(): Array<TxDetails & { id: string }>;
  deleteOne(id: string): boolean;
  deleteAll(): void;
}

export function createLocalPermawebStorage(
  dataDir: string,
  opts: CreateLocalPermawebStorageOptions = {},
): LocalPermawebStorage {
  const now = opts.now ?? Date.now;
  const idByDataRoot = new Map<string, string>();
  let height = 0;

  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
  }

  const resolvedDataDir = resolve(dataDir);
  /** Real Arweave tx/data-item ids are 43-char base64url; this is a local
   *  testbed's own ids too, but kept generous (letters/digits/`_`/`-`, up
   *  to 100 chars) rather than hard-pinning 43 — never anything a path
   *  separator or a `.` could appear in. */
  const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

  /** The single choke point every path this module builds routes through.
   *  Throws `InvalidTxIdError` for anything that fails the allow-list OR
   *  that (even after passing it) would resolve outside `dataDir` — belt
   *  and suspenders: the regex alone already excludes `/`, `\`, and `..`
   *  sequences, but the resolved-prefix check catches anything the regex
   *  was wrong about, on any platform, forever. */
  const txDir = (id: string): string => {
    if (!SAFE_ID_PATTERN.test(id)) {
      throw new InvalidTxIdError(id);
    }
    const dir = resolve(join(dataDir, id));
    if (dir !== resolvedDataDir && !dir.startsWith(resolvedDataDir + sep)) {
      throw new InvalidTxIdError(id);
    }
    return dir;
  };
  const metaPath = (id: string): string => join(txDir(id), "meta.json");
  const dataPath = (id: string): string => join(txDir(id), "data.bin");

  /** Runs `fn`, rethrowing any raw Node `fs` error (EACCES/ENOENT/etc. —
   *  whose `.message` conventionally embeds the resolved absolute path) as
   *  a generic, path-free message — review finding: a caller forwarding
   *  `err.message` verbatim to an HTTP response must never leak this
   *  server's install path. Deliberate errors this module throws itself
   *  (`InvalidTxIdError`, the "already exists" / "no beginTx directory"
   *  messages below) are constructed with no path interpolation and are
   *  safe to let through unchanged — this wrapper only needs to guard the
   *  raw `fs` calls, not re-sanitize messages this module already wrote
   *  itself. */
  function sanitizingFsErrors<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof InvalidTxIdError || err instanceof Error && /^local-permaweb-server:/.test(err.message)) {
        throw err;
      }
      throw new Error("local-permaweb-server: storage operation failed");
    }
  }

  /** `InvalidTxIdError` (an unsafe/out-of-bounds `id`) is treated EXACTLY
   *  like "not found" by every read-only lookup — an attacker probing with
   *  a traversal id gets the same honest 404/`null` a genuinely-unknown id
   *  gets, never a distinct signal about why. */
  function readStoredMeta(id: string): StoredTxMeta | null {
    let path: string;
    try {
      path = metaPath(id);
    } catch (err) {
      if (err instanceof InvalidTxIdError) {
        return null;
      }
      throw err;
    }
    if (!existsSync(path)) {
      return null;
    }
    return JSON.parse(readFileSync(path, "utf8")) as StoredTxMeta;
  }

  function getMeta(id: string): TxDetails | null {
    const meta = readStoredMeta(id);
    if (!meta) {
      return null;
    }
    // `dataPath` cannot throw InvalidTxIdError here — `readStoredMeta`
    // already proved `id` resolves safely, via the identical `txDir` call.
    const byteSize = statSync(dataPath(id)).size;
    return { ...meta, byteSize };
  }

  function beginTx(meta: BeginTxMeta): void {
    const dir = txDir(meta.id);
    if (existsSync(dir)) {
      throw new Error(`local-permaweb-server: tx "${meta.id}" already exists`);
    }
    sanitizingFsErrors(() => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(dataPath(meta.id), new Uint8Array(0));

      height += 1;
      const stored: StoredTxMeta = {
        ...meta,
        ownerAddress: deriveAddressFromOwner(meta.owner),
        uploadedAt: new Date(now()).toISOString(),
        height,
      };
      writeFileSync(metaPath(meta.id), JSON.stringify(stored), "utf8");
    });

    if (meta.dataRoot) {
      idByDataRoot.set(meta.dataRoot, meta.id);
    }
  }

  function resolveIdByDataRoot(dataRoot: string): string | null {
    return idByDataRoot.get(dataRoot) ?? null;
  }

  function writeDataChunk(id: string, offset: number, bytes: Uint8Array): void {
    const dir = txDir(id);
    if (!existsSync(dir)) {
      throw new Error(`local-permaweb-server: no beginTx directory for tx "${id}"`);
    }
    sanitizingFsErrors(() => {
      const position = offset - bytes.byteLength;
      const fd = openSync(dataPath(id), "r+");
      try {
        writeSync(fd, bytes, 0, bytes.byteLength, position);
      } finally {
        closeSync(fd);
      }
    });
  }

  function writeFullData(id: string, bytes: Uint8Array): void {
    sanitizingFsErrors(() => {
      writeFileSync(dataPath(id), bytes);
    });
  }

  function getDataStream(id: string): NodeJS.ReadableStream | null {
    let path: string;
    try {
      path = dataPath(id);
    } catch (err) {
      if (err instanceof InvalidTxIdError) {
        return null;
      }
      throw err;
    }
    if (!existsSync(path)) {
      return null;
    }
    return createReadStream(path);
  }

  function listAll(): Array<TxDetails & { id: string }> {
    if (!existsSync(dataDir)) {
      return [];
    }
    const ids = readdirSync(dataDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    const entries = ids
      .map((id) => getMeta(id))
      .filter((entry): entry is TxDetails => entry !== null);

    // Newest-first: primarily by `uploadedAt`, tie-broken by `height`
    // (strictly monotonic per `beginTx` call) so entries created within the
    // same clock tick still order by creation order, not arbitrarily.
    entries.sort((a, b) => {
      const byTime = new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime();
      return byTime !== 0 ? byTime : b.height - a.height;
    });

    return entries;
  }

  function deleteOne(id: string): boolean {
    let dir: string;
    try {
      dir = txDir(id);
    } catch (err) {
      if (err instanceof InvalidTxIdError) {
        return false;
      }
      throw err;
    }
    if (!existsSync(dir)) {
      return false;
    }
    rmSync(dir, { recursive: true, force: true });
    for (const [dataRoot, storedId] of idByDataRoot) {
      if (storedId === id) {
        idByDataRoot.delete(dataRoot);
      }
    }
    return true;
  }

  function deleteAll(): void {
    rmSync(dataDir, { recursive: true, force: true });
    mkdirSync(dataDir, { recursive: true });
    idByDataRoot.clear();
  }

  return {
    beginTx,
    resolveIdByDataRoot,
    writeDataChunk,
    writeFullData,
    getMeta,
    getDataStream,
    listAll,
    deleteOne,
    deleteAll,
  };
}
