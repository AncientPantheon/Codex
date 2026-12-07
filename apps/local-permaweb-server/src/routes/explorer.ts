/**
 * explorer.ts — the explorer JSON API route handlers
 * (`docs/work/local-permaweb-testbed/plan-local-permaweb-explorer.md`'s Wave
 * 1 T1): `GET /_explorer/api/uploads` (list), `DELETE
 * /_explorer/api/uploads/:id` (delete one), `DELETE /_explorer/api/uploads`
 * (delete all) — the JSON data side of the local-only testing convenience
 * design.md's "Topic 2" calls for (list every stored upload, delete one,
 * clear all). This is a LOCAL TESTBED feature; real permaweb has no such
 * route, and nothing here is wire-protocol-compatible by design.
 *
 * `/_explorer`-prefixed routes are dispatched by `server.ts` (Wave 2) BEFORE
 * the existing `GET /:id` single-segment catch-all `write.ts`/`read.ts`'s
 * sibling routes already established — see this topic's own plan doc for
 * why the prefix makes that collision class structurally impossible rather
 * than merely unlikely. `handleDeleteOne`'s `id` is whatever `server.ts`'s
 * dispatch already parsed as the third `/_explorer/api/uploads/:id` path
 * segment — it flows straight into `storage.deleteOne`, which already
 * guards path traversal itself (`storage.ts`'s own `InvalidTxIdError`
 * discipline), so no new validation belongs in this file.
 *
 * Review discipline this app already adopted (`write.ts`'s own doc
 * comment): every handler here wraps its ENTIRE body in try/catch, even
 * though these three are synchronous — an uncaught synchronous throw inside
 * an `http.Server` request listener is just as capable of taking down the
 * whole process as an unhandled async rejection, so the same discipline
 * applies from the start rather than being retrofitted later.
 */

import type { IncomingMessage, ServerResponse } from "node:http";

import type { LocalPermawebStorage, TxDetails } from "../storage.js";

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** `listAll()`'s real return shape, reshaped to exactly the fields the
 *  explorer page needs — no reshaping beyond picking these fields, per this
 *  task's own "done when." */
function toUploadSummary(entry: TxDetails & { id: string }) {
  return {
    id: entry.id,
    ownerAddress: entry.ownerAddress,
    tags: entry.tags,
    byteSize: entry.byteSize,
    uploadedAt: entry.uploadedAt,
    height: entry.height,
  };
}

/**
 * `GET /_explorer/api/uploads` — responds `200`, `application/json`,
 * `{uploads: [...]}` with every stored upload, newest-first exactly as
 * `storage.listAll()` already orders them.
 */
export function handleListUploads(_req: IncomingMessage, res: ServerResponse, storage: LocalPermawebStorage): void {
  try {
    const uploads = storage.listAll().map(toUploadSummary);
    sendJson(res, 200, { uploads });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: message });
  }
}

/**
 * `DELETE /_explorer/api/uploads/:id` — calls `storage.deleteOne(id)`.
 * Responds `200`/`{deleted: true}` if the upload existed, `404`/
 * `{deleted: false}` if it did not.
 */
export function handleDeleteOne(
  _req: IncomingMessage,
  res: ServerResponse,
  storage: LocalPermawebStorage,
  id: string,
): void {
  try {
    const existed = storage.deleteOne(id);
    sendJson(res, existed ? 200 : 404, { deleted: existed });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: message });
  }
}

/**
 * `DELETE /_explorer/api/uploads` — calls `storage.deleteAll()`, responds
 * `200`/`{deleted: "all"}`.
 */
export function handleDeleteAll(_req: IncomingMessage, res: ServerResponse, storage: LocalPermawebStorage): void {
  try {
    storage.deleteAll();
    sendJson(res, 200, { deleted: "all" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: message });
  }
}
