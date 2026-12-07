# Topic 1: `local-permaweb-server` — Plan

Scope: a new standalone app, `apps/local-permaweb-server` — a plain Node
`http` server (no Express, no new HTTP-framework dependency — six routes
total, a manual method+path dispatch is simpler and lighter than a
framework for this size) speaking Arweave's real gateway wire protocol,
backed by persistent per-transaction disk storage. No Codex source files
change in this topic — this is a new, independent app other topics (2–5)
build on or point the existing `ArweaveModeToggle` Gateway URL field at.

Grounded this session, directly against real source, not recalled:
- `node_modules/arweave/node/lib/transaction-uploader.js` — `postTransaction()`:
  when `totalChunks <= 1` (small payload), POSTs the FULL transaction JSON
  (with `data` populated, base64url) to `/tx` in one call, expects any 2xx;
  otherwise POSTs `/tx` with `data` zeroed, then POSTs each chunk
  individually to `/chunk` as `{data_root, data_size, data_path, chunk,
  offset}` (all base64url except `data_size`/`offset`), requiring EXACTLY
  HTTP 200 (not just 2xx) per chunk.
- `node_modules/arweave/node/lib/api.js` — requests are built as
  `${protocol}://${host}:${port}/${endpoint}`, JSON body, `content-type:
  application/json` on POST.
- `packages/arweave-core/src/rebuild/query.ts` — the exact three GraphQL
  query strings/variable shapes (`queryOwnerUploads`'s paginated
  owners+tags query with `sort: HEIGHT_DESC`, `queryUploadById`'s
  `ids`-only query, `queryUploadsByTag`'s `tags`-only query) and
  `parsePage`'s exact expected response shape
  (`{data:{transactions:{pageInfo:{hasNextPage}, edges:[{cursor,
  node:{id, tags:[{name,value}], block:{timestamp,height}|null}}]}}}`).
- `packages/arweave-core/src/upload/localDryRunGateway.ts` — confirms tag
  name/value and the posted tx's `data`/chunk fields are base64url-encoded
  on the wire (same decode helper, `base64urlDecode`, already exists in
  `arweave-core/src/keys/encoding.ts` — this topic's routes may import it
  directly rather than re-implementing base64url decoding).
- Arweave's own address derivation (needed so the GraphQL `owners` filter
  can match): an address is the base64url-encoded SHA-256 digest of the
  tx's raw (base64url-decoded) `owner` field (the signer's RSA public
  modulus) — this is the SAME derivation `arweave-core/src/keys/address.ts`'s
  `addressOf` performs; this topic's own address-derivation helper must
  produce byte-identical output to that function for a given owner
  modulus (verify by comparing against `addressOf` in a test, not by
  re-deriving the algorithm from scratch).

