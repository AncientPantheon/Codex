# Topic 2: `local-permaweb-explorer` — Review

Scope: the 5 files from both waves of `plan-local-permaweb-explorer.md` —
`src/routes/explorer.ts`, `src/explorerPage.ts`, `src/server.ts` (modified,
4 new routes), `tests/routes-explorer.test.ts`,
`tests/server-explorer-integration.test.ts`. 4-15 files tier: correctness,
conventions, tests, plus security (added proactively — new DELETE routes,
and a page rendering client/attacker-controlled stored data into the DOM).
All 4 run as parallel `nectar:lens` agents; every finding adversarially
validated by a fresh `nectar:validator` agent before any fix.

## Findings

### [CRITICAL] Malformed percent-encoding in the DELETE-one route crashes the whole server — 2-lens agreement (security, correctness)
- **Where:** `src/server.ts`'s dispatch for `DELETE /_explorer/api/uploads/:id`
  — `decodeURIComponent(segments[3])` called directly as an argument
  expression, inside the synchronous `http.createServer` request listener,
  with no try/catch anywhere around it.
- **Evidence:** `decodeURIComponent` throws a synchronous `URIError` for a
  malformed percent escape (e.g. a lone `%`). The WHATWG `URL` parser's own
  path percent-encode set does not include `%` itself, so a bare `%` in a
  pathname is passed through `url.pathname` unmodified rather than
  rejected/re-encoded — `segments[3]` genuinely can be the literal `"%"`.
  The throw happens BEFORE `handleDeleteOne` (and its own internal
  try/catch, in `explorer.ts`) is ever entered, so that existing discipline
  cannot intercept it. `main.ts` installs no process-level
  `uncaughtException` handler.
- **Verdict:** CONFIRMED, CRITICAL, independently found by both the
  security and correctness lenses. Validation traced the WHATWG URL
  percent-encode-set spec directly (not just asserted it) and confirmed
  `handleDeleteOne`'s real signature takes an already-decoded `id`, so the
  decode genuinely happens upstream of any existing guard.
- **Resolution:** fixed — the decode now happens inside its own try/catch
  in `server.ts`'s dispatcher (the one place it can actually throw),
  responding `400` on failure rather than letting the exception propagate;
  the same fix was mirrored into `routes-explorer.test.ts`'s own local test
  dispatcher for consistency. New test in
  `server-explorer-integration.test.ts` sends a real
  `DELETE /_explorer/api/uploads/%` against the real running server and
  confirms both the `400` response AND that a follow-up request still
  succeeds (proving the process is alive, not just that one response
  looked right). **Genuineness check performed**: reverted the fix,
  reran the new test, confirmed it fails for the right reason (a real,
  uncaught `URIError` surfaced by Vitest, matching the predicted crash
  exactly) — then restored the fix byte-identical and reconfirmed all 58
  tests green.

### [MEDIUM] `explorerPage.ts`'s client-side JS is entirely untested, and the gap was not explicitly acknowledged
- **Where:** the inline `<script>`'s `escapeHtml`/`renderTagList`/
  `formatBytes`/`truncateId`/`deleteOne`/`clearAll` — no jsdom/happy-dom
  dependency exists anywhere in this app, and nothing executes this script
  under test; the one related test-file comment explained a different,
  narrower limitation (why a seeded id can't appear in the static page
  body) without mentioning this one.
- **Verdict:** CONFIRMED, MEDIUM — validation confirmed zero coverage via
  direct search and confirmed the existing comment does not constitute
  acknowledgment of this specific gap.
- **Resolution:** fixed via explicit documentation, not new test
  infrastructure — added a prominent doc-comment block to `explorerPage.ts`
  naming exactly what is untested and why (judged disproportionate to add
  a DOM-testing dependency for a handful of small browser-only functions in
  a local dev tool this iteration), and flagging `escapeHtml` specifically
  as the one piece future changes should add real coverage for before
  touching it again. This was one of the finding's own two suggested
  resolutions (the other being jsdom tests); the user may choose to revisit
  this later.

### [LOW] "responds 404 without touching anything real" test only checked one unrelated record survived
- **Where:** `routes-explorer.test.ts`'s `handleDeleteOne` 404 test —
  asserted `storage.getMeta("tx-untouched")` was non-null, never checked
  the full storage state.
- **Verdict:** CONFIRMED — a bug mutating that record in place, or
  spuriously creating an entry for the unknown id, would still have passed.
- **Resolution:** fixed — strengthened to `expect(storage.listAll()).toEqual([storage.getMeta("tx-untouched")])`,
  asserting the complete storage state is unchanged, not just one field of
  one record.

### [LOW] Inconsistent quote-escaping style in `explorerPage.ts`'s inline script
- **Where:** one line in `renderTagList` used a double-quoted JS string
  with escaped `\"` for an HTML attribute, while every sibling literal in
  the same file used single quotes specifically to avoid escaping.
- **Verdict:** CONFIRMED — validation confirmed the whole template is one
  outer backtick literal, so no nesting constraint required the escaped
  form; the fix is a byte-for-byte safe substitution.
- **Resolution:** fixed — swapped to the same single-quote convention used
  everywhere else in the file.

## Clean pass

```
apps/local-permaweb-server (whole app, topics 1+2 combined): Test Files  7 passed (7)   Tests  58 passed (58)
tsc --noEmit — clean, exit 0
```

**Behavioral verification** against a real running server process (not just
the test suite):
- `GET /_explorer` → `200`, real HTML.
- `DELETE /_explorer/api/uploads/%` → `400`; immediate follow-up
  `GET /tx_anchor` → `200` (process never crashed).
- No stray process left running after verification; `.data/` cleaned up.

4 findings, 1 round: 1 CRITICAL (fixed), 1 MEDIUM (resolved via explicit
acknowledgment), 2 LOW (fixed). Zero CONFIRMED findings remain unfixed.
Full-scope, full-lens-set pass is clean. Suite green after the last
applied edit, with a genuineness check performed on the CRITICAL fix.
