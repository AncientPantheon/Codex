# Codex Backup — Pre-flight Unlock, Progress, and Re-encryption Coverage — Design

## Problem

Three defects in the "Back Up Codex to Arweave" flow, all surfaced by the owner
on 2026-12-06 in one sitting.

**1. The wizard starts a backup it cannot finish.** Nothing checks the lock
state up front. The owner clicked through Step 1 → Step 2, waited, and got
*"Real codex backup could not read this codex's envelope-wrap secrets right
now (a locked codex or a transient reveal failure) — try again once the codex
is unlocked."* That guard fires deep inside `backupCodex`, AFTER the
eligibility re-derivation has already run, and it conflates two very different
conditions ("locked" vs "reveal broke") because at that point it genuinely
cannot tell them apart. The codex must be unlocked for the backup to be
possible at all, so lock state belongs at the FRONT of the wizard, not as a
late failure.

**2. The slow part of a backup is completely unreported.** The UI shows a
static "Backing up…" line. Measured cost of one backup on the owner's real
codex: ~9 PBKDF2-SHA512/600k derivations (~194 ms each natively, slower under
browser WebCrypto) plus a ~6.7 s RSA-4096 eligibility re-derivation, plus
~6.7 s more per PIN-protected source. That is 10–25 s of silence today, and
far more under fix 3 below. `flow.ts` already has an `onProgress`, but it
reports UPLOAD CHUNKS only — it never fires for the envelope preparation that
dominates the wall clock.

**3. The envelope re-encrypts 6 of 60 secret fields.** `IMPORT_EXPORT_CONTRACT.md`
§6 fixes the re-encryption set at exactly three paths. Measured against the
owner's own codex:

| Re-encrypted under the IDEK (§6) | Count |
|---|---|
| `arweaveSeeds[].secret` | 1 |
| `foreignKeys.keys[].encryptedKeyfile` | 3 |
| `pureKeypairs[].encryptedPrivateKey` | 2 |

| NOT re-encrypted — stays under the codex password | Count |
|---|---|
| `kadenaWallets[].secret` | 11 |
| `ouronetWallets[].secret` | 43 |

**54 of 60 fields ride into the backup still sealed under the password the
codex had at upload time.** The intended design — "the backup is re-encrypted
away from the codex password, and restore attaches a new one" — therefore
holds for 10% of the payload. Restoring onto a new device with a new password
yields a codex whose Kadena/Ouronet wallet secrets still require the ORIGINAL
password, and a later `rekeyCodex` would SKIP all 54 (it skips what it cannot
decrypt), silently manufacturing the exact straggler condition that produced
this session's `AES-GCM auth-tag failure` hunt.

This is a correctness defect, not a UX one, and it decides the shape of fix 2:
the progress bar is measuring 6 units or 60.

## Approach

Three coordinated changes, in dependency order.

**A. Pre-flight unlock gate (fixes 1).** The wizard gains a Step 0 that renders
only when the codex is locked or its password cache has expired: an inline
unlock prompt reusing `verifyCodexPassword` (added 2026-12-06), so a wrong
password is rejected at the prompt rather than 20 s later. When unlocked, Step
0 is skipped entirely and the wizard opens on Review & Confirm as it does
today. The password is captured ONCE at that point and carried through the run
— the "F-007 captured-password" discipline already used in `realArweaveAdapter`
— so a TTL expiry mid-backup cannot abort work that was legitimately authorised.
The late `backupCodex` guard STAYS as a backstop; it stops being the primary
discovery path, and its message splits "locked" from "reveal failed" now that
the caller has established which.

*Rejected:* auto-extending the TTL for the duration of a backup — it silently
weakens the lock the owner configured. *Rejected:* prompting lazily at the
moment of first decrypt — that is today's behaviour, just moved, and it still
strands the user mid-wizard.

