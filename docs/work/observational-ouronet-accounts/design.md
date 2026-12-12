# Observational Ouronet accounts — Design

## Problem

An Ouronet account can only enter the codex **by derivation**: the user supplies seed
words, a bitstring, or a base-10/base-49 scalar, and the account is created from the key
material that falls out. There is no way to put an account into the codex **by address**.

That collapses three facts that are genuinely separate on chain:

| what the codex holds | what the user can do |
|---|---|
| the account's on-chain **guard** key(s) | control it — stake, make sets, forge, set nonces, StoicTag |
| the account's **payment** key (`DALOS.UR_AccountStoa` → a `k:` konto) | spend its STOA/Unity, pay fees from it |
| neither | watch |

Because creation implies derivation, the codex can only ever show accounts in state 1+2.
An account whose **guard key is already in the codex** — a different seed, a pure
keypair, an imported key — cannot be put in front of the user at all, even though every
operation on it would succeed. The authority exists; the entry does not.

## Behaviour the owner specified

> A way to add accounts by entering the Ouronet Account string, instead of seed words /
> bitstring / base-10 or base-49 scalar. Such an account is **observational**. If the
> codex has the key(s) for its **payment** key it can spend from it automatically; if it
> has the key(s) for its **guard** it can control it automatically. Observational accounts
> must be **tagged** as such, may be **standard or smart**, and are **selectable from the
> account selector**. A selected observational account with the necessary keys behaves
> exactly like a normal one.

Two consequences stated explicitly, because they are the whole design:

- **Capability-gated, never provenance-gated.** Nothing is disabled because an entry was
  added by address. Things are disabled because the codex cannot sign for them — which is
  equally true of a seed-derived account whose keys were removed.
- **Standard vs smart is read, not asked.** `isSmart`, `isActive`, `guard` and
  `stoaChainLedger` are chain facts, filled in by the ordinary account-selector sync.

## Why it belongs in the package

The consumer handoff argued this from backup: that `watchList` does not round-trip the
v1.2 codec, so anything stored outside the account store is lost on restore.

**That claim is false, and the design must not rest on it.** `watchList` *is* in the
codec's allow-list, serialized, validated and restored — it was fixed for exactly that
incident, with the incident recorded in the allow-list comment. The stale claim lived in
a doc comment on `codex-ui/src/hooks/useWatchList.ts`, which a consumer read as
load-bearing. That comment is corrected as part of this work.

The real reasons stand on their own:

1. **It is an account, and accounts are the codex's.** The thing being added participates
   in account selection, guard analysis, patron selection, prime resolution and signing.
   A bookmark list is not an account store; `useWatchList`'s own entries are
   `address + label + type`, with no guard, no ledger and no place in the selector.
2. **Every hazard is a package-level invariant.** Clobbering key material, prime
   anchoring, patron eligibility and ownership proofs are all enforced by code in this
   package. A guard implemented in a consumer protects that consumer only, and the next
   consumer reimplements it or doesn't.
3. **The capability answer is already here.** `analyzeGuard` + `buildCodexPubSet` is how
   this package decides what it can sign, and it is what makes keylessness safe rather
   than a flag to be trusted.

## Why keyless is safe, structurally

An Ouronet account's own `secret` / `backup` are **never** used to sign a transaction.
Signing keys come from the Kadena seeds and pure keypairs, matched by public key against
the account's **on-chain** `guard.keys` (`buildCodexPubSet` → `analyzeGuard`). The Ouronet
`publicKey` travels as metadata.

So an observational account with `guard: null` produces an **empty signer list** and is
refused by the same code that refuses a seed-derived account whose keys are absent. There
is no read-only mode to enforce and no second path to keep in step.

## Decisions

### D1 — A flag on `ouroAccounts`, not a second collection

`isObservational?: true` on `IOuroAccount`: **optional and absent** on seed-derived
accounts, never `false`. Rejected alternative: a separate top-level
`observationalAccounts` array.

Verified before choosing: a new optional field survives the whole persistence chain with
**zero serialization changes** —

