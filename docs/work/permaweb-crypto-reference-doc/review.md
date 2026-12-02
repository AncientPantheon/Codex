# Permaweb Crypto Reference Doc — Review

Scope: `packages/codex/ARWEAVE_TAG_SCHEMA.md` — 3 new sections (§5 PIN entry
+ findability, §6 end-to-end restore, §7 on-chain identity tracking)
appended after the existing §4. Documentation-only change, no code, no
tests, no tsc — the lens/validator pipeline doesn't apply; this topic's own
design.md states the review is a direct fact-check against real source
instead, and that is what follows.

## Fact-check (every claim in the three new sections, re-verified against the cited file after drafting, not just while drafting)

- **§5.1 (`PinKeypad`)** — re-read `PinKeypad.tsx` after drafting: Fisher-Yates
  shuffle via `crypto.getRandomValues` confirmed (not `Math.random()`);
  6–15 digit bounds confirmed (`MIN_PIN_LENGTH`/`MAX_PIN_LENGTH`); the
  buffer-clear-before-`onComplete` ordering confirmed in both
  `onSubmitEntry`'s `"enter"` branch and `onAcknowledgeSubmit`; the
  mode-"set" re-entry-mismatch restart (fresh shuffle, `firstPin` reset)
  confirmed. `CodexBackupArea.tsx`'s per-source opt-in/clear-on-toggle-off
  and `pinSelectIncomplete` gating were verified during topic 1's own
  review (`permaweb-pin-protection`) and are restated here, not re-derived.
- **§5.2 (findability)** — re-read `findCodexBackupUploads.ts` and `query.ts`
  after drafting: the owner-filter-mandatory SECURITY note, the pinned
  `sort: HEIGHT_DESC` + `block { timestamp height }` query fields, and the
  defensive null-sorts-last comparator are all quoted/paraphrased directly
  from the real current source, not recalled. `RestoreCodexWizard.tsx`'s
  `deriveAndQuery`/`doFetch` functions confirmed the exact 3-step pipeline
  (derive → query → fetch) and the explicit-confirm-required list step
  (`handleConfirm`, gated on `selectedId`, never auto-firing on arrival at
  `"list"`).
- **§6 (end-to-end restore)** — re-read `RestoreCodexWizard.tsx` in full: the
  step-union, the `"ready"` routing `useEffect`, the shared
  `attemptUnlock`/`lastUnlockAttemptRef` retry path, and the "same screen,
  not a separate step" note on `"set-password"` all confirmed against the
  component's own doc comments and code. `restoreSnapshot.ts` and
  `store.ts`'s `importRestoredCodex` re-read in full: the `"1.3"`-only
  guard, the `consumerSettings: {}`/`codexIdentity: undefined`
  unconditional fields, the fresh `lastUpdatedAt` stamp, the
  refuse-if-not-empty guard's full field list, the TOCTOU mutex, and the
  post-re-encryption round-trip verification are all described exactly as
  implemented, not simplified past the point of accuracy.
- **§7 (on-chain tracking)** — re-read `arweaveTracker.ts` and `store.ts`'s
  fixed `buildRegisterCodexIdentityTx` after drafting: the 7-arg shape and
  order match exactly; the `assertSafeForPactStringLiteral`/non-negative-
  integer validation (this session's own review-fix on topic 4) is
  described accurately. Re-read `ForeignChainsWiring.tsx`'s
  `createRecordArweaveUpload` directly (not taken from the earlier build
  agent's self-report) to confirm the exact four-no-op-then-execute order
  §7.2 describes. Re-read `CodexUploadHistoryArea.tsx`'s own header comment
  directly to confirm the six-state enumeration (this document describes
  5 user-visible states plus the "not available" seam-absent state as a
  6th — matches the component's own comment verbatim).
- **§7.3 (the sentinel-object correction)** — this is a restatement of a
  fact already confirmed live against mainnet earlier in this session
  (`UDC_CIX|Unregistered`/`WithRegisteredFlag` branches read directly from
  `21_CODEX.pact`) and already encoded in `arweaveTracker.ts`'s own doc
  comments and `isCodexIdentityRegisteredOnChain`'s implementation — no new
  claim introduced here, only elevated to its own prominent subsection per
  design.md's explicit acceptance criterion that this NOT be buried as a
  footnote.

## Voice/formatting consistency

Checked against §1–4's own conventions: table use for enumerable
tag-name/role mappings (none needed in §5–7 — nothing in the new material
is a tag-name enumeration), `**bold**` for load-bearing single-sentence
rules, "grounded directly against X, read directly while writing this
section" provenance statements at each section's own opening, MUST-level
normative language reserved for the one place it's actually load-bearing
(§7.3's sentinel-object warning). No new terminology introduced that
conflicts with existing terms (e.g. "default source," "wrap source," "IDEK
tag pair" are all reused verbatim from §4, never redefined or renamed).

## Acceptance criteria (from this topic's own design.md)

- [x] §5 documents the PIN entry UI and findability pipeline in enough
      detail to locate a specific backup from nothing but seed words.
- [x] §6 documents both restore pathways end-to-end as real named
      application code, cross-referencing §4's steps rather than
      duplicating them.
- [x] §7 documents the on-chain tracker, with the `UR_CIX|DataOrNull`
      sentinel-object correction as its own explicit, prominent
      subsection (§7.3), not a footnote.
- [x] Every factual claim re-verified against real, current source after
      drafting, not left resting on this session's own memory of building
      the feature.
- [x] New sections read as a continuation of §1–4's existing voice.

No findings. One topic, one file, no code — closes cleanly on the first
pass.
