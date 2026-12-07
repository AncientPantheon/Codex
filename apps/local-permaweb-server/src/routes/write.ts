/**
 * Write-side HTTP route handlers — `GET /tx_anchor`, `GET /price/:bytes(/:target)?`,
 * `POST /tx`, `POST /chunk` — speaking the REAL Arweave gateway wire protocol a
 * real `arweave-js` client issues, confirmed directly against
 * `node_modules/arweave/node/lib/transaction-uploader.js` (`postTransaction()`/
 * `uploadChunk()`) and `node_modules/arweave/node/lib/api.js` (JSON body,
 * `content-type: application/json`) this session, not recalled:
 *
 *   - small payload (<=1 chunk): ONE `/tx` POST carries the full tx, `data`
 *     populated, base64url. Any 2xx is treated as success by the real
 *     uploader.
 *   - larger payload: `/tx` POST carries `data` zeroed, followed by one
 *     `/chunk` POST per chunk, body `{data_root, data_size, data_path, chunk,
 *     offset}` (all base64url except `data_size`/`offset`). The real
 *     uploader's own `if (status == 200)` check (not merely 2xx) means a
 *     `/chunk` response must be EXACTLY 200 on success.
 *
 * `data_root` vs. `id` indirection: a `/chunk` body carries only `data_root`,
 * never the tx `id` — the same real wire shape
 * `packages/arweave-core/src/upload/localDryRunGateway.ts` already documents
 * for its own identical finding — so this module resolves the tx id via
 * Wave 1's `storage.resolveIdByDataRoot(data_root)` before writing.
 *
 * Tag/`data`/`chunk` base64url decoding: `@ancientpantheon/arweave-core`
 * deliberately keeps `base64urlEncode`/`base64urlDecode` OFF its public
 * barrel (see that package's `src/index.ts`), and its `package.json`
 * `exports` field has no subpath for `keys/encoding.js` either, so this
 * standalone app cannot import it. Node's built-in `Buffer` `"base64url"`
 * codec is the same unpadded RFC 4648 §5 alphabet, so it decodes any real
 * posted value identically — the same approach this app's own
 * `arweaveAddress.ts` already documents and uses for the owner modulus.
 */

import type { IncomingMessage, ServerResponse } from "node:http";

import type { LocalPermawebStorage, TxTag } from "../storage.js";

/** A structurally-plausible 43-char base64url-alphabet anchor. Fixed, never
 *  derived from any real block history — a local testbed has none — mirroring
 *  `localDryRunGateway.ts`'s own `DRY_RUN_ANCHOR` convention. */
const TX_ANCHOR = "LocalPermawebAnchor".padEnd(43, "0");

/** Flat fixed-formula Winston quote: a base fee plus a per-byte rate. This is
 *  a LOCAL testbed with no real chain economics — the real fee-cap logic a
 *  caller exercises against this lives entirely client-side in
 *  `arweave-core`, already covered by that package's own tests. `bigint`
 *  throughout so a 100GB test upload's byte count never loses precision. */
const BASE_FEE_WINSTON = 10_000_000n;
const RATE_PER_BYTE_WINSTON = 100n;

function base64urlDecodeToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

function base64urlDecodeToString(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Review finding (local-permaweb-testbed): with no cap, a client POSTing
 *  an arbitrarily large body to `/tx` (the small-payload, single-call path
 *  real `/chunk`-based large uploads never take) would have the WHOLE body
 *  buffered in process memory before any validation ran — a memory-
 *  exhaustion DoS independent of the chunked path this server was actually
 *  built to exercise. 64 MiB is comfortably above any real `/tx` JSON body
 *  this server's own write-side ever needs (a large payload always goes
 *  via `/chunk`, whose own per-chunk body is bounded by Arweave's own
 *  chunk-size convention, well under this). */
const MAX_JSON_BODY_BYTES = 64 * 1024 * 1024;

/** Collects and JSON-parses a request body. A real client (`api.js`'s `post`)
 *  always sends a JSON body on `POST /tx`/`POST /chunk`, so an empty body
 *  parses to `{}` rather than throwing. Throws (never silently truncates)
 *  if the body exceeds `MAX_JSON_BODY_BYTES` before it is ever
 *  `Buffer.concat`-ed or parsed. */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new Error("local-permaweb-server: request body too large");
    }
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