- the backup writer passes `ouronetWallets` through whole;
- the reader only checks `Array.isArray`;
- the entity normalizer *spreads* (`{...account, stoaChainLedger: legacy}`) rather than
  rebuilding field-by-field, so it is skip-not-drop;
- `restoreSnapshot` and the permaweb backup envelope inherit all three.

A second collection would need a new codec top-level field, an allow-list entry, restore
mapping, and would force every selector/list/sync site to merge two arrays — more
surface, and one forgotten merge is an account that silently disappears.

The flag's cost is that every existing consumer iterating `ouroAccounts` now sees keyless
entries. That is precisely why the hazards below are fixed **at choke points inside the
package** rather than left to callers.

### D2 — Canonical name `isObservational`, legacy `isObserved` accepted on read

The owner's and the handoff's word is *observational*. The consumer's shipped
implementation uses `isObserved`, and may already have persisted entries carrying it.

Readers accept **either** key and normalize to `isObservational` on load; writers only
ever emit the canonical one. Three lines, pinned by a test, and the alternative is a
user's observed accounts silently reverting to "mine" — which is hazard H1 arriving by a
different door. `OBSERVATIONAL_FLAG` is exported so consumers stop hardcoding a string.

### D3 — One capability primitive, exported

`describeAccountControl(account, { kadenaSeeds, pureKeypairs })` →

```
{ canControl, canSpend, guardKnown, paymentKnown, observational, limitation }
```

- `canControl` = `guard ? analyzeGuard(guard, codexPubs).satisfied : false`
- `canSpend`   = payment pubkey of `stoaChainLedger` (minus the `k:` prefix) ∈ `codexPubs`
- `guardKnown` / `paymentKnown` distinguish **"no"** from **"not synced yet"**, so a
  freshly added account reports *unknown* instead of flickering its buttons from
  unreachable to reachable.

Plus a `useAccountControl` hook in `codex-ui` over the store, so consumers branch once on
a package answer instead of each rebuilding the pub set. (Rebuilding it is its own trap:
omitting the third argument silently under-selects and reports a controllable account as
unreachable.)

**The payment key is `stoaChainLedger`, read from `DALOS.UR_AccountStoa`.** Not
`kadenaLedger`/`UR_AccountKadena` — that contract member was renamed away and now returns
"no such member" on mainnet, which is pinned by this package's own tests. A consumer
computing `canSpend` from `kadenaLedger` is reading a field fed by a retired read.

### D4 — Hazards fixed at package choke points

**H1 — the clobber (one-directional, by address).** The consumer's upsert dedups on
*address* and replaces, so observing an address the user already owns destroys the only
copy of its key material. **This package dedups on `id`**, so it has the mirror-image
defect instead: it would create **two entries for one address**, one of them keyless,
with guard analysis and patron selection picking whichever sorts first. Both are fixed by
one address-level rule in `addOuroAccount`:

- observational **must not** overwrite seed-derived → refuse with a typed error carrying
  a sentence ("you already hold this account"), not a silent no-op;
- seed-derived **must** overwrite observational → that is the user importing the key for
  something they were watching, and refusing it strands them;
- observational over observational → refresh in place (name/chain fields), no duplicate.

**H2 — the anchor.** Prime/master resolution ending in `accounts[0]` will pick an
observational account that sorts first, which in a consumer also makes it the default
fee-payer. Rule: **exclude observational from the *fallback only***; honour an explicit
`isPrime` even on an observational entry (a deliberate user act); and if *every* account
is observational, fall back to the first rather than returning null, so a
watch-only codex still has an anchor.

**H3 — the patron.** An observational account passes today's eligibility test, because
that test asks `analyzeGuard(...).satisfied` — the **guard**, not the payment key. Being
able to sign *for* an account is not permission to spend its money.

The owner's rule fixes this correctly and sharply: patron eligibility requires the
**payment key**, which is what actually pays. This is also the exact failure this package
spent 1.9.1 fixing from the other end — the patron's `k:` konto guard is enforced *bare*
inside the module, so a patron whose payment key the codex lacks produces
`Keyset failure (keys-all)` at submit time.

