# Codex Identity On-Chain Tracking — Review

Scope: the union of plan.md's T1–T5 file lists (3 waves, 5 tasks, all built
and checked off) — 25 real source/test files (excluding `package-lock.json`
and the `docs/work/` design/plan docs themselves), plus the dependency entry
added to `apps/codex-playground/package.json` to unblock T4. 16+ files
triggers the full lens set: correctness, conventions, security, tests,
performance. All 5 ran as parallel `nectar:lens` agents; every finding
adversarially validated by a fresh `nectar:validator` agent before any fix.

## Findings

### [MEDIUM] `buildRealPanelDeps().getArweaveUploadHistory` had zero test coverage
- **Where:** `apps/codex-playground/src/realArweaveAdapter.ts:1438-1450`
- **Evidence:** real branching logic (short-circuit on unregistered, then a
  field-by-field kebab→camelCase row mapping) with no describe block
  anywhere in `apps/codex-playground/tests/`, unlike every sibling closure
  `buildRealPanelDeps` grew in the same changeset (`recordArweaveUpload`,
  PIN wiring, split-upload wiring), each of which has its own dedicated
  tests.
- **Verdict:** CONFIRMED. Validation searched all of
  `apps/codex-playground/tests/` for `getArweaveUploadHistory` (0 hits
  outside the source file) and for `isCodexIdentityRegisteredOnChain|listArweaveUploadsOnChain`
  (only the registration-gate half was covered, never this closure).
- **Resolution:** fixed — new `describe("buildRealPanelDeps().getArweaveUploadHistory", ...)`
  block in `apps/codex-playground/tests/arweave-restore-eligibility-wiring.test.ts`
  (3 tests), mirroring the existing `isCodexIdentityRegisteredOnChainMock`
  module-mock pattern with a new sibling `listArweaveUploadsOnChainMock`:
  the not-registered short-circuit (asserting `listArweaveUploadsOnChain` is
  never even called), the registered row-mapping happy path, and the
  registered-but-zero-uploads case kept distinct from not-registered.

### [MEDIUM] `buildRecordArweaveUploadPactCode` interpolated every string field unescaped
- **Where:** `packages/codex-ouronet/src/zbom/arweaveTracker.ts:88-90`
- **Evidence:** `patron`/`executor`/`codexId`/`arweaveTxId` spliced directly
  into double-quoted Pact string literals with no escaping/validation;
  `uploadedBytes` spliced as a bare unvalidated literal. No currently
  reachable exploit (today's only call site supplies charset-constrained
  values), but the function itself enforced nothing — the same systemic
  unescaped-template pattern `buildRegisterStoicTagPactCodeLive` uses
  elsewhere in this codebase.
- **Verdict:** CONFIRMED. Validation confirmed no escaping utility exists
  anywhere in `codex-ouronet`, confirmed the only call site's inputs are
  charset-constrained today, and confirmed the suggested fix would not
  break the existing test (none of its fixtures contain `"`/`)`).
