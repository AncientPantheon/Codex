# Ouronet Master Admin custody — design

Source: `docs/HANDOFF-ouronet-master-custody.md` (owner, 2026-12-18). This file restates that
handoff in nectar's shape format and records what was verified true on disk before planning.
Read the handoff first — it has the on-chain measurements this design relies on; nothing below
repeats those probes.

## What this is

The Kadena→StoaChain migration recreated every Ouronet account under a keyset of `[user key,
Ouronet Master Admin key]` with `keys-any`, because the original guard could not be re-enforced
without holding every user's private key. That left every migrated account controllable by the
admin. The feature turns that pre-existing fact into something transparent and revocable: a user
can see it, and grant or revoke it themselves.

The admin's key is public (`1a4e15d3c51e0b73e92644600487ba8eaae312e1a178b91801d54e13c1b350a5`) —
shipping it grants no authority, it only lets the client answer "does the admin hold this?"
without a server round-trip.

## Where it lives

`packages/codex-ouronet`, not OuronetUI — OuronetUI deleted its own account-list/guard-tree
surfaces and only mounts `CodexTabs`. OuronetUI picks this up by bumping its
`@ancientpantheon/codex` dependency once a release ships.

## State verified on disk before this plan (2026-12-18)

Confirmed, by reading the actual files, that §4 of the handoff is accurate:

- `src/guards/masterCustody.ts` (new) — `OURONET_MASTER_ADMIN_KEY`, `readCustody`,
  `planCustodyChange`, `CustodyState`/`CustodyReading`/`CustodyPlan` types. Custody is correctly
  modelled as "can the key act alone" (`minimumSignersFor(pred, total) === 1`), not key
  membership — `keys-any`/`keys-all`/`m-of-n` are three different answers for the same key in the
  same list, and the module says so in its own header.
