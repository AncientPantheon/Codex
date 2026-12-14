# Password change — recovering a secret sealed under a different password

## What happened

A password change succeeded but reported one skipped secret:

> Password changed, but 1 secret could not be moved to the new password and
> remain protected by the OLD password: `arweaveSeeds.wordsSecret`
> (`arweave-seed-1-652f207b-…`). … any operation that needs them (e.g. signing)
> will fail until this is resolved — contact support with this message rather
> than changing the password again, which will not fix it.

The skip itself is correct and is skip-not-drop working as designed. Three
things about the aftermath are not.

## Three defects in the aftermath

### D1 — The message's most alarming claim is FALSE for this field

It says signing will fail. For `arweaveSeeds[].wordsSecret` it will not.
Verified by reading every consumer: the field is read by the backup
re-encryption inventory (`codex-core/src/codex/backupReencryption.ts:134,147`)
and by the "View Seed" reveal, which branches on `seed.words` to show a words
tab instead of a bitstring dump (`ArweaveSeedsArea`). **No signing path touches
it.** Every RSA-4096 Arweave key of the codex derives from `secret` — the
1600-bit bitstring — which rekeyed successfully.

The field's own doc states the asymmetry: an Arweave seed's `secret` *is* the
derived bitstring "for EVERY Seed-Based source … never the words themselves".
So `wordsSecret` is a **convenience record of what the user typed**, not key
material. Losing it costs the words display, nothing else.

Telling a user their codex is damaged and to contact support, over a field
whose loss costs a display, is a worse outcome than the skip.

### D2 — There is no recovery path, only a dead end

The message says "contact support … changing the password again will not fix
it". That is true and it is the whole problem: the user is told to stop, with
no action available. Meanwhile `resealStaleSecrets(snapshot, current, previous,
onProgress)` already exists and does **exactly** this repair — it is simply not
reachable from here. (Its lack of a discovery path is already a backlog item;
this is the second place it should have been offered.)

### D3 — The new password is never tried

This case has a specific history. The 2026-12-06 incident is in the backlog:
an unvalidated `authenticate()` cached a **one-character password typo**, and
the structural migration then CREATED `arweaveSeeds[].wordsSecret` under that
typo. Exactly one field of 105 ended up on the wrong key.

The change that produced this report was `J@n@08071983.` → `J@n@08071983` — the
two differ by one trailing character. So the password the field is sealed under
is very plausibly **the password being changed TO**. Nothing tries it.

## Behaviour (the owner's spec)

> when changing to a new password, the field that are encrypted by another
> password must be checked: if the new password decrypts them, show the
> appropriate message — a field was encrypted with another password but it
> fitted the new password. If it does not, ask for another password. If the
> user doesn't know it, ask to regenerate it via seed or private key, and
> remake it on the spot.

## Decisions

### D1 — Try the NEW password automatically, before reporting anything

For every skipped field, attempt `smartDecrypt(blob, newPassword)`. If it
opens, re-seal it under the new password and count it **repaired**, not
skipped. Report it plainly: *"1 field was sealed under a different password;
your new password opened it and it has been repaired."*

This is first because it is free (no prompt, no user decision) and because it
is the likeliest cause here.

### D2 — Then offer a candidate password, in place

Any field still skipped gets a repair affordance in the card itself: enter the
password you think it was sealed under. That routes to the existing
`resealStaleSecrets` with `previous = candidate` and `current = the new
password`, so the field ends up on the same key as everything else. Wrong
candidate fails loudly and changes nothing.

### D3 — "Remake it on the spot" is per-field, and `wordsSecret` CANNOT be derived

The owner's third step is right in general and must be implemented honestly per
field, because the answer differs:

- **Derivable fields** — rebuild from the material the codex still holds.
- **`arweaveSeeds[].wordsSecret` is NOT derivable.** words → bitstring is
  one-way; the words were "thrown away the instant the bitstring was derived"
  (the field's own doc). No seed, private key or bitstring can reproduce them.
  Claiming otherwise would be a lie dressed as a feature.

  What IS true: the field is **optional** and non-cryptographic. So the honest
  third option here is **drop it**, with an explicit statement of the cost —
  the seed and every key derived from it are untouched; "View Seed" falls back
  to the bitstring view, which is exactly what a Direct-mode seed shows and
  always has. That returns the codex to a fully consistent state on one key.

  Dropping is offered, never automatic: the words may still be recoverable
  from a backup taken before the incident, and a user who wants to hunt for the
  old password must be able to.

### D4 — The message is rewritten per field, with the real consequence

No blanket "signing will fail". Each skipped field reports what it actually
costs: key material says so, a display record says so. The "contact support"
dead end is replaced by the two repairs above.

## Acceptance criteria

1. A field sealed under the new password is repaired automatically during the
   change and reported as repaired, not skipped.
2. A field sealed under some other password is reported with a working repair
   affordance that accepts a candidate password.
3. A correct candidate re-seals the field under the new password; a wrong one
   fails without changing anything.
4. `arweaveSeeds[].wordsSecret` is never described as breaking signing, and the
   UI states that the seed and its keys are unaffected.
5. Dropping an unrecoverable optional field is offered, explained, and never
   automatic.
6. A password change reports progress throughout (it is ~2 PBKDF2-SHA512/600k
   derivations per secret field; on a real codex that is a minutes-long
   motionless wait, which is what "nothing happens" meant).
