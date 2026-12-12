# Observational Ouronet accounts — Plan

Design: `docs/work/observational-ouronet-accounts/design.md`.
Hazard IDs (H1–H6) and decision IDs (D1–D7) below refer to that document.

## Wave 1 — foundations (no interdependencies)

- [x] T1: Add the `isObservational` flag to `IOuroAccount`, with legacy
  `isObserved` accepted on read.
  - Add `isObservational?: true` to `IOuroAccount`, documented in the
    "ADDITIVE-OPTIONAL" style of `hasEncryptedArweaveUpload` (`entities.ts:325-343`):
    optional, **absent** on seed-derived accounts, never written as `false`.
  - Export `OBSERVATIONAL_FLAG = "isObservational"` and
    `LEGACY_OBSERVATIONAL_FLAG = "isObserved"` beside `LEGACY_OURO_LEDGER_FIELD`.
  - Export `isObservationalAccount(account): boolean` — true when **either** key is
    `true`, tolerant of `null`/`undefined`/partials.
  - Extend `normalizeLegacyOuroAccount` to rewrite a legacy `isObserved: true` entry to
    `isObservational: true`, following the existing **skip-not-drop** discipline: leave
    `isObserved` exactly as stored (same rule `kadenaLedger` follows), never clear it.
  - done when:
    - `isObservationalAccount({ isObserved: true })` and
      `isObservationalAccount({ isObservational: true })` are both `true`;
      a seed-derived account is `false` and the flag is **absent**, not `false`
      (`expect("isObservational" in acct).toBe(false)`).
    - `normalizeLegacyOuroAccounts` on a legacy row yields `isObservational: true`
      **and** retains `isObserved: true`.
    - `npm run typecheck` passes.
  - files: `packages/codex-ouronet/src/types/entities.ts`,
    `packages/codex-ouronet/tests/observational-account-flag.test.ts`

- [x] T2: A canonical Ouronet account-address validator (the first real one).
  - New `packages/codex-ouronet/src/accounts/ouronetAddress.ts` exporting
    `parseOuronetAccountAddress(input): { ok: true; address: string; isSmart: boolean;
    originCurve: "dalos" | "apollo" } | { ok: false; reason: string }`.
  - Accepts the four prefixes — `Ѻ.` (DALOS standard), `Σ.` (DALOS smart),
    `₱.` (APOLLO standard), `Π.` (APOLLO smart) — trims surrounding whitespace, and
    rejects: empty/whitespace-only, an unknown or missing prefix, a prefix with no body,
    and any input containing internal whitespace. `reason` is a user-facing sentence.
  - **Normalize by Unicode NFC before comparing**, and pin it: these prefixes are
    non-ASCII, and a paste from another app can arrive decomposed, which would make a
    byte-equal address compare unequal and duplicate the row that H1 exists to prevent.
  - Re-export the prefix table so `originCurve.ts`, `useAccountChainData.ts` and
    `rebuildFullKey.ts` stop each carrying their own copy; **do not change their
    behaviour** in this task, only their source of the constant.
  - done when:
    - all four prefixes parse with the correct `isSmart`/`originCurve`;
    - `"Ѻ."`, `""`, `"   "`, `"k:abc"`, `"nonsense"` and `"Ѻ.a b"` are each rejected
      with a non-empty `reason`;
    - an NFD-decomposed valid address parses and yields the NFC form;
    - the three existing prefix-list sites import the shared constant and their own
      tests pass unchanged.
  - files: `packages/codex-ouronet/src/accounts/ouronetAddress.ts`,
    `packages/codex-ouronet/src/ui/internal/originCurve.ts`,
    `packages/codex-ouronet/src/ui/internal/useAccountChainData.ts`,
    `packages/codex-ouronet/src/codex-identity/rebuildFullKey.ts`,
    `packages/codex-ouronet/tests/ouronet-address-validator.test.ts`

