# Topic 1: `local-permaweb-server` — Review

Scope: all 14 new files under `apps/local-permaweb-server/` (3 waves, 4
tasks, all built and checked off in `plan-local-permaweb-server.md`). A
brand-new standalone Node HTTP server, bound to a real local port and
persisting arbitrary client-posted data to disk — 4 lenses (correctness,
conventions, security, tests), all run as parallel `nectar:lens` agents;
every finding adversarially validated by a fresh `nectar:validator` agent
before any fix.

## Findings

### [CRITICAL] Client-supplied tx `id` used unvalidated as a filesystem path component — directory traversal read/write
- **Where:** `src/storage.ts`'s `txDir`/`metaPath`/`dataPath` (built via
  unguarded `join(dataDir, id)`); `src/routes/write.ts`'s `handlePostTx`
  (passes `body.id` straight from the untrusted JSON body into
  `storage.beginTx`); `src/routes/read.ts`'s `handleGetById`
  (`decodeURIComponent(url.pathname.slice(1))` used directly as the lookup
  id, decoded AFTER `server.ts`'s own `segments.length === 1` router guard
  had already passed on the still-percent-encoded pathname).
- **Evidence:** `node_modules/arweave`'s own wire shape gives an attacker a
  completely unvalidated `id` on both the write side (`POST /tx`'s JSON
  body) and the read side (`GET /<id>`); `node:path`'s `join` does not
  confine a `../`-laden argument to `dataDir`, so `join(dataDir,
  "../../../../tmp/evil")` resolves outside it. A `GET /..%2f..%2fetc%2fpasswd`
  request is a single literal path segment (no raw `/`) before WHATWG
  normalization, passes the router's segment-count check, and only decodes
  to `../../etc/passwd` afterward, inside `handleGetById`.
- **Verdict:** CONFIRMED, CRITICAL as claimed. Validation traced both the
  write-side and read-side exploit step by step against the real current
  code (not a paraphrase) and confirmed neither path needed any encoding
  trick to escape on the write side, and confirmed the specific
  router/decode-timing gap on the read side by tracing the WHATWG `URL`
  parser's actual dot-segment-collapsing rule.
