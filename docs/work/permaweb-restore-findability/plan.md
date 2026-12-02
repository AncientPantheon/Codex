## Wave 1

- [x] T1: Pin an explicit newest-first sort and fetch block timestamps on
      the owner-uploads GraphQL query, so "newest first" is an asserted
      property of this codebase rather than an unpinned gateway default.
      In `packages/arweave-core/src/rebuild/query.ts`: change the `QUERY`
      constant (currently `query($owners: [String!], $tags: [TagFilter!],
      $first: Int, $after: String) { transactions(owners: $owners, tags:
      $tags, first: $first, after: $after) { pageInfo { hasNextPage } edges
      { cursor node { id tags { name value } } } } }`) to add `sort:
      HEIGHT_DESC` to the `transactions(...)` call and add `block {
      timestamp height }` inside `node { ... }`, alongside the existing
      `id`/`tags`. In `parsePage` (same file): read `node.block?.timestamp`/
      `node.block?.height` — both may be `null`/absent (an unconfirmed
      transaction has neither) — and include them on the pushed
      `OwnerUploadRecord`, defaulting to `null` when absent, with the SAME
      "a hostile/malformed gateway throws `InvalidGatewayResponseError`"
      discipline already applied to `id`/`tags`: if `block` is present but
      `timestamp`/`height` are present-and-not-a-number (not just
      missing), throw `InvalidGatewayResponseError(operation,
      endpointBaseUrl, "invalid-node-block")`. In
      `packages/arweave-core/src/rebuild/types.ts`: add `readonly
      timestamp: number | null` and `readonly height: number | null` to
      `OwnerUploadRecord`, each documented as "block time (Unix seconds) /
      height, or `null` for an unconfirmed transaction."
      — done when: `packages/arweave-core/tests/rebuild-query.test.ts`
      (extended) passes new cases: (1) a fixture GraphQL response whose
      `node.block` carries `{timestamp: 1700000000, height: 1234567}`
      yields an `OwnerUploadRecord` with those exact values; (2) a fixture
      whose `node.block` is `null` (or the key is absent) yields `{
      timestamp: null, height: null }`, not a thrown error; (3) a fixture
      whose `node.block.timestamp` is `"not-a-number"` (a string) throws
      `InvalidGatewayResponseError`; (4) a new test asserts the POSTed
      request body's `query` string contains both `sort: HEIGHT_DESC` and
      `block { timestamp height }` (string-contains assertion against the
      actual constructed GraphQL document, not a re-implementation of the
      parser); (5) every EXISTING test in this file continues to pass
      unmodified — none of them assert on the literal `QUERY` string
      itself today, only on parsed `OwnerUploadRecord[]` results, so adding
      fields nothing reads should not require editing them; confirmed by
      running `npx vitest run --root packages/arweave-core
      tests/rebuild-query.test.ts` and checking no pre-existing test needed
      a change beyond the 4 new ones above.
  - files: `packages/arweave-core/src/rebuild/query.ts`,
    `packages/arweave-core/src/rebuild/types.ts`,
    `packages/arweave-core/tests/rebuild-query.test.ts`

