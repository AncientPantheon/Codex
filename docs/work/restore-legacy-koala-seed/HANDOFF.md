# HANDOFF — "Restore Legacy" (auto-add the Koala seed at codex creation)

**Date:** 2026-12-06
**Short answer to "here or there?": BOTH — but ~80% of the work is in the
Codex repo (the engine), and OuronetUI's part is small and mostly UI.**

---

## The feature

When a user creates a NEW codex by entering seed words, those words produce
chainweb keys under the CURRENT derivation. Users who originally made their
codex with **koala** words end up with an on-chain Ouronet account whose keys
come from the OLD koala path — so the new codex does not hold the keys their
account actually uses, and they must add the koala seed by hand afterwards.

**Restore Legacy** offers, as the LAST step of creation, to additionally
install that koala seed automatically — detected from the very words they
just typed. One tick, and the new codex has both the new-derivation prime AND
the old koala seed.

---

## What ALREADY exists (do not rebuild any of this)

Verified by reading the code, not assumed:

| Capability | Where | Note |
|---|---|---|
| Koala == BIP39/SLIP-10 | `codex-ouronet/src/state/store.ts:1196` | stated outright in-code |
| Koala detection | `StoaChainWalletBuilder.isValidMnemonic(words)` | `@stoachain/stoa-core/wallet`; enforces the BIP39 **checksum** |
| Koala derivation | `StoaChainWalletBuilder.createWalletPairFromMnemonic(mnemonic, mnemonic, i, "koala")` | already used at `store.ts:1199` for positions #0/#1 |
| Seed shape | `IStoaChainSeed` with `seedType`, `version: "2"`, `secret: encryptStringV2(mnemonic, ck)`, `main: k:<pos0.pub>` | built at `store.ts:1206` |
| Kickstart already accepts koala | `DuoPrimeMode = { mode: "kadena-seed"; seedType: "koala" \| ...; mnemonic }` | but only for the **prime** path |
| Non-prime seed locking | `chainwebSeedLock(seed, locks, settledMasterChainwebSeedId)` | `codex-core/src/codex/lockedEntities.ts:244` |
| Canonical names | `FORMER_CODEX_PRIME` (`"Former Codex Prime"`), `FORMER_MASTER_CHAINWEB_SEED` | `codex-core/src/codex/masterNames.ts:92,132` |

### The locking rule is ALREADY implemented, and this feature must NOT special-case it

Owner's ruling: *"the lock applies as per the rule — when a key of a seed is
used by the Ouronet account, then that key and that seed cannot be deleted."*

That rule is already stated verbatim in `codex-core/src/codex/masterKeyLocks.ts:50-52`:

> - a POSITION is unremovable iff an entry matches `(seedId, position)`;
> - a SEED is undeletable iff it holds at least one entry.

and enforced by `chainwebSeedLock`'s third branch:

```ts
if (!seedIsLocked(locks, seed.id)) return null;
const held = locks?.find((l) => l.seedId === seed.id);
```

**Consequence for this feature: the engine writes NO locks.** It installs the
seed; the existing rule then governs on its own, exactly as it does for every
other seed. There is no new lock reason, no new predicate, and no
feature-specific lock write. An earlier draft of this handoff proposed that
the engine write the MasterKeyLock rows — that was wrong and has been removed.

> Deliberately NOT using `isPrime: true`: that branch yields the
> `former-master-chainweb-seed` lock but also asserts the seed IS prime, which
> contradicts the owner's spec ("not prime").

### ⚠ WHO WRITES THE LOCKS — read this, it decides whether the feature works

Verified by search: **`addMasterKeyLocks` has NO production caller anywhere in
the Codex repo.** Its only callers are tests, and
`tests/state-delete-settled-master-chainweb-seed.test.ts:25` says so outright:

> "`addMasterKeyLocks` has no production caller at all"

So the Codex repo supplies the lock MECHANISM (`addMasterKeyLocks`,
`chainwebSeedLock`, the predicates) but never populates it. The layer that
knows which keys the Ouronet master actually uses — including unfolding an
on-chain keyset reference and matching it back to this codex — is **OuronetUI**.

**Therefore: after Restore Legacy installs the koala seed, OuronetUI must run
its master-key-lock reconciliation so the new seed's #0/#1 are matched and
locked.** If that does not happen, the seed installs correctly but sits
DELETABLE until whatever normally triggers reconciliation runs — a silent
half-working feature. See B5.

---

## PART A — work in the **Codex** repo — ✅ BUILT

### A1. Detection helper — BUILT
`packages/codex-ouronet/src/codex-identity/legacyKoala.ts`, exported from
`@ancientpantheon/codex-ouronet/codex-identity`:

```ts
export async function isKoalaMnemonic(words: string): Promise<boolean>
export function normaliseKoalaMnemonic(words: string): string
```

`isKoalaMnemonic` NEVER throws — a detection helper that can throw would
force every call site into a try/catch just to render a checkbox. It is
whitespace-tolerant (users paste), and `normaliseKoalaMnemonic` is exported
because the INSTALL path seals exactly the string detection approved: a
mnemonic stored with stray whitespace would derive different keys than the
one validated.

*Why a wrapper and not a direct call from the UI:* the UI must not need to
know that koala is BIP39. If the derivation family ever changes, detection
moves with it here.

### A2. Engine seam — BUILT
`KickstartArgsV3` (`codex-identity/kickstart-types.ts`) gained:

```ts
restoreLegacyKoalaSeed?: boolean;
```

