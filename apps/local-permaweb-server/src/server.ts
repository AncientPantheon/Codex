/**
 * server.ts — wires Wave 1's storage layer and Wave 2's write-side/read-side
 * route handlers into one real `http.Server`, dispatching by
 * `req.method` + the parsed `URL`'s `pathname` (`new URL(req.url, "http://localhost")`,
 * the same convention `write.ts`'s own `handlePrice`/`read.ts`'s own
 * `handleGetById` already use).
 *
 * DISPATCH ORDER MATTERS: the fixed routes (`/tx_anchor`, `/price/:bytes`,
 * `/tx`, `/chunk`, `/graphql`) are checked FIRST; `GET /:id` is a
 * single-path-segment catch-all checked LAST, so a request for e.g.
 * `GET /tx_anchor` is never mistaken for a lookup of a tx literally named
 * "tx_anchor". `GET /price` (with no byte count at all) is routed to
 * `handlePrice` by its `price` first segment alone, for the same reason —
 * otherwise a bare `GET /price` would fall through to the id catch-all and
 * be treated as a lookup for a tx named "price".
 *
 * Unmatched method/path combinations fall through every branch to a plain
 * 404 — but NOT uniformly via the same branch. `PUT /tx_anchor` (wrong
 * method) genuinely falls through every `if` to the final generic 404
 * below. `GET /graphql` (review finding: the doc comment previously claimed
 * this took the same path) does NOT — `/graphql`'s own branch above only
 * matches `POST`, so a `GET` to it instead falls into the `GET`+
 * single-segment catch-all (`handleGetById`, since `["graphql"]` is one
 * segment) and gets a 404 for a different reason: "no tx is literally
 * named graphql," not "no route matches at all." Both produce a 404, but
 * via different code paths — worth knowing if a tx ever legitimately gets
 * an id colliding with a reserved route name (`graphql`, `chunk`, `tx`).
 *
 * The explorer routes (`docs/work/local-permaweb-testbed/plan-local-permaweb-explorer.md`'s
 * Wave 2 T2) are `/_explorer`-prefixed for exactly the same reason the
 * `/_explorer`-only route is checked ahead of the catch-all here: `GET
 * /_explorer` alone is ALSO a single path segment, so it is dispatched
 * BEFORE the `GET /:id` catch-all below — the EXACT SAME regression class
 * topic 1's own review (finding G, `/graphql`) already found and fixed
 * once; getting this wrong would make `GET /_explorer` 404 as a lookup for
 * a tx literally named `_explorer` instead of serving the real page.
 */

import { createServer as createHttpServer, type Server } from "node:http";

import { EXPLORER_PAGE_HTML } from "./explorerPage.js";
import { handleGetById, handleGraphQL } from "./routes/read.js";
import { handleDeleteAll, handleDeleteOne, handleListUploads } from "./routes/explorer.js";
import { handlePostChunk, handlePostTx, handlePrice, handleTxAnchor } from "./routes/write.js";
import { createLocalPermawebStorage } from "./storage.js";

export interface CreateServerOptions {
  /** Directory the storage layer persists every tx's `meta.json`/`data.bin`
   *  under. Created (via `createLocalPermawebStorage`) if it does not
   *  already exist; reused unchanged if it does. */
  dataDir: string;
}

