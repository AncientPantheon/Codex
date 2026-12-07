# Codex Backup — Pre-flight, Progress, Coverage & Repair — Review

Reviewed: the uncommitted work of 2026-12-06 (Waves 1–4) across `codex-core`,
`codex-arweave`, `codex-ouronet`, `codex-playground`.

Four read-only lenses ran in parallel over the diff: **correctness**,
**secret hygiene**, **test genuineness**, **data safety / irreversibility**.

## Headline

**The review found a defect worse than the one it was reviewing.** The repair
built in Wave 4 — written to fix data damage — could itself have destroyed the
owner's entire codex. Every test passed when it was written. They passed
because they only ever exercised the direction the author had in mind.

That is the same failure as the defect that started the day, one level up:
synthetic fixtures encode the author's assumptions, so they confirm rather
than challenge. Both were caught only by something that attacked the
assumption — real data in one case, an adversarial reader in the other.

## Findings and dispositions

| # | Sev | Finding | Disposition |
|---|---|---|---|
| 1 | CRITICAL | `resealStaleSecrets` took its destination key from an unvalidated cached password, so one wrong "current" password would re-seal the WHOLE codex under it and persist — originals gone | FIXED (T13) |
| 2 | HIGH | Widening the inventory 3→8 paths made every backup ALREADY on chain un-restorable: the restore walk IDEK-decrypts fields that were never IDEK-encrypted | FIXED (T16) |
| 3 | HIGH | A PIN supplied for an absent wrap source was silently dropped — permanent upload with no PIN protection while the user believes it is protected | FIXED (T17) |
| 4 | MEDIUM | `verifyCodexPassword` returned `"wrong"` on the FIRST `WrongPasswordError`, so on a mixed-password codex a CORRECT password was condemned by probe order — locking the owner out of the codex AND of the repair | FIXED (T15) |
| 5 | MEDIUM | The reseal discarded the only copy of a ciphertext without verifying the replacement round-trips | FIXED (T14) |
| 6 | MEDIUM | `onEnvelopeProgress` documents a PIN-keygen stage the implementation never emits — up to ~27 s of unreported silence per PIN'd source | FIXED (T19) |
| 7 | MEDIUM | `>1.0 && <1.5` inflation band straddles 1.2 and no longer discriminates its own thesis | FIXED |
| 8 | MEDIUM | Secret-heavy size claim asserted only by `not.toBe`, with a comment contradicting the sibling test | FIXED |
| 9 | MEDIUM | `unlock-screen.test.tsx`'s header still specified the behaviour the file now forbids — a live hazard, since an agent reading it as the spec would reintroduce the bug | FIXED |
| 10 | LOW | Progress-sequence assertion was self-referential (`done.length` on both sides) and passed vacuously on zero emissions | FIXED |
| 11 | LOW | "omitting onProgress changes nothing" never compared the two outputs | FIXED |
| 12 | LOW | Repair form kept the typed previous password in state on the THROW path | FIXED |
| 13 | LOW | The documented test invocation put the real codex password into shell history | FIXED |

### Nothing left open

**#6 was fixed after all.** It was initially deferred on the grounds that no
PIN path was exercised end-to-end, so the emissions could not be verified.
That reasoning was wrong: `e3-library-flow.test.ts` already carries a real
RSA PIN-keygen harness (`makeRealPinWorkerFactory`). Leaving it would have
meant shipping a doc comment that promised a stage the code never emits —
precisely the doc-vs-code hazard finding #9 is about. Both derivations (the
wrap-side one and the self-check's second one) are now named stages, asserted
through the real harness, and the assertion was confirmed genuine by reverting
the emissions and watching it fail.

## What the test-genuineness lens cleared

A long debugging session rewrote many tests the author did not originally
write — the highest-risk failure mode in this diff. The lens assessed each and
found these **defensible, with reasons**: the two "omitting a wrap source
throws" cases inverted to `.resolves` (behaviour genuinely redefined; the real
invariant is preserved by a new both-missing case, and tag-absence is asserted
separately); the 6→8 / 4→6 count changes (still exact, arithmetically pinned
to the fixture); the real-crypto fixture upgrade (strictly stronger); the
`stripSecrets` narrowing in case (2); the `toHaveBeenCalledWith` → positional
conversions (no coverage lost; the third argument has its own behaviour-driving
coverage); and the deleted "does NOT pre-validate" case (the valuable half of
it survives elsewhere).

## Empirical verification

Findings were not closed on reasoning alone. Against the owner's REAL codex and
the local permaweb testbed:

- **Repair + backup:** 1 stale field repaired, progress reached **105/105**,
  posted in 18.5 s, artifact fetched back by id (170,888 bytes, HTTP 200).
- **Disaster recovery:** restored from the posted artifact using **only** the
  Master Seed bitstring — all slices complete (11 kadena / 43 ouronet / 3
  foreign keys / 2 pure keypairs / 1 seed), seed byte-identical, and
  **0 fields still sealed under the old codex password**. Before the coverage
  fix that number would have been 99, and the restore would have *looked*
  successful.
- **Legacy compatibility (#2):** the path list was temporarily narrowed to the
  original 3, a genuine legacy envelope posted ("only 6 fields re-encrypted"),
  the 8-path code restored byte-identically, and that artifact read back
  successfully — legacy fields passed through intact and still decryptable.
  The original test for this used a stand-in `decryptField`; it proved the
  predicate, not the integration.
- **#1's safety argument:** 25 random wrong candidate passwords, every one
  refused, ciphertext byte-identical afterwards — plus a case proving a
  repaired field round-trips to the EXACT original plaintext, not merely to
  something decryptable.

## Process notes worth keeping

1. **Synthetic fixtures confirm the author's model.** Both the `wordsSecret`
   miss and the reversed-repair defect were invisible to a green suite.
   `backup-coverage-against-real-codex.test.ts` exists because of the first;
   the direction guard exists because of the second.
2. **A stale doc comment is a live hazard, not cosmetic** (#9). The header
   specified the exact behaviour that caused the incident.
3. **An error that invents a cause is worse than a bare one.** The original
   attribution asserted "sealed under an older codex password... see
   rekeyCodex's skip-not-drop" — wrong on the real report, and it sent the
   investigation after the owner's keyring instead of the password prompt.
   Error text now states only what was observed.
4. **Green + typechecked still is not wired.** The scan feature was built,
   tested and green while not actually connected to the app: a patch script
   asserted out before the wiring step, and `tsc` stayed clean because the
   prop is optional. Caught only by checking what the dev server served.
