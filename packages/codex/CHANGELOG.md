# Changelog

All notable changes to `@ancientpantheon/codex`.

## 1.15.0 — 2026-12-28

**MINOR — a keyset-ref guard now resolves and expands into its real keys in the UI, instead of a
flat ref-name pill or (for a foreign/unnamespaced reference) an "unknown guard shape" raw-JSON
dump.**

`detectGuardKind` only recognised a keyset-ref guard's `keysetref` field when it was a namespaced
object (`{ns, ksn}`). A FOREIGN keyset-ref — one belonging to another app/ecosystem, with no
namespace prefix (e.g. a Payment Key guarded by a keyset literally named `stoa-foundation-keyset`)
— serialises as a bare string instead, and fell through to "unknown guard shape" with a raw JSON
dump. Fixed, along with the three other places that assumed the same object-only shape
(`resolveGuardKeys.ts`, `governorSerialize.ts`, `masterCustody.ts`'s custody-detection logic) —
otherwise the fix would have just relocated the same bug into custody detection or Pact-code
generation for an actual rotation transaction.

On top of that fix, a keyset-ref guard — foreign or namespaced — now genuinely EXPANDS into its
member keys on the Ouronet Accounts tab (the account's own Guard, its Payment-Key Guard, and its
Governor), each labeled "yours" (by seed name) or "Foreign Key" exactly like every other key
surface in the app, instead of stopping at a bare ref-name pill with nothing shown underneath.

Also closes a related, previously-known gap: `analyzeGuard(...).satisfied` reports `true` for ANY
guard with no inline keys (a threshold of 0 is satisfied by holding 0 keys) — which could auto-
select a keyset-ref-guarded account with zero codex-held keys as the spending patron, then fail at
submit with `Keyset failure`. A shared `guardIsEvaluable` check (promoted out of a private helper
already used elsewhere) now gates both places that pick a patron to spend/sign from.

No breaking changes.

## 1.14.0 — 2026-12-19

**MINOR — a user can now see, and grant or revoke, whether the Ouronet Master Admin (the
migration-era shared key) can act alone on their Ouronet account.**

When Ouronet migrated from Kadena to StoaChain, every migrated account was recreated under a
`keys-any` keyset of `[the user's key, a shared Ouronet Master Admin key]` — the only way to
recreate accounts without holding every user's private key. That left every migrated account
controllable by the admin. This release turns that pre-existing fact into a feature: transparency
plus consent. A new row tag and Guard-section button on the Ouronet Accounts tab let a user see
the state and flip it themselves (reusing the existing Rotate Guard signing flow — no second
implementation of guard-key resolution or the `safe` flag); a new toggle at account activation,
off by default, offers the same choice up front, with a disclaimer stating plainly what custody
permits (everything on Ouronet) and what it does not (it cannot spend the native STOA sitting in
the account's own Payment Key, though it can unwrap what is already inside Ouronet, and it can
redirect the payout address).

Custody is modelled as "the key can act ALONE" (the minimum signatures a guard's predicate needs
is exactly 1 and the admin's key is in it) — not key membership. The same key under `keys-all` or
an `m`-of-`n` threshold is a co-signer who can do nothing alone, reported as a separate, distinct
state. A keyset-ref guard (a named on-chain keyset) resolves via one chain read the first time its
row is expanded, instead of permanently reporting "unknown."

Nine real bugs were found and fixed during review, all adversarially validated before being
accepted: the activation toggle used to silently collapse a manually-composed multi-key or
threshold guard down to `keys-any` the moment it was ticked, with no refusal path — a user who
composed a real 2-of-3 guard and also wanted custody would have deployed an account openable by
any ONE of the three keys alone, not the 2-of-3 shown on screen; the Guard-section button's
own signing path had a stale-closure bug where toggling a React dependency that doesn't
change `canExecute`'s computed value could leave a transaction-building function holding onto a
custody decision that disagreed with what the checkbox currently showed; the reused Rotate Guard
screen had its own pre-existing reset effect that wiped a prefilled guard on every single open
(discovered because this is the first caller that ever relied on the prefill surviving); and one
of that screen's two parallel input-editor mounts never received the same prefill at all, so
expanding its "Inputs" section silently reset the plan. A composite-guard reader's "open to
anyone" signal was also found dropped on one branch (unreachable through any account shape this
chain currently allows, but exported and tested as a general reader) and corrected.

**Also in this release — custody can now be GRANTED on keyset-ref and threshold accounts, not
just single-key/`keys-any` accounts**, closing the one gap the first round of this feature left
open. Ouronet's chain-side guard protocol (`DALOS.UEV_EnforceGuardProtocol`) refused any
`u:`-prefixed composite guard in the account-guard slot until an owner ruling admitted it
(`Deploy/PureV74`, mainnet 2026-12-19) specifically so this could be built: a composite guard
`(ouronet-ns.U|G.UEV_GuardOfAny [admin, the account's own original guard])` lets the admin act as
an independent, additional way in, without touching or narrowing what the account's own guard
already allows. `@ouronet/ouronet-core` gained a matching `rotateGuard` `"composite"` mode
(`^5.4.2`) to construct it; `planCustodyChange` now returns a `"composite"` plan for these account
shapes instead of refusing outright, and `OuronetAccountsTab` renders a real grant button that
flows through the existing Rotate Guard screen. Nesting (wrapping an already-composite guard in
another composite) and capability guards (`c:`/`m:`/`p:`) remain refused — only `u:` moved, and
only building ON an account's unwrapped original guard is permitted. The REMOVE/restore side of a
granted composite custody is intentionally **not** built this round (the generic Rotate Guard
screen's manual-entry path already covers it; `OuronetAccountsTab` says so honestly rather than
offering a button that would need to resolve signers against a guard shape — a live `u:`
composite — no rotation in this codebase has ever had to handle).

Two more real bugs were found and fixed during this round's own adversarial re-review, both
upstream in `@ouronet/ouronet-core` rather than in this package: `rotateGuard`'s keyset-ref/
keyset-name interpolation into Pact code had no string escaping (proven exploitable — a crafted
value could splice a second live Pact form into a signed transaction), fixed in `ouronet-core`
`5.4.1`; the same gap was then found, during this round's own terminal review, to also apply to
patron/account address interpolation in the same file, including the call that builds the signed
rotation transaction itself — fixed in `ouronet-core` `5.4.2`. A separate process gap was also
caught and closed: this package's own dependency floor had not actually been bumped to pick up
the first fix, so the feature had been building and testing against the vulnerable dependency
version the whole time that fix was believed to be in effect — now pinned to `>=5.4.2` and
confirmed installed.

No breaking changes.

## 1.13.0 — 2026-12-16

**MINOR — a codex's account inventory had no way to ask "is this Barebone or
has it been Enriched?", and three real bugs hid inside building that answer.**

Adds `classifyCodexInventory()` (`codex-ouronet`): a single shared breakdown
of a codex's current holdings into Barebone (the fixed account set
`kickstartCodex` always produces) vs Enriched (anything added since), plus
Watched/Address-Book/App-Data counts. `CodexInfoCard` is rewritten to render
the full breakdown, chaptered into labelled sections (General/Classification/
Barebone/Enriched/Watched/Address Book/App Data/Blockchains Supported)
instead of one undifferentiated list. A cached Master Codex Seed dictionary
badge (DALOS/Koala/Chainweaver) is computed lazily on first unlock via a new
`ensureMasterSeedDictionaryBadge` action. `CodexInfoPanel` (`codex-ui`'s
chain-generic panel) gets a narrower, standalone fix for the same
observational-account-blending bug it already had, since it cannot import
the ouronet-specific classifier across the package boundary.

Three real defects were found and fixed during review, before anything
shipped: the new dictionary-badge action decrypted the Master Codex Seed
using a stale, past-expiry cached password — the one decrypt path in the
store that didn't re-check the TTL every other decrypt site enforces; the
same action had no TOCTOU guard, so a `resetCodex()` racing the decrypt could
resurrect a corrupted, partial `codexIdentity` after an explicit reset; and
`smartDecrypt` was called unguarded, contradicting the action's own
documented "never throws" contract.

A fourth defect was found only by driving the real app: every codex built
through `kickstartCodex` showed "Enriched" immediately, even with nothing
added — the engine's own always-created, always-empty "fresh-dalos backing
seed" was being counted as user enrichment. Fixed: a non-prime seed now only
counts as "extra" once it actually holds material.

No breaking changes.

## 1.12.0 — 2026-12-15

**MINOR — changing the codex password reported nothing, then dead-ended.**
Three defects on one flow, all reported from the field.

**1. "Submitting…" with nothing happening.** It was never a hang: a change
re-derives EVERY secret twice (a decrypt under the old password, an encrypt
under the new), each a PBKDF2-SHA512/600k derivation — on a real codex ~105
fields, so minutes of a completely motionless screen, indistinguishable from a
dead button. The card had always passed a progress reporter; the seam called
`changeCodexPassword` with two arguments and dropped it, and `rekeyCodex`
accepted no progress parameter at all. Both now thread it, and the card renders
a determinate bar with a FIXED total (fixed before the walk, so it cannot
re-scale mid-flight and read as a stall) plus the field path being worked.
`stage` is a field LOCATION and never contains a secret.

**2. The message about a skipped secret was wrong where it mattered most.** A
real change reported `arweaveSeeds[].wordsSecret` skipped and told the user
"any operation that needs them (e.g. signing) will fail … contact support".
For that field this is FALSE: it is read only by the backup re-encryption
inventory and the "View Seed" display — no signing path reads it, and every
Arweave key derives from `secret` (the bitstring), which rekeys fine. It is an
optional, non-cryptographic record of the words the user typed. The message now
states the real per-field consequence from a new `describeSecretConsequence`
classifier whose `affectsSigning` is THREE-VALUED (`"unknown"` is not a
disguised `false`), and a drift guard fails the build if a new secret field is
left unclassified.

**3. There was no recovery, only a dead end.** Now, in order:
- the NEW password is tried automatically against every skipped field, and a
  field it opens is repaired in passing and reported as repaired, not damage —
  which matters because a change that ONLY repairs has nothing skipped and
  therefore no error to throw, so it is reported on the SUCCESS path rather
  than routed through the error channel;
- a candidate password can be entered in place, routed to the existing
  `resealStaleSecrets`. A wrong candidate fails loudly and changes nothing;
- an unrecoverable OPTIONAL field can be dropped, with the cost stated and
  never automatically. `wordsSecret` is NOT regenerable — words → bitstring is
  one-way and the words are discarded when the bitstring is derived — so the
  UI says so instead of implying a seed or private key can rebuild it.
  Dropping refuses key material twice over: by the classifier, and by the type
  system (the `clear()` seam exists only on fields the entity declares
  optional). It also refuses a field that still opens under the current
  password, so a stale skip report cannot trigger a destructive repair.

Also: the show/hide password toggles render an eye icon instead of the words
"Show"/"Hide". The `aria-label` seam is unchanged, so screen-reader behaviour
and every existing test are untouched.

## 1.11.0 — 2026-12-13

