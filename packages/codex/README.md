# @ancientpantheon/codex

The consumer-facing multi-chain Codex aggregator. **Install this single package to get the whole wallet** — the chain-agnostic core, the browser interface layer, and every chain module — re-exposed through subpath exports:

| Import | What you get |
| --- | --- |
| `@ancientpantheon/codex` | the chain-agnostic root: codec, vault, adapter/snapshot + foreign-chain contracts, connection/resolver factory (no React) |
| `@ancientpantheon/codex/provider` | the composed top-level `<CodexProvider>` |
| `@ancientpantheon/codex/hooks` | the React hooks (`useCodex`, `useCodexAuth`, `useOuroAccounts`, …) |
| `@ancientpantheon/codex/ui` | the full UI (tabs, settings, cards, the debouncer) |
| `@ancientpantheon/codex/ouronet` | the Ouronet (Kadena/Pact) chain module — adapter, connection, identity, resolver, state, errors, types |
| `@ancientpantheon/codex/arweave` | the Arweave chain module — adapter, keyring, connection, panel |
| `@ancientpantheon/codex/ui.css` | the merged stylesheet (`import "@ancientpantheon/codex/ui.css"`) |

A React app gets the full multi-chain wallet from one dependency; a headless consumer imports only the core it needs without pulling React.

> **Loading or saving a Codex JSON backup?** Read
> [`IMPORT_EXPORT_CONTRACT.md`](./IMPORT_EXPORT_CONTRACT.md) first — it is the
> single normative source for the wire schema and the only sanctioned
> import/export functions. Hand-parsing the JSON shape yourself is
> unsupported and has already caused a real, silent data-loss incident.

> **Uploading to or reading from Arweave?** Read
> [`ARWEAVE_TAG_SCHEMA.md`](./ARWEAVE_TAG_SCHEMA.md) first — it is the single
> normative source for every tag a Codex Arweave upload carries, in canonical
> order, plus the exact encryption procedure behind each
> `Codex-Encryption-Version`. Arweave data is permanent, so guessing a tag
> name or an encryption scheme is not a fixable mistake.

> **Reminding a user to back up before they log out?** Read
> [`SESSION_LIFECYCLE_CONTRACT.md`](./SESSION_LIFECYCLE_CONTRACT.md) first —
> it documents what the `dirty` flag actually tracks, the `beforeunload`
> guard, and `useRequestLogout()`'s four outcomes. It is a UX convenience
> contract, not a safety mechanism, and explicitly has no role in the
> Arweave non-removable-account invariant.

> **Extending, auditing, or just curious how the streaming upload engine
> actually works?** Read
> [`ARWEAVE_STREAMING_UPLOAD_ARCHITECTURE.md`](./ARWEAVE_STREAMING_UPLOAD_ARCHITECTURE.md)
> — a full technical walkthrough of how an arbitrary-size, encrypted-or-not
> Arweave upload is assembled, encrypted, chunked, posted, resumed, and
> safely dry-run, with the real file layout and the reasoning behind each
> design decision.

## Install

```bash
npm install @ancientpantheon/codex @ancientpantheon/arweave-core
```

`@ancientpantheon/arweave-core` is the aggregate's one external `@ancientpantheon` dependency (published separately). You also provide the peers you already have: `react`, `react-dom`, the `@stoachain/*` chain primitives, `@noble/curves`, and `lucide-react`.

## How the bundle works

The four internal member packages (`codex-core`, `codex-ui`, `codex-ouronet`, `codex-arweave`) stay **private** and are **bundled** — their compiled JS *and* types are inlined into this package's `dist` (via tsup). A consumer never installs or resolves them. Everything third-party (React, the `@stoachain/*` primitives, `zustand`, CodeMirror, `arweave`, `@ardrive/turbo-sdk`, …) stays external and is provided through this package's `dependencies`/`peerDependencies`.

**Browser note:** `@ardrive/turbo-sdk` ships a Node build at its root export. A browser consumer (Vite/Next/webpack) must alias it onto its `/web` build — the same aliasing `arweave-core` documents — so the browser crypto driver is bundled instead of the Node build.

## Status

Version `1.15.0` on public npmjs. The aggregate: the six subpath barrels wired to the members and the members bundled in (JS + types self-contained — a TypeScript consumer type-checks against only this package + `arweave-core`). Licensed Apache-2.0. **Every** published entry bundles cleanly for the browser — verified by a CI gate that RESOLVES each entry at browser platform and fails the release on any unshimmable Node builtin.

## Version history