Scoped deliberately: for **observational** accounts, patron eligibility requires
`canSpend === true` (unknown payment key ⇒ not eligible — it is someone else's account
by default). For **seed-derived** accounts, behaviour is unchanged; gating those on
`canSpend` would be a behaviour change to every existing codex and belongs to its own
decision. It is logged in the backlog with the keyset-failure link, not smuggled in here.

**H4 — ownership proofs.** `decrypt("")` throws, and that reads to a user as a corrupt
codex or a wrong password — both alarming, neither true. `canProveOwnership(account)` is
exported and false for observational entries; single proofs **refuse with a sentence**,
and batch proofs **skip** rather than abort, so one unprovable account cannot lose the
proofs for every real account beside it.

### D5 — `secret` / `backup` / `publicKey` are empty strings, not absent

They are non-optional on the entity, most readers already guard with `if (!secret)`, and
the ones that do not are the ownership proofs that H4 now refuses up front. Widening the
type to optional would touch every reader for no gain.

### D6 — Add-by-address flow

A dedicated action in the Ouronet accounts panel: paste the account string → validate
format (including the smart `Σ.` prefix) → persist with `guard: null`,
`isActive` **unasserted**, `isSmart` **unasserted** → the ordinary account-selector sync
fills in `guard`, `isSmart`, `isActive`, `stoaChainLedger` from chain. The user is never
asked whether the account is smart, and this code never claims it is active.

### D6b — `isSmart` is read off the ADDRESS, not asked and not faked

`IOuroAccount.isSmart` is `boolean`, not optional, so an add-by-address flow must put
*something* there before the chain sync runs. The handoff and the consumer's
implementation both write `isSmart: false` and rely on the sync to correct it — which is a
lie for the whole window before the first sync, and smart accounts are exactly where a
wrong answer routes signing down the wrong branch (`AuthPathZone` / sovereign).

It does not need to be guessed: **the address itself encodes it.** `Ѻ.` is a DALOS
standard account and `Σ.` a DALOS smart one; `₱.`/`Π.` are the APOLLO pair
(`ui/internal/originCurve.ts` already sniffs exactly these prefixes). So `isSmart` is
derived deterministically from the pasted string at creation, `originCurve` is stamped
from the same sniff, and the sync confirms rather than repairs. The user is still never
asked.

### D6c — Terminology collision with APOLLO accounts, called out deliberately

`originCurve.ts` already documents APOLLO accounts as the ones that *"read as
observational (orange / cherry) and can't be activated on chain"* — an informal use of the
same word for a different property (experimental curve, not keyless-by-address). The
handoff's own H2 anecdote ("the APOLLO observational accounts caused exactly this once
already") is about those, not these.

`isObservational` therefore means exactly one thing — **added by address, no derivation** —
and the UI badge says so ("Observational · added by address"). APOLLO entries keep their
existing experimental styling and are untouched by this flag. Conflating the two would
make a seed-derived APOLLO account inherit keyless semantics it does not have.

### D7 — Its own pool in the selector

Observational accounts render in the master header selector and the account list as a
**separate labelled group** with a badge, and are selectable from both. Selecting one
behaves exactly like selecting a seed-derived account: the capability answer from D3
decides what is offered, and the chain decides what succeeds.

## Acceptance criteria

1. An Ouronet account can be added by pasting its address alone, with no seed, bitstring
   or scalar, and is persisted tagged `isObservational: true`.
2. The tag survives export → import, `restoreSnapshot`, and the permaweb backup envelope,
   with no codec version change.
3. A legacy `isObserved: true` entry is read as observational and rewritten canonically.
4. Adding an observational entry for an address already held as seed-derived is **refused**
   with an explanatory error; no key material is lost.
5. Adding a seed-derived account for an address already held as observational **replaces**
   the observational entry, leaving exactly one entry for that address.
6. Prime/master fallback never selects an observational account while a seed-derived one
   exists; an explicit `isPrime` observational account is still honoured; an all-
   observational codex still resolves an anchor.
7. An observational account is not offered as a patron unless the codex holds its payment
   key. Seed-derived patron eligibility is unchanged.
8. An ownership proof on an observational account is refused with a sentence; a batch
   proof skips it and still returns proofs for the others.
