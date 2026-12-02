# Permaweb Backup, PIN Protection & Restore — Design

**Absorbs and supersedes** `docs/work/arweave-identity-restore/plan.md` and
`docs/work/arweave-seed-restore/design.md` (both marked accordingly, kept for
history). Grounded against live code and a live mainnet probe during shaping
(2026-12-01/02), not recalled from memory.

## Problem

The upload-side crypto engine (two-DEK envelope, two default wrap sources —
Master Seed and Standard Apollo/Codex ID, the PIN wrap variant) is built and
was hardened this session (fee cap from real bytes, bitstring shape
validation, a pre-post round-trip self-check, an honest `Codex-Encrypted`
tag). But four real gaps remain between "the engine works" and "the feature
works":

1. **PIN protection has no UI anywhere.** The adapter contract
   (`backupCodex: (exportJson: string) => Promise<CodexBackupResult>`) has no
   PIN parameter on either the upload or restore side, despite the engine
   fully supporting it.
2. **Restore has zero production callers.** `restoreCodexFromBackupEnvelope`
   works and is unit-tested; nothing in the app calls it. A user who loses
   their codex but has their seed words cannot get it back today.
3. **CodexID cannot show its own history**, even though StoaChain already has
   a live, deployed, working mechanism for exactly that
   (`ouronet-ns.CODEX`'s `CODEX|T|ArweaveTracker` + `UR_AWT|ListByCodex`,
   confirmed live against mainnet during shaping) — it is simply never called
   from this app, and the one placeholder builder that exists
   (`buildRegisterCodexIdentityTx`, `store.ts:2427`) targets the wrong
   function name and is missing required arguments.
4. **No single document explains how any of this works end-to-end**,
   reimplementable from the document alone — `ARWEAVE_TAG_SCHEMA.md` covers
   the tag contract and the envelope, but predates PIN UI and restore as
   built features.

## Approach

Four independently-shippable topics, each its own `docs/work/<topic>/`
sibling, built in this order:

1. `permaweb-pin-protection`
2. `permaweb-restore-engine`
3. `codex-identity-onchain-tracking`
4. `permaweb-crypto-reference-doc`

**Scope boundary, established this session, applies to all four:** Mnemosyne
(the standalone codex-management web app — its own repo, not this one) is the
only party holding the on-chain "Mnemosyne operator" admin keyset required to
co-sign `ouronet-ns.CODEX.A_RegisterCodexIdentity` (confirmed live against
mainnet: the call fails without that keyset's signature). This repo builds
and corrects the transaction *builder*, and everything that is self-service
once an identity is registered (recording an upload, reading the history
back). It does not, and structurally cannot, submit the admin-gated
registration itself — that is Mnemosyne's infrastructure, the same boundary
already drawn elsewhere in this codebase ("Pythia's / Mnemosyne's actual
delegation... their own repos", `khronoton-headless-kadena-resolver/design.md`).

**Two decisions this shaping conversation settled, carried forward as fixed
rather than left open:**

- **Codex Identity data itself stays excluded from the backup payload.**
  Existing, deliberate privacy decision (`codec.ts:183`); not revisited.
  Consequence accepted: a codex restored from Master Seed alone has no Codex
  Identity, and therefore no Standard-Apollo unlock path for any *future*
  backup, until an identity is separately registered/recreated.
- **Findability stays Master-Seed-only.** Locating a backup at all requires
  deriving the Prime Arweave address (position 0) from the Master Seed's
  words — confirmed directly by the owner ("uploads are done from address #0
  only"). The Standard Apollo / Codex ID path is an alternate **unlock**
  mechanism for a backup already found this way — never an alternate way to
  **find** one. This settles, as **Option C**, the blocking decision left
  open in the now-absorbed `arweave-identity-restore/plan.md`.

**Alternatives considered and rejected:**

- *Building a StoaChain identity→backup index from scratch* (Option B from
  the absorbed plan) — rejected not on merit but on discovery: it already
  exists, deployed, on-chain. "Build it" became "wire it," moved into topic 3
  rather than invented as new crypto/infrastructure.
- *A public identity-fingerprint Arweave tag* (Option A) — rejected on the
  same reasoning as the absorbed plan: makes a codex's backups permanently,
  publicly linkable to its Codex ID by anyone who learns that ID, with no way
  to revoke the link. The on-chain tracker is strictly better here — it is
  gated by the codex's own rotatable guard, not a bare public tag.

## Acceptance criteria

- [ ] A user can protect either default wrap source with a PIN at backup
      time, through a dedicated entry UI, strictly opt-in.
- [ ] A user can restore a codex starting from nothing but seed words (and,
      if the chosen backup needs one, a PIN), ending in a working,
      newly-passworded codex.
- [ ] A PIN-protected backup's restore flow asks for the PIN only when that
      backup's own tags say a PIN is needed for the chosen source — never
      discovered via a failed blind attempt.
- [ ] The CodexID page shows every Arweave upload ever recorded against that
      identity, or an honest "not registered on-chain yet" state when no
      identity row exists.
- [ ] A dedicated reference document explains the full envelope, the PIN
      mechanism, findability, the on-chain identity tracker, and both restore
      pathways well enough to reimplement from the document alone.

## Out of scope

- Mnemosyne's admin co-signing / actual submission of
  `A_RegisterCodexIdentity` — a different repo's concern.
- Including `codexIdentity` itself in the backup payload (unchanged privacy
  decision, see above).
- Identity-based *findability* — an identity-derived public Arweave tag, or
  any lookup path that doesn't start from Master Seed words. Explicitly
  settled as Option C, see above.
- Stoic PIN (the StoaChain/chainweb-derivation PIN variant) — no per-guess
  brute-force cost; deferred in the original design and still deferred here.
- Smart Apollo "pause" authority — unrelated, separate mechanism.
- Codex Identity as its own transactional/funded entity — a separate, larger
  product direction.

## Topics

1. `permaweb-pin-protection` — PIN entry UI (randomized on-screen keypad) for
   upload opt-in and restore prompting; engine fixes for the position-1
   degeneracy and the overclaimed brute-force-strength spec text.
2. `permaweb-restore-findability` — **split from the original single
   `permaweb-restore-engine` topic at shaping time (2026-12-02)**: almost
   nothing around the restore engine existed yet, not just unwired —
   findability (seed words → address #0 → query, explicit `Codex-Category`
   filter + pinned `sort: HEIGHT_DESC` + block timestamps added to the
   gateway query), the list UI (newest pre-selected, explicit confirm, never
   auto-pick), and the blob fetch. Ends at "a specific backup's real tags
   and opaque blob bytes are in hand," ready to unlock.
3. `permaweb-restore-unlock-and-inject` — the other half of the original
   topic: two-pathway unlock (Master Seed / Standard Apollo, invoking topic
   1's PIN prompt when needed), the new-password prompt, and the actual
   import mechanism — confirmed at shaping time that **no "re-import an
   export into the browser" code path exists anywhere in this codebase
   today**, so this topic builds it for the first time, not just wires an
   existing one. Extends the same wizard component topic 2 creates, picking
   up right where "blob ready" left off.
4. `codex-identity-onchain-tracking` — fix the registration transaction
   builder; wire self-service upload recording and the historical-list read
   into the CodexID page.
5. `permaweb-crypto-reference-doc` — the dedicated, reimplementable write-up,
   written once topics 1–4 are settled.
