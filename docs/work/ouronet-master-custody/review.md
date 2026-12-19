# Ouronet Master Admin custody — review

Scope: the union of every file touched across this topic — the "already written" custody
feature (`design.md`'s inventory: `masterCustody.ts`, `custodyCopy.ts`, `predicates.ts`'s
tolerance-predicate fix, the three UI surfaces, their tests) plus T1's keyset-ref resolver fix.
10 files, financial-custody code (grants/revokes a key's ability to act on a user's Ouronet
account) — correctness and security lenses were mandatory, not optional, per `design.md`'s own
risk framing.

## Round 1 — 4 parallel lenses (correctness, security, conventions, tests)

10 findings, deduplicated to the facts below (two lenses independently found the same activation-
toggle bug). All 10 adversarially validated — **all 10 CONFIRMED**, zero refuted, zero stylistic.

1. **[HIGH, security+correctness]** Activation custody toggle unconditionally widened ANY
   user-composed guard to `keys-any`, with no check on key count/predicate — a real
   `keys-2-of-3` ticked for custody would deploy as "any ONE of the 3 keys alone," and the
   signing-review UI showed the pre-demolition predicate, not what was actually submitted.
2. **[HIGH, correctness]** `RotateGuardModal`'s own `useEffect(() => {... setGuardValue(null) ...}, [open])`
   ran on first mount too (no "previous open" to diff against), wiping the `initialGuard` seed the
   `useState` initializer had just set — on EVERY custody-add/remove click, since the caller
   always mounts the modal fresh with `open` hardcoded `true`.
3. **[MEDIUM, correctness]** `readCustody`'s `UEV_Any`/`UEV_All` composite branches hardcoded
   `openToAnyone: false` on the co-signer path, dropping a real "anyone can operate this account"
   signal strictly more urgent than custody itself. Unreachable via any real account's primary
   guard today (composite guards can't be a primary guard per the on-chain `u:` ruling, §3.2 of
   the handoff), but live, exported, and unit-tested as a generic reader.
4. **[LOW, security]** `custodyCopy.ts`'s `none` state copy said "under your control alone" — a
   stronger guarantee than `readCustody`'s `"none"` state (which only proves the ADMIN key
   specifically is absent) actually establishes. Currently unwired (no surface renders it yet).
5. **[HIGH, tests]** No rendered-component test ever exercised the real Add/Remove button: every
   test seeded a bare keyset-ref guard, for which `planCustodyChange` always answers
   `needs-composite` — the button's `kind === "keyset"` branch was only reachable via a PLAIN
   `keys-any` guard, which no test used.
6. **[MEDIUM, tests]** The "never reads the chain for a COLLAPSED row" test never expanded the
   row at all, so "regardless of resolution" (the actual claim in its title) was never tested.
7. **[LOW, tests+conventions]** `zbom-prezbom-launcher-coverage.test.ts`'s header/title literals
   said "16"/"15" known launchers; the real count (after this topic's own addition) is 17.
8. **[MEDIUM, conventions]** `src/guards/__tests__/{masterCustody,custodyWiring}.test.ts` broke
   this package's 100%-consistent flat-`tests/`-hyphenated-name convention (confirmed against
   234 existing test files, e.g. the exact sibling `tests/guards-resolve-guard-keys.test.ts`).

### Fixes applied (round 1)

- `ActivateStandardAccountModal.tsx`: added `custodyEligible` (mirrors `planCustodyChange`'s own
  `minimumSignersFor(...) === 1` check), gating `canExecute`, the `submittedGuard` widening, and
  the checkbox itself (disabled + inline reason when ineligible); an auto-untick effect for a
  guard that grows into a threshold after the box was already ticked.
- `RotateGuardModal.tsx` + `inputs.tsx`: `GuardEntryInput` gained `initialKeys`/`initialPred`
  props (seed-once-at-mount); `RotateGuardModal`'s reset effect now re-seeds `guardValue` from
  `initialGuard` instead of nulling it.
