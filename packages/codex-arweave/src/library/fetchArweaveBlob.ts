/**
 * `fetchArweaveBlob` — the shared "fetch a transaction's raw on-chain bytes"
 * helper, extracted from `LibraryArea.tsx`'s own `downloadEntry` inline
 * pattern (`permaweb-restore-findability` T2) so the restore wizard (a
 * sibling task) and the existing Library download path share ONE
 * implementation rather than two independently-maintained copies.
 *
 * Uses the SAME `openUrl`/`pool`/`fetchFn` injection shape `LibraryArea.tsx`'s
 * own props already use — no new injection convention is introduced here.
 *
 * A non-ok HTTP status (e.g. 404 — the transaction's tags confirmed but the
 * data layer hasn't propagated yet, or never will) and a rejected `fetchFn`
 * (a genuine network failure) are both NEVER swallowed into a "not found"
 * signal: the former throws a new `Error` naming the status, the latter
 * propagates the underlying error verbatim, unmodified.
 */

import type { GatewayPool } from "@ancientpantheon/arweave-core";

export interface FetchArweaveBlobOptions {
  /** The gateway pool `openUrl` resolves a healthy endpoint from. */
  pool: GatewayPool;
  /** Composes a healthy-gateway URL for `id` — the SAME seam
   *  `LibraryArea.tsx`'s own `openUrl` prop already is. */
  openUrl: (id: string, opts: { pool: GatewayPool }) => string;
  /** Test/override seam, mirrors `LibraryArea`'s own `fetchFn` prop
   *  convention exactly. Defaults to the global `fetch`. */
  fetchFn?: (url: string) => Promise<Response>;
}

/**
 * Fetches `id`'s raw on-chain bytes via `openUrl`. Throws the underlying
 * fetch/Response error verbatim on a network failure or a non-ok HTTP status
 * (e.g. 404 — tags confirmed, data not yet propagated, or never will be) —
 * never swallowed, never reworded.
 */
export async function fetchArweaveBlob(
  id: string,
  opts: FetchArweaveBlobOptions,
): Promise<Uint8Array> {
  const url = opts.openUrl(id, { pool: opts.pool });
  // NEVER `(opts.fetchFn ?? fetch)(url)` — that extracts the bare `fetch`
  // function value with no receiver, which throws `TypeError: Illegal
  // invocation` in real browsers (WebIDL receiver-brand check on `Window`).
  // Always invoke through property access instead — the same fix this
  // package's own `arweave-core/src/rebuild/types.ts` `defaultFetch` already
  // documents and applies for this exact reason (review finding,
  // permaweb-restore-findability).
  const response = await (opts.fetchFn ? opts.fetchFn(url) : globalThis.fetch(url));
  if (!response.ok) {
    throw new Error(`fetchArweaveBlob: ${url} responded ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}
