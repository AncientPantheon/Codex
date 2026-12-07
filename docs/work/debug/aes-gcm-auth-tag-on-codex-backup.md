# Debug — "AES-GCM auth-tag failure" on codex backup to Arweave

Status: **root cause confirmed; repo-side fixes landed. The remaining step is a
DATA condition in the owner's own codex that only the owner can remedy.**

## Symptom

Backing up the codex to the local permaweb testbed (Step 1 Confirm → Step 2
Continue, real codex, `http://localhost:3018` target) fails with the wizard's
error screen showing nothing but:

```
AES-GCM auth-tag failure
```

No field name, no entry id, no indication of what the condition means. Appeared
immediately after the preceding `Codex is locked; operation "getPassword"
requires authentication` bug was fixed (captured-password fix in
`realArweaveAdapter.ts`), i.e. the flow now gets strictly further than before.

## Reproduction

`smartDecrypt(<real V2 blob>, <any password other than the sealing one>)`
→ `WrongPasswordError: AES-GCM auth-tag failure` — byte-exact match to the
owner's message.

Reproduced a second time, through the real product seam, in
`apps/codex-playground/tests/e5-foreign-chains-mock.test.tsx`: calling
`createArweaveKeyPersistence({getPassword: () => <wrong>}).decryptArweaveKey(entry)`
on an entry sealed under a different password produced exactly
`'AES-GCM auth-tag failure'` and nothing else.

## Hypotheses

| # | Hypothesis | Verdict | Evidence |
|---|---|---|---|
| 1 | V1/V2 crypto seam mismatch — backup decrypts a V2 blob with a V1 reader (or vice versa) | **KILLED** | The seam is `cryptoSeam = { encrypt: encryptStringV2, decrypt: smartDecrypt }`. `smartDecrypt` handles V1 *and* V2 by design, so no mismatch is possible at this seam. |
| 2 | `rekeyCodex` never re-encrypts one of the three secret fields, leaving it under the old password permanently | **KILLED** | `packages/codex-ouronet/src/rekey/index.ts` covers all three fields (`arweaveSeeds[].secret`, `foreignKeys.keys[].encryptedKeyfile`, `pureKeypairs[].encryptedPrivateKey`). |
| 3 | An EMPTY secret field (`""`) is fed to the decrypt and the primitive reports it as an auth-tag failure | **KILLED** | Real probe: `smartDecrypt("")` throws `Cannot find module .../crypto/v1`, NOT an auth-tag failure. Different error entirely. Also `rekeyCodex` skips empty blobs (`if (!blob) continue;`). |
| 4 | A field is sealed under a DIFFERENT password than the one supplied | **CONFIRMED** | See Reproduction above — exact message match, twice, from two different seams. |
| 4a | …because the pipeline supplies a wrong/stale password for **every** field (CODE bug) | **KILLED** | `backupCodex` calls `decryptArweaveKey` (→ `smartDecrypt(entry.encryptedKeyfile, getPassword())`) and `revealArweaveSeedSecret` **before** step 2a, both from the SAME `getPassword` source, and both must succeed to reach step 2a. A globally wrong password would have failed at `decryptArweaveKey` first. Also killed a double-transform variant: `getExportJson` = `useCodexBackup().exportForCloud` = `JSON.stringify(buildBackupPayload(buildSnapshotFromState()))`, which passes stored ciphertext through verbatim — it does not pre-transform the secrets, so step 2a is not decrypting an already-re-encrypted field. |
| 4b | …because ONE specific entry is sealed under an older password (DATA condition) | **CONFIRMED — surviving explanation** | The only remaining sub-cause once 4a is killed. `rekeyCodex`'s documented **skip-not-drop** behaviour produces exactly this: a password change that cannot decrypt a blob keeps it verbatim and reports it in its own `skipped[]`. |

## Root cause

One or more secret fields in the owner's codex are sealed under an **older**
codex password — left behind by a previous password change, which by design
skips (rather than drops) any blob it cannot decrypt. Every decrypt in the
backup path uses the codex's *current* password, so the stale field fails with
the primitive's bare auth-tag error.

The bug on the **repo** side was not the crypto — it was that the failure named
nothing, so the condition was undiagnosable: the owner could not tell a
wrong-password situation from a single stale entry, and had no way to learn
*which* entry to fix.

## Fixes landed

1. `packages/codex-core/src/codex/backupReencryption.ts` — new
   `reencryptOneField` helper routes all three keyring walks through one place
   that attaches `{slice, id, field}` identity to a decrypt failure, quoting
   the original message and preserving the original error as `cause`. This
   walker is the only place that still knows which entry a given ciphertext
   came from (`decryptField` receives a bare string, and the three walks run
   under `Promise.all`).
   Tests: `packages/codex-core/tests/backup-reencryption.test.ts` describe (7),
   4 cases.
2. `apps/codex-playground/src/realArweaveAdapter.ts` — the same attribution for
   `decryptArweaveKey`, the FIRST decrypt the backup path performs and the
   other of the two sites that can emit this error.
   Test: `apps/codex-playground/tests/e5-foreign-chains-mock.test.tsx`.

Both preserve the typed `WrongPasswordError` as `cause`, so callers that switch
on the error type keep working. Verified the attributed message survives all
the way to the UI: step 2a is unwrapped in `flow.ts`, the store's restore path
re-wraps via `messageOf(cause)` (message preserved), and
`CodexBackupArea`'s catch renders the full `err.message` in a plain `<p>` with
no truncation.

## Frontier — what the owner must do

The next backup attempt will fail with the offending field NAMED, e.g.
`Could not decrypt arweaveSeeds[<id>].secret while preparing the backup: ...`.
Remedy depends on which slice it names:

- `arweaveSeeds[<id>].secret` — re-enter that seed's phrase, or delete the entry
  if it is dead.
- `foreignKeys[<id>].encryptedKeyfile` — re-import that keyfile.
- `pureKeypairs[<id>].encryptedPrivateKey` — re-import that private key.

**Deliberately NOT done:** making the backup skip unreadable fields. That would
silently omit a secret from a *permanent* upload — a funds-loss class of
regression, and exactly the kind of silent degradation the envelope design
exists to prevent. The failure must stay loud.

**Possible follow-up (not built, not requested):** a "scan for stale secrets"
diagnostic that reports every field unreadable under the current password in one
pass, instead of surfacing them one failed backup at a time. Worth considering
if the named field turns out to be one of several.