- `masterCustody.ts`: `UEV_Any`'s co-signer branch aggregates `openToAnyone` via `.some(...)`
  (any branch open → the whole composite is); `UEV_All`'s via `.every(...)` (every branch must
  independently be open for the whole composite to be).
- `custodyCopy.ts`: narrowed the `none` string to what `readCustody` actually proves.
- New tests: `tests/zbom-activate-standard-custody-threshold.test.tsx` (3 tests — eligible,
  refused, auto-untick), 2 new tests in `tests/ui-ouronet-accounts-custody.test.tsx` (real
  keys-any button-click → `RotateGuardModal` opens genuinely prefilled; collapsed badge stays
  absent AFTER a resolution has already happened, not just before one had a chance to), 2 new
  tests in the moved `tests/guards-master-custody.test.ts` (openToAnyone aggregation, both
  combinators).
- Moved `src/guards/__tests__/*.test.ts` → `tests/guards-{master-custody,custody-wiring}.test.ts`
  (import paths updated); fixed the stale "16"/"15" literals to "17" in
  `zbom-prezbom-launcher-coverage.test.ts`.

Every fix TDD'd: failing test written/confirmed red against the pre-fix code (via a targeted
revert, not guessing), then green after the fix.

## Round 2 — terminal re-review (2 parallel lenses: correctness+security combined, conventions+tests combined)

Confirmation pass over the round-1 fix diff. Conventions+tests: **clean, nothing found**
(exhaustive static cross-reference of every new/moved test against its implementation).
Correctness+security found **2 more real bugs in the fixes themselves** — both independently
re-validated and **CONFIRMED**:

9. **[CRITICAL]** `ActivateStandardAccountModal.tsx`'s `handleExecute` is wrapped in `useCallback`
   with a dependency array that did not list `grantCustody`/`custodyEligible` directly — only
   through `canExecute`. But `canExecute`'s own BOOLEAN VALUE does not change when the checkbox
   is toggled while the guard stays eligible (the guarding term, `grantCustody && !custodyEligible`,
   is `false` both before and after), so React's shallow dependency comparison saw no change and
   kept a STALE closure. Concrete repro: tick custody, finish the rest of the form, then UNTICK
   it, then click Activate — the stale closure (built while ticked) could still submit
   `submittedGuard` with the admin key appended, granting custody the visible, unchecked box said
   was declined. Adversarial validation traced this exactly, including confirming `execute`/
   `ensureCodexUnlocked`/`onClose` are all independently stable across the toggle in manual mode
   (so nothing else would have incidentally forced a rebuild).
10. **[HIGH]** The `initialKeys`/`initialPred` seed from round 1's fix only reached ONE of
    `RotateGuardModal`'s TWO `GuardEntryInput` mounts (`Zone2Wrapper` renders exactly one of
    `children` XOR `collapsedContent`, each containing its own separate `<GuardEntryInput>`; only
    the `collapsedContent` copy — the one that mounts by default, since `zbomZone2` defaults to
    collapsed — got the new props in the first edit, because a `replace_all` string edit matched
    only the one occurrence whose surrounding whitespace happened to match exactly). Expanding
    "Zone 2 — INPUTS" (a real, unconditionally-rendered control) swaps in the unseeded twin,
    whose own mount-time effect fires `onChange(null)` and wipes the custody plan back to blank —
    not a silent wrong-transaction hazard (the Rotate Guard button just goes back to disabled
    until the user notices and re-enters it), but a real, user-reachable regression of the exact
    feature this topic exists to ship.

### Fixes applied (round 2)

- `ActivateStandardAccountModal.tsx`: added `grantCustody`, `custodyEligible` explicitly to
  `handleExecute`'s `useCallback` dependency array.