**MINOR — a newly created codex could inherit the previous one.** Reported from
the field: a brand-new codex came up holding two pure keypairs from the user's
previous codex (verified byte-identical across 28 of their historical exports)
and with the "Preview Observational CodexID" toggle already ticked. Nothing was
lost and no key was used, but a codex believed to be fresh was carrying real
key material, and the toggle's actual default is `false` — so `true` was always
inherited state.

Three structural gaps, each of which independently allowed it:

1. **`kickstartCodex` did not produce a clean codex.** Its `set()` and persist
   block wrote only `kadenaSeeds`, `pureKeypairs`, `ouroAccounts`,
   `codexIdentity` and the schema stamp. TWELVE persisted slices were never
   written and never cleared, so `init()` reloaded them verbatim from the
   previous codex: `uiSettings` (hence the toggle), `uiSettings_enc`,
   `addressBook`, `stoa-watch-list`, `consumerSettings`, `foreignKeys`,
   `arweaveSeeds`, `masterKeyLocks`, `codexMasterSeed`, `migrationProgress`,
   `codex_shape_version`, `codex_last_downloaded`. The v0.2 legacy path was
   worse — it never touched `pureKeypairs` at all. Both paths now reset every
   codex-content slice in the SAME atomic `set()` that installs the new codex,
   and wipe-then-write on disk.
2. **The empty-codex pre-flight considered only four existence markers** — a
   seed, an account, an identity, or a keypair flagged `isCodexGuard`. A plain,
   unflagged pure keypair passed every check, which is exactly the shape that
   leaked. The four markers still REFUSE; everything else is now reset, on the
   stated grounds that without any of the four no codex was ever created at
   that storage location and the rest are orphans.
3. **`clearAll()` had no production caller, in any repo.** There was no
   supported way for a consumer to start fresh. New `resetCodex()` clears every
   in-memory slice AND the adapter, exposed on `useCodexLifecycle()`. It also
   resets the write guard's grandfathered-secret list — a stale one would admit
   a secret sealed under the OLD password into the NEXT codex unverified.

Supported sequence is `await resetCodex()` then `await kickstart(args)`; the
session (password cache, lock state) deliberately survives, so the captured
password still seals the new codex.

Also fixed: `Codex_Shape_Version` was stamped IN MEMORY ONLY at kickstart, so a
reload re-read the PREVIOUS codex's shape stamp.

A compile-time completeness check now classifies every field of the store as
codex-content or session; a new field that is neither fails the build at the
inventory rather than being silently inherited by the next codex.

## 1.10.1 — 2026-12-12

**PATCH — Unity's glyph was wrong in 1.10.0.** It shipped `Ụ` U+1EE4, the mark
the Stoa Explorer prints. The owner's ruling (made the same day, after 1.10.0
was cut) is that Unity's mark must be a character that **exists in
`DALOS|CHARSET`** — the 256-glyph set every on-chain Ouronet name is built
from — because a mark outside it can never be written on chain beside the
asset it marks. U+1EE4 is not in that set. Unity is now `Ů` **U+016E**, index
119, verified against this package's own byte-for-byte port of DALOS_Crypto's
`CharacterMatrix.go` rather than taken on trust.

Three glyphs were wrong before this one, each failing a different check, and a
codepoint assertion would have passed for all three: `Ṳ` U+1E72 (not the
explorer's mark at all), `Ụ` U+1EE4 (the explorer's mark, absent from the DALOS
set), `Ů` U+016E (in the set, at index 119). Nobody checked the alphabet the
glyph has to live in; everyone checked a different authority and was locally
right.

**So the test now asserts MEMBERSHIP AND INDEX against the charset, not a
codepoint.** A codepoint assertion is what kept the wrong glyph green in the
consumer's repo for weeks and would have kept ours green too. `❖` (U+2756) and
`✦` (U+2726) are deliberately NOT in the DALOS set and are pinned that way:
they are typographic unit marks, never part of a DALOS name, so only Unity's
glyph had to be DALOS-valid.

Unity's colour is unchanged (`#22d3ee`) and remains a recorded DECISION rather
than a brand constant — no Unity brand hex exists anywhere in the workspace.

## 1.10.0 — 2026-12-12

**MINOR — a third kind of Ouronet account: one added BY ADDRESS, with no seed
and no private key.** An Ouronet account is a name on chain; whether you can
act on it is a separate fact, decided entirely by what the codex holds. Until
now the two were collapsed at the moment of adding — an account could only be
created FROM a seed — so an account you genuinely control, with a key already
in your codex, could not be put in front of you at all.

- `addObservationalOuroAccount({ address, name? })` (and
  `useOuroAccounts().addObservationalAccount`) persists a row flagged
  `isObservational: true`, with no key material. `isSmart` and `originCurve`
  are read off the address PREFIX (`Ѻ.` standard, `Σ.` smart) rather than
  guessed — the chain overlay never sets `isSmart`, so "write `false` and let
  the sync fix it" is never fixed. `isActive` is not asserted at all.
- **Capability-gated, never provenance-gated.** `describeAccountControl` /
  `useAccountControl` answer one question for every account: holding the
  account's on-chain GUARD key means control (stake, sets, forge, nonces,
  StoicTag); holding its registered PAYMENT key (`DALOS.UR_AccountStoa`) means
  spending. An observed account whose guard key you hold behaves exactly like
  one of your own. Nothing is disabled because of where an entry came from.
- The flag round-trips export/import, `restoreSnapshot` and the permaweb
  backup envelope with **no codec version change**. A consumer's legacy
  `isObserved: true` is accepted on read and normalized, retaining the legacy
  key (skip-not-drop) — without that, a keyless row loads as one of your own.
- Four invariants enforced in the package rather than left to consumers: an
  observational entry can never overwrite a seed-derived one (it refuses with
  a sentence), while a seed-derived account MAY replace an observational one —
  that is you importing the key for something you were watching; an
  observational entry is never auto-primed, auto-activated, or chosen as the
  prime/master FALLBACK (an explicit `isPrime` is still honoured); it is not
  offered as a patron unless the codex holds its payment key; and ownership
  proofs refuse it with an explanation instead of decrypting an empty string,
  with batch proofs skipping rather than aborting.
- APOLLO (`₱.`/`Π.`) addresses are **refused** by the observe flow: the
  account-selector read excludes APOLLO by design, so such a row could never
  resolve its guard or payment key and would claim to be mid-sync forever.

**Unity is now visible on every key.** The Blockchain Accounts balance toggle
offered `Stoa | UrStoa`; Unity was absent, so a user holding Unity on any key
other than the payment key of the currently-selected Ouronet account had no way
to see it at all — that one key is what wrap/unwrap move, and the codex is the
only surface that enumerates every key the user owns. Unity reads
`(stoa-ns.UNITY.get-balance "<addr>")`, `try`-wrapped (the real `get-balance`
is a bare `with-read`, so an account with no row RAISES rather than returning
`0.0` — which is the common case), once per chain across all ten, summed per
key, plus a fleet-wide total that answers "how much Unity do I hold, anywhere".
Rendered as `Ụ` (U+1EE4 — the explorer's own `String.fromCodePoint(0x1ee4)`,
not the U+1E72 that is easy to mistake it for) in `#22d3ee`. The toggle's
control was binary by construction; it is now N always-visible, independently
tappable segments, because a single medallion cycling its own label had already
been built once and rejected as a regression. The Unity column hides the
`Send STOA` action — nothing here moves Unity, and a STOA send beside a Unity
figure is a mis-send trap.

**BEHAVIOUR CHANGE — a chain that did not answer is no longer counted as zero.**
The per-key balance columns now carry a three-state result per chain:
`ok` (answered, has a row) / `empty` (answered, no row) / `unknown` (did not
answer). Previously the `coin` column could not tell these apart in three
separate ways, all silent: the ten chain reads were a `Promise.all`, so ONE
chain throwing rejected the whole batch and blanked the column for every
address; the in-Pact `try` returns `{balance: 0, exists: false}`, which is also
how "account absent on this chain" is reported, so any per-account failure wore
that same shape; and a successful-but-short response gave `exists: false` and
`total += 0`. Now the fan-out is `Promise.allSettled` (a dead chain marks THAT
chain unknown and the other nine still report), an unknown chain is never summed
as zero, totals disclose their coverage ("across 9 of 10 chains"), an unknown
per-chain cell reads `?` rather than `0.0`, and "Empty" is reserved for the case
where every chain answered and none had a row — because "nobody answered" and
"nothing there" are different facts. The three-state fields are REQUIRED on the
shared type, so a future producer cannot omit them and have its readers quietly
infer a zero.

**BEHAVIOUR CHANGE — an account whose guard is satisfiable only by a PURE
KEYPAIR is now correctly recognised.** Eleven `buildCodexPubSet` call sites
(`SigningZone`, `AuthPathZone`, six ZBOM modals, `PatronSpend`'s auto-select
pool, the migration executor) omitted the third argument, which is the pure-key
slice. Such an account was reported unreachable: the modal asked you to paste a
private key the codex already held, and the "wealthiest patron" pool handed the
patron slot to a POORER account. This is a fix, but it changes which accounts
those surfaces consider signable, so it is called out rather than buried.

Also fixed: `LegacyPrimeMigrationWizard` listed keyless accounts as prime
candidates and reported "This account's stored secret is corrupted/malformed —
no password will fix this" about a perfectly healthy codex, burning a
600k-iteration PBKDF2 per row. `ActiveWalletPicker` is now exported from `./ui`
— it was reachable from no published subpath, so its account grouping could
not be used by a consumer at all; a new CI guard parses the BUILT entry and
fails the release if any name the barrel declares does not arrive in `dist`.

## 1.9.1 — 2026-12-09

