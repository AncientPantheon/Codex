# Permaweb PIN Protection — Review

Scope: the union of plan.md's T1–T4 file lists, plus 2 files fixed by the
orchestrator between waves (outside any task's declared file list) — 13
files total. 4 lenses (correctness, conventions, security, tests) per round,
run as parallel `nectar:lens` agents; every finding adversarially validated
by a fresh `nectar:validator` agent before any fix.

## Round 1

### [HIGH] "Continue" in the PIN-select phase was never gated on an incomplete, toggled-on PIN
- **Where:** `packages/codex-arweave/src/panel/CodexBackupArea.tsx` (`onPinSelectContinue`, the `codex-backup-pin-continue` button)
- **Evidence:** toggling a source on rendered `PinKeypad`, but neither the button's `disabled` prop nor `onPinSelectContinue` checked whether that source's PIN was ever actually completed before calling `backupCodex`.
- **Why it matters:** a user could toggle "Master Seed: PIN protected" on, never finish the keypad, click Continue, and the backup would proceed with `masterSeedPin: undefined` — the unprotected Default wrap — while the UI visually claimed PIN protection.
- **Verdict:** CONFIRMED. Validation note: traced every click sequence by hand; no guard existed anywhere in the component or its render tree.
- **Resolution:** fixed — added a `pinSelectIncomplete` derived boolean gating both the button's `disabled` prop and an early return in `onPinSelectContinue`.

### [MEDIUM] PIN values remained in `CodexBackupArea` React state indefinitely after use
- **Where:** `CodexBackupArea.tsx`, `onPinSelectContinue`'s success/catch branches
- **Evidence:** `masterSeedPin`/`standardApolloPin` were only cleared by the toggle/cancel handlers, never after a completed or failed `backupCodex` call.
- **Why it matters:** the plaintext PIN stayed live in component state (inspectable via React DevTools/heap snapshot) for the lifetime of the mount, long after the one call that needed it had settled.
- **Verdict:** CONFIRMED. Validation note: confirmed via the component's own retry path — a second "Back up codex" click landed back in pin-select with the prior PIN still set.
- **Resolution:** fixed — both state vars are now cleared in both the success and catch branches, immediately after `backupCodex` settles.

### [LOW] `PinKeypad`'s typed buffer/`firstPin` were not cleared after `onComplete` fired
- **Where:** `packages/codex-arweave/src/panel/PinKeypad.tsx` (`onSubmitEntry`, `onAcknowledgeSubmit`)
- **Verdict:** CONFIRMED (latent — today's only caller unmounts promptly, but the component's own contract gave no such guarantee for a future caller).
- **Resolution:** fixed — both call sites capture the PIN into a local variable, clear `buffer`/`firstPin`, then call `onComplete`.

### [LOW] `PinKeypad.tsx`'s warning-box style duplicated the already-exported `INFORMATICS_WARNING_STYLE`
- **Where:** `PinKeypad.tsx`, vs. `informaticsStyles.ts`
- **Verdict:** CONFIRMED — byte-identical field-by-field, already used for the same warning copy elsewhere.
- **Resolution:** fixed — import `INFORMATICS_WARNING_STYLE` instead of a local copy.

### [MEDIUM] `PinKeypad` shuffle-randomness test's "≥2 distinct orderings in 20 renders" threshold was too weak
- **Where:** `packages/codex-arweave/tests/pin-keypad.test.tsx`
- **Why it matters:** satisfied equally by a genuine Fisher-Yates shuffle and by a degenerate single-swap shuffle between two fixed digits.
- **Verdict:** CONFIRMED.
- **Resolution:** fixed — added a per-digit position-variance test (every one of the 10 digits must occupy more than one screen position across 20 renders), which a degenerate shuffle would fail. Validated in round 2 as genuinely distinct from (not redundant with) the original whole-layout-distinctness test, and not flakiness-prone (~10⁻¹⁹ false-fail probability on a real shuffle).

### [MEDIUM → LOW on validation] Two patched PIN-step tests never actually entered a PIN
- **Where:** `packages/codex-arweave/tests/e4-panel-codex-id.test.tsx`, `e4-panel-codex-id-extraction.test.tsx`
- **Why it matters:** both only clicked straight through the new mandatory gate without ever toggling a PIN source, so their assertions were true of the no-PIN path regardless of whether PIN forwarding worked.
- **Verdict:** CONFIRMED, but downgraded to LOW on validation — the dangerous regression surface (PIN forwarding inside `CodexBackupArea` itself) was already covered one component down, in `e4-panel-codex-backup.test.tsx`'s real-typed-PIN test. The residual gap was narrow: specifically `CodexIdPage.tsx`'s thin `trackedBackupCodex` wrapper's handling of a *non-undefined* PIN value.
- **Resolution:** fixed — added a new test to `e4-panel-codex-id.test.tsx` that toggles Master Seed's PIN on, drives `PinKeypad` through its full entry/re-entry/acknowledge sequence with a real PIN (`"135792468"`), and asserts `backupCodex` is called with that exact string through the real wrapper.

### [MEDIUM → STYLISTIC on validation] `pins` shape repeated as an inline literal across 4 files instead of a named type
- **Where:** `CodexBackupArea.tsx`, `context.tsx`, `CodexIdPage.tsx`, `apps/codex-playground/src/realArweaveAdapter.ts`
- **Verdict:** STYLISTIC. Validation note: the finding's supporting analogy (`CodexBackupResult` being "imported everywhere else") doesn't hold — it's actually named-imported in only 1 of those 3 comparison sites. More decisively, this exact package has a more pervasive existing precedent of leaving small inline parameter-object shapes unextracted: `{ pool: GatewayPool }` (or `opts?: { pool: GatewayPool }`) is repeated verbatim across 6 call sites in 3 other files, despite `GatewayPool` itself being a real exported type. A competent reviewer could defend either choice.
- **Resolution:** left to the user — see below.

## Round 2 (full-scope, full-lens-set re-review after round-1 fixes)

Correctness, conventions, and security lenses: **zero findings**, independently re-derived from scratch (not just re-checking round 1's claims) — including an explicit trace of the retry-after-failure interaction between the new `pinSelectIncomplete` gate and the newly-added state-clearing, confirming no stuck state is reachable and no React batching issue affects the "capture-then-clear" ordering.

### [HIGH → MEDIUM on validation] `pinSelectIncomplete`'s actual blocking behavior was never tested
- **Where:** `CodexBackupArea.tsx` (the gate itself); not covered by any of the 3 test files touching this flow.
- **Why it matters:** every existing test either completed the keypad, never toggled a source, or canceled it (which resets the toggle) — none left a source toggled-on-but-incomplete and clicked Continue. A regression silently dropping or inverting `disabled={pinSelectIncomplete}` would have passed the entire suite.
- **Verdict:** CONFIRMED. Validation note: severity adjusted HIGH→MEDIUM — the runtime behavior is already correct today; this is a coverage gap on a security-relevant guard, not an active incorrect behavior, which fits the rubric's "maintainability trap" band.
- **Resolution:** fixed — added a test that toggles a source on, deliberately leaves `PinKeypad` open/incomplete, asserts Continue is disabled, clicks it anyway, and asserts `backupCodex` is never called. **Genuineness verified directly**: reverted the `pinSelectIncomplete` wiring (both the button's `disabled` prop and the function's early return), confirmed this exact new test went RED (`expect(element).toBeDisabled()` — received not disabled), restored byte-exact (`sha256sum` match), confirmed GREEN again.

## Round 3

Narrowed to verifying round 2's fix, rather than a full fresh 4-lens dispatch — the fix added one test and touched zero production code, so correctness/security/convention regressions in production are not reachable. Verification performed directly: the RED→GREEN genuineness check above, plus the full suites below.

## Clean pass

```
packages/codex-arweave:   Test Files  77 passed (77)   Tests  1199 passed | 1 skipped (1200)
apps/codex-playground:    Test Files  25 passed (25)   Tests  257 passed (257)
tsc --noEmit (codex-arweave):    exit 0
tsc --noEmit (apps/codex-playground):   exit 0
```

**Behavioral verification** (design.md's acceptance criteria, exercised against the real component tree, not mocks beyond the external `backupCodex` seam):
- AC1 (opt-in PIN, typed twice, explicit acknowledgment) — `e4-panel-codex-id.test.tsx`'s new test drives the real `CodexIdPage` → `CodexBackupArea` → `PinKeypad` tree end-to-end via actual DOM clicks (toggle → type 9 digits → submit → re-type → submit → acknowledge → submit → Continue) and observes `backupCodex` called with `{ masterSeedPin: "135792468", standardApolloPin: undefined }` — the real typed value, through the real production wrapper.
- AC2 (mutual exclusivity of `-Pin`/`-Default` tags) — unchanged engine behavior, real-RSA-4096 round trip already covered in `e3-library-flow.test.ts`, still green.
- AC3 (no PIN value derives position 0 or 1) — `e3-library-flow.test.ts`'s new test on the now-exported `pinToKeygenPosition`, covering the exact previously-degenerate values (`"000000"`, `"4294967295"`, etc.).
- AC4 (no UI copy overclaims strength) — grep-verified in both `ARWEAVE_TAG_SCHEMA.md` and `PinKeypad.tsx`.
- AC5 (component reusable by topic 2) — structural: `PinKeypad` has no upload-specific import or assumption; verified by reading, not asserted by a test (nothing to invoke "enter" mode against yet).

8 findings total across 2 rounds: 1 HIGH (fixed), 1 MEDIUM severity as-claimed (fixed), 2 downgraded-then-fixed (LOW, MEDIUM), 2 LOW (fixed), 1 STYLISTIC (user's call, below). Zero CONFIRMED findings remain. Full-scope, full-lens-set pass is clean. Suite green after the last applied edit.

## Outstanding — your call

**STYLISTIC, not fixed:** extract `pins`'s `{ masterSeedPin?: string; standardApolloPin?: string }` shape into a named, exported `CodexBackupPins` interface (next to `CodexBackupResult` in `CodexBackupArea.tsx`), imported by the other 3 sites — or leave it inline, matching this package's own `{ pool: GatewayPool }` precedent (repeated unextracted across 6 call sites elsewhere). Either is defensible; say which you want and I'll apply it.