- **Resolution:** fixed — every path this module builds now routes through
  one choke point, `txDir`, which validates `id` against an allow-list
  (`^[A-Za-z0-9_-]{1,100}$`) and additionally confirms the resolved
  directory is still strictly inside `dataDir` (defense in depth — the
  regex alone already excludes `/`/`\`/`..`, but this catches anything the
  regex was ever wrong about, on any platform). `getMeta`/`getDataStream`/
  `deleteOne` catch the resulting `InvalidTxIdError` and degrade to exactly
  the same `null`/`false` an honestly-unknown id gets — an attacker probing
  with a traversal id learns nothing about why it failed. New tests in
  `storage.test.ts` (path-traversal guard describe block, 6 tests) prove
  every storage function treats 4 distinct traversal-shaped ids exactly
  like an unknown one, that `beginTx` refuses one outright with nothing
  written outside `dataDir`, and that a genuinely safe id is not
  over-rejected. Manually verified against a real running server: a real
  `POST /tx` with `id: "../../../../tmp/lp-traversal-pwn"` responded `400`
  with nothing created at that path.

### [CRITICAL] Unhandled exceptions from malformed client input crash the entire server process
- **Where:** `src/routes/write.ts`'s `handlePostTx`/`handlePostChunk` (only
  the inner `storage.beginTx` call was wrapped in try/catch; `readJsonBody`,
  tag decoding, and `writeFullData`/`writeDataChunk` were not) and
  `src/server.ts`'s dispatch (`void handlePostTx(...)`/`void
  handlePostChunk(...)` — `void` discards the promise's value but attaches
  no rejection handler).
- **Evidence:** three lenses independently converged on this from different
  angles — security and correctness both traced the same unhandled-rejection
  mechanism (Node ≥20's default fatal behavior on an unhandled rejection,
  confirmed against this app's own `engines` field), and conventions
  independently found the root CAUSE: `readJsonBody` is reimplemented
  separately in `write.ts` and `read.ts`, and only `read.ts`'s copy's caller
  (`handleGraphQL`) wraps it in try/catch — the crash is a direct
  consequence of that drift.
- **Verdict:** CONFIRMED, CRITICAL, 3-lens agreement.
- **Resolution:** fixed — both handlers' ENTIRE bodies are now one
  try/catch (not just the one inner call), responding `400` with the
  caught error's message on any failure. New tests in
  `routes-write.test.ts` (3 tests) POST genuinely malformed JSON to both
  `/tx` and `/chunk`, and a non-string tag field to `/tx`, asserting `400`
  AND that a follow-up request still succeeds (proving the process is
  still alive, not just that one response looked right). **Genuineness
  check performed**: temporarily reverted `handlePostTx` to its pre-fix
  shape, reran the new tests, and confirmed they fail for the right reason
  (two real unhandled-rejection errors surfaced by Vitest, 2 tests failed)
  — then restored the fix byte-identical (diffed against a saved copy) and
  reconfirmed all 49 tests green.

### [MEDIUM] Unbounded request-body buffering on `/tx`, `/chunk`, `/graphql`
- **Where:** `src/routes/write.ts` and `src/routes/read.ts`'s respective
  `readJsonBody` — no `Content-Length` check, no streaming size cap, full
  `Buffer.concat`+`JSON.parse` of however many bytes a client sends.
- **Verdict:** CONFIRMED, MEDIUM (not CRITICAL/HIGH — requires a
  deliberately oversized body against what is a local, not
  internet-facing, dev testbed).
- **Resolution:** fixed — both copies of `readJsonBody` now abort (throwing,
  caught by the surrounding handler's try/catch from the fix above) once
  the accumulated byte count exceeds 64 MiB, checked incrementally as
  chunks arrive, BEFORE `Buffer.concat`/`JSON.parse` ever runs. A dedicated
  test exercising the exact 64 MiB threshold was deliberately NOT written
  (would require generating and POSTing 64+ MiB per test run, adding real
  suite runtime cost for a boundary the finding itself only asked to be
  enforced, not exhaustively characterized) — flagged here explicitly
  rather than silently skipped.

### [MEDIUM] `server-integration.test.ts` never actually exercised the `/chunk` route it claimed to prove
- **Where:** `tests/server-integration.test.ts`'s own doc comment claimed
  to prove "`/chunk`... never shadows" anything, but no `it` block in the
  file ever requested `/chunk`; `tests/routes-write.test.ts` DOES test
  `handlePostChunk` thoroughly, but through its own hand-built local
  dispatcher, never through `server.ts`'s real `createServer`.
- **Verdict:** CONFIRMED — traced both test files end to end, confirmed via
  `grep` that no `/chunk` request exists in the integration test, and
  confirmed `routes-write.test.ts`'s own dispatcher comment explicitly
  disclaims covering the real one.
- **Resolution:** fixed — added a new test to `server-integration.test.ts`
  that POSTs a real zero-data `/tx` followed by real out-of-order `/chunk`
  POSTs through the ACTUAL `createServer` instance, then verifies the
  reconstructed bytes via a real `GET /:id` — closing the exact gap a
  broken/swapped/shadowed real `/chunk` route would otherwise slip through
  undetected.

### [LOW] Internal fs error messages (including filesystem paths) echoed to the client
- **Where:** `write.ts`'s `handlePostTx` catch block forwards `err.message`
  verbatim; `storage.beginTx` could throw a raw Node `fs` error (EACCES/
  ENOSPC/etc., whose message conventionally embeds the resolved absolute
  path) in addition to its own deliberate "already exists" error.
- **Verdict:** CONFIRMED, LOW (local dev tool, not a severe exposure, but a
  real minor information-disclosure defect).
- **Resolution:** fixed — `storage.ts`'s fs-mutating operations
  (`beginTx`/`writeDataChunk`/`writeFullData`) now run through a
  `sanitizingFsErrors` wrapper that rethrows any raw, non-deliberate `fs`
  error as a generic, path-free message, while letting this module's own
  hand-written errors (`InvalidTxIdError`, "already exists," "no beginTx
  directory") through unchanged — those never contain a path in the first
  place. `write.ts`'s existing message-forwarding is now safe by
  construction, with no change needed there.

### [LOW] `server.ts`'s own doc comment inaccurately describes how `GET /graphql` resolves
- **Where:** the module doc comment claimed `GET /graphql` "fall[s] through
  every branch to a plain 404," when it actually resolves via the `GET`+
  single-segment id catch-all (`"graphql"` treated as a literal tx id,
  404 because none exists) — a different code path than the one the
  comment describes, though both produce a 404.
- **Verdict:** CONFIRMED — traced the real dispatch order line by line.
- **Resolution:** fixed — corrected the doc comment to distinguish the two
  404 code paths and note the latent collision risk if a tx ever gets an
  id matching a reserved route name (`graphql`, `chunk`, `tx`).

### [STYLISTIC] `sendJson`/`readJsonBody` duplicated between `write.ts` and `read.ts`
- **Where:** both files independently define the same body-reading and
  JSON-response-writing helpers.
- **Verdict:** CONFIRMED as real duplication, but reclassified STYLISTIC on
  validation — `sendJson` isn't even exported from `write.ts` today (would
  need its own export-surface change just to be shared), and a competent
  reviewer could reasonably leave two small, now-behaviorally-IDENTICAL
  (after the fixes above) helpers as-is rather than introduce a new shared
  module for two call sites.
- **Resolution:** left to the user's choice — not applied. Both copies now
  behave identically (same try/catch discipline, same size cap), so the
  remaining duplication is purely a maintainability preference, not a
  correctness gap.

## Clean pass

```
apps/local-permaweb-server:  Test Files  5 passed (5)   Tests  49 passed (49)
tsc --noEmit — clean, exit 0
```

**Behavioral verification** against design.md's acceptance criteria, exercised
against a real running server process (not just the test suite):
- Path-traversal fix: `GET /..%2f..%2fetc%2fpasswd` → `404` (same as a
  genuinely unknown id); `POST /tx` with a `../`-laden `id` → `400`,
  nothing created outside `.data`.
- Crash fix: `POST /tx` with malformed JSON → `400`; a follow-up
  `GET /tx_anchor` on the SAME live process → `200` (never crashed).
- No stray process left running after verification (confirmed via `ps`);
  `.data/` cleaned up.

6 findings, 1 round: 2 CRITICAL (fixed), 2 MEDIUM (fixed), 2 LOW (fixed),
1 STYLISTIC (left for the user's choice). Zero CONFIRMED findings remain
unfixed. Full-scope, full-lens-set pass is clean. Suite green after the
last applied edit, with a genuineness check performed on the highest-risk
fix (the crash regression) proving the new test actually catches the bug
when the fix is absent.