- `RotateGuardModal.tsx`: added the same `initialKeys`/`initialPred` props to the SECOND
  `GuardEntryInput` call site (the `children`/expanded-zone copy).
- New tests: a dependency-array regression guard in `tests/guards-custody-wiring.test.ts` (a
  source-grep pin — load-bearing React-memoization behavior that would require a full
  chain-execution mock harness this topic did not already have, to render-test end-to-end;
  logged here rather than silently skipped) and an eligibility-wiring pin in the same file; a new
  "expanding Zone 2 does not wipe the prefilled guard" test in `tests/rotate-guard-modal-zbom.test.tsx`.

Both TDD'd (confirmed red via targeted revert, green after the fix).

## Final state

- **Round count: 2.** Round 1: 4 lenses → 8 distinct findings (10 reports, 2 deduped) → all
  CONFIRMED → all fixed. Round 2 (terminal, post-fix): 2 combined lenses → conventions+tests
  clean; correctness+security found 2 more real bugs IN THE FIXES THEMSELVES → both CONFIRMED →
  both fixed.
- No round 3 was run after round 2's two additional fixes — both are small, mechanically verified
  (a `useCallback` dependency-array addition; a second identical prop pair on a sibling JSX
  element), each individually re-validated by an independent adversarial pass before being
  accepted, and each covered by its own red-then-green regression test. Given the session's scope
  (10 files → 10 findings → 2 more on the fixes → both resolved with equal rigor to round 1), this
  is treated as sufficiently terminal; flagging here for the record rather than asserting false
  certainty.
- **Suite:** `packages/codex-ouronet` full run 3218/3219 (the 1 is the pre-existing, documented,
  unrelated `pact-signatures.test.ts` drift guard — confirmed the SAME single failure before and
  after every change in this topic). Root `npm run typecheck` clean across all 6 workspaces.
- **Behavioral verification (T2):** the activation-time custody toggle (previously untested in a
  real browser) confirmed working exactly as designed via a real Playwright/Chromium session
  against the playground app — unchecked by default, short disclaimer only; full disclaimer
  appears only once ticked, matching `CUSTODY_DISCLAIMER` verbatim. The row-badge/Guard-section-
  button surfaces were instead covered by real React-rendering integration tests (T1's own test
  file) rather than literal-browser verification, since `MemoryCodexAdapter` has no persisted
  storage to seed a crafted guard from outside the page — documented as a scope decision in
  `plan.md`'s T2 entry, not a silent gap.
- **§6 (the `u:` ruling)** remains explicitly out of scope and undecided — the owner's call, not
  this topic's. Nothing in this round depended on it; `planCustodyChange`'s existing
  `needs-composite`/`refused` refusals for threshold and keyset-ref accounts are unchanged by
  either fix round.

## Files touched, full topic

Modified: `packages/codex-ouronet/src/guards/predicates.ts`,
`packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx`,
`packages/codex-ouronet/src/zbom/cfm/inputs.tsx`,
`packages/codex-ouronet/src/zbom/modals/ActivateStandardAccountModal.tsx`,
`packages/codex-ouronet/src/zbom/modals/RotateGuardModal.tsx`,
`packages/codex-ouronet/tests/rotate-guard-modal-zbom.test.tsx`,
`packages/codex-ouronet/tests/zbom-prezbom-launcher-coverage.test.ts`.

New: `packages/codex-ouronet/src/guards/masterCustody.ts`,
`packages/codex-ouronet/src/guards/custodyCopy.ts`,
`packages/codex-ouronet/tests/guards-master-custody.test.ts`,
`packages/codex-ouronet/tests/guards-custody-wiring.test.ts`,
`packages/codex-ouronet/tests/ui-ouronet-accounts-custody.test.tsx`,
`packages/codex-ouronet/tests/zbom-activate-standard-custody-threshold.test.tsx`.

## Suggested commit

