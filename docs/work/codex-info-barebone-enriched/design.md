# Codex Info — Barebone vs. Enriched classification — Design

## Problem

The Codex Info display (`CodexInfoCard.tsx`, `CodexInfoPanel.tsx`) counts accounts and
keys inline, independently in each file, and the two already disagree on what a count
means — both fold observational (added-by-address, keyless) accounts into the headline
account total, so "accounts: 7" can mean 4 owned + 3 watched with no way to tell which.

There is no way today to tell a user whether their codex is fully reconstructible from
the Master Seed alone (a "Barebone" codex) or holds material that only exists because the
user added it (an "Enriched" codex, which needs its permaweb backup to be reconstructed).
There's no visibility into per-application data the codex stores on behalf of consuming
apps (`consumerSettings` — real, per-app-keyed, currently invisible in the UI). The
Address Book already stores four distinct kinds of entry but the UI only shows one total.
And nothing shows whether the Master Seed's words also happen to be valid under the
legacy Koala or Chainweaver word-list/checksum schemes, which matters for anyone
migrating from or restoring into those schemes.

## Approach

**One shared pure classifier**, `classifyCodexInventory(state)`, added to codex-ouronet's
state layer, returning the whole breakdown as a single structured object. `CodexInfoCard`
(codex-ouronet) renders its output instead of counting inline.

`CodexInfoPanel` (codex-ui's generic, chain-agnostic panel) cannot call this function
directly — codex-ui structurally cannot import codex-ouronet (the dependency runs the
other way), and the classifier needs codex-ouronet-only types. Moving the classifier down
into codex-core instead isn't viable either: it would need codex-core to import
codex-ouronet's entity types, inverting the one dependency direction the package graph
relies on. So `CodexInfoPanel` gets the narrower fix it *can* do standalone — stop
blending observational accounts into its headline count, via a small local predicate —
following the same already-established, deliberate precedent for duplicating a small
predicate across this exact boundary rather than sharing a function across it. This closes
the backlog item's "both files blend observational accounts" bug in both files, without
claiming the two files share logic they structurally cannot share.

**CORRECTED during review, via behavioral verification against a real kickstarted codex in `apps/codex-playground`:** a non-prime seed holding zero actual material (zero derived chainweb accounts, zero linked Arweave foreignKeys) does not count as "extra" on its own — it is structurally empty, not user enrichment. This was not hypothetical: `kickstartCodex`'s own "fresh-dalos backing seed" (F-012, `state/store.ts` — always created, always non-prime, always `accounts: []`) was misclassifying every such codex as "Enriched," confirmed live in the running UI before the fix.

Classification rule: **Barebone = system-created material only** — the single Chainweb
seed and its accounts, the one Ouronet account derived from it, the Arweave seed and its
accounts, and (if ever present) structural pure keys (`isCodexGuard` / `isDuoPurePrime`),
since those are never user-added regardless of which internal path created them.
**Enriched = anything the user added on top** — extra seeds, extra accounts, extra pure
keys, extra Arweave material. This is a "contains only what the system made for you, vs.
contains something you added" distinction, not a literal "100% reconstructible from 12/24
words" claim — confirmed during scoping that today's real creation path (OuronetUI, the
only production consumer) produces zero pure keys, so in practice a fresh codex matches
both readings simultaneously. The structural-key carve-out exists so the badge doesn't
flip to "Enriched" the day a feature like on-chain CodexID rotation is ever wired up to
create one of those keys automatically.