- [x] T2: Extract the inline "fetch a transaction's raw bytes" pattern
      already living inside `LibraryArea.tsx`'s `downloadEntry` into a
      shared helper, and have `LibraryArea.tsx` call it too, so this
      topic's new wizard and the existing download path share one
      implementation instead of two.
      Create `packages/codex-arweave/src/library/fetchArweaveBlob.ts`
      exporting:
      ```ts
      export interface FetchArweaveBlobOptions {
        pool: GatewayPool;
        openUrl: (id: string, opts: { pool: GatewayPool }) => string;
        /** Test/override seam, mirrors LibraryArea's own `fetchFn` prop
         *  convention exactly. Defaults to the global `fetch`. */
        fetchFn?: (url: string) => Promise<Response>;
      }
      /** Fetches `id`'s raw on-chain bytes via `openUrl`. Throws the
       *  underlying fetch/Response error verbatim on a network failure or
       *  a non-ok HTTP status (e.g. 404 — tags confirmed, data not yet
       *  propagated, or never will be) — never swallowed, never reworded. */
      export async function fetchArweaveBlob(
        id: string,
        opts: FetchArweaveBlobOptions,
      ): Promise<Uint8Array>;
      ```
      Implementation: `const url = opts.openUrl(id, { pool: opts.pool });
      const response = await (opts.fetchFn ?? fetch)(url); if
      (!response.ok) throw new Error(\`fetchArweaveBlob: ${url} responded
      ${response.status}\`); return new Uint8Array(await
      response.arrayBuffer());` — the same `openUrl`/`pool`/`fetchFn`
      injection shape `LibraryArea.tsx`'s own props already use, so no new
      injection convention is introduced. In `LibraryArea.tsx`: replace
      `downloadEntry`'s own `const url = openUrl(entry.id, { pool }); const
      doFetch = fetchFn ?? fetch; const response = await doFetch(url);
      const raw: Uint8Array<ArrayBuffer> = new Uint8Array(await
      response.arrayBuffer());` with a call to `fetchArweaveBlob(entry.id,
      { pool, openUrl, fetchFn })`, keeping every line after that
      (route/decrypt handling) unchanged.
      — done when: (1) a new
      `packages/codex-arweave/tests/fetch-arweave-blob.test.ts` passes
      cases: a successful fetch returns the exact bytes the injected
      `fetchFn` resolved; a non-ok response (`{ok: false, status: 404}`)
      throws an `Error` whose message contains `"404"`; a rejected
      `fetchFn` (network failure) rejects with that SAME underlying error,
      not a reworded one; omitting `fetchFn` calls the global `fetch`
      (spied, not re-implemented); (2) the existing download tests in
      `packages/codex-arweave/tests/e4-panel-library.test.tsx` continue to
      pass with zero behavior change — same bytes, same decrypt path, same
      error surfacing on a failed fetch — verified by running that file and
      confirming no assertion needed editing, only (if anything) the
      production call site; (3) `npx tsc --noEmit -p
      packages/codex-arweave/tsconfig.json` is clean.
  - files: `packages/codex-arweave/src/library/fetchArweaveBlob.ts`,
    `packages/codex-arweave/src/panel/LibraryArea.tsx`,
    `packages/codex-arweave/tests/fetch-arweave-blob.test.ts`,
    `packages/codex-arweave/tests/e4-panel-library.test.tsx`

## Wave 2 (depends on Wave 1)

- [x] T3: Build the Codex-specific findability function: every
      `Codex-Category: codex-backup` upload for an owner address,
      defensively sorted newest-first even if a future gateway ignores T1's
      `sort: HEIGHT_DESC` argument.
      Create `packages/codex-arweave/src/library/findCodexBackupUploads.ts`
      exporting:
      ```ts
      export interface CodexBackupUploadMatch {
        id: string;
        tags: ReadonlyArray<{ name: string; value: string }>;
        /** Unix seconds, or `null` for an unconfirmed transaction (sorts
         *  last, never first — an unconfirmed upload is not "the newest
         *  confirmed backup"). */
        timestamp: number | null;
      }
      /** Every codex-backup upload for `ownerAddress`, newest-confirmed
       *  first. Calls `queryOwnerUploads` (the owner-filter-mandatory,
       *  anti-tag-forgery-audited primitive) UNMODIFIED and filters its
       *  already-fully-tagged results client-side — this function changes
       *  no security-sensitive query behavior. */
      export async function findCodexBackupUploads(
        pool: GatewayPool,
        ownerAddress: string,
      ): Promise<CodexBackupUploadMatch[]>;
      ```
      Implementation: call `queryOwnerUploads(pool, ownerAddress)`
      (default `opts`), filter to records whose `tags` contain `{name:
      "Codex-Category", value: "codex-backup"}` (a local `const
      CODEX_BACKUP_CATEGORY = "codex-backup"` and `const
      TAG_CODEX_CATEGORY = "Codex-Category"` in this file — matching the
      existing local-constant convention already used identically in both
      `LibraryArea.tsx:563` and `CodexBackupHistoryArea.tsx:35-38`, not a
      new shared export), map to `CodexBackupUploadMatch` (dropping
      `height`, keeping `timestamp`), then sort descending by `timestamp`
      with `null` sorted last (`(a, b) => (b.timestamp ?? -1) -
      (a.timestamp ?? -1)`).
      — done when: `packages/codex-arweave/tests/find-codex-backup-uploads.test.ts`
      (new) passes: (1) given a fixture `queryOwnerUploads` result (mocked
      at the module boundary, matching this package's existing
      mocking-only-the-external-seam convention) mixing codex-backup and
      non-backup uploads, returns ONLY the codex-backup ones; (2) given
      three codex-backup matches with timestamps `[100, 300, 200]` (fixture
      order, not sorted), returns them in the order `[300, 200, 100]`; (3)
      given one match with `timestamp: null` and one with `timestamp: 500`,
      the `null` one sorts LAST; (4) given zero codex-backup matches (but
      some non-backup ones), resolves `[]`, not an error; (5) `npx tsc
      --noEmit -p packages/codex-arweave/tsconfig.json` is clean.
  - files: `packages/codex-arweave/src/library/findCodexBackupUploads.ts`,
    `packages/codex-arweave/tests/find-codex-backup-uploads.test.ts`

## Wave 3 (depends on Wave 1, Wave 2)

- [x] T4: Build the restore wizard's first five steps (seed words → derive
      address → query → list → fetch blob) and mount it as a real,
      reachable entry point on the Codex ID page — ending at an honest "not
      built yet" placeholder rather than a dead/unreachable component,
      per this codebase's own house rule against fake buttons with no
      honest state.
      Create `packages/codex-arweave/src/panel/RestoreCodexWizard.tsx`.
      Step type (discriminated union, mirroring
      `LegacyPrimeMigrationWizardStep`'s string-union idiom in
      `packages/codex-ouronet/src/ui/internal/LegacyPrimeMigrationWizard.tsx`):
      ```ts
      export type RestoreWizardStep =
        | "words"         // typing seed words
        | "words-error"   // resolveSeedBitString returned {error}
        | "deriving"      // bitstring resolved, deriving address (async)
        | "querying"      // address derived, calling findCodexBackupUploads (async)
        | "not-found"     // query resolved, zero matches
        | "list"          // matches shown, newest pre-selected, explicit confirm required
        | "fetching"      // confirmed selection, calling fetchArweaveBlob (async)
        | "fetch-error"   // fetchArweaveBlob rejected
        | "ready";        // blob in hand — topic 3 extends from this step
      ```
      Props:
      ```ts
      export interface RestoreCodexWizardProps {
        pool: GatewayPool;
        openUrl: (id: string, opts: { pool: GatewayPool }) => string;
        /** INJECTED worker factory for `deriveArweaveSeedAtPositionZero` —
         *  never `new Worker(new URL(...))` here, matching this package's
         *  existing convention everywhere else a seeded keygen is needed. */
        deriveAddressWorkerFactory: () => Worker;
      }
      ```
      Flow: a textarea (`data-testid="restore-wizard-words"`) collecting
      space-separated seed words, a submit button
      (`data-testid="restore-wizard-words-submit"`) that calls
      `resolveSeedBitString({kind: "words", words: <split on whitespace,
      filter empty>})`; `{error}` renders that EXACT message under
      `data-testid="restore-wizard-words-error"` and returns to `"words"`
      (never advances past it); `{bits}` moves to `"deriving"` and calls
      `deriveArweaveSeedAtPositionZero({bitstring: bits,
      workerFactory: deriveAddressWorkerFactory})`; its resolved
      `.address` moves to `"querying"` and calls
      `findCodexBackupUploads(pool, address)` (T3); an empty array moves to
      `"not-found"` (`data-testid="restore-wizard-not-found"`, with a
      control to go back to `"words"`); a non-empty array moves to `"list"`
      (`data-testid="restore-wizard-list"`), rendering each match as
      `data-testid="restore-wizard-match-<id>"` with its `timestamp`
      formatted via `toLocaleString()` when non-null else the literal text
      "unconfirmed", the FIRST (already-newest, per T3's sort) pre-selected
      (`aria-selected="true"` / a checked radio), and a single
      `data-testid="restore-wizard-confirm"` button that is enabled
      regardless of which match is selected but NEVER auto-fires on
      arrival — the user must click it. Confirming moves to `"fetching"`
      and calls `fetchArweaveBlob(selectedId, {pool, openUrl})`; a
      rejection moves to `"fetch-error"` (`data-testid="restore-wizard-fetch-error"`,
      showing the thrown error's message, with a retry control that
      re-calls `fetchArweaveBlob` for the SAME selected id without
      re-querying); a resolved `Uint8Array` moves to `"ready"`
      (`data-testid="restore-wizard-ready"`), rendering: "Found it —
      unlocking and restoring isn't built yet." This is the ONLY content at
      `"ready"` in this task; no decrypt/password/inject UI of any kind.
      Mount: in `packages/codex-arweave/src/panel/CodexIdPage.tsx`, add a
      second entry point alongside the existing backup-wizard button
      (`codex-backup-wizard-open`'s own `useState`/`CodexModalShell`
      pattern at line ~711/1609) — a new
      `data-testid="restore-codex-wizard-open"` button (always enabled;
      restoring from lost seed words has no eligibility precondition,
      unlike backing up) opening a `CodexModalShell` with
      `dialogTestId="restore-codex-wizard-modal"` wrapping
      `<RestoreCodexWizard pool={deps.pool} openUrl={deps.openUrl}
      deriveAddressWorkerFactory={deps.deriveAddressWorkerFactory} />` —
      rendered only when `deps !== null` (mirrors the existing backup
      button's own `deps !== null` guard). Add `deriveAddressWorkerFactory:
      () => Worker` to `ArweavePanelDeps` in
      `packages/codex-arweave/src/panel/context.tsx` (doc comment: "same
      `runSeededBatch`-driven seeded keygen `deriveArweaveSeedAtPositionZero`
      needs; the host supplies whatever worker already serves that
      primitive — no new worker file required"). In
      `apps/codex-playground/src/realArweaveAdapter.ts`, supply
      `deriveAddressWorkerFactory: createKeygenWorker` in the returned
      `ArweavePanelDeps` object (the SAME already-exported function T4 of
      `permaweb-pin-protection` used for `pinKeygenWorkerFactory` — no new
      worker file).
      — done when: `packages/codex-arweave/tests/restore-codex-wizard.test.tsx`
      (new) passes: (1) typing valid words and submitting, with
      `deriveAddressWorkerFactory`/`findCodexBackupUploads` mocked to
      resolve a known address/match list, reaches `"list"` showing the
      matches with the newest pre-selected and does NOT call
      `fetchArweaveBlob` before the confirm button is clicked; (2) typing
      invalid words (too few/short, failing `validateSeedWords`) shows
      `restore-wizard-words-error` with the real thrown message and stays
      on `"words"`; (3) a zero-match query shows
      `restore-wizard-not-found`, with a working "back" control returning
      to `"words"`; (4) confirming a selection and a mocked
      `fetchArweaveBlob` rejection shows `restore-wizard-fetch-error` with
      the real message, and its retry control re-invokes
      `fetchArweaveBlob` with the SAME id (asserted via the mock's call
      args) rather than restarting from `"words"`; (5) confirming a
      selection and a mocked `fetchArweaveBlob` success reaches `"ready"`
      showing the literal text "unlocking and restoring isn't built yet"
      and renders no password/decrypt input of any kind
      (`screen.queryByRole("textbox")` other than nothing left over from
      the words step — confirm no stray input survives into `"ready"`);
      `packages/codex-arweave/tests/e4-panel-codex-id.test.tsx` (extended)
      passes a new case: `restore-codex-wizard-open` is present and
      ENABLED even on a codex that `checkArweaveRestoreEligibility`
      resolves `false` for (restore has no eligibility precondition,
      unlike backup) and clicking it opens `restore-codex-wizard-modal`
      with `RestoreCodexWizard` inside; `npx tsc --noEmit -p
      packages/codex-arweave/tsconfig.json` and `npx tsc --noEmit -p
      apps/codex-playground/tsconfig.json` are both clean.
  - files: `packages/codex-arweave/src/panel/RestoreCodexWizard.tsx`,
    `packages/codex-arweave/src/panel/CodexIdPage.tsx`,
    `packages/codex-arweave/src/panel/context.tsx`,
    `apps/codex-playground/src/realArweaveAdapter.ts`,
    `packages/codex-arweave/tests/restore-codex-wizard.test.tsx`,
    `packages/codex-arweave/tests/e4-panel-codex-id.test.tsx`