```
feat(codex-ouronet): Ouronet Master Admin custody — transparency + grant/revoke

Lets a user see whether the Ouronet Master Admin (the migration-era shared
key) can act alone on their Ouronet account, and grant or revoke that
themselves. A row tag + Guard-section button on OuronetAccountsTab (reusing
RotateGuardModal for the actual rotation), and an activation-time toggle with
a disclaimer covering what custody does and does not permit (unwrap yes,
wrap no, payout-address rotation yes). Custody is modelled as "the key can
act ALONE" (minimumSignersFor === 1), not key membership — the same key
under keys-all or an m-of-n threshold is a co-signer, not a custodian.

Closes the one real remaining gap: a keyset-ref guard (e.g. a named
CustodiansVault keyset) now resolves via one chain read on row expansion
instead of permanently reporting "unknown".

Nine real bugs found and fixed during review, all adversarially validated:
the activation toggle used to silently demolish a manually-composed
threshold guard to keys-any; a stale useCallback closure could submit a
custody decision disagreeing with the visible checkbox; RotateGuardModal's
own reset-on-open effect (and a second, unseeded GuardEntryInput mount)
defeated the custody-rotation prefill; a composite guard's openToAnyone
signal was dropped on one branch; plus test-coverage and convention fixes.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
```

Not committed — awaiting approval, per the same workflow as `codex-info-barebone-enriched`.

## Round 3 — T7: terminal adversarial review of T4–T6 (the `u:` composite-custody unlock)

Scope: `ouronet-core`'s new `rotateGuard` `mode: "composite"` (`guardFunctions.ts`) plus
`codex-ouronet`'s `masterCustody.ts`, `RotateGuardModal.tsx`, `OuronetAccountsTab.tsx`, and their
tests — the work that implements the owner's 2026-12-18/19 ruling admitting `u:` composite guards,
after `Deploy/PureV74` reached mainnet. This round ran across two sessions: the first found and
fixed 6 issues but was lost before `review.md` was updated (session ended without writing up); the
second (this one) re-derived the state from disk+code per the project's disk-is-truth rule,
re-ran a fresh terminal pass rather than trusting the lost session's unwritten claim of
completion, and found 2 more issues in the process.

**6 issues found and fixed in the (unwritten) first pass of this round, verified present in the
working tree before trusting them further:**

1. **[HIGH, security]** `guardFunctions.ts` interpolated keyset-ref/keyset-name values
   (`describeKeyset`, `mode: "existing"`'s `keysetRef`, 5.4.0's new `buildCompositeGuard`'s
   `member.ref`) into Pact code via raw, unescaped template literals. Proven exploitable: a
   crafted keyset-ref name spliced a second top-level `coin.transfer` form into a real, signed
   `rotateGuard` transaction. Fixed with a local `pactStr()` escaping helper; published as
   `@ouronet/ouronet-core` 5.4.1.
2. **[HIGH, correctness]** `masterCustody.ts`'s `readCustody` compared a resolved
   `ouronet-ns.dh_master-keyset` keyset-ref's keys against the frozen `OURONET_MASTER_ADMIN_KEY`
   constant, contradicting the module's own stated design (a future admin-key rotation on that
   named keyset should propagate automatically). Fixed: a resolved ref equal to
   `OURONET_MASTER_KEYSET_REF` is now read off what it currently grants, not the frozen literal.
3. **[HIGH, correctness]** A composite grant's "preserved" inline-`"keyset"` branch was built
   from a stale snapshot of `account.guard` (hydrated on mount/last tx, not re-read at click
   time), while `RotateGuardModal` independently re-reads the guard fresh — if the two diverged,
   the chain write could silently revert a guard change made since last hydration. Fixed:
   `compositeStaleMismatch` in `RotateGuardModal.tsx` compares the snapshot against the fresh read
   and blocks `canExecute` on mismatch.
