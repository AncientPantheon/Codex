# Review — zbom-verify-without-sending

Scope: uncommitted working-tree changes for this topic (the "verify without
sending" mechanism — a module-singleton batch capture + a real node
preflight call — ported from OuronetUI and wired into `RegisterStoicTagModal`
and `ForeignChainsWiring.createRecordArweaveUpload`).

Files in scope (final):
- `packages/codex-ouronet/src/zbom/execute/signedBatch.ts` (new)
- `packages/codex-ouronet/src/zbom/execute/preflight.ts` (new)
- `packages/codex-ouronet/src/zbom/execute/index.ts`
- `packages/codex-ouronet/src/resolver/resolverProvider.ts`
- `packages/codex-ouronet/src/zbom/cfm/SigningZone.tsx`
- `packages/codex-ouronet/src/zbom/cfm/ZbomLayout.tsx`
- `packages/codex-ouronet/src/zbom/modals/RegisterStoicTagModal.tsx`
- `apps/codex-playground/src/ForeignChainsWiring.tsx`
- `packages/codex-ouronet/tests/zbom-signed-batch.test.ts` (new)
- `packages/codex-ouronet/tests/zbom-preflight.test.ts` (new)
- `packages/codex-ouronet/tests/resolver-provider-verify-batch.test.ts` (new)
- `packages/codex-ouronet/tests/zbom-signing-zone-verify.test.tsx` (new)
- `packages/codex-ouronet/tests/zbom-register-stoic-tag-verify.test.tsx` (new)
- `packages/codex-ouronet/tests/zbom-ignis-cost-honest-state.test.tsx`
- `packages/codex-ouronet/tests/zbom-stoa-cost-honest-state.test.tsx`
- `apps/codex-playground/tests/arweave-restore-eligibility-wiring.test.ts`

5 lenses (correctness, security, conventions, tests, performance) — this
touches real transaction-signing/submission logic. 6 rounds; every round's
findings were deduplicated, adversarially validated, and fixed before the
next round ran. Round 6 is the full-scope, full-lens-set pass that yielded
zero CONFIRMED findings.

## CRITICAL

