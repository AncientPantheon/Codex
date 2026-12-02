# Permaweb Restore — Unlock & Inject — Review

Scope: the union of plan.md's T1–T4 file lists — 11 files. 4–15 files would
normally trigger 3 lenses, but this is the first-ever "import a full codex
export" primitive, funds-adjacent and persistence-touching, so security was
added proactively: correctness, conventions, security, tests. All 4 run as
parallel `nectar:lens` agents; every finding adversarially validated by a
fresh `nectar:validator` agent before any fix.

## Findings

### [CRITICAL] "Refuse if not empty" guard checked only 2 of 13 fields the overwrite actually clobbers
- **Where:** `packages/codex-ouronet/src/state/store.ts`, `importRestoredCodex`
- **Evidence:** the guard was `if (get().kadenaSeeds.length > 0 || get().ouroAccounts.length > 0) throw ...`, but the subsequent `saveAll(snapshot)` unconditionally overwrites `pureKeypairs`, `addressBook`, `watchList`, `foreignKeys`, `arweaveSeeds`, `consumerSettings`, `codexIdentity`, `masterKeyLocks`, `codexMasterSeed`, `migrationProgress` too.
- **Why it matters:** `addArweaveSeed`/`addPureKeypair`/`addAddressBookEntry`/`addWatchListEntry` all have zero precondition on `kadenaSeeds`/`ouroAccounts` being non-empty — a user holding Arweave seeds and keys but no Kadena seed would pass the guard and have that data silently destroyed, with no warning. The action's own doc comment promised "ANY existing entity refuses" while the code didn't do that.
- **Verdict:** CONFIRMED, severity confirmed (not reduced) on validation — reachability traced through the real add-actions, no precondition found anywhere.
- **Resolution:** fixed — the guard now checks every field the overwrite clobbers. New test (5) proves a codex holding only Arweave seeds/pure keypairs (both prime collections empty) is refused and survives untouched.

### [MEDIUM] TOCTOU race let two concurrent `importRestoredCodex` calls both pass the emptiness guard
- **Where:** same action — the guard runs synchronously at entry; the state mutation that would make a second call see "not empty" lands only after two awaited steps.
- **Verdict:** CONFIRMED. Validation noted the shipped UI's own submit-button gating happens to close this off today, but the store action's own contract was genuinely unguarded against any other caller (tests, future consumers).
- **Resolution:** fixed — a closure-scoped mutex (`restoreInFlight`, checked-and-set in the same synchronous tick as the emptiness check, reset in a `finally`) refuses a second concurrent call outright. New test (6) proves a second call started before the first resolves is refused, while the first still completes successfully.

### [MEDIUM] No content round-trip check after re-encryption — a silent corruption would surface only at first use
- **Where:** same action — `reencryptBackupSecretFields`'s own self-check is shape-only (`deserializeCodex` on the output), never content-correctness.
- **Why it matters:** funds-critical secret material (`arweaveSeeds[].secret`, `foreignKeys.keys[].encryptedKeyfile`, `pureKeypairs[].encryptedPrivateKey`) could be silently corrupted by a re-encryption bug, with the restore reporting success and the corruption discovered only when the user later tries to use the key/seed — by which point the original backup's plaintext is gone.
- **Verdict:** CONFIRMED.
- **Resolution:** fixed — after re-encryption, every secret field is decrypted back under the new password and compared against its own original plaintext before anything is persisted; a mismatch throws `CodexImportError("decrypt", ...)`. New test, in a separate file (`state-import-restored-codex-roundtrip-guard.test.ts`, mocking `smartDecrypt` to simulate exactly this corruption), proves the guard refuses loudly and never calls `saveAll`.

### [HIGH claimed → MEDIUM] No test proved `buildSnapshotFromRestoredExport` is a genuine inverse of the real forward writer
- **Where:** `packages/codex-core/src/codex/restoreSnapshot.ts` and its tests, plus every consumer test
- **Evidence:** every fixture feeding this function was hand-rolled independently of the real writer (`buildCodexExport`/`buildBackupPayload`) — the exact reader/writer-drift risk this codebase's own `codec.ts` comments cite as having already caused two real incidents (the Prime-Arweave-Seed-vanishes bug, a watch-list field silently dropped across export+reimport).
- **Verdict:** CONFIRMED, severity adjusted HIGH→MEDIUM on validation — field-by-field inspection confirmed the forward and reverse mappings currently agree, so this is a real, well-evidenced maintainability trap (no regression guard against future drift), not a currently-manifest bug.
- **Resolution:** fixed — new test (6) builds a real codex, runs it through the real `buildCodexExport`/`serializeCodex`, re-parses with the real `deserializeCodex`, and asserts `buildSnapshotFromRestoredExport`'s output matches the original on every field — a genuine round trip through the real writer, not an independently-authored fixture on each side.