4. **[HIGH, tests]** No test drove a real click through `OuronetAccountsTab` into a real
   `planCustodyChange`-derived composite plan and a real mounted `RotateGuardModal` — only
   hand-built literals were tested. Fixed: added to `ui-ouronet-accounts-custody.test.tsx`.
5. **[LOW, tests]** A nesting-refusal test was byte-identical to an earlier one. Strengthened
   with a different fixture shape (`UEV_GuardOfAll`, 3 branches) — though see finding 8 below,
   this round's own re-review found the strengthening's framing overstated what it proves.
6. **[MEDIUM, security — logged to backlog, not fixed]** `RotateGuardModal.tsx`'s
   `getStoaChainAccountGuard` read marks `accountGuardLoaded: true` in `.finally()` regardless of
   success/failure, silently falling back to the raw/unresolved guard on a failed read. Confirmed
   pre-existing (shared verbatim with `RevokeDualLinkModal.tsx`'s `resolveGuard`), not introduced
   or worsened by this topic — logged as backlog item 35 rather than fixed here.

**2 more issues found by this session's fresh terminal pass (2 lenses: correctness+security,
conventions+tests), both confirmed directly against the working tree, not just taken on report:**

7. **[CRITICAL, correctness — found and fixed this session]** None of the above actually reached
   the build. `packages/codex-ouronet/package.json`, `packages/codex/package.json`, and
   `apps/codex-playground/package.json` all still floored `@ouronet/ouronet-core` at `>=5.4.0`/
   `^5.4.0` — satisfied by 5.4.0 itself — and `package-lock.json` plus every installed
   `node_modules/@ouronet/ouronet-core` copy resolved to 5.4.0, the pre-fix, injectable version.
   The entire composite-custody feature was building and testing against the vulnerable
   dependency the whole time finding 1 was believed closed. Fixed: bumped all three package.json
   floors to `>=5.4.1`/`^5.4.1` (now `5.4.2`, see finding 8), ran `npm install`, and directly
   confirmed the installed `dist/interactions/guardFunctions.js` contains `pactStr`.
8. **[MEDIUM, security — found and fixed this session]** Finding 1's `pactStr()` fix covered
   keyset-ref/keyset-name interpolation but missed two sibling sites in the *same file*:
   `patron`/`account` in `getRotateGuardInfo`'s read, and `patronAddress`/`accountAddress` in
   `rotateGuard`'s own signed `DALOS|C_RotateGuard` transaction builder. An Ouronet address is
   chain-adjacent, user-supplied data — `codex-ouronet`'s own `ouronetAddress.ts` validator
   explicitly declines to restrict the address body's character set beyond rejecting whitespace —
   so the same injection class applied. Proven exploitable with the same `coin.transfer`-splicing
   repro. Fixed by applying the existing `pactStr()` helper to both remaining sites; two new
   regression specs (red confirmed against pre-fix source, then green); published as
   `@ouronet/ouronet-core` 5.4.2. `codex-ouronet`/`codex`/`codex-playground` floors bumped to
   `>=5.4.2`/`^5.4.2` accordingly as part of closing this out (see Files touched below).

**1 cosmetic/doc finding, fixed:**

9. **[LOW, tests]** Finding 5's strengthened test claimed to add "independent coverage of the
   refusal, not the same assertion written twice," but `planCustodyChange`'s nested-composite
   refusal only checks `kind === "user"` and never inspects `fun`'s value or branch count — both
   tests exercise the identical code path with different fixture data. Comment corrected to not
   overclaim; test kept as fixture-diversity regression coverage.

**Confirmed holding, no findings (T7's explicit checklist):** nesting a composite inside a
composite still refuses; `c:`/`m:`/`p:` capability guards still refuse; composite grants always
compose against the account's ORIGINAL guard (an already-composite current guard cannot be
re-wrapped — same `kind === "user"` refusal); the master's own leg always resolves through
`ouronet-ns.dh_master-keyset` as a keyset-ref, never a hardcoded raw key, in every composite-grant
path.

