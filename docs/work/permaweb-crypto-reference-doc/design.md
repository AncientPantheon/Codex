# Permaweb Crypto Reference Doc — Design

Topic 5 of `docs/work/permaweb-backup-pin-and-restore/design.md`, the
closing topic — written now that topics 1–4 (PIN protection, restore
findability, restore unlock-and-inject, on-chain identity tracking) are all
built, reviewed, and committed.

## Problem

`packages/codex/ARWEAVE_TAG_SCHEMA.md` already exists and already covers,
in genuinely reimplementable detail (read in full while shaping this
topic, not recalled from memory):

- §1–2: the two versioning axes and every tag, in canonical emission order.
- §3: the per-file encryption procedure (`Codex-Encryption-Version`).
- §4: the codex-backup dual-key envelope procedure
  (`Codex-Backup-Encryption-Version`) — both DEKs, the wrap-order
  step-by-step, both default wrap sources, **and the PIN wrap path in full
  cryptographic detail** (position derivation, mutual exclusivity, the
  tag-presence-based restore-routing rule, the restore order).

So the parent project's problem statement ("predates PIN UI and restore as
built features") is only partly still true: the *cryptographic* mechanism
of PIN protection and restore was already written up in §4, grounded
directly against `backupEnvelope.ts`/`backupReencryption.ts`/`flow.ts`, by
the `arweave-tag-schema-spec` topic. What §4 does NOT cover, because none of
it existed yet when §4 was written, is everything topics 1–4 of *this*
project actually built on top of that crypto:

1. **The PIN entry UI itself** — `PinKeypad.tsx`'s randomized on-screen
   keypad, and where/how `CodexBackupArea.tsx` collects a PIN per source
   before ever calling the envelope.
2. **Findability** — how a restorer gets from "seed words" to "a specific
   upload's real tags and blob bytes," which the envelope's own §4 restore
   steps assume as their starting point and never explain:
   seed words → Prime Arweave address (position 0) → the GraphQL query
   (owner filter, `Codex-Category: codex-backup` filter, `sort:
   HEIGHT_DESC` tiebreak) → the list UI's own "newest pre-selected, never
   auto-pick" rule → the blob fetch.
3. **The actual restore pathway end-to-end**, as application code, not just
   cryptographic steps: `RestoreCodexWizard`'s real step machine,
   `determineBackupSourceRouting`, `restoreCodexFromBackupEnvelope`,
   `buildSnapshotFromRestoredExport` (the field-mapping inverse of the
   export writer), and `importRestoredCodex` (the store action that
   actually persists a restored codex under a new password).
4. **The on-chain identity tracker** — not a cryptographic procedure at all,
   so §4 never touched it: the real deployed `A_RegisterCodexIdentity`
   signature and the Mnemosyne admin-gating boundary, the self-service
   `C_RecordArweaveUpload` call and what triggers it, the `UR_AWT|ListByCodex`
   history read, and the `UR_CIX|DataOrNull` registration check — including
   the corrected understanding (found this session) that it returns an
   always-present sentinel object, never Pact `null`.

## Approach