**B. Determinate envelope progress (fixes 2).** Thread an
`onEnvelopeProgress?: (done: number, total: number, stage: string) => void`
through `backupCodexToLibrary` into `reencryptBackupSecretFields`, which is the
only place that knows the real field count. `total` is computed before the walk
begins, so the bar is determinate, not a spinner. Stages that are single
long operations with no internal granularity (the RSA-4096 eligibility
derivation, each PIN keygen) report as named indeterminate steps rather than
faking a percentage. The existing chunk `onProgress` stays exactly as it is and
owns the upload phase; the two are shown as consecutive segments.

*Rejected:* a spinner — it is what we effectively have, and it cannot
distinguish "working" from "wedged" across a 60-field walk. *Rejected:*
time-based estimation — device-dependent and dishonest.

**C. Full re-encryption coverage (fixes 3).** Extend the §6 set to every
codex-password ciphertext field, following §5's Extension protocol: add
`kadenaWallets[].secret` and `ouronetWallets[].secret` (plus their documented
sibling fields where present — `ouroAccounts.backup`, the `wordsSecret`
variants, and the `codexIdentity.encrypted*` fields, all of which
`iterateCodexSecretRefs` in `rekey/index.ts` already enumerates), update the §6
table and `backupReencryption.ts` in the same change, and add per-field
round-trip tests.

The authoritative inventory already exists and is already described as
drift-proof: `collectCodexPasswordSecrets` / `iterateCodexSecretRefs` in
`codex-ouronet/src/rekey/index.ts`. Rather than hand-maintaining a second list
that will drift from it (the precise failure §6 warns about), the re-encryption
walk should be driven by the SAME enumeration, so a future secret field is
covered by both rekey and backup or neither.

*Note on cost:* this takes step 2a from 6 to ~60 PBKDF2 derivations — each
field carries its own salt, so one derivation cannot be shared. Roughly 12 s
natively and plausibly 20–40 s under browser WebCrypto. That is precisely why B
is a prerequisite rather than a nicety, and why the walk should run off the main
thread (the keygen worker pattern in `codex-arweave/src/keygen` is the existing
precedent).

*Rejected:* leaving coverage as-is and documenting that restore needs the old
password — it contradicts the stated design intent, and the skip-not-drop
interaction turns it into silent data loss on the next password change.
*Rejected:* re-encrypting the whole export as one blob instead of per field —
the per-field shape is what lets restore attach a new password without holding
the old one; collapsing it defeats the envelope's purpose.

## Acceptance criteria

- [ ] With the codex locked, opening the backup wizard shows an unlock step
      first; the backup cannot be started until it succeeds.
- [ ] Entering a wrong password at that step is rejected at the prompt, with no
      backup attempted and no partial upload.
- [ ] With the codex already unlocked, the wizard opens on Review & Confirm and
      shows no unlock step.
- [ ] A password-cache expiry occurring DURING a backup does not abort it.
- [ ] The backup shows a determinate progress indicator that advances per
      re-encrypted field and names the current stage.
- [ ] Long single operations (eligibility derivation, PIN keygen) appear as
      named steps rather than a stalled percentage.
- [ ] Every codex-password ciphertext field in the export — not just the three
      in today's §6 — is re-encrypted away from the codex password in the
      uploaded envelope, verified field-by-field by a round-trip test.
- [ ] A codex restored from a backup under a NEW password has no field still
      requiring the old one (asserted over the full inventory, not a sample).
- [ ] `IMPORT_EXPORT_CONTRACT.md` §6's table matches the implementation, and a
      test fails if the two drift.

## Out of scope

- The upload/chunking path and its existing `onProgress`.
- `PasswordModal` (codex-ui) and `InlineUnlockPrompt` (codex-ouronet), which
  have the same no-validation flaw fixed in `UnlockScreen` on 2026-12-06.
  Separate, one-line-each follow-up.
- Changing the at-rest V2 format, KDF, or iteration count to make the 60-field
  walk cheaper.
- Repairing codices that ALREADY contain mixed-password stragglers from a prior
  restore; this design prevents new ones. A repair tool is its own topic.