**Dictionary badges computed once, cached, self-healing.** A new field on `ICodexIdentity`
records whether the Master Seed's words are also valid under the Koala and/or Chainweaver
checksum schemes (DALOS is always true by construction — every master seed is DALOS-type
today). Computed from plaintext words, so it can only happen while unlocked: at creation
time when `kickstartCodex` is used, and lazily on first unlock thereafter if the field is
absent — which covers both legacy codices and every codex OuronetUI's own hand-built
creation path produces (it doesn't call `kickstartCodex`, so a creation-time-only hook
would never reach a real user's codex). `isChainweaverMnemonic` is added as a new wrapper
mirroring the existing `isKoalaMnemonic`, calling `StoaChainWalletBuilder.isValidMnemonic`
with an explicit `"chainweaver"` seedType — the explicit argument is required because the
no-argument fallback dispatches ambiguously by word count (see backlog: this is also why
`isKoalaMnemonic` itself has a latent mislabeling bug, logged separately, not fixed here).

**Address Book and App Data are direct reads, no new data model.** The Address Book
breakdown reads the existing `AddressBookEntry.type` discriminator
(`"ouronet" | "stoa" | "stoic-tag" | "arweave"`), already a clean 1:1 match for the four
requested rows. The App Data paragraph counts keys in the existing `consumerSettings`
record (`Record<consumerName, IConsumerSettings>`) — real per-app data already persisted,
simply never surfaced.

**Alternatives considered:**
- *Keep counting inline in each component* — rejected: perpetuates the exact
  divergent-counts bug this design exists to close.
- *New component replacing both `CodexInfoCard` and `CodexInfoPanel`* — rejected: larger
  blast radius (every import site of either component) for no benefit the shared-classifier
  approach doesn't already deliver.
- *Compute dictionary badges at creation only* — rejected: OuronetUI's production
  creation path doesn't call `kickstartCodex`, so a creation-only hook would never run for
  a real user; the lazy-on-first-unlock fallback is required, not optional.

## Acceptance criteria

- [ ] `CodexInfoCard` renders from one shared classifier function instead of counting
      inline. `CodexInfoPanel` (a different package, cannot import the classifier — see
      Approach) stops blending observational accounts into its own headline count via its
      own local fix, so neither file blends observational accounts into an owned-account
      total anymore, even though they do not literally share one function.
- [ ] A "Barebone" or "Enriched" label is shown at the Codex Info display, correct for a
      freshly created codex (Barebone) and for a codex with any user-added seed, account,
      or pure key (Enriched).
- [ ] The Barebone paragraph lists the Master Codex Seed, Ouronet Account(s), Chainweb
      Keys, and Arweave Accounts using the codex's actual current counts (not hardcoded to
      literally "1/1/3/2" — so it stays correct if the baseline ever changes), plus any
      structural pure keys (`isCodexGuard`/`isDuoPurePrime`) if present.
- [ ] The Enriched paragraph lists only the categories that are non-zero (Ouronet Accounts
      extra, Chainweb Seeds extra, Arweave Seeds extra, Seed-based Chainweb Keys, Pure
      Chainweb Keys, Arweave Accounts extra); when every category is zero it shows an
      explicit "nothing extra" state rather than hiding the paragraph.
- [ ] A Watched sub-paragraph shows Watched Ouronet / Chainweb / Arweave counts, separate
      from owned-account counts in both the Barebone and Enriched paragraphs.
- [ ] An Address Book sub-paragraph shows four counts — Ouronet, Stoic Tags, Chainweb,
      Arweave — read from the existing entry-type discriminator.
- [ ] An App Data paragraph shows "N Apps data stored", counting keys in the existing
      `consumerSettings` record.
- [ ] The CodexID display shows a Barebone/Enriched medallion alongside the Master Seed's
      dictionary badges (DALOS always; Koala and/or Chainweaver when the words validate
      against that scheme's checksum).
- [ ] Dictionary badges are read from a cached field, not recomputed by decrypting the
      seed on every render; a codex created before this feature existed gets the field
      populated the next time it's unlocked, without user action.
- [ ] "Preview observational Codex ID" still defaults off (regression check only — already
      fixed in 1.11.0, not new work in this topic).

## Out of scope

- On-demand key-floor provisioning for transaction signing (shaped as its own topic,
  pending resolution of whether a Ouronet account's own keyset already contains a spare
  codex-held key — the fact that decides whether the real floor is 3 or 4).
- Fixing `isKoalaMnemonic`'s ambiguous no-`seedType` fallback (logged to backlog as a
  separate pre-existing defect).
- Any change to OuronetUI's own creation flow. This topic only changes the Codex
  package's info display and adds the cached dictionary-badge field, which OuronetUI picks
  up through the package's existing hooks with no changes on their side required for the
  display itself. Whether OuronetUI wires its own surfaces to the new breakdown is theirs
  to decide separately.
- Changing what `consumerSettings` stores or how apps write to it — this topic only
  surfaces a count of what's already there.
- Wiring OuronetUI's creation path to mint a `CodexGuard` key (logged to backlog as a
  separate, currently-orphaned feature area — a scope decision, not part of this display
  work).
