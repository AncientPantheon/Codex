# Topic 2: `local-permaweb-explorer` — Plan

Scope: additive routes + a static page on the EXISTING `apps/local-permaweb-server`
(topic 1, already built/reviewed/green — `storage.ts`'s `listAll`/
`deleteOne`/`deleteAll` already exist and need no changes here). No other
part of the Codex repo changes. Design.md's own acceptance criterion: "list
every stored upload (id, tags, owner, byte size, timestamp), a delete-one
control, a clear-all control... explicitly a local-only testing
convenience, clearly labeled as such — real permaweb has neither."

Route-collision discipline (learned directly from topic 1's own review
finding G): every new route here is prefixed `/_explorer` specifically so
it can never collide with the `GET /:id` single-segment catch-all topic 1
already has — no real/test tx id will ever legitimately be named
`_explorer`, and the prefix makes that collision class structurally
impossible rather than merely unlikely. These routes MUST be dispatched
BEFORE the existing `GET /:id` catch-all in `server.ts`'s route table (the
catch-all is single-segment; `/_explorer` alone is ALSO single-segment, so
ordering here is load-bearing, not cosmetic).

## Wave 1
- [ ] T1: Explorer JSON API — done when:
      `apps/local-permaweb-server/src/routes/explorer.ts` (new) exports:
      `handleListUploads(req, res, storage): void` (`GET /_explorer/api/uploads`
      — responds `200`, `application/json`, body `{uploads: [...]}` where
      each entry is `{id, ownerAddress, tags, byteSize, uploadedAt, height}`
      taken directly from `storage.listAll()`'s real return value — no
      reshaping beyond picking these fields, newest-first exactly as
      `listAll` already orders them); `handleDeleteOne(req, res, storage, id): void`
      (`DELETE /_explorer/api/uploads/:id` — calls `storage.deleteOne(id)`;
      responds `200`/`{deleted: true}` if it existed, `404`/`{deleted: false}`
      if it did not — `id` here is whatever `server.ts`'s own dispatch
      parses as the third path segment, already real-world-safe by
      construction since it flows into the SAME `storage.deleteOne` topic
      1's own path-traversal fix already guards, no new validation needed
      in this file); `handleDeleteAll(req, res, storage): void` (`DELETE
      /_explorer/api/uploads` — calls `storage.deleteAll()`, responds
      `200`/`{deleted: "all"}`). Tests
      (`apps/local-permaweb-server/tests/routes-explorer.test.ts`, new)
      seed a real `storage.ts` instance (temp dir) with several `beginTx`
      calls, drive each handler directly (real `http.createServer` +
      `listen(0)` + real `fetch`, matching topic 1's own established test
      convention for route handlers — never hand-built fake req/res), and
      cover: `handleListUploads` returns every seeded upload with the
      documented fields, newest-first; `handleDeleteOne` removes exactly
      the targeted upload and leaves others listed; `handleDeleteOne` on
      an unknown id responds `404` without touching anything real;
      `handleDeleteAll` empties the list entirely; a follow-up
      `handleListUploads` call after either delete reflects the real,
      now-smaller/empty `storage.listAll()` state (never a stale cached
      view — there is no cache, but the test proves it, not just assumes
      it).
  - files: `apps/local-permaweb-server/src/routes/explorer.ts`,
    `apps/local-permaweb-server/tests/routes-explorer.test.ts`

## Wave 2 (depends on Wave 1)
- [ ] T2: The explorer page + wiring into `server.ts` — done when:
      `apps/local-permaweb-server/src/explorerPage.ts` (new) exports
      `EXPLORER_PAGE_HTML: string` — a single self-contained HTML document
      (inline `<style>`/`<script>`, no external asset requests, no build
      step, no framework) that on load calls `GET /_explorer/api/uploads`
      (relative URL — works unmodified from any host/port this server is
      actually bound to) and renders a table: one row per upload (id
      truncated with a title-attribute full value, owner address, byte
      size human-formatted, uploaded-at as a readable local time, tag
      count with an expandable list), a "Delete" button per row calling
      `DELETE /_explorer/api/uploads/:id` and re-rendering on success, and
      one "Clear all" button (behind a native `confirm()` prompt — this
      wipes local test data, not real permaweb data, but a one-click
      irreversible wipe still deserves a confirmation) calling `DELETE
      /_explorer/api/uploads`. The page's own visible heading/copy states
      plainly this is a LOCAL TESTBED, not real Arweave — design.md's own
      "never mistaken for real permaweb behavior" acceptance spirit,
      applied to the one UI a user actually looks at. Empty-state (zero
      uploads) renders an honest "Nothing stored yet" message, never a
      blank table indistinguishable from a loading/broken state.
      `apps/local-permaweb-server/src/server.ts` gains, inserted BEFORE
      the existing `GET /:id` catch-all: `GET /_explorer` (serves
      `EXPLORER_PAGE_HTML`, `content-type: text/html`), `GET
      /_explorer/api/uploads` → T1's `handleListUploads`, `DELETE
      /_explorer/api/uploads/:id` (segments `["_explorer","api","uploads",id]`,
      length 4) → T1's `handleDeleteOne`, `DELETE /_explorer/api/uploads`
      (segments length 3) → T1's `handleDeleteAll`. New test
      (`apps/local-permaweb-server/tests/server-explorer-integration.test.ts`)
      drives the REAL `createServer` end to end: seeds data via a real
      `POST /tx`, fetches `GET /_explorer` and asserts the response is
      real HTML containing the seeded tx's id, fetches `GET
      /_explorer/api/uploads` and asserts the seeded upload is present,
      `DELETE`s it via the real route, and confirms a follow-up `GET
      /_explorer/api/uploads` no longer contains it — AND, the specific
      regression topic 1's own review caught once already: confirms `GET
      /_explorer` does NOT get shadowed by the `GET /:id` catch-all (i.e.
      it returns real HTML with a `200`, not a `404: unknown id
      "_explorer"`).
      `npx vitest run apps/local-permaweb-server` (whole app) passes;
      `npx tsc --noEmit` clean.
  - files: `apps/local-permaweb-server/src/explorerPage.ts`,
    `apps/local-permaweb-server/src/server.ts`,
    `apps/local-permaweb-server/tests/server-explorer-integration.test.ts`
