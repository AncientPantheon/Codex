# Observational Ouronet accounts — Review

Three read-only lenses over the complete working tree (correctness against H1–H6,
acceptance-criteria compliance with a vacuous-coverage check, and integration/export
reachability), then fixes. Every finding below was verified against the code before
being acted on; two were verified by me directly because they drove the largest changes.

## The headline: a green suite proved almost nothing about three of these

Nine of the eleven build tasks shipped with tests that passed for the right reasons. The
three worst defects all had **green tests pointed at the wrong seam**:

| defect | what the test proved | what it needed to prove |
|---|---|---|
| patron eligibility | `usePatronAutoSelect` filters correctly | the nine modals — which do not use that hook — filter |
| header-selector grouping | `ActiveWalletPicker` groups correctly | a consumer can import `ActiveWalletPicker` |
| chain hydration | the tab's overlay fills in the guard | the STORE row does, since that is what every other surface reads |

None was a vacuous test. Each was a correct test of a layer that was not the layer that
mattered. More tests of the same kind would not have found them.

## Fixed — HIGH

### Acceptance criterion 7 was unmet on the production patron path
`isPatronEligible` landed in `usePatronAutoSelect` and `PatronSpend`'s pools. But
`useMasterPatronAccount.ts:40` states it outright: *"The nine modals do NOT share
`usePatronAutoSelect` (it has no production consumer in this package)"* — and those nine
modals are the production patron path. Neither their **prime** nor their **resident**
slot checked anything.

The resident slot was reachable with no deliberate act: an observational account is
selectable, `residentAccount` is the active account, and
`usePatronSelectionDefaults.ts:36-37` makes `"resident"` the **mount-time** default under
that setting. Outcome: the fee is collected inside the module from a watched account's
`k:` konto, whose `keys-all` guard is enforced bare → `Keyset failure ( keys-all )` on
mainnet after the user committed. The 1.9.1 failure through a fourth door.

Fixed with `useEligiblePatronAccount`, applied to **both** branches in all nine modals,
plus `usePatronAutoSelect`'s resident branch and `PatronZonePattern2`'s two named slots
(ineligible slots now read `PATRON: —` and their toggles are disabled with a reason).
`useMasterPatronAccount` was deliberately **not** changed: its result names the master in
all nine modals, `DualApiPanel` and `OuronetAccountsTab`, so returning `null` would
un-name the master rather than un-elect it as payer.

### An observational account could never become controllable or spendable anywhere but one tab
`hydrate()` is a display overlay consumed into a local memo; nothing wrote it back
(`grep updateOuroAccount OuronetAccountsTab.tsx` → nothing). A seed-derived account
carries its own guard from derivation; an observational one has no other source, so the
stored row kept `guard: null` forever — and the stored row is what `useAccountControl`
(the hook design D3 tells consumers to branch on) and patron eligibility read. Criterion
10 and the "unless" branch of criterion 7 were **unreachable from the package's own
data**. The owner's rule held in one tab and was false everywhere else.

Fixed with `observationalChainWriteback`, scoped to observational rows, comparing
**structurally** (identity comparison would never settle, because `hydrate` passes the raw
chain object through) and writing only on a value-level difference. A test asserts
`guardKnown`/`paymentKnown` flip true **while `canControl` stays false** — it persists
facts without inventing capability. A seed-derived row's codex-local guard is untouched
even when the chain disagrees.

### D7's grouping shipped in a component no published entrypoint exposed
`ActiveWalletPicker` lives in `codex-ui`, which is `private: true` and bundled into
`packages/codex`'s dist. It was exported from none of the six published subpaths, and its
only render site in the repo was a test. Criterion 12's picker half was green in vitest
and invisible to the consumer.

Fixed by re-exporting it through the existing `./ui` barrel (a new `./components` subpath
would have published ~10 new public names, a tsup entry, a `.d.ts` bundle and a new
browser-safety target to reach one component). **The guard matters more than the fix:**
`packages/codex/tests/published-ui-component-reach.test.ts` parses the BUILT
`dist/ui/index.*` and asserts every value name the barrel declares arrives in the
published entry. It failed with exactly `["ActiveWalletPicker"]`, agreeing with the other
40 names.