## Wave 1
- [ ] T1: Persistent, streaming-safe per-transaction storage layer — done
      when: `apps/local-permaweb-server/src/storage.ts` exports a
      `createLocalPermawebStorage(dataDir: string)` returning:
      `beginTx(meta: {id: string; owner: string; tags: Array<{name:string;value:string}>; dataRoot?: string}): void`
      (creates `{dataDir}/{id}/meta.json` with `meta` plus a derived
      `ownerAddress` field — computed via this task's own
      `apps/local-permaweb-server/src/arweaveAddress.ts`'s
      `deriveAddressFromOwner(ownerBase64url: string): string` — an
      `uploadedAt` ISO timestamp from an injectable `now: () => number`
      defaulting to `Date.now`, and a `height` field from this function's
      own internal, per-storage-instance monotonic counter (incremented
      once per `beginTx` call — real chain semantics well enough for
      `sort: HEIGHT_DESC`-reliant code to behave sensibly; NOT recomputed
      anywhere else) — creates the tx's own subdirectory and an
      initially-empty `data.bin` file, throws if `id` already has a
      directory); `resolveIdByDataRoot(dataRoot: string): string | null`
      (a `/chunk` POST body carries only `data_root`, never the tx `id` —
      the real wire shape's own id-vs-data_root indirection, confirmed
      against `localDryRunGateway.ts`'s identical finding this session —
      so `beginTx` must record `meta.dataRoot` into an internal
      `Map<dataRoot, id>` this function reads back; `null` if no
      `beginTx` ever carried that `dataRoot`); `writeDataChunk(id: string, offset: number, bytes: Uint8Array): void`
      (writes `bytes` into `{dataDir}/{id}/data.bin` at byte-offset
      `offset - bytes.byteLength` using `fs.openSync`/`fs.writeSync` with
      an explicit `position` argument — NEVER buffers the whole file in
      memory, and a REPEAT write at an offset already written overwrites
      identically, matching `localDryRunGateway.ts`'s own documented
      idempotent-offset convention — throws if `id` has no directory from
      `beginTx`); `writeFullData(id: string, bytes: Uint8Array): void`
      (the small-payload, single-`/tx`-call path: writes the whole buffer
      to `data.bin` in one call, same idempotency rule); `getMeta(id: string): ({...meta, ownerAddress, uploadedAt, byteSize: number}) | null`
      (reads `meta.json`, adds `byteSize` from `fs.statSync(data.bin).size`,
      `null` if no such directory); `getDataStream(id: string): NodeJS.ReadableStream | null`
      (`fs.createReadStream` on `data.bin`, `null` if absent — the read
      side NEVER loads a whole payload into memory either); `listAll(): Array<ReturnType<typeof getMeta> & {id: string}>`
      (one entry per subdirectory of `dataDir`, newest-first by
      `uploadedAt`); `deleteOne(id: string): boolean` (removes the tx's
      whole subdirectory recursively, returns whether it existed);
      `deleteAll(): void` (removes every subdirectory under `dataDir`,
      recreates `dataDir` itself empty). `deriveAddressFromOwner` done
      when a new test (`apps/local-permaweb-server/tests/arweave-address.test.ts`)
      feeds a REAL owner modulus from an existing test fixture already in
      this repo (e.g. `packages/arweave-core/tests/upload-native.test.ts`'s
      `TEST_KEYFILE`) through both `deriveAddressFromOwner(TEST_KEYFILE.n)`
      and the real `addressOf` (imported from
      `@ancientpantheon/arweave-core`) applied to the same keyfile, and
      asserts they produce the IDENTICAL address string — a genuine
      cross-check against the real production derivation, not a
      self-consistent reimplementation. `npx vitest run
      apps/local-permaweb-server/tests/storage.test.ts
      apps/local-permaweb-server/tests/arweave-address.test.ts` passes,
      covering: begin+writeFullData+getMeta+getDataStream round-trips a
      small payload byte-for-byte; begin+multiple out-of-order
      writeDataChunk calls (e.g. offset for chunk 2 written before chunk
      1) reconstructs the correct full byte sequence when chunks are
      written in their correct final offsets; a repeat writeDataChunk at
      an already-written offset does not corrupt the file; listAll
      reflects multiple created txs newest-first; deleteOne removes only
      the targeted tx and leaves others intact; deleteAll empties
      everything; getMeta/getDataStream return null for an unknown id;
      `resolveIdByDataRoot` resolves the correct id for a `dataRoot`
      supplied to `beginTx` and returns `null` for one that was never
      supplied; `height` is strictly increasing across successive
      `beginTx` calls on the same storage instance.
  - files: `apps/local-permaweb-server/src/storage.ts`,
    `apps/local-permaweb-server/src/arweaveAddress.ts`,
    `apps/local-permaweb-server/tests/storage.test.ts`,
    `apps/local-permaweb-server/tests/arweave-address.test.ts`,
    `apps/local-permaweb-server/package.json`,
    `apps/local-permaweb-server/tsconfig.json`
    (package.json/tsconfig created here, first task in the new app;
    minimal — `type: module`, a `vitest`/`typescript` devDependency pair
    matching the versions already pinned in `apps/codex-playground/package.json`,
    a dependency on `@ancientpantheon/arweave-core` for the cross-check
    test's `addressOf` import, `"test": "vitest run"` script, no `dev`
    script yet — T4 adds that).

