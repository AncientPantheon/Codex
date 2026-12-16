# Codex Info — Barebone vs. Enriched classification — Review

## Scope

Union of `files:` from all four ticked tasks in `plan.md`:

- `packages/codex-ouronet/src/codex-identity/legacyChainweaver.ts`
- `packages/codex-ouronet/src/codex-identity/index.ts`
- `packages/codex-ouronet/src/types/entities.ts`
- `packages/codex-ouronet/src/state/store.ts`
- `packages/codex-ui/src/hooks/useCodexIdentity.ts`
- `packages/codex-ouronet/tests/codex-identity-dictionary-badges.test.ts`
- `packages/codex-ouronet/src/codex/classifyCodexInventory.ts`
- `packages/codex-ouronet/tests/classify-codex-inventory.test.ts`
- `packages/codex-ui/src/components/CodexInfoPanel.tsx`
- `packages/codex-ui/tests/codex-info-panel.test.tsx`
- `packages/codex-ouronet/src/ui/settings/CodexInfoCard.tsx`
- `packages/codex-ouronet/tests/ui-codex-settings-info-cards.test.tsx`

10 files → lenses: correctness, conventions, tests, security (security added because the diff includes password-derived decryption and persisted identity material).

## Round 1 — lens findings (7 after dedup, from 9 raw)

Two raw findings (security + correctness, same file/line) deduped into one.

| # | Severity | Title | Where |
|---|---|---|---|
| 1 | HIGH | Stale/expired password bypasses TTL-based auto-lock | `store.ts`, `ensureMasterSeedDictionaryBadge` |
| 2 | MEDIUM (adjusted from HIGH on validation) | TOCTOU: concurrent `resetCodex()` during decrypt can resurrect a corrupted `codexIdentity` | `store.ts`, same action |
| 3 | MEDIUM (2 lenses agreed) | Unguarded `smartDecrypt` call violates the action's own documented "never throws" contract | `store.ts`, same action |
| 4 | MEDIUM | Badge-fetch `useEffect` omits `identity` from its dependency array, delaying lazy compute | `CodexInfoCard.tsx` |
| 5 | MEDIUM | Barebone/Enriched count rows rendered but never asserted against real values | `ui-codex-settings-info-cards.test.tsx` |
| 6 | MEDIUM | `classifyCodexInventory.ts` reinvents the canonical `isObservationalAccount` predicate instead of importing it | `classifyCodexInventory.ts` |
| 7 | MEDIUM | `seedBasedChainwebKeysExtra`/`chainwebSeedsExtra`/`arweaveSeedsExtra` never exercised at a non-zero value | `classify-codex-inventory.test.ts` |

## Adversarial validation

All 7 CONFIRMED (grouped by file, 3 validator agents, each actively tried to refute before confirming). One severity adjustment (finding 2: HIGH → MEDIUM — requires a specific concurrency window, not an ordinary-usage path). Zero REFUTED, zero STYLISTIC.

## Fixes applied (round 1)

- **Finding 1** — `ensureMasterSeedDictionaryBadge` now checks `cache.expiresAt > Date.now()` before decrypting (same pattern as `getPassword()`), returning `null` on an expired cache instead of decrypting with a stale password.
- **Finding 2** — added a post-await identity-identity re-check (compares `encryptedSeedWords` against the identity captured at entry) before the final `set`/persist; discards the computed result and returns `null` if the identity changed or was reset mid-flight.
- **Finding 3** — wrapped the decrypt-through-persist body in `try { ... } catch { return null; }`, matching the documented "never throws" contract.
- **Finding 4** — added `identity` to the effect's dependency array.
- **Finding 5** — extended the barebone fixture test with the 3 barebone-count assertions, and added a new fixture/test exercising all 6 (7, including the already-covered one) enriched testids against real non-zero values.
- **Finding 6** — `classifyCodexInventory.ts` now imports and uses `isObservationalAccount` from `../types/entities.js`; the local reimplementation was deleted.
- **Finding 7** — added fixtures with a second non-prime seed of each kind, asserting the real non-zero `chainwebSeedsExtra`/`arweaveSeedsExtra`/`seedBasedChainwebKeysExtra` values. This investigation also surfaced a genuine **plan.md prose-vs-arithmetic contradiction**: `seedBasedChainwebKeysExtra` can never detect extra keys added later to the *same* prime seed (only to additional, non-prime seeds), because nothing in `CodexStoreState` snapshots the prime seed's original account count to diff against. Not a code bug — the implementation matches the plan's formula exactly — but the plan's prose claimed more than the formula can deliver. Corrected in `plan.md` and logged to `docs/work/backlog.md` as an accepted, out-of-scope limitation (would need a new persisted snapshot field to fix).

Each fix was applied by a separate agent scoped to exactly its file(s), TDD-disciplined (new/extended tests written and confirmed failing against the pre-fix code where observable).

## Terminal full-scope, full-lens re-review (round 2)

