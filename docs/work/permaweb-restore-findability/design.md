# Permaweb Restore — Findability — Design

Topic 2 of `docs/work/permaweb-backup-pin-and-restore/design.md`. Split from
the original single `permaweb-restore-engine` topic at shaping time
(2026-12-02) — see that doc's Topics section for why.

## Problem

A user who loses their codex but still has their Master Seed words has no
way to get it back today. The pieces needed to find and retrieve the right
backup don't exist yet, not just unwired:

1. `queryOwnerUploads` (the only owner-scoped, security-policy-compliant
   query — mandatory address filter, anti-tag-forgery) fetches no block
   timestamp and requests no explicit sort order, so "show the newest
   backup first" has never been a guaranteed property of this codebase —
   only an unpinned gateway default.
2. Nothing filters results to `Codex-Category: codex-backup` specifically —
   `queryOwnerUploads` returns every upload from that address, backups and
   plain file uploads alike.
3. No blob-fetch helper exists anywhere. The only precedent is three inlined
   lines in `LibraryArea.tsx` (`fetch(openUrl(id, {pool})).then(r =>
   r.arrayBuffer())`).
4. No UI exists to type seed words, derive the lookup address, see results,
   or pick one. `CodexBackupInformatics.tsx` says so outright.

## Approach

**One new wizard component**, `RestoreCodexWizard.tsx`
(`packages/codex-arweave/src/panel/`), mirroring the multi-step pattern
`LegacyPrimeMigrationWizard.tsx` already uses in a sibling package rather
than inventing a new wizard shape. This topic builds its first five steps —
seed words → derived address → query → list → fetch — and stops at "a
specific backup's real tags and opaque blob bytes are in hand." Topic 3
(`permaweb-restore-unlock-and-inject`) extends the same file with the
remaining steps (unlock, password, inject); this topic does not render or
reference anything past "ready to unlock."

**Step 1 — seed words → address.** Reuses the exact derivation this package
already has for eligibility checking (`derivePrimeSeed`/
`checkArweaveRestoreEligibility`'s own seed-words → DALOS bitstring →
position-0 derivation, worker-injected, never hardcoded) — no new derivation
code, a new UI step calling the existing function.

**Step 2 — query, extended with what findability actually needs.**
`queryOwnerUploads` itself is untouched (it's the security-audited,
anti-tag-forgery-policy primitive — not this topic's to alter beyond what's
below). Two small, additive changes to `packages/arweave-core/src/rebuild/`:
- The GraphQL query gains an explicit `sort: HEIGHT_DESC` argument and
  fetches `block { timestamp height }` per edge — today neither is
  requested, so "newest first" has only ever been an unpinned gateway
  default, not a property this codebase asserts. `OwnerUploadRecord` gains
  `timestamp`/`height` fields (both nullable — an unconfirmed/pending
  transaction has neither) so the list UI can show "uploaded on `<date>`"
  and sort defensively even if a future gateway ignores the sort argument.
- Category filtering happens **client-side**, in the new findability
  function, not inside `queryOwnerUploads`: `OwnerUploadRecord.tags` already
  carries every tag verbatim, so filtering to `Codex-Category: codex-backup`
  needs no change to the query layer's security-sensitive surface at all.

**Step 3 — list, never auto-pick.** Carried forward verbatim from the
absorbed `arweave-seed-restore/design.md`: present matches newest-first,
pre-select the newest, require an explicit confirm click. Zero results
(valid words, nothing found) and invalid words (`BigInt` parse failure at
the derivation step) both produce an honest, distinct "nothing found"/
"those aren't valid seed words" state — never a silent hang, never
something that looks like a match but isn't.

**Step 4 — fetch.** A new helper, `fetchArweaveBlob(pool, id,
{openUrl}): Promise<ArrayBuffer>` extracted from `LibraryArea.tsx`'s
existing inline pattern into `packages/codex-arweave/src/library/` so this
wizard and `LibraryArea` share one implementation instead of two. Honest
failure on a network error or a 404 (the transaction confirmed its tags but
the data layer hasn't propagated yet, or never will) — never treated as
"not found" (a different, false signal to show for a different cause).

**Alternatives considered:**
- *Add the category filter inside `queryOwnerUploads` itself* — rejected:
  that function is the security-audited primitive with a hard-coded,
  reviewed tag set; widening its surface for one caller's convenience is a
  bigger, riskier change than filtering the (already fully-tagged) records
  it returns.
- *Use `queryUploadsByTag` instead of `queryOwnerUploads`* — rejected: that
  function has no mandatory owner filter (it's the tag-only primitive built
  for a different, narrower safety-net use), so routing findability through
  it would mean giving up the anti-tag-forgery guarantee this exact feature
  most needs.
- *Trust the gateway's default sort order without an explicit `sort`
  argument or timestamps* — rejected: "newest first" is exactly the kind of
  property that must be asserted, not assumed, for a restore flow — the
  cost of getting it wrong is presenting last year's backup as the newest.

## Acceptance criteria

- [ ] Typing valid seed words and confirming re-derives the same Prime
      Arweave address `checkArweaveRestoreEligibility` would derive for that
      codex, with no other input required.
- [ ] The wizard lists every `Codex-Category: codex-backup` upload for that
      address, newest first by the query's own `sort: HEIGHT_DESC` plus
      block timestamp (not merely gateway-default ordering), with the
      newest pre-selected and an explicit confirm control before proceeding
      — never a silent auto-pick.
- [ ] A valid address with zero backup uploads produces a distinct,
      unambiguous "nothing found here" state; invalid/incomplete seed words
      produce a distinct "those aren't valid seed words" state; neither is
      reachable by any other path.
- [ ] Confirming a selection fetches that transaction's real byte content
      and hands the chosen upload's tags + blob to whatever renders next —
      this topic does not decrypt or unlock anything.
- [ ] A network/fetch failure after a valid selection produces an honest,
      retryable error state, distinct from "nothing found."

## Out of scope

- Everything past "blob in hand": PIN prompting, unlocking either source,
  the new-password prompt, writing anything to the browser — topic 3.
- Any change to `queryOwnerUploads`'s owner-filter security policy itself.
- Identity-based findability (Codex ID alone, no Master Seed) — settled as
  out of scope for the whole project.