- [x] T3: The capability primitive (D3) — `describeAccountControl`.
  - New `packages/codex-ouronet/src/accounts/accountControl.ts`:
    `describeAccountControl(account, { kadenaSeeds, pureKeypairs })` →
    `{ observational, guardKnown, canControl, paymentKnown, canSpend, limitation }`.
  - `codexPubs = buildCodexPubSet(kadenaSeeds, [], pureKeypairs)` — the **three**-argument
    form. Omitting the third silently under-selects and reports a controllable account as
    unreachable; mirror `usePatronAutoSelect.ts:43`'s import and
    `InternalCodexResolver.listCodexPubs`'s argument shape.
  - `canControl = guardKnown && analyzeGuard(guard, codexPubs).satisfied`.
  - `paymentKnown = typeof ledger === "string" && ledger.length > 0`, where `ledger` is
    read through **`resolveOuroAccountLedger`** (never `kadenaLedger` directly —
    `DALOS.UR_AccountKadena` was renamed away and is dead on chain).
  - `canSpend = paymentKnown && codexPubs.has(ledger.startsWith("k:") ? ledger.slice(2) : ledger)`.
  - `limitation` is `null` for a non-observational account, and otherwise one sentence
    naming which of the three states the user is in (watching / controllable-not-spendable
    / fully usable), plus a distinct "still reading this account from chain" sentence when
    `!guardKnown`.
  - done when:
    - guard key held + payment key held → `canControl && canSpend`, "behaves as one of
      your own" wording;
    - guard key held, payment key absent → `canControl && !canSpend` with the
      controllable-not-spendable sentence;
    - neither → both false, watching sentence;
    - `guard: null` → `guardKnown === false`, `canControl === false`, and a *reading*
      sentence rather than the watching one (so a freshly-added row cannot flicker from
      "unreachable" to "usable");
    - a **bare** (non-`k:`) stoic payment address resolves `canSpend` correctly;
    - a legacy account carrying only `kadenaLedger` still resolves `canSpend`
      (proves `resolveOuroAccountLedger` is used);
    - a seed-derived account returns `limitation === null`.
  - files: `packages/codex-ouronet/src/accounts/accountControl.ts`,
    `packages/codex-ouronet/tests/account-control.test.ts`
  - **AS BUILT, two additions beyond the plan line.** (a) `AccountControl` has a
    sixth field, `guardUnresolvedRef: string | null`, and `guardKnown` means
    "on record AND evaluable": `analyzeGuard` reports `satisfied: true` for ANY
    guard with no inline keys (threshold 0 satisfied by 0 keys), including the
    raw `{keysetref:{ns,ksn}}` shape `hydrate` really stores — so without this
    the primitive claimed full control over unsignable accounts. Backlogged for
    every other `analyzeGuard` caller, which still has the hole.
    (b) There are FOUR sentences, not three: `canSpend && !canControl` is
    reachable (payment key held, guard foreign), and T6 will offer that account
    as a patron, so it needs its own wording. T10 renders whichever comes back
    rather than assuming three.

## Wave 2 — package invariants (depends on T1; T6/T7 also on T3)