- **Resolution:** fixed — added `assertSafeForPactStringLiteral` (rejects
  any `"`, `\`, or control character, throwing rather than building
  malformed/injectable pact code) applied to all four string fields, plus
  an explicit non-negative-integer check on `uploadedBytes`, both inside
  `buildRecordArweaveUploadPactCode` before interpolation. New tests in
  `pact-arweave-tracker.test.ts`: a quote-breakout attempt on `patron` and
  on `arweaveTxId` both throw with the expected message; a negative and a
  non-integer `uploadedBytes` both throw.

### [MEDIUM] "Never throws" doc-promised contract on the two tracker reads was not actually enforced
- **Where:** `packages/codex-ouronet/src/zbom/arweaveTracker.ts:40-51` (`isCodexIdentityRegisteredOnChain`) and `:53-68` (`listArweaveUploadsOnChain`)
- **Evidence:** both doc comments state a read failure "resolves to
  `false`/`[]`... never thrown," but neither function wrapped its
  `await pactRead(...)` call in a try/catch — only a `status: "failure"`
  *response value* was handled. A genuine transport-level rejection
  (network error, timeout) propagated as an uncaught rejection, contradicting
  the stated contract.
- **Verdict:** CONFIRMED. Validation confirmed no existing test simulated a
  rejecting reader for either function (only `success`/`failure`-shaped
  resolved responses), and confirmed wrapping in try/catch would not change
  behavior for any existing test.
- **Resolution:** fixed — added a shared `dryReadOrNull` helper wrapping
  `pactRead` in try/catch, returning `null` on any thrown error; both
  functions now call it and treat `null` the same as an absent/failed
  response. New tests in `pact-arweave-tracker.test.ts`: a rejecting reader
  resolves `false` for `isCodexIdentityRegisteredOnChain` and `[]` for
  `listArweaveUploadsOnChain`, proven via `resolves.toBe(...)`, not just
  "doesn't throw."

### [LOW, severity adjusted from MEDIUM on validation] Posted payload byte-counted twice on every native upload
- **Where:** `packages/arweave-core/src/upload/upload.ts:111-128` and `packages/arweave-core/src/upload/nativeUpload.ts` (`postArweaveData`)
- **Evidence:** `nativeUpload.ts`'s `postArweaveData` already computes
  `byteSizeOf(params.data)` once for its fee quote; `upload.ts`'s
  `uploadData` (added by T2, to populate the new `UploadResult.uploadedBytes`
  field) called `byteSizeOf(params.data)` again on the identical input after
  `postArweaveData` had already returned.
- **Verdict:** CONFIRMED, severity adjusted MEDIUM→LOW on validation — the
  duplicate computation is real and the fix is safe (checked all 3 call
  sites of `postArweaveData`, none would break from an additive field), but
  the dominant cost of a native upload is the chunked network round-trip,
  not one extra in-memory pass; for `Uint8Array` payloads the "duplicate"
  is a free `.byteLength` read, and even for string payloads it's a single
  extra `TextEncoder` pass, not a hot loop.
- **Resolution:** fixed — `PostArweaveDataResult` gained a `byteSize: number`
  field (the value `postArweaveData` already computed), returned alongside
  `id`/`reward`; `uploadData` now reads `posted.byteSize` instead of
  recomputing. `byteSizeOf` is called exactly once in production code now
  (confirmed by grep). New assertion in `upload-native.test.ts`'s existing
  happy-path test: `result.byteSize` equals the real encoded length.

### [REFUTED] "CodexIdPage bypasses the established `useCodexIdentity` hook for a raw, non-reactive store read"
- **Where:** `packages/codex-arweave/src/panel/CodexIdPage.tsx` (the new `<CodexUploadHistoryArea>` mount's `codexId` prop)
- **Why refuted:** the suggested fix (`useCodexIdentity()`) calls the
  *throwing* `useCodexStore()` internally, whereas this file's existing
  `codexStore` handle is the non-throwing `useCodexStoreOptional()` — not
  interchangeable. Swapping it in would crash
  `e4-panel-codex-id-extraction.test.tsx`, which explicitly mounts
  `CodexIdPage` with **no** `<CodexProvider>` ancestor by design. The claimed
  staleness risk also doesn't manifest: every store action that ever sets
  `codexIdentity` (kickstart, migration, restore, rekey) co-writes
  `kadenaSeeds`/`ouroAccounts`/`Codex_Shape_Version` in the same atomic
  `set()`, and this component already subscribes to those via its existing
  `useCodex()` call — guaranteeing a re-render on the exact tick
  `codexIdentity` transitions, regardless of this one field's own read style.
- **Resolution:** discarded, no change made. (Validator noted a narrower,
  non-blocking observation — this read's correctness depends on incidental
  state co-location rather than an explicit contract — left as-is; not
  reproducible today, not actioned.)

### [STYLISTIC] Identical lookup duplicated for `patron` and `executor`
- **Where:** `apps/codex-playground/src/ForeignChainsWiring.tsx:691-693`
- **Evidence:** `patron` and `executor` are each resolved via the exact same
  `ouronetAccounts.find((a) => a.isDefault === true)?.account?.address`
  expression, independently (raised identically by both the conventions and
  correctness lenses — a cross-lens agreement signal, merged into one
  finding here).
- **Verdict:** CONFIRMED as a real, harmless duplication, but reclassified
  STYLISTIC on validation (not an unambiguous LOW defect) — a competent
  reviewer could reasonably keep the two named bindings as self-documenting
  placeholders for a self-service call's two logical roles, even though they
  resolve identically today.
- **Resolution:** left to the user's call per the review skill's STYLISTIC
  handling — not auto-applied. Suggested fix, if wanted: resolve once into
  a shared `const primeAccount = ouronetAccounts.find(...)?.account;` and
  derive both `patron`/`executor` from it.

## Clean pass

```
packages/arweave-core:    Test Files  29 passed (29)    Tests  535 passed (535)
packages/codex-ouronet:   Test Files  1 failed | 199 passed (200)   Tests  1 failed | 2747 passed (2748)
packages/codex-arweave:   Test Files  80 passed (80) + 1 new (81)   Tests  1230 passed | 1 skipped (1231)
packages/codex-ui:        Test Files  33 passed (33)    Tests  329 passed (329)
apps/codex-playground:    Test Files  25 passed (25)    Tests  269 passed (269)
tsc --noEmit — arweave-core, codex-ouronet, codex-arweave, codex-ui, codex-playground: all clean
```

The one `codex-ouronet` failure is the pre-existing `pact-signatures.test.ts`
drift guard (the on-chain contract tree moved again since it was last
regenerated) — confirmed unrelated to this topic by reading the actual diff
it reports: every line is about `AQP-INFO.INFO_AQP-DSA|*`/`TS02-C3.AQP-FVT|*`
(agency/reward-link functions), nothing touching `CODEX`, `UR_CIX`, `UR_AWT`,
or `C_RecordArweaveUpload`. Same pre-existing issue documented in
`permaweb-restore-unlock-and-inject`'s own review.

**Behavioral verification** (design.md's 5 acceptance criteria):
- AC1 (`buildRegisterCodexIdentityTx` targets the real deployed shape) —
  verified via `state-build-register-codex-identity-tx.test.ts` and
  `guard-singular-invariants.test.ts`'s "identity consumed byte-for-byte"
  test, both asserting the exact 7-arg `A_RegisterCodexIdentity` shape.
- AC2/AC3 (recording only after a successful backup, only when registered,
  with the real byte size) — verified end-to-end through
  `codex-backup-wiring.test.ts`'s `recordArweaveUpload` describe block (real
  `{arweaveTxId, uploadedBytes}` values from a real `backupCodexToLibrary`
  result) and `arweave-restore-eligibility-wiring.test.ts`'s
  `createRecordArweaveUpload` block (the registration gate genuinely
  consulted before any `execute()` call — confirmed by the security lens
  reading the only live call path and finding no bypass).
- AC4 (backup never blocked/failed by a recording failure) — verified by
  the explicit test asserting `backupCodex` still resolves `{id}` when the
  injected `recordArweaveUpload` rejects.
- AC5 (honest "not registered yet" vs. zero-uploads vs. a list, never
  conflated) — verified by `codex-upload-history-area.test.tsx`'s 7 tests,
  each asserting the OTHER states' testids are absent, and this review's own
  new `getArweaveUploadHistory` tests distinguishing all three server-side
  response shapes.

6 findings, 1 round: 3 CONFIRMED MEDIUM (fixed), 1 CONFIRMED→LOW (fixed), 1
REFUTED (discarded), 1 CONFIRMED→STYLISTIC (left for the user's choice).
Full-scope, full-lens-set pass is clean modulo the one pre-existing,
unrelated drift-guard failure. Suite green after the last applied edit.

## Scope note

T1's build also required fixing two call sites outside its own declared
file list, caught by `tsc` ripple effects: `packages/codex-ui/src/hooks/useCodexIdentity.ts`'s
`CodexIdentityView.buildRegisterTx` type, and TWO separately-located test
files both named `hooks-use-codex-identity.test.tsx` (one in `codex-ouronet`,
one in `codex-ui` — not duplicates of each other, each testing its own
package's wrapper around the same store action). All three were updated to
the new required `{ patron, executor, registeredBy }` 7-arg shape in lockstep
with T1's store.ts change, verified via `tsc --noEmit` on both packages.

T5's build also surfaced one real regression outside its own file list:
T2's `uploadedBytes` field addition to `arweave-core`'s `UploadResult`
broke `codex-arweave`'s separate streaming-upload engine's own
shape-parity test against the real `uploadData` oracle (`uploadStreaming`
builds its own `UploadResult` independently and hadn't gained the field).
Fixed by adding `uploadedBytes: dataSize` to `uploadStreaming`'s return
(`packages/codex-arweave/src/library/streaming/uploadBundleStreaming.ts`) —
`dataSize` was already the exact real posted byte count that function
computes internally — plus a value-level assertion added to the existing
parity test, not just a key-presence one.
