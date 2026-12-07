# Codex Backup Wizard Steps — Design

## Problem

`CodexBackupArea.tsx` (the "Back up codex to Arweave" modal, mounted from
`CodexIdPage.tsx` and `ArweavePanel.tsx`) drives its UI off an internal
phase state machine (`idle → confirming → pin-select → uploading →
done/error`), but nothing in the rendered UI ever tells the user which
phase they're in, how many phases remain, or how to go back. Each phase
silently replaces the last. Owner report: "i dont know what button to
press, where am at... this is a mess." Session context/size/PIN-hint text
was already added to the idle screen earlier this session, but that
doesn't fix the structural problem — there is still no visible step
indicator and no way back once past the first screen.

## Approach

Reuse this codebase's own established wizard convention — `LegacyPrimeMigrationWizard.tsx`
and `UploadWizard.tsx` both render `CodexModalShell`'s `subtitle` as
`"Step N of M — <label>"`, with an unnumbered "finalize"-style terminal
screen getting its own fixed subtitle instead of a step count.

Restructure `CodexBackupArea`'s phases into exactly that shape:

- **Step 1 of 2 — Review & Confirm**: merges today's `idle` + `confirming`
  phases into one visible step — the target/size/PIN-hint context lines
  (already built), the permanence warning, and the Confirm button, all
  under the "Step 1 of 2" subtitle. No new content; same content, one
  visible step instead of two silent ones.
- **Step 2 of 2 — Protect with a PIN (optional)**: today's `pin-select`
  phase, relabeled under "Step 2 of 2". Gains a real **Back** button
  returning to Step 1 (does not exist today — `pin-select`'s only exit is
  Cancel, which closes the whole wizard). Going back re-enters Step 1 at
  its idle state (the already-resolved `pendingExportJson` is discarded —
  re-confirming re-resolves it fresh, preserving the existing "always
  current state at confirm time" guarantee).
- **Terminal result screen (unnumbered, no step count)**: today's
  `uploading`/`done`/`error` phases, collapsed into one unnumbered screen
  with its own fixed subtitle ("Uploading…" / "Backup complete" /
  "Backup failed"), mirroring `LegacyPrimeMigrationWizard`'s own
  `"finalize"` step being deliberately absent from its step count.

`PinKeypad.tsx`'s own internal entry → reentry → acknowledge micro-flow is
untouched — it stays exactly as-is, nested inside Step 2's content.

**Alternatives considered:**
- A persistent visual stepper (numbered circles, all steps visible at
  once) — rejected: no existing component for this anywhere in the
  codebase; net-new UI to design and test, for a benefit (seeing the
  whole journey at a glance) the text subtitle mostly already gives, for
  a 2-step wizard where "at a glance" barely matters.
- Keep every current phase as-is, just add the subtitle text with no
  restructuring/no Back button — rejected: leaves the actual navigation
  complaint (no way back from PIN to review) unfixed, which is half of
  the reported problem.

## Acceptance criteria

- [ ] Opening the backup wizard shows "Step 1 of 2 — Review & Confirm" as
      the modal's visible subtitle, with the target/size/PIN-hint lines and
      the permanence warning both visible on this one screen.
- [ ] Clicking Confirm on Step 1 advances to a screen whose visible
      subtitle reads "Step 2 of 2 — Protect with a PIN (optional)".
- [ ] Step 2 has a visible, working **Back** button that returns to Step 1
      without losing anything the user would reasonably expect to keep
      (the review/warning screen re-renders normally; a fresh confirm
      re-resolves the export, same as today's existing "always current at
      confirm time" guarantee).
- [ ] Clicking Continue on Step 2 shows an unnumbered "Uploading…" screen
      (no step count), which — on success — shows an unnumbered "Backup
      complete" result with the existing data-item id + permaweb link, or
      — on failure — an unnumbered "Backup failed" result with the
      existing error message.
- [ ] Cancel remains available and functional on both numbered steps (not
      the terminal result screen, matching today's existing behavior where
      a finished/failed upload has no "cancel" concept).
- [ ] `PinKeypad`'s own entry/reentry/acknowledge sub-flow inside Step 2 is
      pixel-for-pixel unchanged from today.
- [ ] All 17 existing `CodexBackupArea` tests are updated (not dropped) to
      match the new step structure and still pass; new tests cover the
      step subtitle text and the new Back button.

## Out of scope

- A persistent visual stepper component (rejected approach, see above).
- Any change to `PinKeypad.tsx` itself.
- Any change to the two mount sites' own props/wiring beyond what the
  restructured phases require internally (no new props on
  `CodexBackupAreaProps`).
- Any change to the actual upload/encryption logic (`backupCodex`,
  envelope encryption) — this is a UI/navigation redesign only.