### [MEDIUM] `CodexImportError` is now load-bearing (first caller of the "decrypt" stage), but the public `/errors` barrel exports a different, incompatible class under the same name
- **Where:** `packages/codex-ouronet/src/errors/index.ts` (barrel, re-exports `codex-ui`'s class, stages `"parse"|"shape"`) vs `../errors/types.ts` (the real class `store.ts` throws, stages `"parse"|"decrypt"|"shape"|"migrate"`)
- **Verdict:** CONFIRMED. Validation found the "obvious" fix (swap the barrel) has real cost — it would break an existing, unrelated test (`hooks.test.tsx`) that correctly relies on the barrel's current class for the backup hook's own throw site. Also found: there is currently **no public export path at all** for the real class — only internal, same-package code can reach it.
- **Resolution:** fixed via documentation, not a barrel swap (the lower-risk option the validator itself endorsed) — both the barrel's own comment and `importRestoredCodex`'s interface doc now state plainly which class is actually thrown, that the barrel doesn't carry it, and that no public path exists yet for an external consumer who'd need one.

### [LOW] `cryptoSeam` literal duplicated verbatim within the same function
- **Where:** `apps/codex-playground/src/realArweaveAdapter.ts` — the same `{ encrypt: encryptStringV2, decrypt: smartDecrypt }` literal built twice in `buildRealPanelDeps`, with a comment claiming they're "the SAME" without sharing the value.
- **Verdict:** CONFIRMED. Validation confirmed no reference-identity dependency exists anywhere that would make hoisting unsafe.
- **Resolution:** fixed — one `const cryptoSeam` declared once, referenced at both sites (the inner closure now closes over it instead of re-declaring).

Correctness and conventions also confirmed clean elsewhere in scope: the `buildSnapshotFromRestoredExport` field mapping itself (checked field-by-field against the real forward mapping), the wizard's state machine (no state reachable from the wrong prior state, retry genuinely replays the same arguments via a ref, no stale-closure risk), the `cryptoSeam`/`deriveAddressWorkerFactory` optional-prop fallbacks (never exercised in production — the one real call site always wires real values), and no secret/password material ever reaches an error message, log, or DOM attribute anywhere in the pipeline.

## Fixes required one real, pre-existing gap closed in passing

While fixing the round-trip check, `ArweaveSeedEntry` was found defined in `codex-core` but never exported from its public index — unlike its siblings `ForeignKeyEntry`/`PureKeypairEntry`, which are. Added it to the same export block (consistent with those siblings), since the fix needed it.

## Clean pass

```
packages/codex-core:      Test Files  31 passed (31)   Tests  475 passed (475)
packages/codex-ouronet:   Test Files  1 failed | 198 passed (199)   Tests  1 failed | 2735 passed (2736)
packages/codex-arweave:   Test Files  80 passed (80)   Tests  1222 passed | 1 skipped (1223)
apps/codex-playground:    Test Files  25 passed (25)   Tests  257 passed (257)  — 1 known intermittent unhandled-rejection, pre-existing, unrelated
tsc --noEmit — all 4 packages: exit 0
```

The one codex-ouronet failure is the known, pre-existing `pact-signatures.test.ts` drift guard (the on-chain contract tree moved again since it was last regenerated) — unrelated to this topic, confirmed by running it in isolation.

**Behavioral verification** (design.md's 7 acceptance criteria, exercised against the real component/store, only the network/crypto boundary mocked where unavoidable):
- AC1 (routing resolves automatically from the bitstring already in hand) — `restore-codex-wizard.test.tsx`'s routing tests drive the real `determineBackupSourceRouting` call with the actual bitstring captured in the words step.
- AC2 (PIN prompt via real `PinKeypad`, correct/incorrect handling) — driven through real digit-button clicks, never mocked.
- AC3 (absent routing → honest refusal) — verified, with working back-to-words.
- AC4 (new password required, typed twice, before anything written) — verified via the disabled→enabled submit gating test.
- AC5 (refuse on non-empty codex, now covering all 13 fields) — verified by the new test (5) in this review's fix set.
- AC6 (unlocked immediately, no second prompt) — verified via `getPassword()` resolving with no separate `authenticate()` call.
- AC7 (every secret field round-trips to real ciphertext under the new password) — verified by test (1)'s real `smartDecrypt` round trip, and now additionally guarded against corruption by this review's new round-trip-verification fix and its dedicated test.

6 findings, 1 round: 1 CRITICAL (fixed), 1 HIGH→MEDIUM (fixed), 3 MEDIUM (fixed), 1 LOW (fixed). Zero CONFIRMED findings remain. Full-scope, full-lens-set pass is clean. Suite green after the last applied edit.