**PATCH — every Ouronet operation that pays a native-STOA fee could not be
signed.** Each failed on chain with Pact's own `Keyset failure ( keys-all ):
<key>`, naming a key that WAS already in the transaction's signer list —
which is why it read as a missing signature and resisted diagnosis.

Root cause: the patron's payment key was declared as a signer **scoped** to
`coin.TRANSFER` capabilities. The STOA fee is not a top-level `coin.transfer`
— the chain reaches it inside the module (`XB_Collect* ->
XB_CollectDalosFuel -> XB_MoveDalosFuel -> coin.transfer`) with the sender
resolved as `(DALOS.UR_AccountStoa patron)`, the patron's `kadena-konto`: a
`k:` account whose guard is `keys-all` over one key. That is a bare
`enforce-guard`, and a signer carrying ANY capability list authorises only
the listed capabilities, so it can never satisfy it. Verified on mainnet with
identical keys and only the capability list differing — scoped to the four
transfer legs fails, scoped to nothing but `GAS_PAYER` fails, bare succeeds.

Fixed by carrying the payment key in the signing `guards:` array rather than
as a capability. That single move both gives it a BARE signature and keeps
`selectCapsSigningKey` — which otherwise PREFERS the payment key — from
putting the `GAS_PAYER` capability list back onto it. Two traps it also
closes: a second `addSigner` for a pubkey that already has a capability list
MERGES into it rather than adding a bare signature; and `GAS_PAYER` cannot
simply be dropped, because a bare signature satisfies `enforce-guard` but
does not acquire the gas station's own capability guard — omitting it passes
a local simulation and then fails to buy gas on submit.

Applied to all five flows that share that fee path: Register StoicTag,
Activate Apollo->Pythia Key, Rename Dual Lane, and Activate Standard/Smart
Account. Deliberately NOT applied to `SendStoa`/`SendKadena`/
`nativeStoaTransfer`, which call `coin.transfer` at top level where
`coin.TRANSFER` is `@managed` and the capability list is REQUIRED — the
dividing rule is whether the transfer is invoked by the transaction or
reached inside a module with the guard enforced on the way in.

Also: removed a debug `console.log` that dumped transaction signer material
to the browser console on every Apollo->Pythia activation.

Owner-verified end to end after the fix: "The chain accepts this transaction
· 5,218 gas".

## 1.9.0 — 2026-12-07

**MINOR — the permaweb backup is now actually recoverable, and a codex can no
longer end up holding secrets under two different passwords.** Every defect
below was found by running the real flow against a local permaweb testbed
with a real codex. None was visible to a green test suite: the fixtures
encoded the same assumptions as the code.

### The backup was not recoverable

- **6 of 105 secret fields were re-encrypted.** `IMPORT_EXPORT_CONTRACT.md`
  §6 fixed the set at three paths ("never a fourth, never fewer"). A real
  codex carries eight: `kadenaWallets[].secret`/`.wordsSecret`,
  `ouronetWallets[].secret`/`.backup`, and `arweaveSeeds[].wordsSecret` were
  never touched. Those 99 fields travelled into the envelope still sealed
  under the password the codex had at upload time, so restoring under a NEW
  password produced a codex whose wallet secrets still needed the OLD one —
  a restore that *looks* like it worked. §6 now lists all eight, mirrored by
  the exported `BACKUP_SECRET_FIELD_PATHS`, and a coverage test fails if the
  table and the code disagree or if any marked secret survives a walk.

- **BEHAVIOUR CHANGE — the payer.** A backup is now signed and paid for by
  the Prime Arweave Seed's **position #0** key, never by whichever account is
  configured. Recovery derives exactly one address from the seed words, so a
  backup posted from any other account is invisible to seed-word recovery
  permanently — and if that account was an imported key, nothing can ever
  re-derive it. A backup with no position #0 key now REFUSES rather than
  producing an artifact that survives forever and can never be found.

- **Restore from the permaweb had no entry point.** The wizard was mounted
  only inside a loaded codex, while the restore action refuses to run into a
  codex that already holds data — reachable only from the one state where it
  could never succeed. The landing screen offered only the `.json` a user
  would have lost. There is now a dedicated recovery entry that mounts an
  empty codex, and it hands off to the dashboard when the restore lands.

- **Both wrap sources were mandatory**, so a codex without a Codex Identity
  could not back up at all — contradicting the product's own "protected under
  your Master Seed **and/or** Codex Identity". Each source is now
  independently optional with at least one required; a source that does not
  exist contributes no wrap tags rather than a wrap under an empty bitstring.

- **A PIN supplied for an absent wrap source was silently dropped**, posting
  a permanent upload with no PIN protection while the user believed it had
  some. Refused before any work.

- **Legacy envelopes stay restorable.** Widening the inventory would have made
  every backup already on chain un-restorable, because the restore walk would
  IDEK-decrypt fields that were never IDEK-encrypted. Still-sealed envelopes
  now pass through untouched.

### A codex could hold two passwords

`authenticate()` cached whatever password it was handed without checking it.
A one-character typo therefore "unlocked" the codex, and a structural
migration run afterwards CREATED a new secret field under that typo — one
field of 105 on a different key, invisible for six weeks until a backup
touched it and died with a bare `AES-GCM auth-tag failure`.

- Unlock now verifies the password against real ciphertext before caching it,
  with a three-state verdict so a fresh codex is never locked out and a
  broken verifier fails open.
- A **write-time invariant** at the persist boundary refuses to persist any
  newly-introduced secret that does not open under the current password.
  Codices that already contain one stay writable — otherwise the repair
  itself could never run.
- `findStaleSecrets` (read-only) detects them; `resealStaleSecrets` repairs
  them, refusing a reversed repair and verifying each re-sealed field
  round-trips before discarding the only copy of the original.

### Also

- Determinate progress on every long phase — backup, repair, unlock, restore
  and re-seal are each ~105 PBKDF2-SHA512/600k derivations, previously silent.
- **Restore Legacy**: when new-codex seed words are also a valid koala (BIP39)
  mnemonic, optionally install the legacy koala seed derived from the same
  words as "Former Codex Prime Seed" — non-prime, no locks written, the
  existing undeletability rule governs.
- **Permaweb upload history** read from Arweave itself, so it works with no
  Codex Identity and no chain registration.
- `changeCodexPassword` now mirrors re-keyed `arweaveSeeds` into state; they
  were persisted but left stale in memory for the rest of the session.

## 1.8.1 — 2026-11-27

**PATCH — critical. The migration engine sent `C_RotateStoa` a BARE public key
where an account string was required, and the chain accepted it.** Anyone who
ran the 1.8.0 migration with a `stoic` seed now has an Ouronet account naming
a payment-key account nobody holds the keys for. Upgrade before running the
chain again.

### What went wrong

```
(ouronet-ns.TS01-C1.DALOS|C_RotateStoa "Ѻ.<patron>" "Ѻ.<account>"
  "225eb6d1b11f637b7f6014d9dd4ad5630d157540ef0fc47ce198bc6407ba8d28")
                                     ^ should have been k:225eb6d1…
```

`225eb6d1…` and `k:225eb6d1…` are different accounts. Nothing rejected it: a
bare 64-hex string is a syntactically legal account name.

`paymentKeyAccountString` branched on `seedType`, citing
`codex-ouronet/src/state/store.ts:2680` as "the source of truth, mirrored
exactly". **That line sets the `main` field of a newly created SEED** — not the
payment-key account argument of `C_RotateStoa`. A rule about one thing was
copied onto another and documented as researched, which stopped anyone
re-checking it.

The engine always writes a `k:` account from a single derived key. The
`seedType` parameter is **removed**, not ignored: a parameter that cannot
legitimately change the result is exactly how this was written.

### A second instance, also live

`@ancientpantheon/codex/ouronet`'s exported `components/RotatePaymentKeyModal`
validated its input as 64-hex and spliced it straight into `C_RotateStoa` —
**not** seed-type conditional, so EVERY rotation through that public component
put a bare account on chain. Its own spec pinned that as correct. Now converted
through the one shared function.

### Why only this step

The same address feeds the drain, the urSTOA move and the re-stake. Those were
saved by accident — each of those builders already refuses a non-`k:` or
non-existent receiver. `C_RotateStoa` was the only emitter with no
account-shape check, so one is added at the single place the argument is
interpolated: it rejects a bare 64-hex key and a blank, and deliberately lets
`c:`/`u:`/`w:`/named accounts through, because a user nominating an account
they hold is not the engine's business.

### Recovery

This release cannot un-rotate an account. If you ran 1.8.0's chain with a
`stoic` seed, check your account's payment key: if it is bare hex, rotate it to
the `k:`-prefixed form of the same key using the manual Rotate Payment Key
modal, which accepts the account form directly.

## 1.8.0 — 2026-11-27

**MINOR — the migration transaction engine. One press sends every on-chain
change a settled plan still owes, in order, without stopping to ask.** Until
now the Codex could tell you which key changes you owed and refused to seal
until they were done, but nothing could send them.

### The chain

```
A(1..9)  consolidate native STOA, chains 1-9 -> chain 0   (9 cross-chain flows)
C        Collect + Unstake urSTOA, ONE sponsored transaction
B        drain native STOA, chain 0, old key -> new key
D        move urSTOA, old -> new
E        re-stake urSTOA on the new key
F        rotate payment key   (TS01-C1.DALOS|C_RotateStoa)
G        rotate guard, LAST   (TS01-C1.DALOS|C_RotateGuard)
         or, for an update-keyset-* choice, define-keyset instead