9. An observational account whose **guard** key the codex holds reports `canControl` and
   is fully usable — no action is disabled on account of provenance.
10. An observational account whose **payment** key the codex holds reports `canSpend`.
11. `isActive` is never asserted at creation and arrives from the sync.
    `isSmart` and `originCurve` are read off the **address prefix** at creation
    (D6b) and are confirmed, not repaired, by the sync — `hydrate()` never sets
    `isSmart`, so "write `false` and let the sync fix it" is never fixed. An
    earlier draft of this criterion said both were unasserted, which would have
    made a correct implementation look like a defect and invited exactly the
    `isSmart: false` lie D6b exists to prevent.
12. The account appears in the header selector and the account list in its own labelled
    group, and is selectable from both.

---

## Choke-point inventory (verified, 2026-12-11)

A full survey of the package turned up two hazards **neither the handoff nor the
consumer's implementation mentions**, one of them severe, plus corrections to the
handoff's own two.

### H5 — add-first auto-primes AND auto-activates AND locks (NEW, severe)

`store.ts:3331` — `isPrime: account.isPrime ?? isFirst`, and `:3337-3339` auto-sets
`activeOuroAccountId`. So on an **empty or freshly restored** codex, the first account
added wins all three. Add an observational account first and it becomes:

- `isPrime: true` → the codex master, the patron that pays and signs;
- the active account for every surface at once;
- **undeletable**, because `ouronetAccountLock` refuses `isPrime === true`
  (`codex-core/src/codex/lockedEntities.ts:142-172`) — a codex permanently anchored to
  an account it may hold no key for, with no UI path out.