- [x] T4: `addOuroAccount` — the one-directional address guard (H1) and no
  auto-prime/auto-activate for observational entries (H5).
  - In `store.ts`'s `addOuroAccount`, **before** the existing id-based filter, resolve any
    existing entry with the same NFC-normalized `address`:
    - incoming observational + existing **seed-derived** → `throw` a new typed
      `CodexObservationalClobberError(address)` carrying a sentence ("You already hold
      this account — it was derived from a seed in this codex, so there is nothing to
      observe."). Never a silent no-op.
    - incoming **seed-derived** + existing observational → **replace** the observational
      row (remove it by id, then add), leaving exactly one entry for that address.
    - incoming observational + existing observational → refresh in place by the existing
      row's id (name and chain fields), creating no duplicate.
  - `isFirst` (which drives `isPrime: account.isPrime ?? isFirst` at `:3331`) is computed
    against **seed-derived accounts only**, and the auto-activate at `:3337-3339` is
    skipped for an observational entry. An **explicit** `isPrime: true` on an
    observational entry is still honoured.
  - Add `CodexObservationalClobberError` to `errors/types.ts` beside
    `CodexPrimeProtectedError`, and export it from the package's error surface.
  - done when:
    - adding an observational entry for an address already held seed-derived throws
      `CodexObservationalClobberError`, and the stored account's `secret` is **unchanged**
      (assert the exact ciphertext, not just presence);
    - adding a seed-derived account for an address already held observational leaves
      `ouroAccounts.filter(a => a.address === addr).length === 1`, and that row has the
      real `secret` and no `isObservational`;
    - two observational adds for one address leave one row, with the second's name;
    - on an **empty** codex, an observational add produces `isPrime` absent/falsy and
      leaves `activeOuroAccountId` `null`; a subsequent seed-derived add becomes prime;
    - an observational add with explicit `isPrime: true` is still prime;
    - existing `state-store.test.ts` add/prime cases pass unchanged.
  - files: `packages/codex-ouronet/src/state/store.ts`,
    `packages/codex-ouronet/src/errors/types.ts`,
    `packages/codex-ouronet/tests/observational-upsert-guard.test.ts`

- [x] T5: Prime/anchor fallback excludes observational entries (H2) — **all five sites**.
  - `codex-core/src/codex/masterOuronetAccount.ts`: widen
    `MasterOuronetAccountCandidate` with `isObservational?: boolean`, and change the
    terminal fallback so it is: settled id → explicit `isPrime` (**honoured even on an
    observational entry**) → first **non-observational** account → first account of any
    kind (so an all-observational codex still resolves an anchor rather than `null`).
    codex-core must not import from codex-ouronet — read the flag structurally, and
    accept the legacy `isObserved` key too.
  - Apply the same ordering at the four remaining raw fallbacks:
    `codex-ouronet/src/state/store.ts:1934-1938` (`init()`),
    `codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx:489` (the unsealed branch),
    `codex-ouronet/src/state/store.ts:3408` (`deleteOuroAccount`'s
    `activeOuroAccountId: next[0]`), and
    `codex-arweave/src/panel/CodexIdPage.tsx:800` (`allAccounts[0] ?? null`).
  - Prefer a single shared helper over four copies of the predicate.
  - done when:
    - an observational account sorted **first** is not chosen while any seed-derived
      account exists, for each of the five sites;
    - an explicit `isPrime: true` observational account **is** chosen;
    - an all-observational codex resolves its first account, not `null`;
    - a legacy `isObserved: true` row is excluded identically;
    - a codex of ordinary accounts resolves exactly as before (existing
      `master-ouronet-account` tests pass unedited).
  - **AS BUILT.** The five sites share ONE helper, but it is the existing
    `resolveMasterOuronetAccount` given a third optional argument
    (`{ ignorePrimeFlag: true }`) rather than a new export: codex-core exposes
    only the `"."` subpath with explicit named re-exports, so a new helper would
    have meant editing `codex-core/src/index.ts` (outside scope) for
    `codex-arweave` to reach it. `ignorePrimeFlag` suppresses ONLY precedence
    step 2, which keeps `OuronetAccountsTab`'s unsealed branch and
    `CodexIdPage.currentPrimeAccount` deliberately positional — both carry long
    comments saying a stray `isPrime` stamp must not participate there — so the
    only behaviour change at those two sites is the observational exclusion.
    Also: `store.ts:1934-1938` already delegated to the resolver, so site 2 was
    fixed by the codex-core change alone; the design's description of it as a
    "raw fallback" was wrong.
  - files: `packages/codex-core/src/codex/masterOuronetAccount.ts`,
    `packages/codex-ouronet/src/state/store.ts`,
    `packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx`,
    `packages/codex-arweave/src/panel/CodexIdPage.tsx`,
    `packages/codex-core/tests/master-ouronet-account-observational.test.ts`

- [x] T6: Patron eligibility requires the payment key for observational accounts (H3).
  - All three filters — `usePatronAutoSelect.ts:158-160`, `PatronSpend.tsx:192`,
    `PatronSpend.tsx:527` — exclude an observational account **unless**
    `describeAccountControl(...).canSpend === true`.
  - `usePatronAutoSelect`'s `"prime"` branch (`:130-134`), which returns `primeAccount`
    unconditionally, must not hand back an ineligible observational account; the
    `catch`-path reset to `"prime"` (`:197-199`) inherits the same check.
  - **Seed-derived behaviour is unchanged** — do not add a `canSpend` requirement for
    them in this task (see design D4/H3; the latent bug is backlogged separately).
  - done when:
    - an observational account whose payment key the codex **lacks** appears in none of
      the three lists, and is not returned by the `"prime"` branch even when it is the
      resolved master;
    - an observational account whose payment key the codex **holds** appears in all three
      and is selectable;
    - a seed-derived account whose payment key the codex lacks is **still** eligible
      (proves no behaviour change);
    - existing `usePatronAutoSelect` / `PatronSpend` tests pass unedited.
  - **AS BUILT, plus one pre-existing fix.** The rule lives in one exported
    predicate, `isPatronEligible(account, keys)` in `usePatronAutoSelect.ts`,
    which `PatronSpend` imports (the design calls `:527` a duplicate of the
    hook's rule, so the hook owns it). An ineligible `"prime"` slot resolves to
    `null`, matching what the Resident slot could always return, so consumers
    render `noViablePatron` rather than submitting.
    SEPARATELY FIXED while in the file: `PatronSpend.tsx:559` built its pub set
    as `buildCodexPubSet(kadenaSeeds, stoaChainAccounts)` — TWO arguments,
    omitting pure keypairs — so an account whose guard is satisfiable only by a
    pure keypair was reported unreachable and the pool handed the patron slot to
    a POORER account. Pre-existing, nothing to do with observational accounts,
    and the same under-selection `accountControl.ts` documents. Red-then-green
    under "PatronZonePattern2's guard check — the third argument".
  - files: `packages/codex-ouronet/src/zbom/patron/usePatronAutoSelect.ts`,
    `packages/codex-ouronet/src/zbom/cfm/PatronSpend.tsx`,
    `packages/codex-ouronet/tests/patron-observational-eligibility.test.tsx`

- [x] T7: Ownership proofs refuse, batches skip, and the three seed pickers exclude
  (H4 + H6).
  - Export `canProveOwnership(account)` from `accounts/accountControl.ts` — false for an
    observational entry **and** for any account with an empty `secret`.
  - `apollo-verify/ApolloVerifyView.tsx` (single proof): refuse before decrypting, with a
    sentence saying the account was added by address and carries no secret to prove with.
  - `apollo-verify/autoSignApolloChallenge.ts` (headless/batch): **skip** an unprovable
    account and continue, so one keyless row cannot lose the proofs beside it. It resolves
    its account by `accounts.find(a => a.address === …)` at `:66` — prefer a provable
    match over a keyless one rather than taking the first hit.
  - Add a sixth category to `ui/internal/decryptFailure.ts`'s taxonomy —
    "this account has no secret by design" — so `AccountSeedRevealModal.tsx:112` and
    `ViewSeedModal.tsx:58` stop rendering "wrong password" / "could not decrypt" for an
    account that never had one.
  - Exclude observational entries from the three seed/encryption pickers whose
    `(originMode ?? "seedWords")` default admits them: `CreateStoaChainSeedModal.tsx:121`,
    `ArweaveSeedsArea.tsx:1362`, `ForeignChainsWiring.tsx:238`. Leave the default itself
    alone — it is correct for genuine pre-stamp accounts.
  - done when:
    - a single proof on an observational account is refused with a sentence and
      `smartDecrypt` is **never called** (assert the mock's call count is 0);
    - a batch of [observational, seed-derived] returns the seed-derived proof and does not
      reject;
    - with a duplicate-address pair in the array, the batch resolves the **provable** row;
    - the reveal modals render the by-design message, not "wrong password";
    - none of the three pickers lists an observational account.
  - files: `packages/codex-ouronet/src/accounts/accountControl.ts`,
    `packages/codex-ouronet/src/apollo-verify/ApolloVerifyView.tsx`,
    `packages/codex-ouronet/src/apollo-verify/autoSignApolloChallenge.ts`,
    `packages/codex-ouronet/src/ui/internal/decryptFailure.ts`,
    `packages/codex-ouronet/src/ui/internal/AccountSeedRevealModal.tsx`,
    `packages/codex-ouronet/src/ui/internal/ViewSeedModal.tsx`,
    `packages/codex-ouronet/src/ui/internal/CreateStoaChainSeedModal.tsx`,
    `packages/codex-arweave/src/panel/ArweaveSeedsArea.tsx`,
    `apps/codex-playground/src/ForeignChainsWiring.tsx`,
    `packages/codex-ouronet/tests/observational-ownership-proof.test.tsx`

## Wave 3 — the feature surface (depends on Waves 1–2)

- [x] T8: The add-by-address store action (D6).
  - `store.ts`: `addObservationalOuroAccount({ address, name? })` →
    validates via `parseOuronetAccountAddress` (throwing a typed
    `CodexInvalidAddressError` with the parser's sentence on failure), then persists
    through `addOuroAccount` (so T4's guard and H5's suppression both apply) with:
    `isObservational: true`, `isSmart` and `originCurve` **from the parsed prefix**
    (D6b — never `false`-then-fix), `guard: null`, `stoaChainLedger: null`,
    `isActive` **absent** (never asserted), `secret: ""`, `backup: ""`, `publicKey: ""`,
    `version` matching the current account version, `name` defaulting to a truncated
    address, and no `parentSeedId` / `originMode`.
  - Build it **spread-based**, not field-by-field, so a future optional field is not
    dropped the way `kickstartCodex` and `SpawnAccountModal` would drop one.
  - Expose it on `useOuroAccounts()` as `addObservationalAccount`, beside the existing
    CRUD, and export the action type from the store's action surface.
  - done when:
    - a `Σ.` address persists `isSmart: true`; a `Ѻ.` address `isSmart: false`;
      `₱.`/`Π.` set `originCurve: "apollo"` with the matching `isSmart`;
    - `isActive` is **absent** on the stored row (`expect("isActive" in row).toBe(false)`);
    - an invalid address throws `CodexInvalidAddressError` and writes nothing;
    - the row survives a store save/load cycle through `MemoryCodexAdapter`;
    - adding over a seed-derived address propagates T4's
      `CodexObservationalClobberError`.
  - files: `packages/codex-ouronet/src/state/store.ts`,
    `packages/codex-ouronet/src/errors/types.ts`,
    `packages/codex-ui/src/hooks/useOuroAccounts.ts`,
    `packages/codex-ouronet/tests/add-observational-account.test.ts`

- [x] T9: `useAccountControl` hook + public export surface.
  - `codex-ui/src/hooks/useAccountControl.ts` — wraps T3 over the store
    (`kadenaSeeds` + `pureKeypairs` from `useCodex()`), memoized on the same deps, so no
    consumer rebuilds the pub set or re-learns the three-argument trap.
  - Export from `codex-ui`'s hook barrel and re-export
    `isObservationalAccount` / `OBSERVATIONAL_FLAG` / `describeAccountControl` /
    `canProveOwnership` / `parseOuronetAccountAddress` from the package's public surface
    (`packages/codex/src/...`), so a consumer branches on the package's answer rather
    than hardcoding a string.
  - done when:
    - the hook returns the same object as `describeAccountControl` for the same inputs;
    - every new name is reachable from the published entrypoints, asserted by the
      existing export-surface test idiom;
    - the browser-bundleability gate still passes for all six entries.
  - **AS BUILT — the hook is in `codex-ouronet`, NOT `codex-ui`. The plan line
    above was wrong.** `codex-ouronet/tests/structural-guards.test.ts:303`
    enforces "codex-ui/src has NO reverse VALUE edge into codex-ouronet" with
    no allow-list, and `describeAccountControl` needs
    `@stoachain/stoa-core/guard` as a VALUE — every external import in
    `codex-ui/src` today is `import type`. A second lock would have caught it
    too: codex-ui's surface test byte-locks its hooks barrel to exactly 18
    function exports. So it shipped at
    `packages/codex-ouronet/src/hooks/useAccountControl.ts`, following
    `useNeedsStructuralUpgrade`, which exists for precisely this reason.
    Reachability is unaffected — `codex/src/hooks/index.ts` is
    `export * from "@ancientpantheon/codex-ouronet/hooks"` — and
    `packages/codex/src/**` needed ZERO changes.
  - files: `packages/codex-ouronet/src/hooks/useAccountControl.ts`,
    `packages/codex-ouronet/src/hooks/index.ts`,
    `packages/codex-ouronet/src/types/index.ts`,
    `packages/codex-ouronet/src/state/index.ts`,
    `packages/codex-ouronet/tests/hooks-use-account-control.test.tsx`,
    `packages/codex-ouronet/tests/guard-hook-surface.test.ts` (surface lock widened)

- [x] T10: UI — add-by-address form, the kind badge, and the selector pool (D7).
  - **Add form**: an "Observe an account (by address)" action in the Ouronet accounts
    panel, alongside the existing create path. Paste → live validation via T2 → confirm.
    On submit, call `addObservationalAccount`, surface
    `CodexObservationalClobberError`'s sentence inline, and do **not** block on a chain
    read (hydration arrives on the ordinary sync).
  - **Badge**: a new pill in `AccountRow`'s badge strip
    (`OuronetAccountsTab.tsx:824-903`), inserted **after** the identity signals
    (title / Prime / `LockedMedallion`) and **before** `StoicTagPillar`, feeding **both**
    the `compact` `IconBadge` branch and the desktop `pillStyle` branch. Text:
    "Observational · added by address" — never the bare word, which `:931/:938` already
    uses for APOLLO (D6c).
  - **Pool**: group observational accounts under their own label in the account list
    (beside the existing standard/smart/APOLLO grouping) and in
    `codex-ui/src/components/ActiveWalletPicker.tsx:100` via `<optgroup>`, keeping them
    **selectable** from both.
  - Render T3's `limitation` sentence on the selected account's row so a user who can
    stake but not spend is told which state they are in.
  - done when:
    - an observational row shows the badge in both compact and desktop branches, and a
      seed-derived row shows none;
    - the badge strip's documented order is preserved and no existing badge moves;
    - the account appears in its own labelled group in both the list and the header
      picker, and selecting it sets `activeOuroAccountId`;
    - submitting an address already held seed-derived shows the clobber sentence and adds
      nothing;
    - an APOLLO **seed-derived** account still renders its existing
      "APOLLO · observational" status text and does **not** get the new badge.
  - **AS BUILT — the labelled GROUP is desktop-only; mobile relies on the
    per-row badge.** The observational split is applied to `pageAccounts` (the
    desktop page slice), not to `restList`, because `restList` also feeds
    mobile's continuous chunking and filtering it would have changed the
    MEASURED chunk sizes the mobile suite pins — and dropped observational rows
    off the mobile deck entirely. So on mobile the rows are interleaved with
    derived ones, distinguishable by the compact `IconBadge` (whose
    `aria-label` is the full sentence) but with no group separator. Logged for
    follow-up rather than fixed mid-review, since the safe version means
    re-ordering `restList` before chunking without changing chunk membership.
  - files: `packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx`,
    `packages/codex-ouronet/src/ui/internal/AddObservationalAccountModal.tsx`,
    `packages/codex-ui/src/components/ActiveWalletPicker.tsx`,
    `packages/codex-ouronet/tests/ui-observational-account-row.test.tsx`,
    `packages/codex-ouronet/tests/ui-add-observational-account.test.tsx`

## Wave 4 — persistence and parity proof (depends on Wave 3)

- [x] T11: Prove the round trip and the lock parity end to end.
  - A test that takes a codex containing one observational and one seed-derived account
    through **export → import** (`codex-core` codec), **`restoreSnapshot`**, and the
    **permaweb backup envelope**, asserting `isObservational` survives all three with
    **no codec version change** (assert the version string is unchanged — D1's claim).
  - A legacy-`isObserved` fixture round-trips and arrives normalized.
  - Add the new-kind case to `tests/state-locked-entities-parity.test.ts`: an
    observational account is freely deletable (no lock reason), **and** an observational
    account that is the settled master is refused — the state H5 now prevents from
    arising accidentally, but which an explicit `isPrime` can still create deliberately.
  - Assert `verifyCodexPassword` on an all-observational codex returns
    `"indeterminate"` and **not** `"wrong"` (the documented must-never).
  - done when all of the above pass, and the full `codex-ouronet`, `codex-core`,
    `codex-ui` and `codex-arweave` suites are green apart from the known
    `pact-signatures` drift guard.
  - files: `packages/codex-core/tests/observational-account-roundtrip.test.ts`,
    `packages/codex-ouronet/tests/state-locked-entities-parity.test.ts`

## Out of scope, logged

- Gating **seed-derived** patron eligibility on `canSpend` (design H3) — a behaviour
  change to every existing codex; it is the same defect that produced the 1.9.1
  `Keyset failure (keys-all)`, and deserves its own decision.
- `stoaChainAddressValidator`'s `"ouronet"` case accepts `Ѻ.` only, so the **address
  book** rejects smart (`Σ.`) accounts. Pre-existing.
- `CodexInfoPanel.tsx:46` / `CodexInfoCard.tsx:209` fold observational entries into the
  codex's headline account count.
- `useAccountChainData` reports a nonexistent address and an unreachable node
  identically (`:90-92`).