```

The guard goes last because rotating it changes who can sign; everything
before it is authorised by the guard you have today. The drain precedes the
payment-key rotation because A-E are signed by the OLD payment key, which F
re-points away from.

### Resume reads the chain; it does not replay a cursor

Every step is a predicate over live chain state, so the chain is idempotent:
press again after a crash and it skips whatever already landed. A durable
cursor fails in exactly the case that matters — a transaction lands and the tab
dies before the write, and replay re-sends money. `execution.steps` records
what happened and is authoritative for NOTHING.

### The keyset update is now a real step

`define-keyset` executes when the account's guard is a keyset-ref and the codex
can satisfy that keyset's current predicate. When it cannot, the chain refuses
BEFORE starting anything and offers two ways on: supply the missing private
keys, or forfeit and let the rest run. That resolution happens before the
press, so the loop still never prompts. It is **self-paid** — the Ouronet gas
station cannot sponsor a `define-keyset`.

### Found by building, not by review

A guard-only press would have consolidated nine chains and UNSTAKED the vault
to move funds to a destination that did not exist. `coin.C_URV|Collect` pays
out native STOA, not urSTOA, so collecting would have stranded it on a key the
next step was about to orphan — the chain reordered. A Collect with zero
rewards fails the whole transaction. An empty guard list would have written an
empty keyset and locked the reference out of its owner's reach permanently.

### Also in this release — failure made legible

Six bugs found by running real legacy codexes. A wizard probe that spun
forever; a repair that reported success while skipping, and could overwrite the
only copy of a key; a field renamed (`kadenaLedger` -> `stoaChainLedger`) with
no migration, invisible on all seven real codexes tested; two more places where
array position stood in for identity, one of which would have locked the wrong
payment key; and a crypto library's internal string shown raw where
"encrypted with a different password — the data is intact" was the truth.

## 1.7.0 — 2026-11-19

**MINOR — unbreaks browser consumers. `@ardrive/turbo-sdk` is removed
entirely, and the guard that should have caught it now RESOLVES instead of
grepping.** A Next 16 / Turbopack consumer could not build against 1.6.0:
`the chunking context does not support external modules (request:
node:stream/promises)`.

### The cause was dead code

`@ardrive/turbo-sdk` was referenced exactly once in the monorepo —
`loadTurbo()` in `codex-arweave`'s `panel/lazyDeps.ts` — and **nothing called
it**. Its own doc said it existed to "prove Turbo is reachable exclusively
behind a dynamic `import()`", and `e4-treeshake-bundle`'s assertion (d) held
it in place by asserting Turbo *is* present. A function that existed to
demonstrate a property, plus a test pinning it there, broke every browser
consumer. The real upload path is `arbundles` ANS-104 via `arweave-core`,
which has zero turbo references.

The reported fix was to import `@ardrive/turbo-sdk/web`. **Measured, that does
not work**: turbo's own `lib/esm/common/{http,events}.js` import `node:stream`
and `stream`, and `@dha-team/arbundles`' web build imports `stream`/`crypto`.
The web subpath shares the Node-dependent common layer, so that one-liner
would have reproduced the same failure on a different specifier. The
dependency is deleted instead.

A dynamic `import()` is not an escape hatch — the bundler must still RESOLVE
the specifier and emit a browser chunk for it.

### BREAKING IN THEORY

`loadTurbo` and the `TurboSdkModule` type no longer exist on
`@ancientpantheon/codex/arweave`. Shipped as a MINOR deliberately: the export
had no callers, loaded an SDK nothing in the package used, and merely having
it in the graph broke any browser consumer's build — so it cannot have been
used successfully. If you import it, delete the import.

### The guard is the point

This bug class has now shipped twice (1.5.3 fixed the identical thing for
`arbundles`). Both existing guards were structurally incapable of catching it:
the CI check greps our own `dist/`, but turbo-sdk is EXTERNAL and its bytes
are never emitted there; the treeshake test runs at `platform: "node"`,
externalizes builtins by construction, and measures tree-shakeability, which
is orthogonal to resolvability.

`scripts/browser-safety-guard.mjs` now bundles **every entry of the published
exports map** at `platform: "browser"` and fails on any unshimmable Node
builtin. It was proven RED against the pre-fix tree, and mutation-tested —
re-introducing blanket externalization turns its own spec red. It replaces the
grep in CI, and is allow-list shaped so the next unanticipated Node-ism fails
by default rather than having to be predicted.

### Three more consumer-facing bugs the guard found

- **`@ouronet/dalos-crypto` peer floor raised `>=4.4.0` → `>=4.5.1`.** `dist`
  imports the `/chainweb` subpath, which only exists from 4.5.1 — a consumer
  on 4.4.0 had an unresolvable import.
- **`node:sqlite` shipped as `import("sqlite")`.** tsup normalises `node:x` to
  `x` under `platform: "browser"` *before* consulting externals, so
  `SqliteLibraryStore.open()` threw its "requires Node >=22.5" message even on
  a Node 24 host. The specifier now lives in a const, opaque to that rewrite.
- **`codex-ouronet` never copied `src/ui/tokens.css` to `dist/ui/tokens.css`**,
  which `CodexModalShell` imports — any clean rebuild broke the package.

### `ui.css`

The bundler concatenated two member sheets that each open with the same
Google-Fonts `@import`, leaving the second copy **after ~95 lines of rules** —
invalid per spec, dropped by browsers, a warning or hard error in Turbopack
and Lightning CSS. `@import`s are now hoisted and de-duplicated.

**Still unfixed, and you may still need a patch:** ~200 Tailwind utilities
(`.flex`, `.hidden`, `.border`, …) ship unscoped and can override your own
identically-named classes by load order. Both obvious fixes were disproven by
measurement — `important: '.codex-ui'` emits DESCENDANT selectors but 34
`createPortal` sites render our UI outside the root, and `:where()`/`@layer`
would place us below your *preflight* too, killing every border in our UI on
exactly the Tailwind consumers it targets. Only `prefix` works (~527 call
sites); it is tracked as its own task.

### Not a Codex requirement

`engines.node` is `>=20` in every package here, including shipped 1.6.0.
Nothing in this repo or its dependency tree asks for Node `>=22.12`.

## 1.6.0 — 2026-10-15

**MINOR — `ChangePasswordCard` gets live progress reporting + per-field
password visibility, bundled from `codex-ui` 0.11.0. Plus a codec
landmine fix from `codex-core` 0.6.1.** Both came from a real downstream
consumer (OuronetUI) reporting a permanently-stuck "Submitting…" button
and an unrelated `codexIdentity` reader/writer contradiction found while
debugging it.

- **`ChangePasswordCard`** (`@ancientpantheon/codex/ui`): `onChangePassword`
  may now optionally receive a second argument, `onProgress: (step:
  string) => void` — the same shape the consumer's own password-rotation
  code already used internally elsewhere. Fully backward-compatible; a
  consumer ignoring the second argument sees no change. This package never
  owned the re-encryption loop itself (only the form), and its
  `try/catch/finally` was already correct — the gap was no way for a
  legitimately slow, multi-entity re-encryption to report where it
  actually is, indistinguishable from a dead UI. Also: each of the three
  password fields (Current / New / Confirm) now has its own independent
  show/hide toggle.
- **`codexIdentity`** added to the codec's top-level field allow-list
  (`deserializeCodex`) — closes a reader/writer contradiction where
  `codex-arweave`'s Arweave-backup lineage tagging read a field the shape
  gate didn't recognize. No behavior change for any backup produced
  today (the writer still never emits the field — a deliberate privacy
  decision); this only prevents a future hard-fail if it ever does.

`arweave-core`/`codex-arweave`/`codex-ouronet` unchanged this release —
the still-in-progress legacy-prime-migration wizard work is deliberately
**not** included here; it ships separately once complete.

## 1.5.3 — 2026-10-15

**PATCH — critical fix: `./arweave` could not be bundled for the browser,
bundled from `@ancientpantheon/codex-arweave` 0.9.2.**

A real downstream consumer (OuronetUI) reported this package's `./arweave`
entry failing a production `vite build` since 1.5.x, shipping a temporary
consumer-side workaround (Node-builtin shims) in the meantime — invisible to
`tsc --noEmit`/`vitest` (both passed), only a real bundler catches it. Two
root causes, confirmed by reading the actual published tarballs and the
consumer's own detailed trace, not inferred:

1. **`arbundles` resolved to its Node build, not its browser build.**
   `codex-arweave`'s dynamic `await import("arbundles")` took the Node ESM
   build under this package's bundler (which doesn't apply the "browser"
   exports condition by default), inlining `fs`/`stream/promises` into this
   package's own dist. Fixed at the source: both call sites now import
   `"arbundles/web"` explicitly — the real published browser build, same
   signing surface, independent of any bundler's platform configuration.
2. **One layer deeper: `axios`.** Pulled in transitively via `arbundles` →
   `@ethersproject/providers` → `axios`, which has its own correct `browser`
   field remapping its Node HTTP adapter (the actual source of the `http2`
   import that broke the consumer's build) to a no-op — but this package's
   bundler (tsup/esbuild) wasn't honoring that remap either. Fixed in
   `tsup.config.ts`: `platform: "browser"` activates it, paired with an
   explicit `external` list for the Node builtins that DO have real browser
   polyfills (`crypto`, `stream`, `buffer`, `events`, `util`, `path`, `http`,
   `https`, `zlib`, `url`) so the build doesn't hard-fail on those — only the
   genuinely unpolyfillable ones (`fs`, `http2`, `stream/promises`,
   `child_process`) are left to fail loudly if anything reintroduces them.

Verified against the exact reproduction the consumer provided: `grep -rlE
"from '(fs|http2|stream/promises|child_process)'" dist/` is now clean across
all 5 published entries (`.`, `./provider`, `./hooks`, `./ouronet`,
`./arweave`). This exact check now also runs in CI on every tagged release.

Also: `@ancientpantheon/arweave-core` is now declared in `peerDependencies`
(was `dependencies` only) — the same consumer hit it installing TWICE
(codex wanting `^0.5.0`, their own direct `^0.3.0` declaration, npm nesting
both rather than deduplicating or warning). Kept in `dependencies` too, so a
consumer who never declares it themselves still gets a working install with
no extra setup.

`arweave-core`/`codex-core`/`codex-ui`/`codex-ouronet` otherwise unchanged
this release.

## 1.5.2 — 2026-10-14

**PATCH — relicensed Apache-2.0, and bundled from `@ancientpantheon/
codex-ouronet` 1.1.3.**

- **Licensing.** This package (and every member bundled into it) was
  `UNLICENSED` — a placeholder from before the first public release,
  carried forward by mistake into a package actually published on
  npmjs.com, where `UNLICENSED` means no rights are granted to use it at
  all. Relicensed Apache-2.0: the root `LICENSE` and each package's own
  `LICENSE` now carry the real license text (npm does not pick up a
  monorepo root `LICENSE` automatically, so it's copied into each
  published package directory too), and every `package.json`'s
  `"license"` field now says so.
- **`@ouronet/talos-registry` bumped to `^2.3.0`**, re-synced against a
  live mainnet redeploy of the AQP-POOL reassign-beneficiary surface.
  See `codex-ouronet`'s own changelog entry for the full detail,
  including confirmation that none of the renamed entrypoints were ever
  referenced by this package. `arweave-core`/`codex-core`/`codex-ui`/
  `codex-arweave` unchanged this release.
- **Publishing infrastructure only, no package-code change:** this
  package's own CI publish pipeline now authenticates to npmjs.org via
  Trusted Publishing (OIDC) instead of a long-lived token, which had
  expired. Not visible to consumers of this package in any way.

## 1.5.1 — 2026-10-13

**PATCH — bundled from `@ancientpantheon/codex-arweave` 0.9.1.** The
Codex ID page, finalized: its explainers are now three tabs instead of
one long wall, the backup action is correctly gated on eligibility and
opens as a real popup, the eligibility explanation is corrected against
direct owner clarification, and the page now fills the available width.
See `codex-arweave`'s own changelog for full detail. `arweave-core`/
`codex-core`/`codex-ouronet` unchanged this release.

## 1.5.0 — 2026-10-12

**MINOR — bundled from `@ancientpantheon/codex-arweave` 0.9.0.**
Arbitrarily-large folder uploads now work end to end in a real browser,
not just in tests: a selection too big for available disk space
automatically splits into the minimum number of sequential bundle
uploads, resumes correctly after a real interruption, and shows a
whole-sequence progress view. Two new in-app informatics sections (one
on the Upload page explaining the upload mechanics, one expanding the
Codex ID page's backup-encryption explainer with the real dual-unlock-
path and PIN mechanics). `CodexIdPage` is now a standalone, independently
mountable export (`@ancientpantheon/codex/arweave`'s `panel` surface),
so a consuming host can give it its own top-level entry point instead of
only reaching it through the Arweave panel's internal tabs. See
`codex-arweave`'s own changelog for the full detail, including a real
bug found and fixed via real-browser verification (resumability was
silently unreachable through the production host wiring). `arweave-core`/
`codex-core`/`codex-ouronet` unchanged this release.

## 1.4.1 — 2026-10-12

**PATCH — critical fix, bundled from `@ancientpantheon/codex-ouronet`
1.1.2.** Rotate Payment Key and Rotate Guard both failed on every real
attempt ("Simulation failed... Keyset failure"). Root cause: both modals
signed with an unresolved local guard reference instead of the real
on-chain keyset. See `codex-ouronet`'s own changelog entry for the full
evidence chain. Fixed; both actions now sign correctly.

## 1.4.0 — 2026-10-08

**MINOR — "Export Library" button.** The Library view gains an Export
action that downloads a JSON file listing every item currently in your
Library — across every configured Arweave account and every page, not
just what's visible right now — with each item's filename, its real
Arweave access link (correctly composed for a file that's part of a
bundled upload, not just a bare manifest link), id, owner address,
content type, confirmation status, and upload grouping. Built for the
real workflow of uploading a large batch of files (e.g. NFT images) and
then needing every filename→link pairing to construct the on-chain
metadata-update transactions afterward, without manually copying links
out of a paginated list one at a time.

## 1.3.0 — 2026-10-08

**MINOR — Codex ID page, and a whole-codex Arweave backup encryption
engine.**

A new "Codex ID" page/tab in the Arweave panel: live eligibility status
(reusing the existing seed-words-restore eligibility detector), two
plain-language explainer sections (how the backup/encryption/PIN system
works; what the migration wizard will do and why), and the real "back up
this codex to Arweave" action.

The backup mechanism itself is rebuilt as a dual-key envelope, replacing
the previous password-recovery-tag scheme entirely (no real backup was
ever made under the old scheme, so this is a full replacement):

- A fresh, random, one-time key ("IDEK") re-encrypts every individual
  secret in the export. A second fresh, random, one-time key ("EDEK")
  then encrypts the *entire* re-encrypted result as one single opaque
  block — so the public, permanent Arweave record reveals nothing about
  the backup's shape (how many accounts, how many seeds), not just the
  individual secret values.
- Either of two independent real secrets unlocks it: your **Master Seed**
  words, or your **Codex Identity**'s Standard half. Either alone is
  sufficient — losing access to one doesn't lock you out if you still
  have the other.
- Either source can additionally be protected with an optional, strictly
  opt-in **Arweave-PIN** (a 6-to-15-digit number deriving a real RSA-4096
  keypair at your chosen position — a real brute-force-resistance
  property, ~6.7 seconds per guess, not just an inconvenience). A PIN'd
  source never also carries its unprotected default wrap — the PIN is
  not optional-on-top, it replaces the default for that source. Forgetting
  a PIN is exactly as unrecoverable as losing your seed words: no reset,
  ever, and the UI says so plainly.
- The restore side determines whether a PIN is needed from the upload's
  own tags, before ever prompting — never discovered via a failed blind
  attempt.
- `Codex-Form-Version` (the codex's real shape-version constant) replaces
  a timestamp-derived tag on backup uploads specifically.
- The full procedure — both keys, both default sources, the PIN path, all
  8 wrapped-key tags, the exact wrap/unwrap order — is documented to
  reimplementable detail in `ARWEAVE_TAG_SCHEMA.md`.

**A real, separate bug was found and fixed** while verifying the above
end to end in a real browser (not just at the unit-test level, where
every existing test injected an already-correctly-shaped fake bitstring
and so never caught this): a codex kickstarted with fresh custom words
stored the wrong secret representation internally, under a mismatched
label, which made every real bitstring re-derivation downstream —
including this new backup feature, but also anything else relying on the
same derivation — fail outright for a freshly-created codex. Root-caused
via a disciplined evidence-based investigation (not a guess) and fixed at
the source; a codex kickstarted before this fix now gets a clean
"not eligible" result instead of a crash (never a silently wrong or
undecryptable backup) — restoring such a codex to full eligibility is
its own, separate, not-yet-built migration step.

**Known gap, not yet built, flagged honestly**: there is still no UI to
*restore* a codex from one of these Arweave backups — only to create one.
The underlying decrypt/restore function is built and tested; the "type
your seed words, set a new password" UI flow to reach it does not exist
yet anywhere in this codebase.

`codex-ui` unchanged this release. See `arweave-core`/`codex-core`/
`codex-ouronet`/`codex-arweave`'s own changelogs for implementation
detail.

## 1.2.1 — 2026-10-08

**PATCH — two real-world wiring gaps fixed, found from an owner bug
report.** A real attempted upload of a large folder was blocked by a
false "your browser doesn't support this" message and the old 2 GiB
fallback cap, on a genuinely capable browser. Root cause: the Upload
Wizard's own browser-support check (used only to decide what the
Files-step banner says and whether the fallback cap applies) ran on the
main document thread, where the underlying storage API is spec'd to
always throw — so it reported "unsupported" in every browser,
unconditionally, regardless of real capability. The real upload path
itself was unaffected (its own equivalent check already correctly ran
inside a Worker) — only this one UI-level check was missed. Fixed by
moving it into a dedicated Worker too.

While fixing that, found a second, larger gap: the real app's panel
component never actually passed the "Test this upload" dry-run feature
(from 1.2.0) down to the Upload Wizard at all — that button, and the
corrected browser-support check above, have never been reachable by a
real user since 1.2.0 shipped, despite being fully built and verified in
isolation. Both are now wired through and re-verified end to end through
the real, unmodified app — not a test harness — in a real browser: the
Test button is visible, a real dry run returns a real pass/fail result,
and the support banner reflects genuine capability.

## 1.2.0 — 2026-10-05

**MINOR — streaming (arbitrary-size) Arweave uploads; the 1.1.0 release's
temporary 1 GiB cap is gone.** The previous release's in-memory upload
engine (full payload held in memory, roughly twice over, until posted)
now has a streaming counterpart that assembles each file into an
OPFS-backed bundle file incrementally, computes its Merkle `data_root` in
a streaming pass, and posts in bounded 256 KiB windows — all inside a
dedicated background Worker, since the browser storage APIs this needs
are Worker-only by spec. Applies to BOTH encrypted and unencrypted
uploads: encryption is now itself chunked (AES-GCM per chunk, a new
envelope version), so an encrypted upload no longer needs its whole
plaintext resident either. Every already-uploaded encrypted item keeps
decrypting exactly as before — the old envelope is untouched. Interrupted
uploads persist a resume checkpoint to IndexedDB and continue correctly,
proven via a full hypothesis-ranked debug investigation after an early
real-browser test reported an apparent resume-corruption bug; the actual
root cause turned out to be in the new testing harness's own gateway
stand-in (recording posted chunks by arrival order instead of by their
real `offset`, so an idempotent retry looked like a duplicate) — the
upload engine itself was correct throughout. A second, genuine, narrow
-window bug (a checkpoint could regress on a network-level retry) was
found during the same investigation and fixed separately, with its own
regression test.

The Upload Wizard gains: a persistent, live-updating progress indicator;
a plain-language disclaimer banner describing the new pipeline, linking
to a new in-app documentation page; and a second button, **"Test this
upload (free — runs locally, nothing is sent to Arweave)"** — runs the
real selected files through the real streaming engine against a
production-code (not test-only) local no-op gateway with zero network
reachability, deliberately interrupting and resuming itself to exercise
the resumability guarantee, then independently verifies the result
(Merkle-proof validation via `arweave-js`'s own code, a decrypt
round-trip check for encrypted files) rather than trusting this
package's own code — proven, via a deliberately-corrupted test input, to
actually report failure rather than always rubber-stamping success.

Ships a new normative reference document inside this package's own
tarball: `ARWEAVE_STREAMING_UPLOAD_ARCHITECTURE.md` — a full technical
walkthrough of how the streaming pipeline is built, for anyone extending
or auditing it.

See `@ancientpantheon/arweave-core`'s own 0.4.0 changelog entry for the
new streaming chunk-boundary/Merkle-root/transaction-creation primitives
this release builds on. `codex-core`/`codex-ui`/`codex-ouronet` are
unchanged this release.

## 1.1.0 — 2026-10-02

**MINOR — native Arweave upload, Library, and account-safety engine.**
Replaces the Turbo-bundler upload path with a native, self-posted ANS-104
bundle/single-file engine (chunked, resumable uploads), a full tag schema
with independently versioned encryption and schema axes
(`ARWEAVE_TAG_SCHEMA.md`, now shipped in this package), and a redesigned
Upload Wizard + Library UI (category-grouped, collapsible, paginated,
compact rows with copyable links). An Ouronet account that has ever
encrypted a confirmed Arweave upload is now non-removable end to end. A
fresh codex auto-installs a Prime Arweave seed sharing origin words with
its Prime Ouronet account, making it eligible for seed-words-only restore
by construction. Also ships a generic backup-divergence `beforeunload`
guard and a sanctioned `requestLogout()` confirmation flow
(`SESSION_LIFECYCLE_CONTRACT.md`, now shipped in this package) — a UX
convenience, explicitly not a funds/safety mechanism. A 1 GiB
total-upload-size cap is enforced pending a streaming/OPFS-based upload
architecture needed for larger sets. See
`@ancientpantheon/arweave-core`'s own changelog for the upload-engine
detail (`codex-core` unchanged this release).

## 1.0.1 — 2026-09-30

**PATCH — new `IMPORT_EXPORT_CONTRACT.md`, shipped inside this published
package's own tarball, as the single normative written contract for the
Codex JSON wire schema and the only sanctioned import/export functions
(`useCodexBackup`'s `importFromFile`/`importFromCloud`/`exportForCloud`/
`downloadAsJson`). Written directly in response to a real production
incident: a host app hand-parsed a Codex JSON export using invented field
names instead of calling the sanctioned hook, silently dropped the entire
Arweave-seed keyring, and appended 34 duplicate pure-key entries because it
never reset prior state before importing. The document also names, and
explains why it must never be copied, `codex-playground`'s dev-tool-only
pre-mount snapshot-seeding shim — the one path in this repo that looks
similar to a real import but isn't one.**

**PATCH — bundles `@ancientpantheon/codex-ui@0.9.1`, which fixes a real bug
found while writing the contract document above: `useCodexBackup`'s
`importFromCloud` was not preserving a live `foreignKeys` keyring when an
imported backup omitted the field, unlike the identical fallback discipline
already correctly applied to `arweaveSeeds`/`watchList`. A backup written
before foreign keys existed could silently wipe a live foreign key on
restore. See `@ancientpantheon/codex-ui`'s own changelog for detail.
(`codex-ouronet`/`codex-core`/`arweave-core`/`codex-arweave` unchanged.)**

## 1.0.0 — 2026-09-28

**MAJOR — first stable release. Real Kadena mainnet sends now work end to
end (same-chain and cross-chain), a critical StoaChain signing bug that
would have failed every native Send on-chain is fixed, and both chains'
cross-chain flows now show real progress instead of going silent for
minutes at a time. See `@ancientpantheon/codex-ouronet`'s own changelog
for the full root-cause detail on each fix — `codex-ouronet` release
only (`codex-ui`/`codex-core`/`arweave-core`/`codex-arweave`
unchanged).**

## 0.19.0 — 2026-09-27

**MINOR — the pre-ZBOM tooltip: hover any button that opens a ZBOM to see
the function it will call, its live-registry-resolved preview parameters,
and a real cost preview, before the modal opens. Also covers the 5 native
STOA (`coin.*`) launchers with a distinct gold-bordered card (no fabricated
cost preview — natives are never priced by the registry), and a cycling
tooltip for a launcher that fronts a runtime choice between several
possible calls (Send, Transfer UrStoa), instead of naming only one. Plus a
new optional `consumerName` prop on `CodexProvider` (default `"Codex"`) so
an embedding app can identify itself to the per-consumer settings registry.
See `@ancientpantheon/codex-ouronet`'s and `@ancientpantheon/codex-ui`'s
own changelogs for the full detail — no hand-built Pact string anywhere in
this feature, talos-registry-native throughout except where `coin` itself
is root-namespace and was never in the registry to begin with.**

## 0.18.0 — 2026-09-27

**MINOR — fixes a bug that broke every Pythia (and any other headless
automaton) deploy consuming `@ancientpantheon/codex@latest` whenever the
codex held a Stoa Dalos ("stoic") seed: a stale internal type mirror
(`StoaChainSeedType`) hadn't been updated when this package's `SeedType`
gained the "stoic" member, so a real snapshot with a stoic seed failed to
typecheck against the headless resolver's own advertised input type. See
`@ancientpantheon/codex-ouronet`'s and `@ancientpantheon/codex-core`'s own
changelogs for the full root-cause and fix. No behavior change for any
existing seed type or resolver path — this closes a compile-time gap, with
a compiler-enforced guard against the wrong-key-derivation failure mode a
naive fix would have risked, plus a new test that fails the build if the
two seed-type unions ever diverge again.**

## 0.17.0 — 2026-09-27

**MINOR — real Kadena balances, made reliable, plus the first slice of the
`@ouronet/talos-registry` migration. Kadena balance reads went from "spins
forever, then shows empty for accounts confirmed funded" to working, via
four distinct real bugs found and fixed in sequence (no timeout on the raw
Pact read, exception details being discarded, a widely-cited "official"
Kadena endpoint that turns out not to exist, and a hairpin-NAT limitation on
our own node) — resolved by adding a pluggable balance-source seam that
defaults to a REST gateway (HTTPS, stable DNS, CORS-open, no LAN dependency)
while keeping the direct Pact-node path available as a selectable
alternative. The Kadena-mode explorer link now actually points at the
Kadena explorer (denascan) instead of silently staying on Stoa's, and
balance totals say "KDA" instead of a hardcoded "STOA". Separately, this
release adds `@ouronet/talos-registry` as a `^1.1.0` peer dependency and
migrates the Pythia dual-link/link/deploy-API-key call builders onto its
`buildCall`/`buildPreviewCall` — call construction that renders from the
real deployed contract surface and throws loudly on any name/arity mismatch,
closing a real bug class (3 of the 4 migrated entrypoints have a preview
whose declared parameters differ from their execution's). **Consumers must
add `@ouronet/talos-registry` `^1.1.0`** alongside the existing
`@ouronet/ouronet-core`/`@ouronet/dalos-crypto`/`@stoachain/*` peers — see
`@ancientpantheon/codex-ouronet`'s own CHANGELOG for the full technical
account, including the two remaining topics of the talos-registry migration
not yet shipped. New capability + bug fixes, no breaking changes beyond the
new required peer. `codex-ouronet` release only (`codex-ui`/`codex-core`/
`arweave-core`/`codex-arweave` unchanged).**

## 0.16.0 — 2026-09-26

**MINOR — the Kadena switch + read functions. Owner directive: "how do i
switch to kadena when i have chainweb as selected blockchain?... lets wire
first the kadena switch, and read functions." A new "Network: Stoa | Kadena"
control on the Blockchain Accounts panel switches the Accounts balance data
source to REAL Kadena mainnet, read via hand-built Pact constructors
(`coin.get-balance`/`coin.details`) that bypass `@stoachain/stoa-core`'s
`pactRead` entirely — confirmed that package hardcodes every transaction's
Pact `networkId` to `"stoa"` with no override seam, which a real Kadena
mainnet node would reject regardless of host. Signing/writes against Kadena
are explicit, separate future work — this round is reads only. New
capability, no breaking changes. `codex-ouronet` release only (`codex-ui`/
`codex-core`/`arweave-core`/`codex-arweave` unchanged). See
`@ancientpantheon/codex-ouronet`'s own CHANGELOG for the full technical
account.**

- New `kadena/kadenaReads.ts`, `connection/createKadenaConnection.ts`.
- `ChainwebPanel` gained the Network switch; `StoaAccountsTab` gained an
  `activeNetwork` prop that swaps the balance source, morphs the Stoa/UrStoa
  pill to Kadena naming (disabling UrStoa, which has no Kadena equivalent),
  and hides the not-yet-wired Send action in Kadena mode.
- The Network settings tab gained a third row for the Kadena node URL,
  defaulting to the real public `https://api.chainweb.com`.

## 0.15.0 — 2026-09-26

**MINOR — the Codex Info panel gained a "Codex Form" product version
("1.0.0") and a "Blockchains Supported" breakdown (Arweave, Stoa-Chainweb,
Kadena-Chainweb); the Chainweb rail tab now displays as "Stoa-Chainweb".
Owner ruling: "schema version reads 0, now that we settled the form with
foreign blockchain integration on arweave, id say lets name it version
1.0.0... i think the info needs now a breakdown on blockchains." New
capability, no breaking changes. `codex-core` + `codex-ui` + `codex-ouronet`
release (`arweave-core`/`codex-arweave` unchanged). See each member
package's own CHANGELOG for the full technical account.**

- `codex-core`: new `CODEX_FORM_VERSION` export ("1.0.0") — deliberately
  separate from the at-rest schema-migration counter, not a repurposing of
  it.
- `codex-ui`: `ForeignChainsTab` gained an optional `chainLabels` prop (id →
  display-label override), fully backward compatible.
- `codex-ouronet`: `CodexInfoCard` shows the new "Codex Form" row + the
  3-chain breakdown; `CodexTabs` threads the new `chainLabels` prop through
  to relabel the Chainweb rail as "Stoa-Chainweb" (the underlying rail id
  is unchanged). Kadena-Chainweb is listed as a supported chain-identity
  now; the actual chain-switcher mechanics are explicit future work.

## 0.14.1 — 2026-09-26

**PATCH — the Advanced settings page's Apollo Curve section retired as a
misleading toggle. Owner ruling: Apollo (₱./Π.) has graduated from
experimental to always-on — it represents both Pythia API keys and Codex
halves — so the settings page must stop presenting it as something the
user can enable/disable. `ExperimentalCurvesCard` (`codex-ui`) is now a
static "Graduated · Always On" status display instead of a live toggle
button; the Advanced tab's wrapping section (`codex-ouronet`) relabeled
from "Experimental Curves"/"observational" to "Apollo Curve"/"graduated".
No behavior change to account creation itself — Apollo was already
unconditionally offered in Spawn Account before this release, only the
settings-page COPY was still implying otherwise. `codex-ui` +
`codex-ouronet` release (`arweave-core`/`codex-arweave` unchanged).**

## 0.14.0 — 2026-09-26

**MINOR — cross-checked an incoming "16 of 20 chain calls are broken" handoff against
`codex-ouronet`'s 0.13.2 fixes (all 16 already fixed; one handoff claim was itself
wrong, corrected with live-chain evidence), then ported the handoff's own suggested
verification tooling into `codex-ouronet`: a Pact signature manifest generated
straight from the `.pact` sources, a live hover `ExecutionTooltip` built on it (shows
a button's real on-chain function + parameters + live cost preview before it's
pressed — desktop only), and an offline `dist/`-scanning checker. New capability, no
breaking changes. `codex-ouronet` release only (`codex-ui`/`arweave-core`/
`codex-arweave` unchanged). See `@ancientpantheon/codex-ouronet`'s own CHANGELOG for
the full technical account.**

- `ExecutionTooltip` wired into `Zone2Wrapper` (universal baseline coverage across
  every ZBOM modal) and, with full argument-alignment + live preview, into Release
  and Register StoicTag's Execute buttons as the flagship demonstration.
- `scripts/generate-pact-signatures.py` / `scripts/check-call-sites.py` — new
  developer tooling, not part of the runtime bundle.

## 0.13.2 — 2026-09-26

**PATCH — the "complete rehaul of all Ouronet code" round: confirmed AND
fixed 9 distinct broken/disabled execute paths in `codex-ouronet`, each
independently re-verified against LIVE mainnet chain state
(`describe-module`) rather than source-tree greps or prior handoffs — the
deployed Ouronet Pact contracts underwent a full "patron/executor canon
2.2" rehaul (2026-09-22) that no static check could see. Triggered by an
owner report that Release StoicTag's execute STILL failed after the 0.13.1
guard-resolution fix. `codex-ouronet` release only (`codex-ui`/
`arweave-core`/`codex-arweave` unchanged). See
`@ancientpantheon/codex-ouronet`'s own CHANGELOG for the full technical
account.**

- Fixed the StoicTag execute crash itself (Release/Register both sent a
  stale, pre-rehaul argument shape to the now-deployed contract — reproduced
  the owner's exact error text live before fixing).
- Fixed `RegisterStoicTagModal`/`RenameDualLaneModal`/`ActivateApolloPythiaKeyModal`'s
  shared patron payment-key lookup (a retired chain function).
- Fixed `RotateGuardModal` (was permanently disabled) and `RotatePaymentKeyModal`
  (was permanently disabled, masking a second EXECUTE-level bug underneath).
- Restored the Link / Revoke Dual API Key INFO previews, previously removed
  for lack of a confirmed on-chain name — now confirmed and reconnected,
  with Revoke's real IGNIS fee showing again instead of an estimate.
- A full re-scan of every on-chain call this package's `src/` makes now
  resolves cleanly against mainnet — zero unresolved symbols, down from 3.

## 0.13.1 — 2026-09-25

**PATCH — fixes a second bug in the Release/Register StoicTag execute flow
that the 0.13.0 z-index fix had been masking: an owner-reported "unhandled
error" once the codex-unlock step could actually be reached. Root cause was
an unresolved keyset-ref guard object passed directly into the signing
step. `codex-ouronet` release only (`codex-ui`/`arweave-core`/`codex-arweave`
unchanged). See `@ancientpantheon/codex-ouronet`'s own CHANGELOG for the
full technical account.**

- `ReleaseStoicTagModal` and `RegisterStoicTagModal` now resolve both the
  patron's and the account's guard via `getStoaChainAccountGuard` before
  signing (previously only the account guard was resolved, only for Smart
  accounts, and only for display) — the same pattern already proven correct
  in `RevokeDualLinkModal`/`RenameDualLaneModal`/`LinkDualApiKeyModal`.

## 0.13.0 — 2026-09-25

**MINOR — a full wiring audit of every Ouronet execute flow, prompted by a
real reported failure: a signed action on a locked codex hung forever on
"Processing…" with no visible way to unlock. Found and fixed the root
cause (affecting ALL 12 ZBOM action modals at once) plus 4 more
modal-specific bugs, and added the first-ever direct test coverage for
every Ouronet Pact-code builder. `codex-ouronet` + `codex-ui` release
(`arweave-core`/`codex-arweave` unchanged).**

- **The dominant bug**: `CodexPasswordPrompt` (the global "Unlock Codex"
  dialog) could render invisibly BEHIND an already-open ZBOM action modal
  when a signed action triggered it on a locked codex — the modal-shell
  component both share gained an always-topmost override, fixing every
  signed action in the app at once.
- **2 modals with a permanently-disabled execute button**: `RevokeDualLinkModal`
  (a stale blocker left over from a prior fix) and `RegisterStoicTagModal`
  (an external dependency still building a broken Pact call) — both fixed.
- **2 modals with a silently-wrong cost estimate** (not blocking, but
  showing "free"/`0` instead of the real price): `ActivateStandardAccountModal`
  / `ActivateSmartAccountModal` — fixed with new local read overrides.
- **New direct unit test suite** (16 tests) locking in the exact Pact call
  every builder in `codex-ouronet` emits — the first test coverage any of
  these ever had. See `@ancientpantheon/codex-ouronet`'s own CHANGELOG for
  the full account.

## 0.12.4 — 2026-09-25

**PATCH — the last 3 `DPL-UR.URC_00*` reads in `codex-ouronet` switched to
their `P-UI-ONE` replacements, now confirmed deployed on mainnet. Fixes the
Single API / Dual API tabs, which were silently rendering the archived
read's failure as "not deployed" / "0" against real on-chain data (live
mainnet evidence: twelve registered keys and six active dual links). `codex`
-only release (`arweave-core` unchanged).**

- `getApiKeySelectorData`, `getDualApiKeySelectorData`, `getPythiaPrices`
  now read `P-UI-ONE.URC_01|ApiKeys` / `URC_02|DualLinks` / `URC_03|Prices`
  directly — same shape as before, only the module/function name changed.
- `getPythiaPrices` keeps a separate, still-unconfirmed caveat: an
  owner-side pricing-table init gap may still make it fail even with the
  correct name. See `@ancientpantheon/codex-ouronet`'s own CHANGELOG.

## 0.12.3 — 2026-09-25

**PATCH — genuine functional fix in `codex-ouronet`: 4 of the 7
`DPL-UR.URC_00*` reads are now read LIVE from `O-UI-SEVEN` directly,
bypassing the still-unpatched external `@ouronet/ouronet-core` dependency.
Ouronet Accounts tab hydration, the Stoa Accounts balance summary, and
Address Book StoicTag status resolution all read live chain data again.
`codex`-only release (`arweave-core` unchanged).**

- New package-local interim read implementations (`zbom/ouroSelectorReads.ts`)
  replace the 4 external `@ouronet/ouronet-core` calls that were still
  constructing the archived `DPL-UR.*` Pact names internally.
- The remaining 3 (Pythia registration/dual-link/pricing) are now named
  but deliberately not switched — they ship in a not-yet-confirmed-deployed
  chain release. See `@ancientpantheon/codex-ouronet`'s own CHANGELOG for
  the exact target names and flip-the-switch TODOs.

## 0.12.2 — 2026-09-25

**PATCH — corrects 0.12.1's own characterization of the seven `DPL-UR.URC_00*`
reads in `codex-ouronet`: DPL-UR is archived and these do NOT resolve on
mainnet at all. Documentation/metadata-only — no runtime behavior changes.
`codex`-only release (`arweave-core` unchanged).**

- 4 of 7 reads have a confirmed `O-UI-SEVEN` replacement, now reflected in
  this package's read registry and doc comments — but the live read stays
  broken until the external `@ouronet/ouronet-core` dependency (confirmed
  still unpatched at its latest published version, 4.6.0) ships a compatible
  release.
- 3 of 7 (Pythia registration, dual-link rows, pricing) have no confirmed
  replacement and are flagged CONFIRMED BROKEN rather than guess-renamed —
  see `@ancientpantheon/codex-ouronet`'s own CHANGELOG for exactly which.

## 0.12.1 — 2026-09-25

**PATCH — critical on-chain call-site fixes in `codex-ouronet`. Several ZBOM
reads/writes were calling functions that no longer exist (or never existed)
on mainnet, found via an external chain-symbol audit against mainnet
(measured 2026-09-25, against package v0.11.0). No public API shape
changes. `codex`-only release (`arweave-core` unchanged).**

- **`INFO_` cost-preview reads had their two name segments swapped**
  (`MODULE|INFO_Action` sent, chain wants `INFO_MODULE|Action`) — fixed for
  RegisterStoicTag, ReleaseStoicTag, DeployApiKey, and UpdateDualConsumerLane's
  cost previews.
- **Kadena→Stoa renames + a retired module**: `UR_AccountKadena`/
  `UR_AccountStoaChain` → `UR_AccountStoa`, `C_RotateStoaChain` →
  `C_RotateStoa`, and every `INFO-ZERO`-hosted cost preview (Deploy Smart/
  Standard Account, Rotate Governor/Guard/Sovereign/Payment Key) moved to
  `INFO-ONE` — `INFO-ZERO` no longer defines them.
- **Three write calls were one argument short of their declared arity**
  (Revoke Dual API Key, Rename Dual Consumer Lane, Link Dual API Key) — all
  three failed closed rather than executing with wrong authorization, but
  none executed at all. Fixed with a best-justified `executor` argument that
  is **not independently chain-verified** — see `@ancientpantheon/codex-ouronet`'s
  own CHANGELOG for the full caveat before shipping a mainnet transaction
  through these three flows.
- **Removed** two cost-preview reads that could not be verified to exist
  under any name (Link/Unlink Dual API Key) rather than guess-renaming them.
  Removing the Link preview also fixed an independent bug: the "Link
  halves" button could never become clickable at all in production, since
  it waited on that same always-failing read.
- Everything delegated to the external `@ouronet/ouronet-core` package
  (Rotate Payment Key, Rotate Guard, Activate Standard/Smart Account,
  Register/Release StoicTag's actual on-chain execute+info calls) is outside
  this repo and unchanged here — only the display-only strings shown to the
  user for those were corrected.

## 0.12.0 — 2026-09-24

**MINOR — full Pantheonic-mobile compliance across the whole packaged UI
surface, plus a wallet-sweep addition to native Arweave send. No breaking
changes.**

### Added — mobile UI parity (embeddable inside a host like OuronetUI)

The entire `CodexUiRoot` surface (`codex-ui` + `codex-ouronet`'s UI +
`codex-arweave`'s panel) now degrades correctly when embedded in a
constrained host rectangle instead of owning the full viewport — matching
the Pantheonic Mobile UI spec's container-relative framing, not just
viewport-relative. New shared primitives in `codex-ui`: a container-relative
`useIsMobile`, `SwipeDeck` (paginated/gesture panes with snap-scroll
correction), the Controls riser/drawer pattern, `EdgeRail`, and
`CodexModalShell`'s full-screen-on-mobile flip (every zbom/UrStoa/Send modal
built on it inherits this for free).

- **Chainweb (Ouronet) side** — Seed Words, Pure Keypairs, Ouronet Accounts,
  and Address Book tabs all got mobile-specific layouts: icon-only sticky
  sub-tab bars, slimmed collapsed rows (matched heights across tabs),
  responsive word grids with marquee overflow for long seed words, and —
  the headline pattern — tapping a row now opens its full detail as a
  genuine full-screen page (a `CodexModalShell` portal) instead of an inline
  expand bounded to a small on-screen zone, for seed rows, pure-key rows,
  and Ouronet account rows alike. ZBOM action modals (Rotate/Activate/etc.)
  now stack correctly ON TOP of that full-screen detail view instead of
  rendering invisibly behind it, and also go edge-to-edge full-screen on
  mobile instead of the old fixed-width desktop card.
- **Arweave side** — Pure Keys, Seeds, and Accounts panels mirror the same
  mobile patterns: icon-only seed-source buttons, portaled triple-dot row
  menus (escaping the swipe carousel's transform-clipping), full-screen
  expand for Pure Key detail (single-line truncated address, action buttons,
  then the RSA-parameter disclosure, each its own row), and 2-line compact
  account/seed rows.
- **Seed-words persistence.** Stoa Dalos and Arweave seeds can now carry a
  separately-encrypted `wordsSecret` alongside their existing derived
  bitstring secret, so a seed genuinely created from typed/generated words
  can show those same words back on later reveal — previously only the raw
  bitstring was ever recoverable.
- **The header debouncer's "What is this?" explainer**, present in the
  original OuronetUI implementation, is now wired here too: a labeled pill
  (replacing an easy-to-miss icon) opens a full-screen page explaining the
  seven-tier read taxonomy, reusing the existing Settings → Debouncer
  content. Also fixed: the debouncer's per-tier hover tooltip no longer gets
  clipped when mounted inside a bounded host rectangle (it now portals to
  `document.body` with viewport-relative positioning).
- **Playground**: a new `OuronetShellMock` testing harness (mimics
  OuronetUI's real mobile shell — 7-icon bottom tab bar, constrained
  embedded rectangle) so the mobile experience is exercised the way it's
  actually consumed, not just full-viewport standalone.

### Added — Arweave: Super Max wallet sweep

- Send AR gained a "Super Max" mode that attempts a full wallet sweep using
  the exact live network fee (no safety buffer), for the case where a user
  wants to fully empty an account.

## 0.11.0 — 2026-09-17

**MINOR — two new chain capabilities: native Arweave (balance, send, keyring,
seeds) and direct native Stoa/UrStoa movement (vault actions + send). No
breaking changes. `codex`-only release** (`arweave-core` unchanged).

### Added — Arweave: keyring, seeds, live balance + native send

- **Pure Keys** category wired end-to-end: random RSA-4096 generation via a
  Generate/Save two-step flow (free reroll before commit), PEM keyfile
  import (private+public `.pem`, cross-validated via WebCrypto, discarded
  after save) alongside JSON-keyfile import, per-row RSA parameter details,
  a balance-aware delete guard (blocks deleting a funded seedless key, warns
  on a seed-protected one), and Chainweb-style collapsible rows.
- **Seeds**: Direct Deterministic RSA Generation (BitString/Bitmap/Base-10/
  Base-49, 1024/1600-bit) alongside Seed Words Deterministic RSA Generation;
  a unified 3-tile "enter your own seed" picker (Stoa Dalos / Dictionary
  12-word / Dictionary 24-word); unified seed reveal UI with DALOS-charset
  info and a worst-case entropy preview.
- **Live balances + native AR send**: every account row shows a real
  on-chain balance (with a manual refresh control) instead of a hardcoded
  placeholder. The Send AR modal offers a "Fee Included" (typed amount is
  the total debited) / "Fee On Top" (typed amount is exactly what the
  recipient gets) toggle with an estimated-arrival line, live balance-aware
  validation, and the codex-unlock gate now pops the real password prompt
  on a locked codex instead of dead-ending on a static error.
- **Real on-chain transaction confirmation.** The send toast now polls
  Arweave's own gateway (`getTransactionStatus`, the same primitive the
  Library's upload-confirmation flow already uses) every 15s for up to
  ~10 minutes instead of guessing "done" the instant the broadcast
  succeeds, and links "View on Explorer" at ViewBlock's Arweave tx page
  with a distinct violet accent (not StoaChain's explorer/gold — the old
  link pointed an Arweave tx id at StoaChain's explorer, a dead link). The
  settled toast stays visible 10x longer, and carries an honest caption
  about third-party explorer indexing lag.
- **Balance freshness.** The Accounts view now refreshes every visible
  balance on real transaction confirmation (not just at broadcast time,
  before a debit is final) and shows a live "Updated Xs ago" label next to
  "Live balances" so staleness is never a guess.
- **Watch-list persistence.** Watched addresses (and the Prime Arweave
  Seed) now round-trip through the codex JSON backup export/import — both
  were previously dropped silently on reload. "Real" gateway mode is now
  the default (mock mode moved to Codex UI Settings, no longer shown on the
  main Accounts view), with a one-time migration off a stale local gateway
  default and a fixed "Watch" button that previously threw on first use.

### Added — direct native Stoa / UrStoa movement

- **UrStoa vault actions** on the Chainweb Accounts tab: a Stoa/UrStoa
  toggle shows liquid + staked + claimable balances (bulk chain-0 read) and
  exposes **Transfer / Stake / Unstake / Collect** as icon buttons with
  live-data tooltips; Stoa mode keeps a single Send button. Every action
  shows the standard submit/confirming/confirmed toast, and the row
  highlight now accounts for staked/claimable balances, not just liquid.
- **Native Stoa send** (`coin.C_Transfer`/`coin.C_TransferAnew`) now shows
  which of the 10 braided chains the transfer actually executes on and the
  sender's balance ON that specific chain — a balance on chain 3 doesn't
  fund a send that runs on chain 0.
- **Locked-codex fix**, applied uniformly to all six modals above plus Send
  AR: a signed action attempted on a locked codex now pops the real
  password prompt and resumes automatically, instead of showing a static
  "Codex is locked" error and dead-ending. A cancelled prompt stops
  quietly — declining to unlock isn't a failure.

## 0.10.0 — 2026-08-10

**MINOR — fixes a real transaction bug on every signed transaction; raises two
peer floors. `codex`-only release** (`arweave-core` unchanged).

### Fixed — `meta.gasPrice` was never set

All **13** signed/submitted transaction-building sites omitted `gasPrice`
entirely, so Pact's client default (`1e-8`) went out on the wire instead of the
live Yin Engine floor — under-priced commands that chainweb can reject.

`@stoachain/stoa-core@4.4.0` exports the canonical Yin Engine gas formula
(`minGasPriceAnu`, `anuToStoaNumber`, `stoaGasMeta` from
`@stoachain/stoa-core/gas`), and `CodexSigningStrategy.execute()` now performs
**one** `stoaGasMeta()` clock read per call and injects `gasPrice` +
`creationTime` into every `build(ctx)` callback, alongside the `gasLimit` it
already injected. Every site now accepts both from that ctx and spreads them
into `.setMeta({...})`, consistently — no site calls `stoaGasMeta()` or
`safeCreationTime()` itself.

This also fixes a **latent request-key bug**: the strategy invokes `build()`
twice (a gas-measuring simulation pass, then the real pass). The old per-call
`safeCreationTime()` produced a *different* `creationTime` between the two
passes, changing the command hash. Taking `creationTime` from the injected ctx
guarantees both passes see identical values.

Two operations (`RotateGuard`, `RotatePaymentKey`) additionally exist as
delegating modals that call `rotateGuard()` / `rotateKadenaPaymentKey()` in
`@ouronet/ouronet-core`; those were fixed upstream and need no local change —
the re-pin alone corrects them.

### Added

- `tests/tx-gas-meta-surface.test.ts` — a shape guard locking the exact inventory
  of transaction sites and asserting every one passes `gasPrice` + `creationTime`
  from the injected ctx (and re-reads no clock). A new transaction site fails the
  suite until it satisfies the gas contract.

### Changed — peer floors (action required)

Consumers **must** provide:

- `@stoachain/stoa-core` **>=4.4.0** (was >=4.3.0)
- `@stoachain/kadena-stoic-legacy` **>=4.4.0** (was >=4.3.0)
- `@ouronet/ouronet-core` **>=4.6.0** (was >=4.3.0)

## 0.9.1 — 2026-08-10

**PATCH — Address Book display fixes, no API changes. `codex`-only release**
(`arweave-core` unchanged).

- **No more horizontal bulge.** Long, unbreakable Ouronet addresses in the
  Address Book no longer expand a card past the page width. The entry-list grid
  now uses `grid-template-columns: minmax(0, 1fr)` so the single column is clamped
  to the container and long rows truncate instead of overflowing. Fixes all three
  sub-tabs (Ouronet, StoaChain™, StoicTags) in one change.
- **Consistent address rendering.** Ouronet Address Book entries now use the same
  `OuronetAddressHighlight` component as the Ouronet Accounts tab — blue-bold
  first-3/last-3 highlight, fills the available width, centered `start … end`
  middle-truncation.
- **No display "retract".** `MiddleEllipsis` and `OuronetAddressHighlight` render
  directly in their final truncated form (kept hidden until the measured width
  settles) — no visible "long → shrink" flash on mount.
- **Removed the erroneous `KADENA:MAINNET` chain chip** from Address Book rows —
  everything sits on StoaChain, which is mainnet-only.

## 0.9.0 — 2026-08-08

**MINOR — additive, no breaking changes. `codex`-only release** (`arweave-core`
unchanged).

Pythia consumer-API-key management in the Ouronet accounts view. Two new account
sub-tabs — **Single API** (link Apollo ₱./Π. halves into a dual API key) and
**Dual API** (manage the linked composite keys) — plus three ZBOM transaction
modals authorized by both half-owners: **Link** (no fee), **Rename lane** (100
STOA, 4-way split), and **Revoke** (1 IGNIS kill-switch). Costs and split
receivers are read from the on-chain INFO so they never drift. Also adds a
**post-transaction refresh**: the whole accounts view now re-reads chain state
automatically once any Codex transaction confirms (activation, guard, payment
key, API-key status, dual links), instead of requiring a manual reload. Fixes
registered-but-unlinked API halves reading as linked, and a stale signing-zone
spinner on owner-only transactions.

## 0.8.1 — 2026-08-03

**PATCH — bug fix.** The Ouronet account card no longer hides an account's
Payment Key when that payment-key address has never held STOA. Every registered
Ouronet account is assigned a payment key at activation; the chain's
`payment-key-existance` flag reports only whether that address has ever held
STOA (virgin vs funded), not whether a payment key exists — but the card gated
the whole Payment Key section on it, so a virgin (never-funded) payment key
vanished entirely. It now shows the payment-key address whenever the chain
returns one, with a "virgin · never funded" marker instead of dropping the
section.

## 0.8.0 — 2026-08-03

**MINOR — additive, no breaking changes. `codex`-only release** (`arweave-core`
unchanged).

**`createHeadlessKadenaResolver`** — a new export from
`@ancientpantheon/codex/ouronet`: a server-safe, pre-bound Kadena `KeyResolver`
(`{ getKeyPairByPublicKey, listCodexPubs }`) for headless Khronoton automatons
(Pythia, Mnemosyne). A consumer supplies only a `loadSnapshot` + `getPassword`
thunk pair and binds **zero** `@stoachain` crypto itself — all seedType-aware
derivation (koala / chainweaver / eckowallet / pure-foreign, with the wrong-key
refusal guard) is delegated to Codex's one canonical headless resolver. This
replaces the per-consumer hand-rolled `KeyResolver` derivations that had drifted
koala-only and caused a live signing failure on non-koala operator seeds.
Importing it from `/ouronet` loads no React/DOM (headless Node-safe). The
existing browser `InternalCodexResolver` now shares the exact same derivation
binding (extracted, not duplicated).

## 0.7.0 — 2026-07-30

**MINOR — additive, no breaking changes. `codex`-only release** (`arweave-core`
is unchanged at this tag).

**`autoSignApolloChallenge`** — a new export from `@ancientpantheon/codex/ouronet`
letting a server-side Automaton (Pythia first) prove ₱./Π. Apollo-account
ownership autonomously, on a recurring timer, with zero browser and zero human
prompt (docs/HANDOFF-pythia-autonomous-connector.md). Given an already-decrypted
Codex snapshot + codex password, it reuses the exact canonical challenge
message and `dalos-apollo` Schnorr signing already proven by the existing
browser `/apollo-verify` flow, so a signature it produces verifies against
Pythia's existing verifier unchanged. Same precedent as `rekeyCodex` in
0.6.0 — a pure, server-callable primitive surfaced through this barrel for a
headless consumer.

## 0.6.1 — 2026-07-22

**PATCH — dependency rename, no behaviour change.**

The Ouronet libraries moved out of `StoaChain/stoa-js` into [`OuroborosNetwork/ouronet-libs`](https://github.com/OuroborosNetwork/ouronet-libs) in the Phase-4 reorganisation, so that published identity matches org ownership. The peer and dev dependencies follow:

| Was | Now |
|---|---|
| `@stoachain/ouronet-core` | `@ouronet/ouronet-core` |
| `@stoachain/dalos-crypto` | `@ouronet/dalos-crypto` |

The old names are deprecated on npm. The chain-level packages (`@stoachain/stoa-core`, `@stoachain/kadena-stoic-legacy`) are unchanged — they still ship from `stoa-js`.

**Codec version gate updated.** The published core's `deserializeCodex` now accepts BOTH `"1.2"` and `"1.3"` while `buildCodexExport` still stamps `"1.2"`. `guard-codec-version-gate` previously asserted that `"1.3"` must be *rejected*; that was correct while this scope pinned a 1.2-only dist, and wrong once the core widened its reader. The load-bearing assertion is the WRITER staying at `"1.2"` — a reader narrower than the writer is the funds-loss direction, never the reverse. The gate now asserts the writer pin and that the reader accepts 1.3 forward-compatibly.

Also fixes a Windows-only false positive in the `arweave.net` hardcoded-endpoint guard, whose comment-stripper missed `//` comments on a CRLF checkout.

**1570 specs pass.**

## 0.6.0 — 2026-07-12

Add codex password rotation — the transform was missing from the package (only the `ChangePasswordCard` form + a consumer seam existed; the actual re-encryption lived in OuronetUI's app).

- **`rekeyCodex(snapshot, oldPassword, newPassword)`** — a pure, isomorphic (Node + browser), store-free `snapshot → snapshot` transform exported from `@ancientpantheon/codex/ouronet`. Re-encrypts EVERY codex-password secret (kadenaSeeds, ouroAccounts secret+backup, pureKeypairs, foreignKeys, and all CodexID `encrypted*` fields — the full inventory, owned in one place so it can't drift) old→new (output V2). Pre-flight verifies the old password (`WrongPasswordError` before any mutation); un-decryptable fields are skip-not-dropped (kept verbatim + reported).
- **`changeCodexPassword(old, new)`** store action + default `onChangePassword` wiring — `ChangePasswordCard` now works out of the box (rekey + `saveAll` + re-cache the session). A consumer-supplied `onChangePassword` still wins.

Resolves Mnemosyne Handoff 07. Additive — no breaking changes.

## 0.5.1 — 2026-07-12

Fix the STOA fee mark in the zbom cost row (`StoaChainCostDisplay`): it pointed at `/images/coins/WSTOA.svg` from the host app's public root, which broke (missing image) in consumers that don't ship that asset — e.g. Mnemosyne consuming the bundled package. Now renders the gold ❖ glyph inline (OuronetUI's canonical Stoa glyph), self-contained in the bundle so it displays identically in every consumer. No API changes.

## 0.5.0 — 2026-07-11

First functional aggregate. The six subpath barrels (root + `./provider`, `./hooks`, `./ui`, `./ouronet`, `./arweave`) are wired to the internal members, and the members (`codex-core`, `codex-ui`, `codex-ouronet`, `codex-arweave`) are **bundled** into `dist` via tsup — both the runtime JS and the `.d.ts` are self-contained, so a TypeScript consumer type-checks against only this package + `@ancientpantheon/arweave-core`. Added the merged `./ui.css` export, the `arweave`/`@ardrive/turbo-sdk` external deps, and an auto-generated bundled-member-versions table in the README.

## 0.0.1 — 2026-07-04

Initial package skeleton — the empty-but-buildable consumer-facing aggregator scaffold. Wires the root entry point plus the five subpath barrels (`./provider`, `./hooks`, `./ui`, `./ouronet`, `./arweave`), each an empty `export {};` module. No aggregation content yet; publish-eligible but unpublished.