/** `GET /tx_anchor` — fixed anchor value, `text/plain`. */
export function handleTxAnchor(_req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, { "content-type": "text/plain" });
  res.end(TX_ANCHOR);
}

/** `GET /price/:bytes` or `GET /price/:bytes/:target` — parses the byte count
 *  straight from the request path (this handler receives no router-parsed
 *  params), responds a decimal Winston string, `text/plain`. An unparseable
 *  byte count is treated as zero bytes rather than erroring — this route's
 *  only real contract is "always returns a decimal Winston quote." */
export function handlePrice(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://localhost");
  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
  const bytesSegment = segments[1];
  const bytes = bytesSegment && /^\d+$/.test(bytesSegment) ? BigInt(bytesSegment) : 0n;
  const price = BASE_FEE_WINSTON + bytes * RATE_PER_BYTE_WINSTON;

  res.writeHead(200, { "content-type": "text/plain" });
  res.end(price.toString());
}

/** `POST /tx` — decodes tags, begins the tx in storage, and (for the
 *  small-payload, single-call path) writes the full posted `data` in one
 *  call. Responds `200`/`{}` on success — the real uploader's own "any 2xx"
 *  expectation for this route — or `400` with the thrown message for a
 *  duplicate `id` (a confused re-POST of an already-complete tx, a client
 *  mistake this server can name, never a 500).
 *
 *  Review finding: the ENTIRE body — `readJsonBody` (malformed JSON, an
 *  oversized body), tag decoding (a non-string `tag.name`/`tag.value`
 *  feeding `Buffer.from`), and `writeFullData` — is now one try/catch, not
 *  just the `beginTx` call. Previously only `beginTx` was guarded, so any
 *  of those other failures threw out of an unawaited `async` call
 *  (`server.ts`'s own dispatch `void`s this function's returned promise),
 *  becoming an unhandled rejection that — Node >=20's default behavior —
 *  crashes the ENTIRE server process for every other in-flight/future
 *  request, not just the one bad one. */
export async function handlePostTx(
  req: IncomingMessage,
  res: ServerResponse,
  storage: LocalPermawebStorage,
): Promise<void> {
  try {
    const body = await readJsonBody(req);

    const rawTags = Array.isArray(body.tags) ? (body.tags as Array<{ name: string; value: string }>) : [];
    const tags: TxTag[] = rawTags.map((tag) => ({
      name: base64urlDecodeToString(tag.name),
      value: base64urlDecodeToString(tag.value),
    }));

    storage.beginTx({
      id: body.id as string,
      owner: body.owner as string,
      tags,
      dataRoot: body.data_root as string | undefined,
    });

    if (typeof body.data === "string" && body.data.length > 0) {
      storage.writeFullData(body.id as string, base64urlDecodeToBytes(body.data));
    }

    sendJson(res, 200, {});
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 400, { error: message });
  }
}

/** `POST /chunk` — resolves the tx `id` from the body's `data_root` (a
 *  `/chunk` body never carries the tx `id` directly, see this module's doc
 *  comment), then writes the decoded chunk at its own `offset`. Responds
 *  EXACTLY `200` on success (the real uploader's strict `status == 200`
 *  check) or `400` if no `beginTx` ever carried that `data_root`, or for
 *  any other failure in the body below — review finding, same reasoning
 *  as `handlePostTx`: the WHOLE handler is one try/catch now, not just the
 *  `resolveIdByDataRoot` miss case, so a malformed body/bad offset can
 *  never become an unhandled rejection that crashes the process. */
export async function handlePostChunk(
  req: IncomingMessage,
  res: ServerResponse,
  storage: LocalPermawebStorage,
): Promise<void> {
  try {
    const body = await readJsonBody(req);
    const dataRoot = body.data_root as string;
    const id = storage.resolveIdByDataRoot(dataRoot);

    if (id === null) {
      sendJson(res, 400, { error: `local-permaweb-server: no beginTx for data_root "${dataRoot}"` });
      return;
    }

    const bytes = base64urlDecodeToBytes(body.chunk as string);
    storage.writeDataChunk(id, Number(body.offset), bytes);

    sendJson(res, 200, {});
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 400, { error: message });
  }
}