Same 4 lenses, same 10 files, re-run after all round-1 fixes landed. **Zero findings from all four lenses.** Full suite: `3151/3152` passed (the 1 is the pre-existing, documented Pact-signature drift, unrelated to this feature). Root typecheck: clean across all 6 workspaces.

## Behavioral verification (feature-scale requirement)

Drove the real app (`apps/codex-playground`, headless Chromium via Playwright, since the repo has no project `run` skill and no `chromium-cli` installed — installed Playwright + its Chromium build for this verification) through a real `kickstartCodex` call: filled the "Create a new Codex" form with a real password and a real, freshly-generated valid 24-word BIP39 mnemonic, submitted, waited for the real multi-second kickstart + Prime Arweave seed derivation, navigated to Codex UI Settings → Identity & Backup, and read the rendered `CodexInfoCard` testids directly from the live DOM.

**First observed output (before a fix made during this step):**
```json
{
  "info-classification": "Enriched",
  "info-master-seed-badges": "DALOS, Koala, Chainweaver",
  "info-barebone-ouronet": "1",
  "info-barebone-chainweb-keys": "0",
  "info-barebone-pure-keys": "3",
  "info-enriched-chainweb-seeds": "1"
}
```

**This was a real, newly-discovered defect**, not a scripting artifact: `kickstartCodex`'s own "fresh-dalos backing seed" (`F-012` in `store.ts` — a bookkeeping `IStoaChainSeed` the engine *always* creates when `codexPrimeSeed.source === "fresh-dalos"`, documented inline as "always persisted, non-prime", with `accounts: []`) was being counted by `chainwebSeedsExtra` as if a user had added a seed, even though it holds zero actual keys and nothing was added by anyone. Every codex built through this creation path — which this very dev-tool app uses for its demo flow — would have shown "Enriched" on a codex that had nothing added to it.

Fixed with TDD (failing tests written and confirmed red against the pre-fix classifier, then the fix, then green): `chainwebSeedsExtra` now additionally requires `seed.accounts.length > 0`; `arweaveSeedsExtra` now additionally requires at least one linked `foreignKeys` entry — a non-prime seed holding no actual material is structurally empty, not enrichment. A third test (`"STILL counts a non-prime seed of either kind once it actually holds material"`) guards against over-correcting. A follow-up terminal lens pass on just this fix found one LOW nit (re-filtering `foreignKeys` instead of reusing the already-computed `arweaveForeignKeys`), fixed directly (trivial, validated inline).

**Second observed output (after the fix), same real app, fresh codex:**
```json
{
  "info-classification": "Barebone",
  "info-barebone-ouronet": "1",
  "info-barebone-chainweb-keys": "0",
  "info-barebone-pure-keys": "3",
  "info-enriched-chainweb-seeds": "<missing — collapsed into info-enriched-empty>"
}
```
Screenshots: `/tmp/codex-info-card-barebone.png`, `/tmp/codex-info-card-full.png`.

Re-ran the full affected-file test suite (`classify-codex-inventory.test.ts` + `ui-codex-settings-info-cards.test.tsx`, 31/31) and `tsc --noEmit` (clean) after this additional fix, confirming no regression.

## Final state

- **Round count: 2** (round 1: 7 findings fixed; round 2: terminal full-scope pass clean, plus one defect found and fixed during behavioral verification, plus one LOW nit on that fix).
- **Clean pass confirmed:** zero CONFIRMED findings outstanding across all 4 lenses, full suite `3151/3152` (1 pre-existing, unrelated, documented drift), root typecheck clean across 6 workspaces, real-UI behavioral verification passing against `design.md`'s acceptance criteria.
- All 4 `plan.md` tasks remain checked (`[x]`); `design.md` and `plan.md` both carry inline corrections for the two scope/prose gaps found during the fix and behavioral-verification steps.
- `docs/work/backlog.md` gained 4 entries from this topic: the `@stoachain/stoa-core` `seedType`-non-differentiation defect, the orphaned-in-production `CodexGuard` feature area, the `isKoalaMnemonic` ambiguous-fallback bug, and the `seedBasedChainwebKeysExtra` prime-seed-growth limitation. One pre-existing backlog entry (the observational-account headline-blending bug) was folded into this feature and deleted from the backlog.

## Suggested commit

```
feat(codex-ouronet): Barebone vs Enriched codex classification, Codex Info rewrite

Adds a shared classifyCodexInventory() breakdown (barebone/enriched/watched/
addressBook/appData), cached master-seed dictionary badges (DALOS/Koala/
Chainweaver), and rewrites CodexInfoCard to render all of it. CodexInfoPanel
(codex-ui) gets a narrower, standalone fix for the same observational-account
blending bug, since it cannot import the classifier across the package
boundary.

Fixes found during review: a TTL/TOCTOU/unguarded-decrypt trio in the new
dictionary-badge action, a stale useEffect dependency, missing test coverage,
and a duplicated predicate. Fixes found during behavioral verification: a
real misclassification of every kickstartCodex-built codex as "Enriched"
because of the engine's own always-created, always-empty "fresh-dalos
backing seed."
```

Not committed — awaiting your approval.
