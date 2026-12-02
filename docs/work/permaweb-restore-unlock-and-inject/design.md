# Permaweb Restore — Unlock & Inject — Design

Topic 3 of `docs/work/permaweb-backup-pin-and-restore/design.md`. Picks up
exactly where topic 2 (`permaweb-restore-findability`) stopped: a specific
backup's real on-chain tags and opaque blob bytes, in hand, inside
`RestoreCodexWizard`'s `"ready"` step.

## Problem

Nothing past "blob in hand" exists. The restore *engine*
(`restoreCodexFromBackupEnvelope`) works and is tested, but:

1. Nothing calls it. The wizard's `"ready"` step is a placeholder.
2. **No "import a full export into the browser" mechanism exists anywhere
   in this codebase, for the first time ever** — confirmed by grep across
   `codex-core`/`codex-ouronet`/`codex-arweave`. The closest precedent,
   `recoverCodexFromMnemonic`, is narrower (just the prime seed/account
   pair) and already establishes this project's refuse-on-conflict policy
   rather than silent-merge — worth following, not reinventing.
3. The "codex" (store, password, persistence) is owned by `codex-ouronet`,
   not `codex-arweave` — `RestoreCodexWizard` cannot touch it directly by
   construction (the two packages are deliberately separated); it needs a
   path in.
4. `CodexImportError` (`packages/codex-ouronet/src/errors/types.ts`) —
   stages `"parse" | "decrypt" | "shape" | "migrate"` — is already defined,
   exported, and has **zero callers**. It was clearly built in anticipation
   of exactly this feature and never wired up.

## Approach

**Architecture, settled by reading the actual package boundaries (not
assumed):** `CodexIdPage.tsx` (where `RestoreCodexWizard` is mounted)
already imports `useCodexStoreOptional` from
`@ancientpantheon/codex-ouronet/provider` directly — it already has live
store access for other features on the same page. So the new store
action's *access* does **not** need threading through
`ArweavePanelDeps`/`realArweaveAdapter.ts`: `CodexIdPage.tsx` reads
`actions.importRestoredCodex` off its existing store hook and passes it to
`RestoreCodexWizard` as a prop, exactly like every other host-injected
callback that component already takes.

**Correction made during planning:** the `CryptoSeam` *type* is exported
from `@ancientpantheon/codex-core` (an existing `codex-arweave` dependency),
but the real cipher implementation (`encryptStringV2`/`smartDecrypt`) lives
in `@stoachain/stoa-core/crypto`, which `codex-arweave` does **not** depend
on — confirmed empty in its `package.json`. Every existing use of a real
`CryptoSeam` on the backup path is host-constructed and injected
(`realArweaveAdapter.ts` builds `{encrypt: encryptStringV2, decrypt:
smartDecrypt}` for `backupCodexToLibrary`); `codex-arweave` itself never
constructs one. So `RestoreCodexWizard` needs a new `cryptoSeam: CryptoSeam`
prop, and — unlike the store-action access above — this **does** need a
small, real host-layer change: `ArweavePanelDeps` gains a `cryptoSeam`
field, `realArweaveAdapter.ts` supplies the same `{encryptStringV2,
smartDecrypt}` pair it already imports for `backupCodex`, and
`CodexIdPage.tsx` threads `deps.cryptoSeam` down. One new field, not a new
pattern.

**New store action: `importRestoredCodex(plaintextExportJson, newPassword)`**,
in `packages/codex-ouronet/src/state/store.ts`, using the SAME
`persistAndTouch(adapter => adapter.saveAll(...))` + `set({...})` pattern
`changeCodexPassword`/`runStructuralUpgrade` already use — no new persist
convention:

1. **Refuse if the codex is not empty.** Restore is a from-nothing recovery
   path, never a merge or overwrite — matching `recoverCodexFromMnemonic`'s
   own refuse-on-conflict precedent, just stricter (any existing prime
   seed/account, not only a *different* one, refuses). Checked via the same
   `kadenaSeeds`/`ouroAccounts` the existing action already reads.
2. **Parse.** `deserializeCodex(plaintextExportJson)` — reuses the existing
   shape gate verbatim. A throw here is `CodexImportError("parse", ...)`.
3. **Shape-check the restored secret fields are genuinely plaintext**
   before re-encrypting them (not already-ciphertext from some other
   source) — a cheap sanity check, not a new crypto primitive: a field
   shaped like this project's `IV‖ciphertext` base64 envelope would fail to
   round-trip through the new password's decrypt, which is itself the
   proof; no separate validator invented.
4. **Re-encrypt, not decrypt-again.** `reencryptBackupSecretFields(json, {
   decryptField: async (p) => p, encryptField: async (p) =>
   encryptStringV2(p, newPassword) })` — the exact existing primitive this
   project already uses for both backup-time and restore-engine re-keying,
   called the one remaining way it's designed for: plaintext-in,
   password-ciphertext-out. A throw here is `CodexImportError("decrypt",
   ...)` (naming the stage per the existing error's own vocabulary, even
   though the direction is encrypt — matches `CodexImportError`'s
   pre-existing stage name, not a new one).
5. **Build and persist the full snapshot**, mirroring
   `changeCodexPassword`'s own sequence exactly: `adapter.saveAll(...)`,
   `set({...})` the same slices that action mirrors, then
   `actions.authenticate(newPassword)` so the newly-restored codex is
   immediately unlocked, not left requiring a second password prompt.