### An APOLLO observational account was addable but could never work
The validator accepts `₱.`/`Π.` and the form advertised it — but `useAccountChainData`
excludes APOLLO from the chain read by design ("one unrecognised address fails the whole
batch"), and `canSelect = !isApollo` meant it could never be selected. The row would have
said "still reading from chain" permanently.

Decision: **refuse APOLLO in the add-by-address flow.** Implemented as one
`parseObservableOuronetAccountAddress` that both the store and the modal's live
validation call, so the form cannot accept what the store refuses, nor word the refusal
differently — which is how the modal came to advertise APOLLO in the first place.
`parseOuronetAccountAddress` stays general (pinned), since `detectOriginCurve` and the
chain-read gate share it.

## Fixed — MEDIUM

- **Re-pasting an address to relabel it wiped its hydrated guard**, in the branch whose
  comment claimed the spread order protected exactly that. Now coalesced per field.
- **The seed-derived-over-observational REPLACE path orphaned `activeOuroAccountId`** and
  could drop an explicit `isPrime`, leaving the codex with no prime row at all. Identity
  is now carried forward and the master pointer re-pointed — written directly rather than
  through `setCodexMasterSeed`, whose `recordFormerMasterIds` would have painted a FORMER
  designation for a master that did not change, only its row id.
- **`LegacyPrimeMigrationWizard` decrypted observational accounts' empty secrets** and
  told the user *"This account's stored secret is corrupted/malformed — no password will
  fix this"* about a healthy codex — one wasted 600k-iteration PBKDF2 per row, and a
  dead-end password re-prompt if selected. Excluded at the single choke point feeding both
  the probe and the finalize. Red output: `expected [ '', '', 'ciphertext-for-derived' ]`.
- **Ten `buildCodexPubSet` calls omitted the third argument** (`SigningZone`,
  `AuthPathZone`, six modals, `PendingKeyChangesSection`), so a guard satisfiable only by
  a pure keypair read as unreachable. With the feature shipping, the row badge would say
  "this codex holds its guard keys" while the modal opened from that row asked the user to
  paste a private key the codex already holds. All eleven call sites are now
  three-argument. A separate instance of this same bug was found and fixed during T6, in
  `PatronSpend`'s auto-select pool, where it handed the patron slot to a **poorer** account.

## Fixed — stale comments, treated as defects

This repo has been bitten three times by comments that outlived their truth — the
`watchList` round-trip claim that steered another team's architecture for this very
feature, and the "nine `accounts[0]` copies" note describing a refactor that had already
happened. So:

- `canProveOwnership`'s comment claimed capability-gating **in the paragraph explaining
  its provenance gate**. Now labelled as the one deliberate exception, with the reason and
  a "do not simplify this" warning.
- `ouronetAddress.ts` claimed six sites import its prefix table; three do. The other three
  carry `Ѻ.`-only checks — which is why the **address book rejects every smart account**
  the rest of the package accepts.
- The legacy normalizer's `description` string said ledger-rename only, though it is now
  the only thing stopping a consumer-written `isObserved` row from loading as one of the
  user's own accounts.
- **Acceptance criterion 11 contradicted D6b in the same document**, saying `isSmart` is
  never asserted at creation. As written it made the correct implementation look like a
  defect and invited back the `isSmart: false` lie D6b exists to prevent.
- Two patron-hook headers still described master precedence as ending at position 0.
- A tab comment pointed at `codex-ui` for a hook that cannot live there.

## Accepted and logged, not fixed

- **The group label is desktop-only.** The split is applied to the desktop page slice;
  filtering `restList` would change the MEASURED mobile chunk sizes the suite pins and
  drop observational rows off the mobile deck. D7 is therefore half-delivered on mobile
  (the per-row badge carries the full sentence as its `aria-label`). Backlogged with the
  safe approach written out.
- Seed-derived patron eligibility is still guard-gated, not payment-gated — the same
  defect class as the HIGH above, but changing it alters behaviour for every existing
  codex, so it keeps its own decision.
- Two patron **prefill** sites (`DualApiPanel:236`, `OuronetAccountsTab:760`) still read
  the unfiltered master into an editable ZBOM argument.
- `analyzeGuard(...).satisfied` is `true` for any guard with no inline keys. Guarded
  locally in `accountControl.ts`; every other caller still has it.
- The `/components` barrel is published nowhere, so the four rotation modals and
  `AddPureKeypairForm` remain unreachable to a consumer.

## Final state

`codex-ouronet` **3035 / 3036** — the one failure is the pre-existing `pact-signatures`
drift guard (upstream `.pact` changes, display-only, skips on CI). `codex-arweave` 1315,
`codex-core` 505, `codex-ui` 335, `codex` 17. Root typecheck clean across all six
workspaces; browser-bundleability gate green on all six entries against a **cold** build.