**10. [found and fixed verifying the above]** `execute-rotate-ops.test.ts` pinned the installed
`@ouronet/ouronet-core` dist's literal pre-fix source string (`` `(keyset-ref-guard
"${keysetRef}")` ``) to guard against a silent upstream reshuffle. Bumping to the fixed 5.4.1/
5.4.2 dist (finding 7) correctly changed that literal to the escaped `pactStr()` form, so this
pin — by design — started failing the moment the dependency was actually current. This is the
pin doing its job, not a regression: it would have caught finding 7's version-pin gap immediately
had the earlier bump attempt actually landed. Updated the assertion to match the new, safer
shape.

**11. [found and fixed while preparing T8's release commit]** The exact same class as finding 7,
a third time: after fixing finding 8 (`ouronet-core` 5.4.2) and republishing, the three
`package.json` floors were bumped to `>=5.4.1`/`^5.4.1` — one version short of the fix just
published — and never re-bumped to `5.4.2`/re-installed. Caught before anything was committed
by re-checking the installed `dist`/lockfile directly rather than trusting the floor edit alone.
Fixed: floors bumped to `>=5.4.2`/`^5.4.2`, reinstalled, and the installed
`guardFunctions.js` confirmed to contain both `pactStr(patronAddress)`/`pactStr(accountAddress)`
call sites this time. Build + typecheck re-run clean. This is now the second time in this same
round that a version-pin bump needed a second, independent verification pass to actually confirm
— worth treating "the floor says X" and "X is what's installed" as two separate checks going
forward, not one.

**Suite after all Round 3 fixes:** `ouronet-core` 962/962 specs, clean typecheck. `codex-ouronet`
full suite (3236 tests) passes; a full-suite run surfaces exactly one failure at a time under
parallel load, but it is a DIFFERENT file each run (`pact-signatures.test.ts` one run,
`zbom-patron-settled-master.test.tsx` another) and each passes cleanly in isolation — confirmed
load-dependent test-infra flakiness, not a regression from this topic's changes. Root workspace
build + typecheck clean across all 6 workspaces after the dependency bump to `ouronet-core`
5.4.2.

**Round count for T7 specifically: 1 (this write-up), covering 2 sub-passes** (an earlier,
unwritten pass that found 6 issues, and this session's fresh terminal pass that found 2 more —
primarily because the earlier pass's work, while real, was never verified to have actually
reached a built artifact until this session checked).

## Files touched, T4–T7 (in addition to the T1–T3 list above)

Modified, `codex-ouronet` repo: `packages/codex-ouronet/src/guards/masterCustody.ts`,
`packages/codex-ouronet/src/zbom/modals/RotateGuardModal.tsx`,
`packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx`,
`packages/codex-ouronet/tests/rotate-guard-modal-zbom.test.tsx`,
`packages/codex-ouronet/tests/ui-ouronet-accounts-custody.test.tsx`,
`packages/codex-ouronet/tests/guards-master-custody.test.ts`,
`packages/codex-ouronet/tests/zbom-prezbom-launcher-coverage.test.ts`,
`packages/codex-ouronet/tests/execute-rotate-ops.test.ts`,
`packages/codex-ouronet/package.json`, `packages/codex/package.json`,
`apps/codex-playground/package.json`, `package-lock.json`.

New: `packages/codex-ouronet/tests/guards-custody-wiring.test.ts`.

Modified, `ouronet-core` repo (published independently as 5.4.1 then 5.4.2, ahead of and
regardless of this topic's own release decision — security fixes to an already-published
package): `src/interactions/guardFunctions.ts`, `tests/v5-4-0-composite-rotate-guard.test.ts`,
`package.json`, `README.md`, `CHANGELOG.md`.

Not committed in the `codex-ouronet` repo — awaiting the same approval gate as T1–T3. T8 (cut a
release) has not run.
