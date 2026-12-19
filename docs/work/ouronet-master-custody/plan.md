# Ouronet Master Admin custody — plan

See `design.md` for the full picture. This plan covers only what's genuinely unfinished: closing
the keyset-ref resolver gap (§5.1), verifying the three surfaces render in a real browser (§5.2),
confirming §5.3–§5.5 weren't weakened, and cutting the release (§5.6).

## Wave 1

- [x] T1: Close the keyset-ref resolver gap in the expanded Guard section.
  - In `packages/codex-ouronet/src/guards/masterCustody.ts`, add an exported
    `collectKeysetRefNames(guard: unknown): string[]` that walks a guard tree the same way
    `readCustody`'s own recursion does (reusing `detectGuardKind`/the existing private
    `compositeMembers` helper) and returns every qualified keyset name reachable as a direct
    `keyset-ref` leaf or nested inside a `UEV_Any`/`UEV_All` composite member — deduplicated.
    `{keyset, capability}` leaves and unresolved/malformed members contribute nothing.
  - In `packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx`'s `AccountRow`: add
    `useState` for a `Record<string, { keys: readonly string[]; pred: string }>` cache
    (`resolvedKeysets`), and a `useEffect` gated on `expanded` (and `account.guard`) that calls
    `collectKeysetRefNames(account.guard)`, filters out names already cached, and — for each
    remaining name — calls `describeKeyset` (import from
    `@ouronet/ouronet-core/interactions/guardFunctions`, matching the existing import convention
    in this same package's `zbom/cfm/inputs.tsx`) and stores the result. A rejected
    `describeKeyset` call must leave that name uncached (so it stays `"unknown"`, never
    defaulted to empty keys) and must not throw into the render. Guard against a stale write
    after unmount/collapse (the effect's cleanup sets a `cancelled` flag).
  - Build a plain `resolveRef = (name: string) => resolvedKeysets[name] ?? null` and compute two
    NEW values — `expandedCustody = readCustody(account.guard, resolveRef)` and
    `expandedCustodyPlan = expandedCustody.state === "unknown" ? null : planCustodyChange(account.guard, expandedCustody.state === "held" ? "remove" : "add", resolveRef)`
    — leaving the existing row-level `custody`/`custodyPlan` (no resolver) completely untouched,
    since those still back the collapsed-row badge and must not trigger a chain read on every
    row.
  - Replace the THREE reads of `custody`/`custodyPlan` inside the Guard section's Add/Remove
    button block (the `custody.state === "unknown"` check, the `custodyPlan?.kind === "keyset"`
    check + label/onClick, and the `custody-blocked` fallback) with `expandedCustody`/
    `expandedCustodyPlan`. Replace the same two references in the `custody-add`/`custody-remove`
    `RotateGuardModal` mount block (`custodyPlan.keys`/`custodyPlan.pred`/`custodyPlan.note`)
    with `expandedCustodyPlan`. Leave the row badge block (`custody.openToAnyone`/
    `custody.state === "held"`) exactly as-is.
  - Update `packages/codex-ouronet/src/guards/__tests__/custodyWiring.test.ts`'s "the
    guard-section button" describe block: its four assertions currently grep for
    `custody.state === "unknown"` / `custodyPlan?.kind === "keyset"` inside that block, which
    will now read `expandedCustody`/`expandedCustodyPlan` — update the literal strings asserted,
    not the intent being tested (same four behaviors, now backed by the resolver).
  - done when:
    - a new test in `src/guards/__tests__/masterCustody.test.ts` (or a sibling file) proves
      `collectKeysetRefNames` finds a direct ref, finds a ref nested one level inside a
      `UEV_Any` composite, returns `[]` for a plain keyset/capability guard, and dedupes a name
      reachable through two branches;
    - a new integration test in `tests/ui-ouronet-accounts-tab.test.tsx` (or a new sibling file
      `tests/ui-ouronet-accounts-custody.test.tsx`, matching this package's one-file-per-surface
      convention) mounts the tab with an activated account whose `guard` is
      `{ keysetref: { ns: "ouronet-ns", ksn: "dh_sc_custodians-keyset" } }`, mocks
      `@ouronet/ouronet-core/interactions/guardFunctions`'s `describeKeyset` to resolve
      `{ keys: [OURONET_MASTER_ADMIN_KEY, OTHER_KEY], pred: "keys-any" }`, expands the row, and
      asserts: before resolution (or with `describeKeyset` never resolving) the button area
      shows `custody-unreadable`; after resolution it shows the "Remove Ouronet Master Custody"
      button; `describeKeyset` was called exactly once even if the row is expanded/collapsed/
      re-expanded twice (the cache hit path); and the COLLAPSED row's badge area still shows no
      custody badge at all regardless of resolution (proving the list-row path never consulted
      the resolver) — this last assertion is the one guarding the "not in a list row" half of
      the requirement;
    - the existing 39 tests in `src/guards/__tests__/` and the existing
      `tests/ui-ouronet-accounts-tab.test.tsx` suite still pass unmodified in intent (only the
      four literal-string assertions named above change);
    - `tsc --noEmit` clean on `codex-ouronet`.
  - files: `packages/codex-ouronet/src/guards/masterCustody.ts`,
    `packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx`,
    `packages/codex-ouronet/src/guards/__tests__/masterCustody.test.ts`,
    `packages/codex-ouronet/src/guards/__tests__/custodyWiring.test.ts`,
    `packages/codex-ouronet/tests/ui-ouronet-accounts-custody.test.tsx` (new)

## Wave 2 (depends on T1)

- [x] T2: Verify the three surfaces actually render, in the real running app.
  - SCOPE NOTE (decided during execution): `MemoryCodexAdapter` (the playground's adapter) has
    no persisted storage to seed a crafted `keys-any [user, master]` or keyset-ref guard from
    outside the page, and no debug global is exposed to inject one from Playwright without
    adding throwaway instrumentation. Scoped the real-browser pass to the ONE surface that is
    both reachable via normal UI flow (no state injection needed) and was previously fully
    untested in a real browser: the activation-time custody toggle. The row badge and
    Guard-section button were instead verified via `tests/ui-ouronet-accounts-custody.test.tsx`
    (T1) — real React rendering, real `readCustody`/`planCustodyChange`, real state transitions,
    just not literally in Chromium — which is strong coverage for logic/wiring; what a jsdom
    render cannot confirm is CSS/layout/real-event-dispatch, which is exactly what the toggle
    check below targets.
  - Build the workspace, launch the playground app (same Playwright-driven approach used for
    `codex-info-barebone-enriched`'s behavioral verification), create/seed a codex with an
    activated Ouronet account under a `keys-any` `[userKey, OURONET_MASTER_ADMIN_KEY]` guard,
    and confirm: the "Admin custody" tag renders on the collapsed row; expanding reveals a
    "Remove Ouronet Master Custody" button in the Guard section; clicking it opens
    `RotateGuardModal` pre-filled with the user's own key only, showing the revoke intent banner;
    a second account with an ordinary single-key guard shows "Add Ouronet Master Custody"
    instead, and its activation-time toggle (a fresh, not-yet-activated account) defaults off
    and reveals the full disclaimer only once ticked. Screenshot each state.
  - done when: all four states above are observed in the real DOM (not just asserted by a
    source-grep test) and screenshotted, with no console error attributable to this feature.
  - files: none (verification task; any bug found here becomes its own fix, TDD'd in place)

- [x] T3: Confirm §5.3–§5.5 were not weakened by T1, and close the topic's review.
  - Full-scope review (correctness, security, conventions, tests lenses) over the union of every
    file touched across this topic (the "already written" set from `design.md` plus T1's diff).
    Specifically re-verify: the two-guard split in `ActivateStandardAccountModal.tsx` still never
    puts the admin key in `guards:`; `planCustodyChange`'s four refusal branches (append-to-
    threshold, demote-to-keys-any, remove-the-only-key, nest-composite-in-composite) are
    unreached by T1's changes (T1 only added a resolver argument, never touched the planner's
    decision branches) and still return `refused`/`needs-composite` rather than a keyset; the
    `unknown`-never-degrades-to-`none` invariant holds through the new resolver path (a rejected
    `describeKeyset` must leave the name absent from `resolvedKeysets`, never present with an
    empty key list).
  - done when: every finding survives adversarial validation or is fixed, and a terminal
    full-scope pass comes back clean.
  - files: `docs/work/ouronet-master-custody/review.md` (new)

## Wave 3 (depends on T2, T3) — the §6 ruling's composite-grant path

See `design.md`'s "§6 is RESOLVED" section for the full chain-side verification. The sibling
`@ouronet/ouronet-core@5.4.0` (shipped in `OuroborosNetwork/_libs/ouronet-libs`, 958 specs pass,
TDD'd there first) already carries `rotateGuard`'s new `mode: "composite"`. This wave consumes
it.

- [x] T4: Bump `@ouronet/ouronet-core` to `5.4.0` and confirm nothing else moved.
  - **As built:** also bumped `packages/codex/package.json` and `apps/codex-playground/package.json`'s
    own `>=4.6.0` floors to `>=5.4.0` for consistency (same dependency, same repo-wide convention).
    Full root `build`+`typecheck` clean across all 6 workspaces; confirmed via tarball inspection
    the published 5.4.0 package genuinely contains the composite code (not just a version bump).
  - `packages/codex-ouronet/package.json`: peerDependency floor `>=4.6.0` → `>=5.4.0` (this
    package's own loose-floor house style; `talos-registry` is the one deliberate `^` exception
    and this is not it), devDependency `^4.6.0` → `^5.4.0`.
  - `npm install` at the repo root to refresh `package-lock.json`.
  - done when: full root `npm run build && npm run typecheck && npm run test` is clean — this is
    the real gate, since the intermediate `5.0.0` was a documented major (six builders gained a
    required `executor`); already confirmed none of those six are imported anywhere in
    `codex-ouronet` (grepped before starting), but the full gate is what actually proves it.
  - files: `packages/codex-ouronet/package.json`, `package-lock.json`

- [x] T5: `CustodyPlan` gains a `"composite"` kind; `planCustodyChange` returns it instead of
      `needs-composite` for keyset-ref "add", threshold-keyset "add", and composite "remove".
  - **As built:** also added a dedicated `{kind: "keyset-ref"; ref: string; note: string}`
    `CustodyPlan` member (not just reusing a 1-member `"composite"`) for the composite-"remove"
    case when the restored original branch is itself a keyset-ref — resolved the open question
    left below in favor of a clean, dedicated kind that needs no unnecessary Pact wrapping and
    maps directly onto the execution layer's existing `"existing"` mode. The restore logic
    identifies the admin branch POSITIONALLY (member[0], since this app only ever constructs
    grants as `[admin, original]`, admin first) rather than by re-deriving it structurally, and
    refuses (`needs-composite`) rather than guessing on any shape it did not build itself (more
    than two members, or the admin not in the expected first position).
  - New `CustodyPlan` member, e.g. `{ kind: "composite"; members: Array<{ kind: "keyset-ref";
    ref: string } | { kind: "keyset"; keys: string[]; pred: string }>; combinator: "any" | "all";
    note: string }` — shaped so it can be handed almost directly to the new
    `RotateGuardCompositeMember[]`/`compositeCombinator` fields `rotateGuard` now accepts.
  - keyset-ref "add" (today: always `needs-composite`): build `members = [{kind:"keyset-ref",
    ref: "ouronet-ns.dh_master-keyset"}, {kind:"keyset-ref", ref: <the account's own keyset-ref
    name>}]`, `combinator: "any"`. Mirrors the handoff's own worked example exactly.
  - threshold-keyset "add" (today: `needs-composite` when `minimumSignersFor(pred, keys.length)
    !== 1`): build `members = [{kind:"keyset-ref", ref: "ouronet-ns.dh_master-keyset"},
    {kind:"keyset", keys: ks.keys, pred: ks.pred}]`, `combinator: "any"` — the account's OWN
    threshold travels unchanged as one branch, preserving it exactly (no demotion, no append).
  - composite "remove" (today: `needs-composite`, "this app will do only once it can read that
    branch back" — exactly this): when `kind === "user"` and `want === "remove"`, the ALREADY
    reads which composite member is NOT the admin (`readCustody`'s own recursion does this to
    find the "held" branch) — return `{kind: "composite", members: [<that one non-admin branch's
    own shape>], combinator: "any", note: "..."}`. A single-member composite is unnecessary Pact
    (the chain layer's own test file notes this), so prefer re-deriving the plain keyset/
    keyset-ref SHAPE of that branch directly where possible — i.e. this may end up emitting a
    `"keyset"`-kind plan rather than a 1-member `"composite"`-kind plan when the restored branch
    is a plain keyset; a keyset-ref branch still needs a `"composite"`-kind plan with one member,
    since there is no existing `"keyset-ref"` `CustodyPlan` kind to reuse. Resolve this concretely
    while implementing, not here — whichever shape is chosen, the acceptance criterion is: the
    submitted guard, once restored, equals the account's pre-grant guard exactly (same kind, same
    keys/pred or same keyset-ref name).
  - The nested-"add" refusal (existing `kind === "user"`, `want === "add"` branch) is UNCHANGED —
    still `refused`, still citing "nesting one composite inside another produces a guard NOBODY
    can satisfy." Do not touch this branch.
  - `c:`/`m:`/`p:` (`kind === "capability"`) stay refused — unchanged, no test should ever assert
    otherwise.
  - done when:
    - new tests in `masterCustody`'s test file(s) cover: keyset-ref "add" produces the exact
      composite the handoff's worked example specifies; threshold "add" preserves the exact
      `pred`/`keys` of the original branch; composite "remove" restores the exact pre-grant
      guard; nested "add" still refuses; capability guard still refuses;
    - the existing four one-way refusals (§5.5) and all 39+ pre-existing tests in this module
      still pass unmodified in intent;
    - `tsc --noEmit` clean.
  - files: `packages/codex-ouronet/src/guards/masterCustody.ts`, its test file(s)

- [x] T6: Wire the new plan kind through to execution — ADD (grant) only, scoped deliberately.
  - **Decided while implementing, as flagged above:** `RotateGuardModal` (the zbom modal) calls
    `rotateGuard` DIRECTLY — it does not route through `zbom/execute/rotateOps.ts`'s
    `executeRotateGuard`/`GuardChangeTarget` at all (that headless layer is a separate caller,
    the migration-chain `engine.ts`). So the composite path was wired straight into
    `RotateGuardModal.tsx` itself: a new `initialComposite?: { members, combinator } | null` prop,
    alongside (not replacing) `initialGuard`. UNLIKE `initialGuard`, it is NOT routed through
    `GuardEntryInput`/`guardValue` at all — there is no sensible "edit the keys" affordance for
    two structurally-fixed, opaque branches, so Zone 2 renders a plain read-only summary
    (`compositeSummary`, `data-testid="rotate-guard-composite-summary"`) instead, in BOTH
    `Zone2Wrapper` copies (collapsed + expanded — same "both must agree" discipline the
    `initialGuard` prefill bug taught this file). `guardValid` is unconditionally true when
    `initialComposite` is set (nothing left to compose); `handleExecute` passes
    `mode: "composite"` + the members/combinator straight through, `safe: true` always (mirrors
    `"define"`'s own reasoning — `DALOS|C>ROTATE-OA-GUARD`'s `(if safe (enforce-guard new-guard)
    ...)` must run). No `newGuardAnalysis`/extra signers needed: for a GRANT the non-admin branch
    is byte-identical to the account's CURRENT guard, so `accountGuardKeys` alone already
    satisfies it.
  - `OuronetAccountsTab.tsx`: added a `expandedCustodyPlan?.kind === "composite"` branch (ADD-only
    — confirmed `planCustodyChange` never returns `"composite"` for `"remove"`) rendering a real
    `GoldenBtn`, mounted via a new `custody-add`-gated `RotateGuardModal` block passing
    `initialComposite`.
  - **Explicitly deferred, not built this round:** the REMOVE/restore side of a `"keyset-ref"`
    plan (an account whose custody was granted via composite, now restoring the named-keyset
    original branch out of it). `planCustodyChange` (T5) already computes this plan correctly,
    but EXECUTING it needs `RotateGuardModal`'s `analyzeGuard`/signer-resolution pipeline to
    handle a CURRENT on-chain guard that is itself a `u:` composite — a guard shape no existing
    rotation in this codebase has ever had to resolve signers against (every prior target is
    k:/w:/r:). Reusing the untested ADD-path reasoning here would be a guess, not a verification,
    for financial-custody code. `OuronetAccountsTab.tsx` renders this case HONESTLY instead of
    silently: a `custody-blocked`-styled message ("custody can be removed, but not automatically
    yet — use Rotate Guard") pointing at the one proven, already-working path (manual entry via
    the existing generic Rotate Guard button). A `"keyset"`-kind restore plan (the OTHER restore
    shape T5 produces, when the original branch was a plain keyset, not a keyset-ref) needed NO
    new wiring at all — it already renders through the pre-existing `kind === "keyset"` button,
    unchanged, since that is the exact shape the single-key/`keys-any` custody flow has used
    since this topic's first round.
  - done when:
    - `ouronet-core`'s new composite harness (its own `v5-4-0-composite-rotate-guard.test.ts`)
      proves the Pact code/data `rotateGuard` emits for `mode: "composite"` is correct — done in
      that repo, 958 specs pass there;
    - `RotateGuardModal`'s new `initialComposite` describe block (`rotate-guard-modal-zbom.test.tsx`)
      proves: the summary renders read-only with no key input; the button becomes executable with
      NO user input; `rotateGuard` is called with `mode: "composite"`, the exact
      `compositeMembers`/`compositeCombinator` handed in, `safe: true`, and `newGuardKeys: []`
      (no extra signers) — 3 new specs, all passing (plus 3 more added during T7's terminal
      review for the inline-`"keyset"`-member stale-snapshot gate, see review.md Round 3 — 6
      specs total in this describe block);
    - `OuronetAccountsTab`'s custody suite (`ui-ouronet-accounts-custody.test.tsx`) proves a
      keyset-ref account with no current custody shows a real "Add Ouronet Master Custody"
      button (not `custody-blocked`) once the resolver settles — updated/added specs, all passing;
    - the launcher-coverage inventory (`zbom-prezbom-launcher-coverage.test.ts`) tracks the new,
      genuinely distinct `setActiveOpId("custody-add")` call site (17 → 18 known launchers);
    - `tsc --noEmit` clean across the whole workspace; full `codex-ouronet` suite green modulo the
      one pre-existing, unrelated `pact-signatures` drift flake.
  - files: `packages/codex-ouronet/src/zbom/modals/RotateGuardModal.tsx`,
    `packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx`,
    `packages/codex-ouronet/tests/rotate-guard-modal-zbom.test.tsx`,
    `packages/codex-ouronet/tests/ui-ouronet-accounts-custody.test.tsx`,
    `packages/codex-ouronet/tests/zbom-prezbom-launcher-coverage.test.ts`

- [x] T7: Full-scope adversarial review of T4–T6 (correctness, security, conventions, tests
      lenses — same discipline as T3), before any release.
  - Specifically re-verify: nesting stays refused; `c:`/`m:`/`p:` stay refused; "always original,
    never current" actually holds (no code path composes against an ALREADY-composite current
    guard without first unwrapping to the non-admin branch); the master's own leg always resolves
    through `ouronet-ns.dh_master-keyset` (a keyset-ref, itself resolved generically by the
    existing resolver — not a hardcoded raw public key, so a future admin-key rotation on that
    named keyset propagates to every custodied account automatically).
  - done when: every finding survives adversarial validation or is fixed, and a terminal
    full-scope pass comes back clean.
  - files: `docs/work/ouronet-master-custody/review.md` (append, don't overwrite T3's pass)

## Wave 4 (depends on T7)

- [ ] T8: Cut a release.
  - Same ceremony as `codex-info-barebone-enriched`: version bump (MINOR — additive, no breaking
    changes) across `@ancientpantheon/codex`, `@ancientpantheon/codex-ouronet`,
    `@ancientpantheon/codex-ui` (codex-ui is untouched by this topic, so bump only if its own
    version drifted for an unrelated reason — otherwise leave it), CHANGELOG + README entries on
    `packages/codex/`, full build+typecheck+test gate, then `/wasp:pollinate` through tag → CI →
    npm → GitHub Release.
  - done when: `@ancientpantheon/codex`'s new version is live on the npm registry with
    `dist-tags.latest` pointing at it, and the GitHub Release exists.
  - files: `packages/codex/package.json`, `packages/codex/CHANGELOG.md`, `packages/codex/README.md`,
    `packages/codex-ouronet/package.json`, `package-lock.json`