### [CRITICAL] Verify-without-sending's batch mechanism had no per-caller ownership
- **Where:** `signedBatch.ts` (`openBatch`/`captureSigned`/`closeBatch`/`abandonBatch`/`isCollecting`), `resolverProvider.ts`'s `batchAwareClient.submit` wrap, and both real call sites (`RegisterStoicTagModal.tsx`, `ForeignChainsWiring.tsx`)
- **Found by:** security (CRITICAL: unrelated real submit could be silently captured) + correctness (HIGH: a losing `openBatch()` caller's `abandonBatch()` could destroy a different, legitimately open batch) + conventions (MEDIUM: the two call sites' `openBatch()` placement relative to `try` had already drifted) — three independent lenses converging on the same root cause, merged to one finding at the highest claimed severity.
- **Why it matters:** `isCollecting()` is a bare module-global boolean with no notion of which caller opened the batch. A losing/concurrent `openBatch()` throw, followed by an unconditional `abandonBatch()` in that caller's own `finally`, could wipe out a *different* caller's still-open batch — either crashing it (`closeBatch()` returns `[]`, then `captured[0].signed` throws) or, worse, letting its real `submit` go through uncaptured because `isCollecting()` now reads `false`.
- **Verdict:** CONFIRMED (3-lens agreement). **Resolution:** FIXED. Both `RegisterStoicTagModal.handleExecute` and `ForeignChainsWiring.createRecordArweaveUpload` now track a local `openedBatch` boolean, set `true` only immediately after their OWN `openBatch()` call returns without throwing, and gate `abandonBatch()` in `finally` on that flag instead of on `verifyOnly` alone. Genuineness-checked: reverted the fix in `RegisterStoicTagModal.tsx`, confirmed a dedicated regression test (pre-opens a batch simulating another caller, then triggers this modal's own verify, whose `openBatch()` throws) failed exactly as predicted; restored byte-identical.
- **Disclosed, NOT-fully-closeable residual risk (by design, accurately documented everywhere it's mentioned, re-confirmed in every subsequent round):** an entirely *unrelated* real transaction's `submit` call (e.g. a fire-and-forget background `backupCodex`/`recordArweaveUpload` call) landing while *any* verify-only batch is open elsewhere in the app could still be captured instead of broadcast. Closing this fully requires threading a per-call token through `@stoachain/stoa-core`'s `CodexSigningStrategy.execute()` — an external package, out of reach for a contained fix. `signedBatch.ts`'s own header doc explains this tradeoff ("the smaller lie").

## HIGH

### [HIGH] "Verify without sending" got permanently stuck on "Verifying against the chain…" if the password prompt was cancelled
- **Where:** `RegisterStoicTagModal.tsx`'s `handleExecute`, the `ensureCodexUnlocked()` failure branch
- **Why it matters:** That branch was a plain `return`, not a `throw` — it bypassed the `catch` block (the only other place `verifyState` was reset), leaving `verifyState` stuck at `{phase:"running"}` forever. Since `SigningZone` disables the Verify button and shows "Verifying against the chain…" for that exact phase, a cancelled/failed password prompt during a verify permanently bricked the Verify control until the whole modal was closed and reopened.
- **Verdict:** CONFIRMED. **Resolution:** FIXED — that branch now also calls `setVerifyState({phase:"error", message:"Authentication required"})` when `verifyOnly` is true. Regression test added (mocks `useEnsureCodexUnlocked` via `vi.mock`, defaulting to resolve `true`, overridden to `false` once); genuineness-checked via revert — the test failed exactly as predicted (timed out waiting for the error state), then was restored byte-identical and re-confirmed green.

## MEDIUM

1. **`wasRealPreflight` never consulted** — a silently-downgraded dirty read (a node that quietly ignores `preflight=true&signatureVerification=true`) was shown to the user as an unqualified "✓ The chain accepts this transaction," the exact overstatement the module's own `wasRealPreflight` discriminator exists to prevent. **FIXED:** `PreflightOutcome` gained a required `realPreflight: boolean` field; `SigningZone.tsx` shows a "Dirty-read only…" caveat. (Initially gated on `outcome.ok` only — round 2's correctness lens found that left refusals unqualified too; widened to `!outcome.realPreflight` regardless of `ok`, with a new test for the refusal case.)
2. **Weakened Execute-button test assertion** — `getAllByText(...).length > 0` no longer specifically pinned the Execute button (vs. the new Verify button sharing the same blocker text) and was partly tautological. **FIXED:** count pinned to exactly 2, plus a specific check that one of the two is the Execute button (initially via its `btn-aura-tx` className — round 2's conventions lens flagged that as an undeclared, un-backed CSS hook; replaced with a proper `data-testid="zbom-execute-button"` added to `ZbomLayout.tsx`'s `ExecuteZone`, matching that file's own `papyrus-badge*` convention).
3. **Stale "unconditionally" doc comments** describing the pre-fix `abandonBatch()` discipline, found in four separate places across three rounds as each prior fix missed a sibling copy: `ForeignChainsWiring.tsx`'s top JSDoc (round 2), `signedBatch.ts`'s own `abandonBatch` doc comment plus two test-file comments (round 3), and one more leftover copy in `zbom-signed-batch.test.ts`'s `beforeEach` comment (round 4). **ALL FIXED** — every comment now accurately describes the `openedBatch`-gated discipline; a repo-wide grep for "unconditionally" across the scope confirms no stale instances remain.
4. **Race test's comment overclaimed regression coverage** — `arweave-restore-eligibility-wiring.test.ts`'s race test implied it guarded the `openedBatch` flag for `createRecordArweaveUpload`, but that file's `openBatch()` sits *before* its own `try`, so a thrown `openBatch()` never reaches `finally` regardless of the flag — the test proves current concurrent-safety, not the flag's regression coverage (which is actually proven by `zbom-register-stoic-tag-verify.test.tsx`'s dedicated test, where `openBatch()` genuinely sits inside `try`). **FIXED:** comment corrected to state this honestly; the test itself was kept (still real, standalone value) but no code/assertion change was needed.
5. **Unasserted request key** — two tests' own titles claimed "request key" coverage but never actually asserted the rendered request-key text, so a regression removing/breaking that render line would ship undetected. **FIXED:** added `expect(screen.getByText(/request key would be/i))` + a slice-matching regex in `zbom-signing-zone-verify.test.tsx`, and the equivalent in `zbom-register-stoic-tag-verify.test.tsx`.
6. **Unaliased `KADENA_CHAIN_ID` import in `preflight.ts`** — the sole file in the package importing this constant under its raw name instead of the package-wide `as STOACHAIN_CHAIN_ID` alias (17+ other files alias it), directly contradicting `preflight.ts`'s own header comment, which claims to match `RegisterStoicTagModal.tsx`'s precedent — a file that *does* alias it. **FIXED:** import and usage both aliased to match.

All six MEDIUM findings: CONFIRMED by adversarial validation, FIXED.

## LOW

- **Subsumed `.length > 0` assertion** in the new auth-failure regression test — already guaranteed true by one element alone (SigningZone's own error line), so it wouldn't catch a dropped toast call. **FIXED:** strengthened to `.length >= 2` (validator confirmed the toast container genuinely is mounted in this harness and does render a second match).

## STYLISTIC — left for your call

- **`preflight.ts` declares a parallel `SignedCommand` type instead of reusing `ICommand`** (from `@stoachain/kadena-stoic-legacy/types`, already used by the sibling `signedBatch.ts`). Validation found this structurally sound today (the two types are currently compatible) but genuinely arguable either way: `preflight.ts`'s own design deliberately imports nothing from the "legacy" Kadena SDK package, consistent with the repo's ongoing Kadena→StoaChain rename — a plain POJO wire-contract type is a defensible choice, not an unambiguous oversight. **Not fixed — your call** whether to import `ICommand` instead or leave the local type as-is.

## Discarded as out of scope

- A duplicate `.find()` call in `ForeignChainsWiring.tsx`'s `createRecordArweaveUpload` (computing the same `patron`/`executor` address twice) — confirmed via `git show HEAD` to already exist byte-identical in the last commit, predating this topic entirely (it's from the earlier, already-shipped `codex-identity-onchain-tracking` topic). Not this review's to fix.

## Test run output (final, after all fixes)

`packages/codex-ouronet`:
```
Test Files  1 failed | 204 passed (205)
     Tests  1 failed | 2776 passed (2777)
```
The one failure is `tests/pact-signatures.test.ts > pactSignatures.generated.ts — drift guard > a fresh run reproduces the committed file byte-for-byte` — confirmed pre-existing and unrelated (that test's own file has no diff in this session; it regenerates a Pact-contract signature manifest from a sibling `.pact` source tree that has independently drifted). Reproduced identically across 4 separate full-suite runs during this review, including on a clean single-instance run after an earlier run showed a different, unrelated flake (`zbom-patron-settled-master.test.tsx`) caused by accidentally running two vitest instances concurrently — confirmed as resource contention, not a real regression, by passing in isolation and on a clean re-run.

`npx tsc --noEmit` (codex-ouronet): clean, no output.

`apps/codex-playground`:
```
Test Files  25 passed (25)
     Tests  272 passed (272)
```
`npx tsc --noEmit` (codex-playground): 2 pre-existing errors in `tests/arweave-restore-eligibility-wiring.test.ts`, confirmed identical in the committed baseline (`git show HEAD`) — predates this topic, unrelated to this diff.

## Behavioral verification

No standalone running instance of codex-playground was exercised against a real Chainweb node in this review round (none is available in this sandbox). In lieu of that, the real signing path was exercised end-to-end through `zbom-register-stoic-tag-verify.test.tsx`'s tests, which mount the real `RegisterStoicTagModal` with **real cryptographic key material** (a real generated mnemonic, real `smartEncrypt`/`smartDecrypt`, real derived keypairs) and drive the **real** `CodexSigningStrategy.execute()` → guard/caps resolution → signing pipeline; only the HTTP-facing edges (`preflightSigned`'s fetch, the fake Pact client's `dirtyRead`/`submit`) are mocked. These tests confirm, against real signing logic: a verify-only click signs a real transaction, never reaches a real broadcast, and surfaces a real (mocked-node) preflight verdict in the UI — and, after this round's fixes, that a concurrent batch collision or a cancelled auth prompt both degrade to an honest, recoverable error state rather than a crash or a silent miscapture.

## Round count and clean-pass confirmation

6 rounds. Round 6 (correctness, security, conventions, tests, performance — full scope, full lens set) yielded **zero CONFIRMED findings**. Full test suite green (modulo the two independently-confirmed pre-existing, unrelated failures/errors documented above) after the last applied edit. The loop is closed.

One item remains for the user, not this review: the STYLISTIC `SignedCommand`/`ICommand` finding above.