## Wave 2 (depends on Wave 1)
- [ ] T2: Write-side HTTP route handlers — done when:
      `apps/local-permaweb-server/src/routes/write.ts` exports
      `handleTxAnchor(req, res): void` (`GET /tx_anchor` — responds `200`,
      `content-type: text/plain`, body a fixed, structurally-plausible
      43-char base64url-alphabet string, mirroring
      `localDryRunGateway.ts`'s own `DRY_RUN_ANCHOR` convention — a local
      testbed has no real block history to anchor against, so a fixed
      value is honest here, not a shortcut); `handlePrice(req, res): void`
      (`GET /price/:bytes` or `GET /price/:bytes/:target` — parses the
      byte count from the path, responds `200`, `text/plain`, a decimal
      Winston string; a fixed-formula quote, e.g. a flat per-byte rate
      plus a base fee, is fine — this is a LOCAL testbed with no real
      economics, and the real fee-cap logic this exercises lives entirely
      client-side in `arweave-core`, already covered by that package's own
      tests); `handlePostTx(req, res, storage): Promise<void>` (`POST /tx`
      — reads the JSON body; decodes `tags` (array of
      `{name:base64url,value:base64url}`) to plain strings via
      `base64urlDecode` from `@ancientpantheon/arweave-core`'s
      `keys/encoding.js`; calls `storage.beginTx({id: body.id, owner:
      body.owner, tags: decodedTags})`; if `body.data` is a non-empty
      string, base64url-decodes it and calls
      `storage.writeFullData(body.id, decodedBytes)` (the small-payload,
      one-call path) — `storage.beginTx` is called with `dataRoot:
      body.data_root` (the REAL posted `/tx` body always carries
      `data_root` as one of its own JSON fields, even when `data` itself
      is empty, so this is always available at `beginTx` time) — responds
      `200` either way, `{}` JSON body, matching arweave-js's own "any
      2xx" expectation; a `beginTx` throw for a duplicate `id` responds
      `400` with the thrown message, never a 500, since a confused
      re-POST of an already-complete tx is a client mistake this server
      can name, not a server fault); `handlePostChunk(req, res, storage): Promise<void>`
      (`POST /chunk` — reads the JSON body `{data_root, data_size,
      data_path, chunk, offset}`; base64url-decodes `chunk` to bytes via
      `base64urlDecode`; calls `storage.resolveIdByDataRoot(data_root)`
      (Wave 1's own export — **note the real id-vs-data_root
      indirection**: a `/chunk` body carries `data_root`, never the tx
      `id`, exactly as `localDryRunGateway.ts`'s own doc comment already
      found for the identical real wire shape) then
      `storage.writeDataChunk(resolvedId, Number(offset), decodedBytes)`
      — responds EXACTLY `200` (not merely 2xx — the real uploader's own
      `if (status == 200)` check, confirmed above, is this strict) on
      success, or `400` with a clear message if `resolveIdByDataRoot`
      returns `null` (no matching `beginTx` was ever POSTed for that
      `data_root`)). Tests
      (`apps/local-permaweb-server/tests/routes-write.test.ts`) drive
      each handler directly against real `http.IncomingMessage`/
      `http.ServerResponse`-shaped fakes (or a real `http.createServer`
      bound to an ephemeral port via `listen(0)`, whichever this
      package's own test conventions make simpler — your call, document
      the choice) and a real `storage.ts` instance pointed at a fresh
      temp directory per test (`fs.mkdtempSync`) — never a mocked
      storage layer, since this route layer's only real job is correctly
      calling the real one. Covers: `/tx_anchor` and `/price/:bytes`
      respond with the documented shapes; a single-call small-payload
      `/tx` POST (data included) round-trips through `storage.getDataStream`
      byte-for-byte; a zero-data `/tx` POST followed by one or more
      `/chunk` POSTs (using the SAME `data_root` the `/tx` body carried)
      reconstructs the full payload correctly via `storage.getDataStream`;
      a `/chunk` POST for an unknown `data_root` responds `400`, not 500
      or a crash; tag base64url-decoding round-trips a real multi-byte
      (non-ASCII) tag value correctly.
  - files: `apps/local-permaweb-server/src/routes/write.ts`,
    `apps/local-permaweb-server/tests/routes-write.test.ts`
    (reads, never edits, `storage.ts` — `resolveIdByDataRoot`/`height`
    are already Wave 1's own scope, see T1)

- [ ] T3: Read-side HTTP route handlers — done when:
      `apps/local-permaweb-server/src/routes/read.ts` exports
      `handleGetById(req, res, storage): void` (`GET /:id` — looks up
      `storage.getMeta(id)`; `404` with a plain-text body if absent;
      otherwise pipes `storage.getDataStream(id)` to `res` with `200` and
      a `content-type` of `application/octet-stream` — this route NEVER
      buffers the full payload in a string/Buffer before responding, the
      same streaming discipline as the storage layer itself, so a
      multi-GB fetch does not inflate server memory); `handleGraphQL(req,
      res, storage): Promise<void>` (`POST /graphql` — reads the JSON
      body `{query, variables}`; dispatches on the SHAPE of `variables`,
      never on string-matching the `query` text (more robust against
      whitespace/formatting differences in the literal query string):
      `variables.ids` present → `queryUploadById` shape (looks up one
      meta by id, responds the single-edge `{data:{transactions:{pageInfo:{hasNextPage:false},edges:[...]}}}`
      shape, or an empty `edges: []` if not found); `variables.owners`
      present (with or without `variables.tags`) → `queryOwnerUploads`
      shape (filters `storage.listAll()` by `ownerAddress === variables.owners[0]`
      AND every tag filter in `variables.tags` matching
      name+value-in-values, sorted newest-first by `uploadedAt` i.e.
      height-equivalent order, paginated by `variables.first`/`variables.after`
      — `after` is this task's own opaque cursor, simplest correct choice:
      the previous page's last tx id, since `listAll`'s order is stable
      within one process — `hasNextPage` true iff more matching entries
      exist past the current page); `variables.tags` present with NEITHER
      `ids` NOR `owners` → `queryUploadsByTag` shape (filters by tag match
      only, respects `variables.first`, no pagination loop expected by
      the caller). Every edge's `node` carries `{id, tags: [{name,value}],
      block: {timestamp: <uploadedAt as unix seconds>, height: <the
      `height` field Wave 1's own `beginTx` already assigns and
      `getMeta`/`listAll` already surface>}}` — read-only consumer of
      Wave 1's `storage.ts`, no edits to it. Tests
      (`apps/local-permaweb-server/tests/routes-read.test.ts`) seed a
      real `storage.ts` instance (temp dir) with several `beginTx` calls
      carrying distinct owners/tags/heights, then drive `handleGraphQL`
      directly and assert the response matches `arweave-core`'s own
      `parsePage` expectations EXACTLY — import `parsePage`... (not
      exported today; instead assert field-by-field against the literal
      shape `query.ts`'s own doc comment specifies, OR — stronger —
      write a companion test that feeds this route's real JSON response
      through a real, running `queryOwnerUploads`/`queryUploadById`/
      `queryUploadsByTag` call with an injected `fetchFn` that forwards
      to this handler in-process, proving the REAL arweave-core parser
      accepts this server's real output, not just that the output
      matches a hand-read shape description). Covers: `GET /:id` for an
      unknown id returns 404; a known id streams back byte-for-byte
      correct content; all three GraphQL query shapes resolve correctly
      against seeded data including the owner+tag combined filter and
      pagination (`first`+`after`) for `queryOwnerUploads`'s shape;
      `queryUploadsByTag`'s shape returns matches from MULTIPLE owners
      (no owner filter applied) while `queryOwnerUploads`'s shape does
      not leak a different owner's tx.
  - files: `apps/local-permaweb-server/src/routes/read.ts`,
    `apps/local-permaweb-server/tests/routes-read.test.ts`
    (reads, never edits, `storage.ts` — same note as T2)

## Wave 3 (depends on Wave 2)
- [ ] T4: Server entrypoint, port resolution, dev script — done when:
      `apps/local-permaweb-server/src/server.ts` exports
      `createServer(opts: {dataDir: string}): http.Server` that creates
      (or reuses, if already present) `opts.dataDir`, builds a
      `storage.ts` instance over it, and returns a plain `http.createServer`
      request listener dispatching by `req.method`+pathname (parsed via
      `new URL(req.url, "http://localhost")`) to T2's/T3's handlers —
      `GET /tx_anchor`, `GET /price/:bytes(/:target)?`, `POST /tx`, `POST
      /chunk`, `POST /graphql`, `GET /:id` (this last one LAST in the
      dispatch order, as the catch-all single-segment-path route, so it
      never shadows the other fixed routes); any unmatched method/path
      responds `404`. A new `src/main.ts` (or extend `server.ts` with a
      `if (import.meta.url === ...)` entry guard — your call, document
      which) resolves the listen port the SAME way
      `apps/codex-playground/vite.config.ts`'s own `localhostPort(key,
      fallback)` does (read `<repo-root>/../../../LocalHost/registry.json`
      at the correct relative depth for THIS app's own location under
      `apps/local-permaweb-server`, not copy codex-playground's path
      depth verbatim without checking it — `local-permaweb-server` and
      `codex-playground` are both direct children of `apps/`, so the
      depth should match, but verify by actually resolving the path and
      confirming the file exists rather than assuming), key
      `"local-permaweb"`, fallback `3018` (the next free sequential port,
      confirmed earlier this session by reading the registry's current
      port list — re-confirm it is STILL free at build time, since other
      work may have claimed it meanwhile), resolves `dataDir` to
      `<this app's own dir>/.data` (gitignored — add a `.gitignore`
      entry), and calls `createServer({dataDir}).listen(port)`, logging
      the bound port to stdout. `package.json` gains a `"dev"` script
      running this entry (via `tsx` or a compiled `node dist/main.js` —
      match whatever this app's own `package.json` (from T1) already
      committed to for running tests, for consistency). New integration
      test `apps/local-permaweb-server/tests/server-integration.test.ts`:
      starts a REAL server on an ephemeral port (`listen(0)`, read back
      the assigned port), performs a REAL small-payload tx POST to `/tx`
      (with real base64url-encoded data+tags, no mocks anywhere in this
      test), a REAL `GET /tx_anchor` and `GET /price/100`, a REAL `GET
      /<id>` confirming the exact posted bytes come back, and a REAL
      `POST /graphql` with `queryOwnerUploads`'s own literal query
      string/variables shape confirming the posted tx is found — all
      through real `fetch()` calls against `http://localhost:<port>`,
      proving the whole server genuinely works end-to-end as one running
      process, not just that its handler functions work in isolation.
      `npx vitest run apps/local-permaweb-server` (whole app) passes;
      `npx tsc --noEmit` (this app's own tsconfig) is clean.
  - files: `apps/local-permaweb-server/src/server.ts`,
    `apps/local-permaweb-server/src/main.ts`,
    `apps/local-permaweb-server/package.json` (additive: `dev` script),
    `apps/local-permaweb-server/.gitignore`,
    `apps/local-permaweb-server/tests/server-integration.test.ts`
