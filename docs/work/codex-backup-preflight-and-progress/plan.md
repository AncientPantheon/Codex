## Wave 1
- [x] T1: Extend `reencryptBackupSecretFields` to cover EVERY codex-password ciphertext field in the export, not just §6's three, and emit per-field progress — done when: the five currently-unhandled paths (`kadenaWallets[].secret`, `kadenaWallets[].wordsSecret`, `ouronetWallets[].secret`, `ouronetWallets[].backup`, `arweaveSeeds[].wordsSecret`) are re-encrypted alongside the existing three; a `total` is computed before the walk and `onProgress(done, total, stage)` fires once per field; absent/empty fields are counted neither in `total` nor as progress. codex-core treats `kadenaWallets`/`ouronetWallets` entries structurally (`Record<string, unknown>`, named string fields) rather than importing consumer types — core's generics (`StoaChainSeed = unknown`) forbid naming them.
  - files: `packages/codex-core/src/codex/backupReencryption.ts`, `packages/codex-core/tests/backup-reencryption.test.ts`
- [x] T2: Drift guard proving the handled-path list is COMPLETE — done when: a test builds a full multi-keyring export, scans it for every self-identifying V2 envelope (`isEncryptedV2`) at any depth, and fails if any detected envelope path is absent from the implementation's handled list. This is what stops a future secret field from silently riding out unprotected, given core cannot share `iterateCodexSecretRefs` across the package boundary.
  - files: `packages/codex-core/tests/backup-reencryption-coverage.test.ts`

## Wave 2 (depends on Wave 1)
- [x] T3: Update `IMPORT_EXPORT_CONTRACT.md` §6 so its table matches the implemented set, and restate §5's extension protocol to require adding a row + a handler + a coverage-test entry in the same change — done when: §6 lists all eight paths and no longer says "the exact three fields".
  - files: `packages/codex/IMPORT_EXPORT_CONTRACT.md`
- [x] T4: Thread envelope progress through the backup flow — done when: `BackupCodexToLibraryOptions` gains `onEnvelopeProgress?: (done, total, stage) => void`, `backupCodexToLibrary` forwards it into both `reencryptBackupSecretFields` calls with distinct stage labels, and reports the RSA-4096 eligibility derivation and each PIN keygen as named indeterminate stages; the existing chunk `onProgress` is untouched.
  - files: `packages/codex-arweave/src/library/flow.ts`, `packages/codex-arweave/tests/backup-envelope-progress.test.ts`

## Wave 3 (depends on Wave 2)
- [x] T5: Pre-flight unlock gate in the wizard — done when: `CodexBackupArea` renders an unlock step BEFORE Review & Confirm whenever the codex is locked, rejects a wrong password at that step via `verifyCodexPassword` without attempting a backup, skips the step entirely when already unlocked, and captures the password once for the whole run so a mid-backup TTL expiry cannot abort it.
  - files: `packages/codex-arweave/src/panel/CodexBackupArea.tsx`, `packages/codex-arweave/tests/e4-panel-codex-backup.test.tsx`
- [x] T6: Determinate progress UI — done when: the uploading phase renders a progress bar driven by `onEnvelopeProgress` showing `done/total` and the current stage name, named stages render without a fake percentage, and the upload phase follows as a second segment.
  - files: `packages/codex-arweave/src/panel/CodexBackupArea.tsx`, `packages/codex-arweave/tests/e4-panel-codex-backup.test.tsx`
- [x] T7: Wire the real adapter — done when: `realArweaveAdapter`'s `backupCodex` passes `onEnvelopeProgress` through from the panel, and the locked-codex guard distinguishes "locked" from "reveal failed" now that the caller establishes lock state up front.
  - files: `apps/codex-playground/src/realArweaveAdapter.ts`, `apps/codex-playground/tests/codex-backup-wiring.test.ts`

## Wave 4 (added 2026-12-06 — stale-secret repair, after the root cause was traced)

Context: the backup's new full-coverage walk hit a field —
`arweaveSeeds[].wordsSecret` — sealed under a DIFFERENT password than the
codex's current one. Root cause, fully traced: `authenticate()` cached a
password without validating it, the owner unlocked with a one-character typo,
and the structural migration they then ran CREATED that field under the typo.
Exactly one field of 105 ended up on the wrong key. Validating the unlock
(shipped earlier the same day) stops new ones; it cannot repair existing ones.

- [x] T8: `resealStaleSecrets` — re-seals secrets that open under a supplied previous password, under the codex's CURRENT password — done when: healthy fields are left byte-identical, fields opening under neither password are reported in `stillStale` and never touched (skip-not-drop, same as `rekeyCodex`), the caller's snapshot is never mutated, and a candidate equal to the current password is a no-op.
  - files: `packages/codex-ouronet/src/rekey/index.ts`, `packages/codex-ouronet/tests/reseal-stale-secrets.test.ts`