export function createServer(opts: CreateServerOptions): Server {
  const storage = createLocalPermawebStorage(opts.dataDir);

  return createHttpServer((req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://localhost");
    const segments = url.pathname.split("/").filter((segment) => segment.length > 0);

    // ── CORS ────────────────────────────────────────────────────────────
    // Without these headers this server cannot do the one job it exists for.
    // The playground runs on :3007 and this testbed on :3018 — different
    // origin — so a browser blocks every request before it arrives. That is
    // what produced "Gateway pool exhausted ... all 3 attempt(s) across 1
    // endpoint(s) failed" on a real upload (owner report, 2026-12-06): the
    // attempts never left the browser.
    //
    // It went unnoticed because every test and verification run so far spoke
    // to this server from NODE, which does not enforce CORS. "Works from
    // Node" was never the bar for a browser testbed.
    //
    // Open `*` deliberately: this is reachable only over the owner's own
    // private Windows↔Linux SSH tunnel and its write API is already
    // unauthenticated, so an origin allowlist would add no security while
    // reintroducing exactly this class of silent breakage. Set on EVERY
    // response, including 404s — a CORS-less error response is unreadable to
    // the browser and surfaces as an opaque network failure rather than the
    // status the server actually sent.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, accept");
    res.setHeader("Access-Control-Max-Age", "86400");
    if (method === "OPTIONS") {
      // Preflight. Answered for every path: a 404 here blocks the real
      // request that follows, which is precisely what happened for POST /tx.
      res.statusCode = 204;
      res.end();
      return;
    }

    if (method === "GET" && url.pathname === "/tx_anchor") {
      handleTxAnchor(req, res);
      return;
    }
    if (method === "GET" && segments[0] === "price") {
      handlePrice(req, res);
      return;
    }
    if (method === "POST" && url.pathname === "/tx") {
      void handlePostTx(req, res, storage);
      return;
    }
    if (method === "POST" && url.pathname === "/chunk") {
      void handlePostChunk(req, res, storage);
      return;
    }
    if (method === "POST" && url.pathname === "/graphql") {
      void handleGraphQL(req, res, storage);
      return;
    }
    // The bare root has no content of its own — redirect to the real,
    // human-browsable page instead of 404ing. Debug session: a browser
    // visiting `http://localhost:<port>` directly (the natural thing to
    // do, and what the LocalHost dashboard's own generic "open" link
    // always points at, since it has no per-project sub-path concept)
    // used to get a 404 plain-text response that reads as "nothing
    // appeared."
    if (method === "GET" && url.pathname === "/") {
      res.writeHead(302, { location: "/_explorer" });
      res.end();
      return;
    }
    // Explorer routes, checked BEFORE the `GET /:id` catch-all below — see
    // this file's own doc comment for why `/_explorer` alone would
    // otherwise be swallowed by it exactly like `/graphql` once was.
    if (method === "GET" && url.pathname === "/_explorer") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(EXPLORER_PAGE_HTML);
      return;
    }
    if (method === "GET" && url.pathname === "/_explorer/api/uploads") {
      handleListUploads(req, res, storage);
      return;
    }
    if (
      method === "DELETE" &&
      segments.length === 4 &&
      segments[0] === "_explorer" &&
      segments[1] === "api" &&
      segments[2] === "uploads"
    ) {
      // Review finding (local-permaweb-testbed, CRITICAL): `decodeURIComponent`
      // throws a synchronous URIError for a malformed percent-encoding (e.g. a
      // lone "%" — the WHATWG URL parser passes a bare "%" through `pathname`
      // unmodified rather than rejecting it, so `segments[3]` really can be
      // that literal string). This call sits in the dispatcher, OUTSIDE
      // `handleDeleteOne`'s own try/catch (explorer.ts), so a throw here
      // previously propagated uncaught out of the synchronous `http.Server`
      // request listener — crashing the WHOLE process, the exact same
      // unhandled-exception class topic 1's review already fixed everywhere
      // else. Caught and sanitized here, at the one place it can actually
      // happen, rather than widening `handleDeleteOne`'s own signature for a
      // decode step that is this dispatcher's concern, not that handler's.
      let decodedId: string;
      try {
        decodedId = decodeURIComponent(segments[3]!);
      } catch {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end("local-permaweb-server: malformed id in path");
        return;
      }
      handleDeleteOne(req, res, storage, decodedId);
      return;
    }
    if (method === "DELETE" && url.pathname === "/_explorer/api/uploads") {
      handleDeleteAll(req, res, storage);
      return;
    }
    // Catch-all, LAST: a single-segment GET path is a raw-bytes-by-id lookup.
    if (method === "GET" && segments.length === 1) {
      handleGetById(req, res, storage);
      return;
    }

    res.writeHead(404, { "content-type": "text/plain" });
    res.end(`local-permaweb-server: no route for ${method} ${url.pathname}`);
  });
}