Handled in `_kickstartV3` (`state/store.ts`, step 10b). When `true` AND
`codexIdSeed.mode === "words"` AND those words pass `isKoalaMnemonic`,
kickstart additionally:
1. derives koala positions #0 and #1 from the SAME words,
2. builds an `IStoaChainSeed` — `seedType: "koala"`, `isPrime: false`,
   `secret: encryptStringV2(words, ck)`, accounts #0/#1 pre-populated,
   mirroring `store.ts:1199-1215` exactly rather than a second code path,
3. names it `FORMER_CODEX_PRIME_SEED` — a NEW constant in
   `codex-core/src/codex/masterNames.ts`, exported from `@ancientpantheon/codex-core`,
   value `"Former Codex Prime Seed"`. Deliberately distinct from the existing
   `FORMER_CODEX_PRIME`, which names an ACCOUNT displaced inside THIS codex;
   this names a SEED inherited from a DIFFERENT codex,
4. writes NO locks (see above) — undeletability follows from the existing
   rule once OuronetUI reconciles the master key locks.

### A3. Playground wiring — BUILT
`CreateCodexScreen.tsx` renders the toggle (`data-testid="restore-legacy-toggle"`)
only while the typed words are koala, and `App.tsx`'s `handleCreate` forwards
`restoreLegacyKoalaSeed` into the `KickstartArgsV3` it builds. NOTE: this
screen is a **dev-tool form**, explicitly not the product wizard — it exists
so the engine path is exercisable here before OuronetUI adds its own step.

A behaviour worth copying in OuronetUI: when the words STOP being koala, the
tick is **dropped**, not retained. A stale `true` would ask the engine to
install a legacy seed for words the user never saw the option for.

### A3b. A bug this feature's own tests caught
With `duoPrime: auto-pure-keys` + `codexPrimeSeed: reuse-codexid-*`, NEITHER
prime seed exists — so the appended legacy seed became `kadenaSeeds[0]` and
therefore `activeStoaChainWalletId`: a brand-new codex would have opened on
the user's OLD seed. `activeStoaChainWalletId` is now chosen from the codex's
OWN seeds, excluding the legacy one; with no other seed the codex simply has
no active wallet until the user picks, which is the honest state.

### A4. Tests — BUILT (20 cases, all green)
`codex-ouronet/tests/legacy-koala-seed.test.ts` (14) and
`codex-playground/tests/create-codex-restore-legacy.test.tsx` (6):
- detection: real koala → true; DALOS → false; **near-miss** (every word in
  the wordlist, checksum fails) → false; empty/whitespace/junk → false, no throw;
- engine: flag off → nothing added; flag on + non-koala words → nothing added,
  no throw; flag on + koala words → seed installed, `isPrime` not true, named
  `FORMER_CODEX_PRIME_SEED`, positions #0/#1 byte-match independently-derived
  koala pubkeys, mnemonic recoverable verbatim under the codex password;
- **writes NO master key locks** — asserted explicitly, so a future change
  that starts special-casing the lock fails here;
- does not displace the codex's own prime account or active wallet;
- UI: toggle only appears for koala words, defaults to unticked, drops a
  stale tick, never echoes the words into its own label.

---

## PART B — work in **OuronetUI** (for that agent)

### B1. The toggle
Add a final step to the codex-creation wizard, titled **"Restore Legacy"**.

**Render it ONLY when the entered words are koala-valid.** Call the exported
`isKoalaMnemonic(words)` from `@ancientpantheon/codex-ouronet` — do not
re-implement BIP39 detection, and do not infer it from word count.

### B2. Pass the flag
Thread the tick into the existing kickstart call as
`restoreLegacyKoalaSeed: true`. No other call-site change for the INSTALL:
the engine does the derivation, the seed construction and the naming. Locking
is NOT part of it — see B5.

### B3. Copy
The step should say what it actually does, in the user's terms — roughly:

> Your words are also valid legacy (koala) seed words. Your existing Ouronet
> account's keys come from that older derivation. Tick this to also install
> your original seed as **Former Codex Prime Seed**, so this codex holds those
> keys too — otherwise you would have to add it manually later.

### B5. Re-run master-key-lock reconciliation after installing the seed
See the ⚠ section above. The Codex repo never writes `MasterKeyLock` rows in
production. Unless OuronetUI reconciles after Restore Legacy completes, the
installed seed stays deletable despite its keys backing the account.

### B4. The near-miss case — please do not skip this
Detection enforces the BIP39 **checksum**. A legacy phrase with one mistyped
word reads as "not koala" and the toggle silently will not appear — the user
sees nothing and concludes the feature does not apply to them.

Recommendation: when the words are NOT koala-valid but *look* like they could
be (e.g. all words are in the BIP39 English wordlist but the checksum fails),
show the step with an explanatory note instead of hiding it. Silence is the
wrong answer for the exact user this feature targets.

---

## Division of labour, summarised

| Concern | Codex repo | OuronetUI |
|---|---|---|
| Koala detection logic | ✅ implements + exports | calls it |
| Koala derivation | ✅ | — |
| Seed construction, naming | ✅ | — |
| Lock mechanism + predicates | ✅ already exists | — |
| WRITING the lock rows (reconciliation) | ❌ no production caller here | ✅ owns this |
| Wizard step + toggle + copy | dev-tool form only | ✅ owns the product UI |
| Near-miss UX (B4) | — | ✅ |

**Nothing in OuronetUI needs crypto knowledge.** If the handoff is done right,
its diff is: one conditional step, one call to `isKoalaMnemonic`, one boolean
passed through.

---

## Status

**Part A is BUILT and green** (codex-core 491, codex-ouronet 2813/2814 — the
1 is a pre-existing upstream pact-signature drift, unrelated — codex-playground
285, all tsc clean). The lock question is RESOLVED: the engine writes no
locks; the existing rule applies unchanged.

**Part B (OuronetUI) is NOT started** — that is the handoff.