- `src/guards/custodyCopy.ts` (new) — the disclaimer (wrap barred, unwrap + payout-rotation
  permitted — matches §3.4's chain-verified asymmetry), per-state tag copy, the
  open-to-anyone warning.
- `src/guards/predicates.ts` (modified) — `minimumSignersFor`/`isOpenToAnyone` added, and the
  `all-but-one`/`all-but-two` `minKeys` picker bug is fixed (§3.5's zero-signature defect).
- `src/guards/__tests__/masterCustody.test.ts` + `custodyWiring.test.ts` (new, 39 tests) —
  pure-function coverage for the module above, plus a source-grep suite pinning the three UI
  surfaces' wiring (button labels, two-guard trap, disclaimer gating).
- `src/ui/tabs/OuronetAccountsTab.tsx` (modified) — the row badge (`custody`/`custodyPlan`,
  computed WITHOUT a resolver, by design — see below) and the Guard-section Add/Remove button.
- `src/zbom/modals/RotateGuardModal.tsx` (modified) — `initialGuard`/`intent` props; custody
  reuses this modal rather than forking a second signing implementation.
- `src/zbom/modals/ActivateStandardAccountModal.tsx` (modified) — the activation-time toggle,
  default off, and the two-guard split (`submittedGuard` widened in `addData("ks", …)`,
  `newAccountGuard` — the signer set — left narrow).
- `tests/zbom-prezbom-launcher-coverage.test.ts` (modified) — inventories the new launcher.

`tsc` clean on the package. The suite's only pre-existing failures are 3 `tests/*` files needing
a built `dist/` (unrelated to this work, present before it).

Two things were found and corrected on the way to opening this topic, unrelated to this feature
and already logged to `docs/work/backlog.md` or fixed in a prior session: the `pact-signatures`
drift-guard regeneration is a known, pre-existing, unrelated flake (reverted before starting, so
this topic's diff stays scoped).

## What is genuinely unfinished (the handoff's §5)

### The gap that matters most — keyset-ref resolution in the expanded view

`readCustody`/`planCustodyChange` accept a synchronous `resolveRef` so a `(keyset-ref-guard …)`
can be expanded into the keys it actually names. The row badge deliberately never receives one
(`custody = readCustody(account.guard)`, no second argument) — the author's own comment explains
why: the badge renders on every row in a (potentially long) list, and a chain read per row on
every render is a cost nobody asked for, so an unresolved ref correctly shows "unknown" there and
earns no badge.

But the Guard section's Add/Remove button, which only renders once a row is EXPANDED, reuses that
same un-resolved `custody`/`custodyPlan` today — so any keyset-ref-guarded account (per the
owner's own screenshot, `CustodiansVault` is exactly this shape) permanently shows "control state
unreadable" there too, even though expansion is precisely the moment a single chain read is
affordable. Closing this is the one real code gap left.

### Verification that hasn't happened yet

Everything above has been checked by `tsc` and by tests that either call the pure functions
directly or grep the component source for the right strings. Nobody has looked at the three
surfaces rendered in a real browser, because the only consumer (OuronetUI) depends on a published
`@ancientpantheon/codex` release, and this is all still source.

### Already correct, nothing to build (verify in review, not rebuild)

- §5.3 two-guard trap (`submittedGuard` widened in data, `newAccountGuard` narrow in `guards:`).
- §5.4 reuse of `RotateGuardModal` for both grant and revoke, via `initialGuard`/`intent`.
- §5.5's four one-way refusals (append to a threshold, demote a threshold to `keys-any`, remove
  the only key, nest a composite in a composite) — all four are `planCustodyChange`'s existing
  `refused`/`needs-composite` branches; there is nothing to add, only to confirm during review
  that no later edit (including the §5.1 fix above) weakens them.

### §6 is RESOLVED — the owner has ruled, 2026-12-19

Was: "whether to ever loosen `DALOS.UEV_EnforceGuardProtocol` to accept a `u:` composite guard in
the account-guard slot... This topic does not change that, and does not need the owner's answer
to finish §5.1/§5.2/§5.6." The owner has now ruled yes. `u:` is admitted alongside `k:`/`w:`/`r:`
(the chain change, `Deploy/PureV74`, reached mainnet 2026-12-19 — verified directly against
`OuroborosNetwork/_onchain/Ouronet/1_SOVEREIGN/STAGE_01/2_Core/01_DALOS.pact`'s
`UEV_EnforceGuardProtocol` and `Deploy/PureV74/SHIPPED.json`). `c:`/`m:`/`p:` stay refused —
unchanged, and must never be revisited by this topic.

This unblocks the two cases `planCustodyChange` could previously only refuse:

- **keyset-ref accounts** (e.g. `DispenserVault`, guard = `keyset-ref
  ouronet-ns.dh_sc_dispenser-keyset`) — "add" can now wrap the account's own keyset-ref alongside
  the admin's, via a composite guard, instead of refusing outright.
- **threshold keysets** (m-of-n, where appending a key or demoting to `keys-any` would be
  destructive, per this module's own header) — "add" can now wrap the account's own keyset
  alongside the admin's, via the SAME composite construction, preserving the threshold exactly.
- **composite "remove"** (an account that already has custody granted this way) — now
  buildable: restore the non-admin branch alone, which `planCustodyChange`'s existing
  `kind === "user"` / `want === "remove"` comment already named as the plan, pending exactly this
  capability.

### How the composite guard is actually built — NOT client-side

A composite is a Pact user-guard; it only exists once constructed ON CHAIN, inside the
transaction (`(ouronet-ns.U|G.UEV_GuardOfAny [admin-guard original-guard])` — `UEV_GuardOfAny`
when ANY member may act alone, which is what grants custody; `UEV_GuardOfAll` when every member
must sign, which is co-signers, never custody). This cannot be expressed as a resolved guard
VALUE the way the existing single-key/`keys-any` path works (`{kind: "keyset", keys, pred}`) —
it has to be literal Pact CODE in the transaction.

The actual transaction-building function, `rotateGuard()`, lives in `@ouronet/ouronet-core` — a
**published, external npm package** this repo only consumes, not a workspace member. Neither the
pinned floor (`>=4.6.0`) nor the latest published version (`5.3.3`, checked directly before
starting this work) had any composite-guard code path; `RotateGuardParams.mode` was only
`"define" | "existing"`. Decision (owner, 2026-12-19): extend `ouronet-core` itself rather than
duplicate its transaction-construction logic (gas estimation, signer collection, dirty-read
simulation, signing, submission) independently inside `codex-ouronet` — reuses already-reviewed
logic instead of re-implementing a second real-money submission path.

Done, in the sibling `ouronet-libs` repo: `@ouronet/ouronet-core@5.4.0` ships `rotateGuard`'s new
`mode: "composite"` — a `compositeMembers` list (`"keyset-ref"` or inline `"keyset"`) + a
`compositeCombinator` (`"any"`, default; or `"all"`), emitting
`(ouronet-ns.U|G.UEV_GuardOfAny [...])` / `UEV_GuardOfAll [...]` directly, matching the deployed
`U|G` module's own two combinators exactly. 958 specs pass there; `"define"`/`"existing"` are
byte-for-byte unchanged. Verified no codex-ouronet code path touches any of the six builders the
intermediate `5.0.0` major release broke (SWP/`ReleaseStoicTag` builders this package never
calls directly) before bumping across that boundary.

### What this topic still has to do — DONE (T4–T6), pending review + release

1. **Done.** Bumped `codex-ouronet`'s (+ `codex`'s + `codex-playground`'s) `@ouronet/ouronet-core`
   dependency floor to `5.4.0`.
2. **Done.** `masterCustody.ts`: `CustodyPlan` gained `"composite"` (keyset-ref "add",
   threshold-keyset "add") AND a dedicated `"keyset-ref"` kind (composite "remove" restoring a
   keyset-ref original branch — cleaner than a 1-member composite). The nested-"add" refusal
   (§5.5's fourth one-way refusal) is UNCHANGED, confirmed by a new test asserting it explicitly
   survives the ruling. `c:`/`m:`/`p:` stay refused — unchanged.
3. **Done.** "Always the original, never the current" holds: the restore path identifies the
   admin branch POSITIONALLY (this app only ever constructs `[admin, original]`, admin first) and
   refuses rather than guesses on any composite shape it did not build itself.
4. **Partially done, deliberately scoped.** `RotateGuardModal.tsx` (not `rotateOps.ts` —
   `rotateGuard` is called DIRECTLY by that modal, the `GuardChangeTarget`/`executeRotateGuard`
   layer is a separate, unrelated caller) gained an `initialComposite` prop and wires the ADD
   (grant) path fully, end to end, test-proven. The REMOVE (restore-from-composite) execution
   path is NOT wired this round — `planCustodyChange` computes it correctly, but executing it
   needs this modal's signer-resolution pipeline to handle a CURRENT on-chain guard that is
   itself a `u:` composite, a shape no existing rotation has ever had to resolve signers against.
   The UI surfaces this honestly (a clear message pointing at the already-proven manual
   "Rotate Guard" path) rather than shipping unverified signer-resolution logic for a mainnet
   custody-removal transaction. Follow-up work, not a gap hidden from this topic's own tracking.
5. **Done.** TDD throughout — every behavior change in both `ouronet-libs` (958 specs) and
   `codex-ouronet` (76 custody-scoped specs) was red before green.
6. **Pending T7/T8.** Review, then release: `codex-ouronet` + `codex` version bump, same ceremony
   as before.

### Mainnet caveat — already satisfied, confirmed, not assumed

The handoff that prompted this amendment warned the chain round was cut but not yet sent; by the
time this work started, the owner confirmed it had reached mainnet, and `SHIPPED.json` in the
Pact repo (sealed 2026-12-19) independently verifies it. Live-write testing against this feature
is therefore in scope — not blocked on a pending deploy.

## Risk framing

This is financial-custody code: a wrong `minimumSignersFor` entry, a predicate the planner
mis-handles, or a resolver that silently defaults an unresolved ref to "none" instead of
"unknown" can misreport who controls an account, or let the UI offer a rotation that locks it.
Treat the review pass accordingly — correctness and security lenses are mandatory, not optional,
even though the diff is small.