6. A thrown, unhandled shape surprise anywhere above is
   `CodexImportError("shape", ...)`; `CodexImportError("migrate", ...)` is
   reserved for a future schema-migration pass this topic does not add (the
   restored export is already the current shape by construction — it was
   exported from a real, current codex).

**Wizard extension, same file (`RestoreCodexWizard.tsx`), new steps after
`"ready"`:**

```ts
| "unlocking"       // determineBackupSourceRouting resolved, unwrapping (async)
| "pin-required"    // routing says "pin" — rendering PinKeypad mode="enter"
| "unsupported"     // Master Seed routing is "absent" — honest refusal, no Standard Apollo fallback (out of scope, see below)
| "unlocked"        // restoreCodexFromBackupEnvelope resolved to plaintext export JSON
| "set-password"    // new-password + confirm form
| "importing"       // importRestoredCodex(...) in flight (async)
| "imported"        // success — restore is DONE
| "import-error";   // importRestoredCodex rejected (incl. "codex not empty")
```

Reaching `"ready"` immediately calls `determineBackupSourceRouting(tags,
"masterSeed")` using the SAME Master Seed bitstring topic 2 already derived
(no second secret ever asked for): `"default"` unwraps straight through to
`"unlocked"`; `"pin"` moves to `"pin-required"`, rendering `PinKeypad`
(`mode="enter"`, built and tested in `permaweb-pin-protection`, used here
for the first time) to collect the PIN then unwrap; `"absent"` moves to
`"unsupported"` with an honest message naming why (this specific backup
wasn't protected under the Master Seed, and this build doesn't yet support
unlocking via the Codex Identity's Standard Apollo half) rather than
silently failing or asking for a secret most users have never separately
memorized.

`"unlocked"` → a plain password + confirm form (NOT the randomized PIN
keypad — this is an ordinary, rotatable local unlock password, the same
threat model `changeCodexPassword`'s own `newPassword` parameter already
has elsewhere in this app, not a catastrophic one-shot secret) → submitting
calls `importRestoredCodex(plaintextJson, newPassword)` → `"imported"` on
success (a final, genuinely-done screen, not another "not built yet"
placeholder — this topic finishes the feature) or `"import-error"` showing
the real thrown message (including the honest "a codex is already loaded in
this browser" refusal) with no silent retry-into-corruption risk.

**Alternatives considered:**
- *Allow restore to merge into/overwrite an existing non-empty codex* —
  rejected (the one question asked and settled in conversation): far larger
  scope (what does "merge" even mean for overlapping ids?), far higher risk
  on a permanent-data-adjacent action, and no real user need stated for it.
- *Build the Standard Apollo unlock fallback now* — rejected: findability
  is Master-Seed-only by prior decision, so a backup wrapped only under
  Standard Apollo is unreachable by this flow anyway *except* via its
  secondary unlock role on a backup also found via Master Seed — the
  "absent" case this design handles honestly. True Standard-Apollo-primary
  restore would need its own findability story first, out of scope here.
- *Invent a new import-error type* — rejected: `CodexImportError` already
  exists with exactly the right stage vocabulary, unused; reusing it closes
  the "named but not built" gap this whole project keeps surfacing instead
  of adding to it.

## Acceptance criteria

- [ ] From `RestoreCodexWizard`'s `"ready"` step, routing resolves
      automatically from the Master Seed bitstring already in hand — the
      user is never asked to re-type or re-derive anything they already
      provided in the findability steps.
- [ ] A backup whose Master Seed wrap needs no PIN unlocks straight through
      with no prompt; one that needs a PIN prompts via `PinKeypad`
      (`mode="enter"`) and unlocks on the correct PIN, failing loudly (not
      silently) on an incorrect one.
- [ ] A backup not protected under the Master Seed at all (`routing ===
      "absent"`) shows an honest, named "not supported yet" state — never a
      crash, never a silent hang, never a prompt for a secret this flow
      never asked the user to have ready.
- [ ] Reaching "unlocked" requires setting a brand-new password (typed
      twice, matching) before anything is written anywhere — the recovered
      plaintext is held only in memory until that point.
- [ ] Restoring into a browser that already has a non-empty codex loaded
      refuses with a clear, specific message, before touching the adapter —
      never silently merges or overwrites.
- [ ] A successful restore leaves the codex loaded and unlocked under the
      new password immediately — no second password prompt required.
- [ ] Every one of the three secret-ciphertext field paths
      (`arweaveSeeds[].secret`, `foreignKeys.keys[].encryptedKeyfile`,
      `pureKeypairs[].encryptedPrivateKey`) round-trips to real ciphertext
      under the new password, verified by actually decrypting it back with
      that password — never left as the engine's own plaintext passthrough.

## Out of scope

- Unlocking via the Codex Identity's Standard Apollo half as the *primary*
  unlock path (only ever a secondary role on a Master-Seed-found backup,
  per the project's existing findability decision) — the `"unsupported"`
  state above is the honest stand-in.
- Merging a restore into an existing non-empty codex.
- Any schema-migration pass on the restored export (`CodexImportError`'s
  reserved `"migrate"` stage stays unused by this topic).
- Topic 4 (`codex-identity-onchain-tracking`) and topic 5 (the reference
  doc) — unrelated to this topic.