**v1.15.0** — A keyset-ref guard now resolves and EXPANDS into its real keys in the UI (the
account's own Guard, its Payment-Key Guard, and its Governor), each labeled "yours" or "Foreign
Key" like every other key surface — instead of a flat ref-name pill, or (for a foreign/unnamespaced
reference, e.g. a Payment Key guarded by another app's keyset) an "unknown guard shape" raw-JSON
dump. Fixed `detectGuardKind` and the three other places that assumed a keyset-ref always carries
a namespaced `{ns, ksn}` object rather than sometimes a bare string. Also closes a related gap:
`analyzeGuard(...).satisfied` was `true` for any guard with no inline keys, which could auto-select
a keyset-ref-guarded account the codex holds zero keys for as the spending patron and fail at
submit — a shared evaluability check now gates both places that pick a patron. No breaking changes.

**v1.14.0** — Ouronet Master Admin custody. Lets a user see whether the shared key from the
Kadena→StoaChain migration can act alone on their Ouronet account, and grant or revoke that
themselves — a row tag + Guard-section button (reusing the existing Rotate Guard flow) plus an
activation-time toggle, off by default, with a disclaimer covering what custody permits (everything
on Ouronet) and does not (cannot spend the account's own Payment Key's native STOA, though it can
unwrap what's already inside Ouronet and redirect the payout address). Custody is modelled as "the
key can act ALONE," not key membership — the same key under a threshold predicate is a co-signer,
reported separately. A keyset-ref guard now resolves via one chain read on row expansion instead
of permanently reporting unknown. Nine bugs found and fixed during review: the activation toggle
used to silently collapse a manually-composed threshold guard to `keys-any`; a stale-closure bug
could submit a custody decision disagreeing with the visible checkbox; the reused guard-rotation
screen's own reset effect (and one of its two parallel input mounts) defeated the prefill this
feature depends on; plus a dropped "open to anyone" signal on one composite-guard branch.
**Also: custody can now be GRANTED on keyset-ref and threshold accounts**, not just single-key/
`keys-any` ones — Ouronet's chain now admits a `u:` composite guard in the account-guard slot
(owner ruling, `Deploy/PureV74` mainnet 2026-12-19), so the admin can be added as an independent
extra way in via `(U|G.UEV_GuardOfAny [admin, the account's own original guard])`, built with
`@ouronet/ouronet-core@^5.4.2`'s new `rotateGuard` `"composite"` mode. Nesting and capability
guards (`c:`/`m:`/`p:`) stay refused; REMOVE/restore of a granted composite is deliberately left
to the existing manual Rotate Guard entry path this round, not auto-built. Two more real bugs
found and fixed in `ouronet-core` itself during this round's review: unescaped Pact-string
interpolation (keyset-ref/keyset-name, then patron/account addresses) that a crafted value could
exploit to splice a second live form into a signed transaction — fixed upstream in `5.4.1` and
`5.4.2`; this package's own dependency floor had silently not picked up the first fix, now
corrected and verified installed. No breaking changes.

**v1.13.0** — Barebone vs Enriched codex classification. Adds
`classifyCodexInventory()` (`codex-ouronet`), a shared breakdown of a codex's
holdings into Barebone (what `kickstartCodex` always produces) vs Enriched
(anything added since), plus Watched/Address-Book/App-Data counts, and
rewrites `CodexInfoCard` to render it chaptered into labelled sections
instead of one long list. Adds a cached Master Codex Seed dictionary badge
(DALOS/Koala/Chainweaver), computed lazily on first unlock. `CodexInfoPanel`
(`codex-ui`) gets a narrower, standalone fix for the same
observational-account-blending bug, since it cannot import the
ouronet-specific classifier across the package boundary. Three defects found
and fixed during review (a stale-password TTL bypass, a reset-race TOCTOU,
and an unguarded decrypt in the new badge action) plus one found via live
verification (every freshly-kickstarted codex misreported as "Enriched"
because of the engine's own always-empty bookkeeping seed). No breaking
changes.

**v1.12.0** — Changing the codex password reported nothing, then dead-ended. Three defects on one flow. (1) "Submitting…" with nothing happening was never a hang: a change re-derives every secret twice (decrypt old, encrypt new), each a PBKDF2-SHA512/600k derivation — ~105 fields on a real codex, so minutes of motionless screen. The card always passed a progress reporter; the seam called `changeCodexPassword` with two arguments and dropped it, and `rekeyCodex` took no progress parameter. Both now thread it and the card renders a determinate bar with a FIXED total, so it cannot re-scale mid-flight and read as a stall. (2) The skipped-secret message was FALSE where it mattered: it claimed signing would fail for `arweaveSeeds[].wordsSecret`, a field read only by the backup inventory and the "View Seed" display — no signing path touches it, and every Arweave key derives from `secret`, which rekeys fine. It now states the real per-field consequence via a `describeSecretConsequence` classifier whose `affectsSigning` is three-valued (`"unknown"` is not a disguised `false`), with a drift guard failing the build on an unclassified secret field. (3) There was no recovery, only "contact support". Now the NEW password is tried automatically against every skipped field and a field it opens is repaired in passing and reported on the SUCCESS path (such a change has nothing skipped, so there is no error to throw); a candidate password can be entered in place, routed to the existing `resealStaleSecrets`, where a wrong candidate changes nothing; and an unrecoverable OPTIONAL field can be dropped with the cost stated, never automatically. `wordsSecret` is not regenerable — words → bitstring is one-way — so the UI says so rather than implying a seed can rebuild it, and dropping refuses key material by both the classifier and the type system. Also: the password show/hide toggles render an eye icon instead of the words, with the `aria-label` seam unchanged.

**v1.11.0** — A newly created codex could inherit the previous one. Reported from the field: a brand-new codex came up holding two pure keypairs from the user's previous codex — byte-identical public keys across 28 of their historical exports — and with "Preview Observational CodexID" already ticked, a toggle whose real default is `false`, so `true` was always inherited state. Three structural gaps, each sufficient on its own. (1) `kickstartCodex` never produced a clean codex: it wrote `kadenaSeeds`, `pureKeypairs`, `ouroAccounts`, `codexIdentity` and the schema stamp, leaving TWELVE persisted slices untouched for `init()` to reload verbatim from the previous codex — `uiSettings`, `uiSettings_enc`, `addressBook`, `stoa-watch-list`, `consumerSettings`, `foreignKeys`, `arweaveSeeds`, `masterKeyLocks`, `codexMasterSeed`, `migrationProgress`, `codex_shape_version`, `codex_last_downloaded`; the v0.2 legacy path never touched `pureKeypairs` at all. Both paths now reset every codex-content slice in the same atomic `set()` that installs the new codex, and wipe-then-write on disk. (2) The empty-codex pre-flight checked four existence markers only — seed, account, identity, or a keypair flagged `isCodexGuard` — so a plain unflagged keypair passed every check, which is exactly the shape that leaked; the four still refuse, the rest are now reset as orphans. (3) `clearAll()` had NO production caller in any repo, so there was no supported way to start fresh: new `resetCodex()` clears every slice and the adapter, on `useCodexLifecycle()`, and also resets the write guard's grandfathered-secret list, which stale would admit a secret sealed under the OLD password into the NEXT codex unverified. Supported sequence is `resetCodex()` then `kickstart()`; the session survives so the captured password still seals the new codex. Also fixed: `Codex_Shape_Version` was stamped in memory only, so a reload re-read the previous codex's stamp. A compile-time completeness check now fails the build if a new store field is classified as neither codex-content nor session.

**v1.10.1** — Unity's glyph was wrong in 1.10.0. It shipped `Ụ` U+1EE4 — the mark the Stoa Explorer prints — but the owner's ruling, made the same day and after 1.10.0 was cut, is that Unity's mark must be a character that **exists in `DALOS|CHARSET`**: that 256-glyph set is what every on-chain Ouronet name is built from, so a mark outside it can never be written on chain beside the asset it marks. U+1EE4 is not in it. Unity is now `Ů` **U+016E**, index 119, verified against this package's own byte-for-byte port of DALOS_Crypto's `CharacterMatrix.go`. Three glyphs were wrong before this one and a codepoint assertion would have passed for every one of them, so the test now asserts MEMBERSHIP AND INDEX against the charset instead of a number typed into a test. `❖` and `✦` are deliberately absent from the DALOS set and pinned that way — they are typographic unit marks, never part of a DALOS name, so only Unity's glyph had to be DALOS-valid. Unity's colour is unchanged and remains a recorded decision, not a brand constant.

**v1.10.0** — Two features. **Unity is now visible on every key**: the Blockchain Accounts balance toggle offered `Stoa | UrStoa`, so Unity held on any key other than the payment key of the selected Ouronet account was invisible — that one key is what wrap/unwrap move, and the codex is the only surface that enumerates every key you own. Unity reads `(stoa-ns.UNITY.get-balance "<addr>")` `try`-wrapped (the real `get-balance` is a bare `with-read`, so an account with no row RAISES rather than returning `0.0` — the common case), once per chain across all ten, summed per key, with a fleet-wide total answering "how much Unity do I hold, anywhere". Rendered `Ụ` (U+1EE4, the explorer's own codepoint — not the U+1E72 it is easy to mistake for) in `#22d3ee`; the balance control, binary by construction, is now N always-visible independently-tappable segments. BEHAVIOUR CHANGE: **a chain that did not answer is no longer counted as zero.** Each per-key column now carries `ok`/`empty`/`unknown` per chain. The `coin` column previously could not distinguish them in three silent ways — the ten reads were a `Promise.all`, so one chain throwing blanked the column for every address; the in-Pact `try` returns `{balance:0, exists:false}`, the same shape as "account absent here", so any per-account failure wore it; and a short response gave `total += 0`. Now the fan-out is `Promise.allSettled`, an unknown chain is never summed, totals disclose coverage ("across 9 of 10 chains"), an unknown cell reads `?` not `0.0`, and "Empty" means every chain answered and none had a row. Second feature below.

**v1.10.0 (cont.)** — A third kind of Ouronet account: one added **by address**, with no seed and no private key. An Ouronet account is a name on chain, and whether you can act on it is a separate fact decided entirely by what the codex holds — until now the two were collapsed at the moment of adding, so an account you genuinely control with a key already in your codex could not be put in front of you at all. `addObservationalOuroAccount` persists a keyless row flagged `isObservational: true`, with `isSmart`/`originCurve` read off the address PREFIX rather than guessed (the chain overlay never sets `isSmart`, so "write `false` and let the sync fix it" is never fixed) and `isActive` not asserted at all. `describeAccountControl`/`useAccountControl` answer one question for every account: holding its on-chain GUARD key means control, holding its registered PAYMENT key means spending — so an observed account whose guard key you hold behaves exactly like one of your own, and nothing is disabled because of where an entry came from. The flag round-trips export/import, `restoreSnapshot` and the permaweb envelope with **no codec version change**, and a consumer's legacy `isObserved` is accepted on read and normalized. Four invariants are enforced in the package rather than left to consumers: an observational entry can never overwrite a seed-derived one, while a seed-derived account may replace an observational one (you importing the key for something you were watching); it is never auto-primed, auto-activated or chosen as the prime FALLBACK; it is not offered as a patron unless the codex holds its payment key; and ownership proofs refuse it with a sentence instead of decrypting an empty string. APOLLO (`₱.`/`Π.`) addresses are refused by the observe flow, because the account-selector read excludes APOLLO by design and such a row could never resolve its guard. BEHAVIOUR CHANGE: eleven `buildCodexPubSet` call sites omitted the pure-keypair argument, so an account whose guard is satisfiable only by a pure keypair read as unreachable — the modal asked you to paste a key the codex already held, and the wealthiest-patron pool handed the slot to a POORER account; all eleven now pass it. Also: `LegacyPrimeMigrationWizard` no longer claims a healthy codex has a "corrupted/malformed" secret (and no longer burns a 600k-iteration PBKDF2) for keyless rows, and `ActiveWalletPicker` is exported from `./ui` — it was reachable from no published subpath, with a new CI guard that parses the BUILT entry so an unreachable component fails the release instead of shipping green.

**v1.9.1** — Every Ouronet operation that pays a native-STOA fee could not be signed: each failed with Pact's own `Keyset failure ( keys-all ): <key>`, naming a key that was already in the signer list. The patron's payment key was declared **scoped** to `coin.TRANSFER`, but the fee is reached INSIDE the module (`XB_CollectDalosFuel` -> `XB_MoveDalosFuel` -> `coin.transfer`) from the patron's `kadena-konto` — a `k:` account whose `keys-all` guard is enforced bare, and no capability list can satisfy a bare `enforce-guard`. The payment key now rides in the signing `guards:` array instead, which both makes its signature bare and stops the `GAS_PAYER` capability from landing back on it. Fixed across Register StoicTag, Activate Apollo->Pythia Key, Rename Dual Lane and Activate Standard/Smart Account. Top-level `coin.transfer` paths (`SendStoa`/`SendKadena`) are untouched — there the capability list is required.

**v1.9.0** — The permaweb backup is now actually recoverable, and the codex can no longer end up holding two passwords. Six real defects, all found by running the real thing against a local permaweb testbed rather than fixtures. (1) A backup re-encrypted **6 of 105** secret fields: `kadenaWallets`/`ouronetWallets` secrets, their `backup` halves and both `wordsSecret` fields rode into the envelope still sealed under the uploading codex's password, so a restore under a NEW password returned a codex whose wallet secrets needed the old one — a restore that *looks* successful. (2) BEHAVIOUR CHANGE: a backup is now signed and paid for by the Prime Arweave Seed's **position #0** key, never by whatever account happens to be selected. Recovery derives exactly one address from the seed words, so a backup posted from any other account — an imported key especially — is invisible to seed-word recovery permanently; it now refuses rather than producing an unrecoverable artifact. (3) `authenticate()` cached any password without checking it, so a one-character typo "unlocked" the codex and a later migration wrote a new secret field under the typo; unlock now verifies against real ciphertext, a write-time invariant refuses to persist any secret that does not open under the current password, and `resealStaleSecrets`/`findStaleSecrets` detect and repair codices already damaged. (4) Both wrap sources were mandatory, making backup impossible without a Codex Identity — each is now independently optional with at least one required, matching the product's own "Master Seed and/or Codex Identity". (5) Restore-from-permaweb had no entry point at all: the wizard was mounted only inside a loaded codex while the restore action refuses to run into one, so the recovery path was unreachable in the exact situation it exists for. (6) Widening the inventory would have made every backup already on chain un-restorable; legacy envelopes now pass through untouched. Also: determinate progress on every long phase (backup, repair, unlock, restore, re-seal — each is ~105 PBKDF2-SHA512/600k derivations), `Restore Legacy` to install a koala seed from words that are also a valid BIP39 mnemonic, permaweb upload history read from Arweave itself, and a PIN supplied for an absent wrap source is refused instead of silently dropped.

**v1.8.1** — Critical patch. 1.8.0's migration engine sent `C_RotateStoa` a BARE public key where an account string was required (`225eb6d1…` instead of `k:225eb6d1…`), and the chain accepted it because a bare 64-hex string is a legal account name — so a `stoic`-seed migration left the account naming a payment-key account nobody holds. Cause: `paymentKeyAccountString` branched on `seedType`, citing a line that sets a SEED's `main` field, not `C_RotateStoa`'s argument. The engine now always emits `k:<bare>` and the `seedType` parameter is removed rather than ignored. A second live instance is fixed too: the exported `components/RotatePaymentKeyModal` spliced raw 64-hex into the same call for every rotation. An account-shape guard now rejects a bare key at the one place the argument is built, while still allowing `c:`/`u:`/`w:`/named accounts. This release cannot un-rotate an affected account — see the changelog for recovery.

**v1.8.0** — The migration transaction engine: one press sends every on-chain change a settled plan still owes — consolidate native STOA across chains 1-9, Collect+Unstake urSTOA in one sponsored transaction, drain, move, re-stake, rotate the payment key, rotate the guard LAST (because rotating it changes who can sign). Resume reads live chain state rather than replaying a cursor, so pressing again after a crash skips whatever already landed and never re-sends money. The keyset-ref update (`define-keyset`) is now a real, self-paid step; when the codex cannot satisfy the keyset the chain refuses BEFORE starting anything and offers supply-keys or forfeit. Building it caught four faults that would have cost real funds, including a guard-only press that would have unstaked a vault to send funds nowhere, and an empty guard list that would have locked a keyset out of its owner's reach permanently. Also: six bugs found by running real legacy codexes — a probe that spun forever, a repair that claimed success while skipping (and could overwrite the only copy of a key), a field rename shipped with no migration (`kadenaLedger` -> `stoaChainLedger`, present on every real codex tested), two more places where array position stood in for identity, and a crypto library's internal string shown raw.

**v1.7.0** — Unbreaks browser consumers, and fixes the guard that should have caught it. `@ardrive/turbo-sdk` is REMOVED: it was referenced exactly once in the monorepo, by a `loadTurbo()` that nothing called and that existed only to demonstrate a lazy boundary — while a test pinned it in place by asserting Turbo *was* present. That dead code broke any browser build with `node:stream/promises`. The reported fix (import `@ardrive/turbo-sdk/web`) was measured and does NOT work: turbo's own `common/` layer imports `node:stream` in both builds. BREAKING IN THEORY: `loadTurbo` / `TurboSdkModule` no longer exist on `./arweave` — shipped as a minor because the export had no callers and merely having it in the graph broke the consumer's build, so it cannot have been used successfully. The CI gate now bundles every published entry at browser platform instead of grepping `dist/`, and was proven red against the pre-fix tree before shipping. Three more consumer-facing bugs it found: the `@ouronet/dalos-crypto` peer floor is raised to `>=4.5.1` (`dist` imports a `/chainweb` subpath that 4.4.0 lacks); `node:sqlite` was shipping as `import("sqlite")`, so `SqliteLibraryStore` threw "requires Node >=22.5" on every Node; and `codex-ouronet` never copied `tokens.css` into `dist`, breaking any clean rebuild. `dist/ui.css` no longer emits a second, invalid `@import` after its rules. STILL UNFIXED, and you may still need a patch: ~200 Tailwind utilities ship unscoped and can override your own identically-named classes — both obvious fixes were disproven by measurement and only a `prefix` works, tracked separately. `engines.node` remains `>=20`; nothing here requires Node 22.

**v1.6.0** — `ChangePasswordCard` (`@ancientpantheon/codex/ui`) gets live progress reporting (`onChangePassword`'s optional second `onProgress` argument, backward-compatible) and an independent show/hide toggle per password field, bundled from `codex-ui` 0.11.0. Plus a `codex-core` 0.6.1 codec fix: `codexIdentity` added to the top-level field allow-list, closing a reader/writer contradiction with no behavior change to any backup produced today. Both from a real downstream consumer (OuronetUI) report. `arweave-core`/`codex-arweave`/`codex-ouronet` unchanged this release.

**v1.5.3** — Critical fix: `./arweave` could not be bundled for the browser since 1.5.x, bundled from `codex-arweave` 0.9.2. Root cause had two layers — `arbundles` resolving to its Node build instead of its browser build, and (one layer deeper, found during the fix) `axios`'s own Node HTTP adapter not getting remapped away by the bundler either. Fixed at both layers; verified against a real downstream consumer's exact reproduction, which now passes clean across all 5 published entries. Also: `@ancientpantheon/arweave-core` is now a `peerDependency` (in addition to `dependencies`), so a version mismatch with a consumer's own direct install warns instead of silently installing two copies. `codex-core`/`codex-ui`/`codex-ouronet` unchanged this release.

**v1.5.2** — Relicensed Apache-2.0 (was `UNLICENSED`, a pre-release placeholder that should never have reached a public npm publish). Bundled from `codex-ouronet` 1.1.3: `@ouronet/talos-registry` bumped to `^2.3.0` and the committed Pact-signature manifest re-synced against a live mainnet redeploy (AQP-POOL reassign-beneficiary surface). Also: this package's own CI publish pipeline now authenticates via npm Trusted Publishing (OIDC) instead of an expired long-lived token — infrastructure only, invisible to consumers. `arweave-core`/`codex-core`/`codex-ui`/`codex-arweave` unchanged this release.

**v1.5.1** — Bundled from `codex-arweave` 0.9.1: the Codex ID page, finalized — tabbed informatics, backup correctly gated on eligibility and opened as a real popup, a corrected eligibility explanation, and the page now fills the available width. `arweave-core`/`codex-core`/`codex-ouronet` unchanged this release.

**v1.5.0** — Bundled from `codex-arweave` 0.9.0: arbitrarily-large folder uploads now work end to end in a real browser (automatic sequential bundle-splitting, real resume-after-interruption, whole-sequence progress), two new in-app informatics sections, and `CodexIdPage` as a standalone, independently mountable export. `arweave-core`/`codex-core`/`codex-ouronet` unchanged this release.

**v1.4.1** — Critical fix, bundled from `codex-ouronet` 1.1.2: Rotate Payment Key and Rotate Guard both failed on every real attempt ("Simulation failed... Keyset failure"), reproducing identically both locally and on the already-published consumer app. Root-caused by reading the real deployed Ouronet Pact contracts directly — both modals signed with an unresolved local keyset reference instead of the real on-chain guard (every sibling modal in the same file family already resolved it; these two were the ones that hadn't). Fixed by adding the same live guard-resolution step the sibling modals use, for both the signing path and the shared signing-requirements display. `arweave-core`/`codex-core`/`codex-arweave` unchanged this release.

**v1.4.0** — "Export Library" button: downloads a JSON file listing every Library item — filename, real access link (manifest-aware for bundled files), id, owner, content type, status, and upload grouping — across every configured owner and every page, not just what's currently visible. Built for constructing NFT metadata-update transactions after a large batch upload (e.g. updating on-chain metadata to point at each image's real Arweave link once uploaded). `arweave-core`/`codex-core`/`codex-ouronet` unchanged this release.

**v1.3.0** — Codex ID page + whole-codex Arweave backup encryption engine.
A new "Codex ID" page surfaces, in one place: whether this codex is
eligible for seed-words-only restore, plain-language explainers of how
the backup/encryption/PIN system works and what the (still-unbuilt)
migration wizard will do, and the actual "back up this codex to Arweave"
action — now fully live for the default (no-PIN) path. The backup itself
is now a genuine dual-key envelope: a fresh one-time key re-encrypts
every individual secret, a second fresh one-time key seals the entire
result as one single opaque block, so the backup's *shape* (how many
accounts, how many seeds) is hidden on-chain, not just the individual
values. Either your Master Seed words or your Codex Identity's Standard
half independently unlocks it — losing one doesn't lock you out if you
still have the other. Either source can additionally be protected with
an optional, strictly opt-in Arweave-PIN (a 6-to-15-digit number deriving
a real RSA-4096 keypair at your chosen position — genuine brute-force
resistance, not just an inconvenience; forgetting it is exactly as
unrecoverable as losing your seed words, with no reset, ever). Replaces
the previous release's password-tag recovery mechanism entirely (no real
backup was ever made under the old scheme). The full procedure is
documented to reimplementable detail in `ARWEAVE_TAG_SCHEMA.md`.

Also fixes a real, separate bug found while verifying the above end to
end in a real browser: a codex kickstarted with fresh custom words
stored the wrong secret representation internally (mislabeled, causing
every bitstring re-derivation downstream — including this new backup
feature — to fail outright for a freshly-created codex). Fixed at the
root; a codex kickstarted before this fix now gets a clean "not eligible"
result instead of a crash (never a silently wrong/undecryptable backup),
though restoring such a codex's full eligibility is a separate, not-yet-
built migration step.

**Known gap, not yet built**: there is still no UI to restore a codex
*from* one of these Arweave backups (only to create one) — flagged
honestly rather than silently left unnoticed.

`arweave-core`/`codex-core`/`codex-ouronet`/`codex-arweave` all bumped —
see each package's own changelog for implementation detail.

**v1.2.1** — Bugfix, no new features. The 1.2.0 streaming-upload release
shipped with two real-world gaps that weren't visible in isolated
testing: (1) the Files-step browser-support check ran on the main thread,
where the OPFS API it depends on is spec'd to always fail, so it reported
"your browser doesn't support this" and enforced the old 2 GiB fallback
cap in every browser regardless of actual capability — now runs in a
dedicated Worker, like the rest of the pipeline; (2) the real app's panel
never actually passed the "Test this upload" dry-run feature (or the
corrected support check) down to the Upload Wizard component at all, so
that button has never been visible to a real user since it was built —
now wired through. Both found from a real owner report (a genuine large
upload blocked by the false cap) and verified fixed through the real,
unmodified app wiring in a real browser, not just in isolation.

**v1.2.0** — Streaming (arbitrary-size) Arweave uploads, replacing the
previous release's temporary 1 GiB cap entirely. Both encrypted and
unencrypted uploads now assemble, encrypt (chunked AES-GCM, a new
envelope version — every already-uploaded encrypted item keeps decrypting
exactly as before, forever), compute their Merkle `data_root`, and post
in bounded, disk-backed (OPFS) windows instead of holding the whole
payload in memory, all running in a dedicated background Worker so the
UI never blocks and the browser's real storage APIs (Worker-only by
spec) are actually reachable. Interrupted uploads persist a checkpoint
and resume correctly — proven by a rigorous, evidence-based debug
investigation after an early test run surfaced an apparent resume
corruption that turned out to live in the new testing harness itself,
not the upload engine, plus a second genuine narrow-window checkpoint
bug found along the way, both fixed with regression tests and real-browser
re-verification. The Upload Wizard gains a live progress indicator, a
persistent plain-language disclaimer, and a second "Test this upload"
button that runs a real upload through the real engine against a safe,
zero-network local stand-in gateway before any real AR is spent — proven
to actually fail on a bad input, not just always report success. Ships a
new normative reference document inside this package's own tarball,
`ARWEAVE_STREAMING_UPLOAD_ARCHITECTURE.md`, documenting how the whole
streaming pipeline is built. See `@ancientpantheon/arweave-core`'s own
changelog for the new chunking/streaming-transaction primitives this
release builds on (`codex-core`/`codex-ui`/`codex-ouronet` unchanged this
release).

**v1.1.0** — Native Arweave upload, Library, and account-safety engine: the Upload Wizard, a redesigned category-grouped/collapsible/paginated Library UI with copyable per-file links, non-removable-account enforcement for any Ouronet account that has ever encrypted a confirmed upload, auto-installed Prime Arweave seeds for seed-words-only restore eligibility, and a session-lifecycle save-reminder layer (`beforeunload` guard + `requestLogout()`, a UX convenience, never a funds/safety mechanism). Ships two new normative reference documents inside this package's own tarball: `ARWEAVE_TAG_SCHEMA.md` and `SESSION_LIFECYCLE_CONTRACT.md`. A 1 GiB total-upload-size cap is enforced pending a streaming/OPFS-based upload architecture for larger sets. See `@ancientpantheon/arweave-core`'s own changelog for the upload-engine detail (`codex-core` unchanged this release).

**v1.0.1** — New `IMPORT_EXPORT_CONTRACT.md`, shipped inside this published package, as the single normative source for the Codex JSON wire schema and the only sanctioned import/export functions — written after a real incident where a host app hand-parsed the backup shape with invented field names, silently dropped the entire Arweave-seed keyring, and duplicated pure keys on every import. Also fixes a `codex-ui` bug found while writing it: `useCodexBackup`'s `importFromCloud` was not preserving a live `foreignKeys` keyring when the imported backup omitted the field (unlike the identical, already-correct fallback discipline applied to `arweaveSeeds`/`watchList`) — a backup written before foreign keys existed could silently wipe a live foreign key on restore. `codex-ui` release, plus this document (`codex-ouronet`/`codex-core`/`arweave-core`/`codex-arweave` unchanged).

**v1.0.0** — First stable release. Real Kadena mainnet sends now work end to end — same-chain and cross-chain — for the first time: fixes a critical StoaChain signing bug that would have failed every native Send on-chain (a signer was built unscoped, never declaring the `coin.TRANSFER` capability it needed), the same-chain picker being unreachable on any non-default chain pair, and the Kadena node defaulting to a direct HTTP endpoint that hairpin-NATs from its own LAN and trips browser mixed-content blocks (now a real HTTPS gateway by default, direct node kept as a selectable fallback). Both chains' cross-chain send toast now shows real, step-by-step progress instead of going silent for the several minutes a cross-chain confirmation genuinely takes. Tooltip canon upgraded to `@ouronet/talos-registry@2.2.0` (Rule 7/8: closes 8 silently-no-op account-management launchers, classifies a "no row yet" chain refusal as a friendly answer instead of an alarming one). `codex-ouronet` release only (`codex-ui`/`codex-core`/`arweave-core`/`codex-arweave` unchanged).

**v0.19.0** — The pre-ZBOM tooltip: hover any button that opens a ZBOM to see the function it will call, its live-registry-resolved preview parameters, and a real cost preview, before the modal opens. Covers the 5 native STOA (`coin.*`) launchers with a distinct gold-bordered card, and a cycling tooltip for a launcher that fronts a runtime choice between several possible calls (Send, Transfer UrStoa). New optional `consumerName` prop on `CodexProvider` (default `"Codex"`) so an embedding app can identify itself to the per-consumer settings registry. `codex-ouronet` release only (`codex-ui`/`codex-core`/`arweave-core`/`codex-arweave` unchanged).

**v0.18.0** — Fixes a bug that broke every Pythia (and any other headless automaton) deploy consuming this package whenever the codex held a Stoa Dalos ("stoic") seed: a stale internal type mirror hadn't been updated when `SeedType` gained the "stoic" member, so a real snapshot with a stoic seed failed to typecheck against the headless resolver's own advertised input type. No behavior change for any existing seed type or resolver path — closes a compile-time gap, with a compiler-enforced guard against the two seed-type unions ever diverging again. `codex-ouronet` release only (`codex-ui`/`codex-core`/`arweave-core`/`codex-arweave` unchanged).

**v0.17.0** — Real Kadena balances, made reliable. Four distinct real bugs found and fixed in sequence: no timeout on the raw Pact read (the literal "spins forever" symptom), exception details being discarded (a DNS failure and a genuinely-absent account looked identical), the widely-cited "official" `api.chainweb.com` Kadena endpoint confirmed to not exist at all (NXDOMAIN against the authoritative nameserver, not merely unreachable), and a hairpin-NAT limitation on our own node (works from anywhere except its own LAN). Resolved with a new pluggable balance-source seam defaulting to a REST gateway (HTTPS, stable DNS, CORS-open, no LAN dependency) while keeping the direct Pact-node path available as a selectable alternative. Kadena mode's explorer link now correctly points at the Kadena explorer instead of silently staying on Stoa's, and balance totals say "KDA" instead of a hardcoded "STOA". Also adds `@ouronet/talos-registry` as a new `^1.1.0` peer dependency and migrates the Pythia dual-link/link/deploy-API-key call builders onto its `buildCall`/`buildPreviewCall` (call construction sourced from the real deployed contract surface, throwing loudly on any name/arity mismatch instead of silently mis-calling — closes a real bug class: 3 of the 4 migrated entrypoints have a preview whose declared parameters differ from their execution's). **Consumers must add the new `@ouronet/talos-registry` `^1.1.0` peer.** New capability + bug fixes. `codex-ouronet` release only (`codex-ui`/`codex-core`/`arweave-core`/`codex-arweave` unchanged).

**v0.16.0** — The Kadena switch + read functions: a new "Network: Stoa | Kadena" control on the Blockchain Accounts panel switches the Accounts balance data source to REAL Kadena mainnet, read via hand-built Pact constructors (`coin.get-balance`/`coin.details`) that bypass `@stoachain/stoa-core`'s `pactRead` entirely (that package hardcodes every transaction's Pact `networkId` to `"stoa"` with no override seam, which a real Kadena mainnet node would reject). The Network settings tab gained a third row for the Kadena node URL; the Stoa/UrStoa balance-mode pill morphs to Kadena naming (UrStoa disabled — no Kadena-mainnet equivalent) and the not-yet-wired Send action hides while in Kadena mode. Signing/writes against Kadena are explicit, separate future work — this round is reads only. New capability, no breaking changes. `codex-ouronet` release only (`codex-ui`/`codex-core`/`arweave-core`/`codex-arweave` unchanged).

**v0.15.0** — The Codex Info panel gained a "Codex Form" product version ("1.0.0", deliberately separate from the at-rest schema-migration counter) and a "Blockchains Supported" breakdown (Arweave, Stoa-Chainweb, Kadena-Chainweb); the Chainweb rail tab now displays as "Stoa-Chainweb" via a new backward-compatible `chainLabels` override on `ForeignChainsTab`. Kadena-Chainweb is listed as a supported chain-identity now (the same seeds/accounts are already cryptographically Kadena-compatible); the actual chain-switcher mechanics are explicit future work. New capability, no breaking changes. `codex-core` + `codex-ui` + `codex-ouronet` release (`arweave-core`/`codex-arweave` unchanged).

**v0.14.1** — The Advanced settings page's Apollo Curve section retired as a misleading toggle. Owner ruling: Apollo (₱./Π.) has graduated from experimental to always-on — it represents both Pythia API keys and Codex halves — so the page must stop presenting it as something the user can enable/disable. `ExperimentalCurvesCard` is now a static "Graduated · Always On" status display instead of a live toggle button; the Advanced tab's wrapping section relabeled from "Experimental Curves"/"observational" to "Apollo Curve"/"graduated". No behavior change to account creation — Apollo was already unconditionally offered in Spawn Account, only the settings-page copy was still implying otherwise. `codex-ui` + `codex-ouronet` release (`arweave-core`/`codex-arweave` unchanged).

**v0.14.0** — Cross-checked an incoming "16 of 20 chain calls are broken" handoff against `codex-ouronet`'s v0.13.2 fixes (all 16 already fixed; one handoff claim was itself wrong, corrected with live-chain evidence — `INFO_PYTHIA|Link`/`INFO_PYTHIA|RevokeLink` DO exist under their short names), then ported the handoff's own suggested verification tooling: a Pact signature manifest generated straight from the `.pact` sources, a live hover `ExecutionTooltip` built on it (shows a button's real on-chain function + parameters + live cost preview before it's pressed, desktop only — wired into every ZBOM modal via `Zone2Wrapper` for baseline coverage, with full argument-alignment on Release/Register StoicTag's Execute buttons), and an offline `dist/`-scanning checker (confirms zero missing symbols in `codex-ouronet`'s own compiled output). New capability, no breaking changes. `codex-ouronet` release only (`codex-ui`/`arweave-core`/`codex-arweave` unchanged).

**v0.13.2** — The "complete rehaul of all Ouronet code" round: confirmed and fixed 9 distinct broken/disabled execute paths in `codex-ouronet`, each independently re-verified against LIVE mainnet chain state (`describe-module`) rather than source-tree greps — the deployed Ouronet Pact contracts underwent a full "patron/executor canon 2.2" rehaul (2026-09-22) invisible to static checks. Triggered by Release StoicTag's execute STILL failing after v0.13.1. Fixes the StoicTag execute crash itself (stale pre-rehaul argument shape), the shared patron payment-key lookup used by three modals (a retired chain function), Rotate Guard and Rotate Payment Key (both permanently disabled; Rotate Payment Key's disabled state was masking a second EXECUTE-level bug underneath), and restores the Link/Revoke Dual API Key INFO previews removed in an earlier round for lack of a confirmed name — now confirmed and reconnected. A full re-scan of every on-chain call this package's `codex-ouronet` makes now resolves cleanly against mainnet. `codex-ouronet` release only (`codex-ui`/`arweave-core`/`codex-arweave` unchanged).

**v0.13.0** — A full wiring audit of every Ouronet execute flow, prompted by a real reported failure: a signed action on a locked codex hung forever on "Processing…" with no visible way to unlock. Fixed the root cause (a global password-prompt modal could render invisibly behind an already-open ZBOM action modal — affecting all 12 signed-action flows at once) plus 4 more modal-specific bugs (2 permanently-disabled execute buttons, 2 silently-wrong cost estimates), and added the first-ever direct unit test coverage for every Ouronet Pact-code builder. `codex-ouronet` + `codex-ui` release (`arweave-core`/`codex-arweave` unchanged).

**v0.12.4** — The last 3 `DPL-UR.URC_00*` reads in `codex-ouronet` switched to their `P-UI-ONE` replacements, now confirmed deployed on mainnet. Fixes the Single API / Dual API tabs, which were silently rendering the archived read's failure as "not deployed" / "0" against real on-chain data. `codex`-only release (`arweave-core` unchanged).

**v0.12.3** — Genuine functional fix in `codex-ouronet`: 4 of the 7 `DPL-UR.URC_00*` reads are now read LIVE from `O-UI-SEVEN` directly (new package-local interim implementations), bypassing the still-unpatched external `@ouronet/ouronet-core` dependency. Ouronet Accounts tab hydration, the Stoa Accounts balance summary, and Address Book StoicTag status resolution all read live chain data again. The remaining 3 (Pythia registration/dual-link/pricing) are now named but deliberately not switched — they ship in a not-yet-confirmed-deployed chain release. `codex`-only release (`arweave-core` unchanged).

**v0.12.2** — Corrects v0.12.1's own characterization of the seven `DPL-UR.URC_00*` reads in `codex-ouronet`: DPL-UR is archived and these do NOT resolve on mainnet at all, not merely "fragile behind a host shim." 4 of 7 have a confirmed `O-UI-SEVEN` replacement, now reflected in the read registry and doc comments (though the live read stays broken until the external `@ouronet/ouronet-core` dependency, confirmed unpatched at its latest published version 4.6.0, ships a compatible release); 3 of 7 have no confirmed replacement and are flagged confirmed-broken rather than guess-renamed. Documentation/metadata-only — no runtime behavior changes. `codex`-only release (`arweave-core` unchanged).

**v0.12.1** — Critical on-chain call-site fixes in `codex-ouronet`, found via an external chain-symbol audit against mainnet. Several ZBOM cost-preview reads had their `INFO_` name segments swapped (`MODULE|INFO_Action` sent, chain wants `INFO_MODULE|Action`); several others referenced retired Kadena-named/`INFO-ZERO`-hosted functions that have since moved to their Stoa-named/`INFO-ONE` equivalents; three write calls (Revoke/Rename/Link Dual API Key) were one argument short of their declared arity and failed closed instead of executing at all — fixed with a best-justified `executor` argument that is **not independently chain-verified** (see `codex-ouronet`'s own CHANGELOG before shipping a mainnet transaction through these three flows); two cost-preview reads that couldn't be verified to exist under any name were removed rather than guess-renamed, which also fixed an independent bug where the Link Dual API Key button could never become clickable at all. No public API shape changes. `codex`-only release (`arweave-core` unchanged).

**v0.12.0** — Full Pantheonic-mobile compliance across the whole packaged UI surface (`codex-ui` + `codex-ouronet`'s UI + `codex-arweave`'s panel), so the whole thing degrades correctly when embedded in a host that only hands it a portion of the screen (e.g. OuronetUI), not just when running full-viewport standalone. New shared mobile primitives in `codex-ui` (container-relative `useIsMobile`, `SwipeDeck`, the Controls riser/drawer pattern, `EdgeRail`, and `CodexModalShell`'s full-screen-on-mobile flip). Every packaged tab (Seed Words, Pure Keypairs, Ouronet Accounts, Address Book on the Chainweb side; Pure Keys, Seeds, Accounts on the Arweave side) got mobile-specific layouts, and — the headline pattern — tapping a row now opens its detail as a genuine full-screen page instead of an inline expand bounded to a small on-screen zone. ZBOM action modals (Rotate/Activate/etc.) now stack correctly on top of that full-screen view and go edge-to-edge full-screen on mobile too. Stoa Dalos and Arweave seeds can now persist a separately-encrypted `wordsSecret` so a seed created from typed/generated words shows those same words back on later reveal. The header debouncer gained the "What is this?" full-screen explainer present in the original OuronetUI implementation (a labeled pill, not an easy-to-miss icon), and its per-tier hover tooltip no longer clips when mounted inside a bounded host rectangle. Also adds Send AR's Super Max (a riskier full-wallet-sweep mode using the exact live fee, no buffer). No breaking changes. `codex`-only release (`arweave-core` unchanged).

**v0.11.0** — Two new chain capabilities. **Arweave**: Pure Keys (RSA-4096 generate/import, PEM + JSON keyfiles) and Seeds (Direct Deterministic RSA + Seed Words, unified seed picker/reveal) categories wired end-to-end; live per-account balances with native AR send (Fee Included/Fee On Top modes, real on-chain confirmation polling via the gateway's own status endpoint, a ViewBlock explorer link with an honest indexing-lag caption, and a live "Updated Xs ago" balance-freshness indicator); the watch-list and Prime Arweave Seed now persist through codex backup export/import; real gateway mode is the default. **Direct native Stoa/UrStoa movement**: a Stoa/UrStoa toggle on the Chainweb Accounts tab exposing Transfer/Stake/Unstake/Collect (liquid + staked + claimable balances, live tooltips) alongside native Stoa send (now showing the sending chain + the sender's balance on that specific chain). **Cross-cutting fix**: every signed action above — plus Send AR — now pops the real password prompt on a locked codex and resumes automatically, instead of dead-ending on a static error. `codex`-only release (`arweave-core` unchanged).

**v0.10.0** — Transaction gas-price fix (affects every signed transaction). All 13 transaction-building sites omitted `meta.gasPrice`, so Pact's `1e-8` default went out on the wire instead of the live Yin Engine floor. Re-pinned to `@stoachain/stoa-core` / `@stoachain/kadena-stoic-legacy` **>=4.4.0** and `@ouronet/ouronet-core` **>=4.6.0**, whose `CodexSigningStrategy.execute()` now performs ONE `stoaGasMeta()` clock read per call and injects `gasPrice` + `creationTime` into every `build(ctx)` callback (alongside `gasLimit`). Every site now takes both from that ctx instead of re-reading the clock — which also fixes a latent request-key bug, since `build()` runs twice (simulation + real) and a per-call `safeCreationTime()` produced a different command hash between the two passes. **Consumers must have `@stoachain/stoa-core >=4.4.0` and `@ouronet/ouronet-core >=4.6.0`.** `codex`-only release.

**v0.9.1** — Address Book display fix. Long Ouronet addresses no longer bulge past the page width — the entry-list grid is clamped with `minmax(0, 1fr)` so unbreakable addresses truncate instead of overflowing (fixes all three sub-tabs: Ouronet, StoaChain, StoicTags). Ouronet entries now render with the same blue-highlighted, width-filling, centered middle-truncation component as the Ouronet Accounts tab, and render directly in their final form (no visible "retract" flash). Removes the erroneous `KADENA:MAINNET` chain chip from the Address Book (StoaChain is mainnet-only). `codex`-only release.

**v0.9.0** — Pythia consumer-API-key management. Two new Ouronet-account sub-tabs — **Single API** (link Apollo ₱./Π. halves into a dual API key) and **Dual API** (manage the linked composite keys) — with three both-owner-authorized ZBOM transaction modals: **Link** (no fee), **Rename lane** (100 STOA, 4-way split), and **Revoke** (1 IGNIS kill-switch); costs + split receivers are read from the on-chain INFO so they never drift. Adds a **post-transaction refresh** so the accounts view re-reads chain state automatically after any tx confirms (no manual reload). `codex`-only release.

**v0.8.1** — bug fix. The Ouronet account card no longer hides an account's Payment Key when that payment-key address has never held STOA. The chain's `payment-key-existance` flag reports funding (virgin vs funded), not whether a payment key exists — every registered account has one — so the card now shows the payment-key address regardless of funding, with a "virgin · never funded" marker instead of dropping the whole section.

**v0.8.0** — additive, no breaking changes. Adds `createHeadlessKadenaResolver`, exported from `@ancientpantheon/codex/ouronet`: a server-safe, pre-bound Kadena `KeyResolver` for headless Khronoton automatons (Pythia, Mnemosyne). A consumer supplies a `loadSnapshot` + `getPassword` thunk pair and binds **zero** `@stoachain` crypto itself — all seedType-aware derivation (koala / chainweaver / eckowallet / pure-foreign, with the wrong-key refusal guard) is delegated to Codex's one canonical headless resolver instead of hand-rolled per consumer. Loads no React/DOM from `/ouronet`. `codex`-only release (`arweave-core` unchanged).

**v0.7.0** — additive, no breaking changes. Adds `autoSignApolloChallenge`, exported from `@ancientpantheon/codex/ouronet`: lets a server-side Automaton (Pythia first) prove ₱./Π. Apollo-account ownership autonomously, on a recurring timer, with zero browser and zero human prompt. Reuses the exact canonical challenge message and `dalos-apollo` Schnorr signing already proven by the existing browser `/apollo-verify` flow, so a signature it produces verifies against Pythia's existing verifier unchanged. `codex`-only release (`arweave-core` unchanged).

**v0.6.1** — dependency rename, no behaviour change. Released 2026-07-22. The Ouronet libraries moved to `@ouronet/ouronet-core` and `@ouronet/dalos-crypto` in the Phase-4 reorganisation; the old names are deprecated. The codec version gate now reflects the core's widened reader (accepts `"1.2"` and `"1.3"`) while asserting the writer stays pinned at `"1.2"`. **1570 specs pass.**

**v0.6.0** — Codex password rotation. New `rekeyCodex(snapshot, old, new)` — a pure, isomorphic transform (from `@ancientpantheon/codex/ouronet`) that re-encrypts the WHOLE secret inventory old→new (pre-flight verify, skip-not-drop, V2 output). Plus a `changeCodexPassword` store action wired as the default `onChangePassword`, so the change-password card works out of the box. Resolves Handoff 07.

**v0.5.1** — Fix the zbom STOA fee mark (`StoaChainCostDisplay`): render the gold ❖ glyph inline instead of an `<img>` to a host-app asset that broke in consumers (e.g. Mnemosyne). Self-contained in the bundle. No API changes.

**v0.5.0** — First functional aggregate: wired + bundled `codex-core`/`codex-ui`/`codex-ouronet`/`codex-arweave` through `provider`/`hooks`/`ui`/`ouronet`/`arweave` + `ui.css`; tsup dts-rollup so the `.d.ts` are self-contained.

**v0.0.1** — Initial package skeleton (empty barrels).

## Bundled member versions

<!-- BEGIN member-versions (generated by scripts/gen-readme-versions.mjs) -->
| Member package | Version |
| --- | --- |
| `@ancientpantheon/codex-core` | `0.7.0` |
| `@ancientpantheon/codex-ui` | `0.15.0` |
| `@ancientpantheon/codex-ouronet` | `1.8.0` |
| `@ancientpantheon/codex-arweave` | `0.9.3` |
| `@ancientpantheon/arweave-core` | `0.5.0` |
<!-- END member-versions -->