- [x] T9: `resealStaleCodexSecrets` store action — done when: it reads the current password from the live cache (a repair, never a rotation), persists + mirrors every slice on success, and writes nothing at all when there was nothing to repair.
  - files: `packages/codex-ouronet/src/state/store.ts`
- [x] T10: Repair affordance on the backup failure screen — done when: it appears ONLY for a failure that actually names an undecryptable field (never for a gateway error), passes the typed previous password to the seam, names the repaired paths, says so plainly when nothing was repaired, and never echoes the typed password into the DOM.
  - files: `packages/codex-arweave/src/panel/CodexBackupArea.tsx`, `packages/codex-arweave/tests/e4-panel-codex-backup.test.tsx`
- [x] T11: Real-codex coverage check — done when: the REAL field walk runs against REAL local exports under an env-supplied password, skips exports the password does not open (a shared folder holds several codices), skips entirely when exports or password are absent (CI), and reports field PATHS only.
  - files: `apps/codex-playground/tests/backup-coverage-against-real-codex.test.ts`
- [x] T12: `changeCodexPassword` mirrored every re-keyed slice into state EXCEPT `arweaveSeeds` — persisted correctly but stale in memory, so every Arweave-seed read failed for the rest of the session until a reload. Found while wiring T9.
  - files: `packages/codex-ouronet/src/state/store.ts`

## Wave 5 (added 2026-12-06 — review findings + the discovery gap)

The review pass (four parallel lenses) found a defect WORSE than the one it
was reviewing: the repair shipped in Wave 4 could re-seal the entire codex
under a mistyped password. All tests passed when it shipped — they only ever
exercised the direction the author had in mind. T13-T18 are the fixes.

- [x] T13: `resealStaleSecrets` direction guard — done when: it refuses when it would re-seal MORE fields than already open under the supplied current password (the signature of a reversed repair), writes nothing when it refuses, and still runs normally on a genuine minority repair. `verifyCodexPassword` is NOT the gate: its one-success rule is deliberately permissive so a straggler never condemns a correct password at unlock, which means a straggler's own password passes it too.
  - files: `packages/codex-ouronet/src/rekey/index.ts`, `packages/codex-ouronet/tests/reseal-stale-secrets.test.ts`
- [x] T14: `resealStaleSecrets` verifies each re-sealed field decrypts back to the EXACT original plaintext before discarding the only copy — the same decrypt-back-and-compare `importRestoredCodex` already applies.
  - files: `packages/codex-ouronet/src/rekey/index.ts`
- [x] T15: `verifyCodexPassword` no longer returns `"wrong"` on the FIRST `WrongPasswordError` — on a mixed-password codex that condemned a CORRECT password purely by probe order, locking the owner out of the codex AND of the repair (which needs an unlocked codex).
  - files: `packages/codex-ouronet/src/rekey/index.ts`
- [x] T16: Legacy-envelope pass-through on restore — done when: `restoreCodexFromBackupEnvelope` passes a still-sealed codex-password V2 envelope through untouched instead of IDEK-decrypting it. Widening the inventory from 3 to 8 paths had made every already-posted backup UN-RESTORABLE, discovered by the one person whose device is gone.
  - files: `packages/codex-arweave/src/library/flow.ts`, `packages/codex-arweave/tests/backup-envelope-progress.test.ts`
- [x] T17: A PIN supplied for an absent wrap source is REFUSED before any work — it was silently dropped, posting a permanent upload with no PIN protection while the user believed it was protected.
  - files: `packages/codex-arweave/src/library/flow.ts`, `packages/codex-arweave/tests/backup-envelope-progress.test.ts`
- [x] T18: `findStaleSecrets` + a pre-flight check on the backup screen — closes the DISCOVERY gap. The owner's stale field existed for six weeks and nothing surfaced it until a backup touched it mid-flight, on the irreversible operation. Read-only by construction (never calls `ref.write`, the store action performs no persist and no `set`), reports `checked` as well as `stale` so "nothing found" is distinguishable from "nothing looked at", and INFORMS rather than gates — a stale field in a slice the backup never touches must not block a valid backup.
  - files: `packages/codex-ouronet/src/rekey/index.ts`, `packages/codex-ouronet/src/state/store.ts`, `packages/codex-arweave/src/panel/CodexBackupArea.tsx`, `apps/codex-playground/src/ForeignChainsWiring.tsx`
- [x] T19: Name the RSA-4096 derivations in envelope progress — done when: a PIN'd source emits a `total === 0` named stage for its wrap-side keygen AND for the pre-post self-check's second derivation, asserted through the real `makeRealPinWorkerFactory` harness, with no secret in any label. Closes the last review finding: the option's doc promised a stage for "each PIN keygen" that nothing emitted, so a PIN'd backup froze on the previous stage for ~27 s.
  - files: `packages/codex-arweave/src/library/flow.ts`, `packages/codex-arweave/tests/e3-library-flow.test.ts`