Fix: `addOuroAccount` never auto-primes and never auto-activates an observational entry.
`isFirst` is evaluated against seed-derived accounts only. An **explicit** `isPrime` is
still honoured (H2's rule), because that is a deliberate user act.

### H6 — three seed-derivation pickers treat "no `originMode`" as "has words" (NEW)

`(account.originMode ?? "seedWords") === "seedWords"` at
`CreateStoaChainSeedModal.tsx:121`, `ArweaveSeedsArea.tsx:1362` and
`ForeignChainsWiring.tsx:238`. An observational account has no `originMode`, so the
default makes it *eligible* for all three — and each then runs
`smartDecrypt(account.secret, …)` on `""`. That is H4 arriving through a door H4 does not
cover: these are not ownership proofs, they are seed/encryption pickers.

Fix: those eligibility predicates must exclude observational entries explicitly. The
default stays, because it is right for genuine pre-stamp accounts.

### H1 is also an identity-shadowing bug, not only a clobber

Because nothing dedups by address, a duplicate row does not merely sit there: two
`find`-by-address call sites resolve to **whichever sorts first** —
`apollo-verify/autoSignApolloChallenge.ts:66` (the headless Automaton proof) and
`ApolloVerifyView.tsx:54/78`. A keyless twin at a lower index silently breaks a proof
that has real key material one row down. The address-level rule in H1 closes this too.

### H2's sites, enumerated

The handoff's "`accounts[0]` repeated verbatim in nine modals" is **historically true,
currently false** — those nine were refactored into `useMasterPatronAccount`, and the
comment recording the nine is still at `useMasterPatronAccount.ts:6`. The live fallbacks
are:

| site | shape |
|---|---|
| `codex-core/src/codex/masterOuronetAccount.ts:93` | `?? accounts[0]` — **the canonical resolver**, feeding the nine modals, `usePatronAutoSelect`, `DualApiPanel`, `PendingKeyChangesSection`'s migration executor |
| `codex-ouronet/src/state/store.ts:1934-1938` | `init()` → boot-time `activeOuroAccountId` |
| `codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx:489` | `sealed ? resolveMaster… : accounts[0]` — unsealed codices are purely positional |
| `codex-arweave/src/panel/CodexIdPage.tsx:800` | `allAccounts[0] ?? null` — the one un-migrated raw copy, feeds `computeOutstandingKeyChanges` |
| `codex-ouronet/src/state/store.ts:3408` | `deleteOuroAccount` → `activeOuroAccountId: next[0]?.id ?? null` |

Fixing only the canonical resolver would leave four live paths. All five are in scope.

### H3's sites, enumerated

Only **three** eligibility filters exist in production, and none knows about keyless
accounts:

| site | filter |
|---|---|
| `usePatronAutoSelect.ts:158-160` | `!a.isSmart && a.isActive !== false` — wealthiest pool |
| `PatronSpend.tsx:192` | `a.isActive !== false` — **the Custom patron dropdown**, only filter |
| `PatronSpend.tsx:527` | `!a.isSmart && a.isActive !== false` — duplicate of the hook's rule |

A chain-hydrated observational account passes all three. The guard check at
`usePatronAutoSelect.ts:182` *accidentally* excludes it from "wealthiest" — but not from
the **Prime slot**, which `:130-134` returns unconditionally, and not from the Custom
dropdown at all.

### Address validation has no canonical validator

Five independent prefix-only checks exist (`addressBookChain.ts:57-68`,
`AddressBookTab.tsx:82`, `zbom/cfm/inputs.tsx:32`, `useAccountChainData.ts:38-39`,
`originCurve.ts:15-17`, plus a third copy of the prefix list in
`codex-identity/rebuildFullKey.ts:246-248`). **No length, checksum or character-set check
exists anywhere.** Add-by-address needs the first real one, and it must accept `Σ.` —
note that `stoaChainAddressValidator`'s `"ouronet"` case accepts `Ѻ.` *only*, so the
address book currently rejects smart accounts. That is pre-existing and out of scope;
logged.

### Hydration from address alone is already possible

`hydrate(account, d)` (`OuronetAccountsTab.tsx:98-124`) is pure and account-shaped, and
`useAccountChainData(addresses)` takes **addresses only**. Together they fill `guard`,
`isActive`, `stoaChainLedger`, `paymentKeyGuard`, `chainPublicKey`, `sovereign`,
`governor` and `stoicTag` with no key material. Two caveats that shape D6:

- `hydrate` does **not** set `isSmart` — it keeps whatever the codex row says. This is
  exactly why D6b derives it from the address instead of writing `false`.
- `useAccountChainData` reports a dead node and a nonexistent address **identically**
  (`:90-92`, on `rows.length === 0`). Validation must use the per-address
  `getDeployStandardAccountInfoOnlyLive` read, not the batch.

### Confirmed safe, no work needed

- The codec is generic (`codex-core/src/codex/types.ts` keeps `ouronetWallets` opaque;
  `codec.ts:98` passes it through), and `restoreSnapshot.ts:114` and
  `useCodexBackup.ts` are passthroughs. **D1 holds: zero serialization changes.**
- `rekey`'s `iterateCodexSecretRefs` is skip-not-drop, so empty secrets are never
  re-sealed and no row is lost. A codex of *only* observational accounts makes
  `verifyCodexPassword` return `"indeterminate"`, which is already documented as
  "must never be treated as `wrong`".
- `structural-migration` does not cover ouro accounts at all.
- `promoteSeedAndAccountToPrime` refuses an account whose `parentSeedId` does not match
  the seed — so an observational account can never be promoted through it. Accidental,
  but correct.
- `deleteStoaChainSeed`'s cascade is `parentSeedId`-based, so observational entries are
  never cascade-deleted.
- `SpawnAccountModal.tsx:221`'s `accounts.find((a) => a.secret)` is already truthy-guarded.

### Also in scope because they count or construct accounts

- `ActiveWalletPicker.tsx:100` maps `ouroAccounts` into a `<select>` with **no filter** —
  the grouping in D7 goes here, via the existing `renderOuroAccountOption` seam.
- `CodexInfoPanel.tsx:46` / `CodexInfoCard.tsx:209` fold observational entries into the
  codex's headline account count. They should be counted separately or labelled.
- `kickstartCodex` (`store.ts:1532-1549`) and `SpawnAccountModal.tsx:294-308` construct
  accounts **field-by-field**, so they would drop a new optional field. Neither creates
  observational accounts, but the add-by-address writer must not be built in that style.
- `tests/state-locked-entities-parity.test.ts` pins the lock medallion against the
  store's refusals and needs a case for the new kind.