**Extend `ARWEAVE_TAG_SCHEMA.md` in place, rather than fork a second
document.** The doc's own opening paragraph already frames itself as "the
single place that ends the guessing" for this exact subject matter;
creating a second, separate crypto-adjacent reference doc would recreate
the exact "which document is current" confusion §1's two-versioning-axes
section was written to prevent for tags. Three new sections, each grounded
directly against the real, already-shipped source (not recalled from this
session's memory, even though this session built most of it):

- **New §5, "PIN entry and findability (the application layer above §4)."**
  Documents `PinKeypad.tsx`'s randomized-keypad mechanism and
  `CodexBackupArea.tsx`'s per-source opt-in collection (closing the gap
  between §4's "a PIN is collected" and how, concretely, today); then the
  findability pipeline (`findCodexBackupUploads.ts`'s client-side category
  filter + defensive sort, the GraphQL query's owner-filter-mandatory +
  `sort: HEIGHT_DESC` + block timestamp fields, the list UI's explicit
  never-auto-pick confirm step) ending exactly where §4's restore steps
  already pick up ("a specific backup's real tags and opaque blob bytes are
  in hand").
- **New §6, "End-to-end restore, as application code."** A named map from
  §4's crypto-level restore steps to the real functions/components that run
  them in order: `RestoreCodexWizard`'s step machine, tag-presence routing
  via `determineBackupSourceRouting`, the PIN prompt (reusing §5's
  `PinKeypad`, mode "enter"), `restoreCodexFromBackupEnvelope`,
  `buildSnapshotFromRestoredExport`, and `importRestoredCodex`'s
  refuse-if-not-empty guard + new-password persistence. This section does
  NOT repeat §4's cryptographic detail — it cross-references §4's step
  numbers and documents only the orchestration glue §4 was never scoped to
  cover.
- **New §7, "On-chain identity registration and upload tracking."** The
  real `A_RegisterCodexIdentity` 7-arg signature and the Mnemosyne
  admin-keyset scope boundary (this repo builds the transaction *builder*
  only, never submits it — the same boundary already stated in topic 4's
  own design doc, restated here for a reader who starts from this
  document alone); the self-service `C_RecordArweaveUpload` call and
  exactly when `realArweaveAdapter.ts`'s wiring triggers it (after a
  successful backup, only if registered); `UR_AWT|ListByCodex` for the
  historical list; and `UR_CIX|DataOrNull`'s sentinel-object shape
  (`is-registered` field, never a null check) as a dedicated, explicit
  callout — this was a real, easy-to-get-wrong misunderstanding this
  session itself corrected mid-shaping.

**Grounding discipline, same as the existing document's own precedent:**
every new section is written by reading the real current source first —
`PinKeypad.tsx`, `CodexBackupArea.tsx`, `findCodexBackupUploads.ts`,
`query.ts`, `RestoreCodexWizard.tsx`, `flow.ts`'s routing functions,
`restoreSnapshot.ts`, `store.ts`'s `importRestoredCodex`/
`buildRegisterCodexIdentityTx`, and `arweaveTracker.ts` — not recalled from
this session's conversation history, even where that history already
contains the answer, exactly as §3/§4 state they were written.

**Right-sized as one task, not a multi-wave plan.** This is a single
coherent deliverable — one file, three new sections, each independently
groundable — with no dependency ordering between the three sections'
drafting and no code to build/test. Per the plan skill's own escalation
rule ("One task total: skip the plan file, return to inline execution"),
this topic skips a formal `plan.md` and goes straight from this design to
writing the doc, then a lightweight self-review (fact-check every new
sentence against the cited source, check voice/formatting consistency with
§1–4, not a code review with lenses/validators — there is no code in this
topic's diff).

**Alternatives considered:**
- *A brand-new separate document* (e.g. `PERMAWEB_RESTORE_GUIDE.md`) —
  rejected: forks the "single place" framing `ARWEAVE_TAG_SCHEMA.md`
  explicitly claims for itself into two documents a future reader would
  have to reconcile, for no benefit — the new material is a direct
  continuation of the existing document's own subject (what happens to the
  same tags/envelope once posted, and what a reader does with them to
  restore or track a codex), not a different subject.
- *Rewriting/compressing §3–4 while adding the new material* — rejected:
  §3/§4 are current, accurate, and already reimplementable; touching them
  risks introducing drift into already-correct, load-bearing text for no
  reason connected to this topic's actual gap (everything NEW, not
  anything already documented).

## Acceptance criteria

- [ ] §5 documents the PIN entry UI and the findability pipeline in enough
      detail that a reader could locate/identify a specific backup upload
      from nothing but seed words, without reading any source file.
- [ ] §6 documents both restore pathways end-to-end as real, named
      application code (not re-derived crypto), cross-referencing §4's
      step numbers rather than duplicating them.
- [ ] §7 documents the on-chain identity tracker: the real
      `A_RegisterCodexIdentity` signature, the Mnemosyne scope boundary,
      self-service upload recording, the historical-list read, and the
      `UR_CIX|DataOrNull` sentinel-object correction, explicitly and
      prominently (not buried as a footnote) given it is the exact kind of
      mistake this session itself made and caught.
- [ ] Every factual claim in all three new sections is grounded against a
      real, current, cited source file/line read while writing it — no
      claim sourced only from this conversation's own memory of building
      the feature.
- [ ] The new sections read as a continuation of the existing document's
      voice/formatting (table conventions, MUST/MUST NOT normative
      language where applicable, "grounded directly against X, read
      directly while writing this section" provenance statements) — not a
      stylistically distinct appendix.

## Out of scope

- Any code change. This topic is documentation-only.
- Rewriting or restructuring §1–4 — additive only.
- Documenting Mnemosyne's own registration-submission mechanism — out of
  this repo's reach entirely, same boundary topic 4 already drew.
- A second copy of the crypto detail already in §3/§4 — §5/§6 cross-reference
  rather than restate it.
