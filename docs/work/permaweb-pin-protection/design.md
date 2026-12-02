# Permaweb PIN Protection — Design

Topic 1 of `docs/work/permaweb-backup-pin-and-restore/design.md`.

## Problem

The Arweave-PIN wrap path is fully implemented in the crypto engine
(`packages/codex-arweave/src/library/flow.ts`): `position = 1 + (pin %
0xffffffff)`, an RSA-4096 keygen at that position from the same source
bitstring, `p`/`q` wrapping IDEK/EDEK. It has no UI on either side, and two
issues found during this session's audit were never fixed:

1. **No entry UI exists at all.** The adapter contract (`backupCodex:
   (exportJson: string) => Promise<CodexBackupResult>`) has no PIN parameter;
   `CodexEncryptionInformatics.tsx` advertises the PIN to users while
   `CodexIdPage.tsx` admits no entry screen exists to back it.
2. **Two real defects in the PIN mechanism, never fixed:**
   - **Position-1 degeneracy.** PIN values that reduce to position 1
     (e.g. `"000000"`, or any multiple of 4294967295) are openable with no
     PIN at all by anyone holding an exported keyfile — position 1 is one of
     the two positions (`MASTER_ARWEAVE_POSITIONS = [0,1]`) the app already
     derives and stores the FULL private JWK for. The existing `+1` guard
     only excludes position 0.
   - **Overclaimed brute-force strength.** The spec text claims resistance
     scales with PIN digit count; in fact an attacker holding the bitstring
     enumerates *positions*, never PIN strings, so strength caps at 2^32
     regardless of how many digits are typed. The 6-digit floor is still
     fine (10^6 < 2^32) — only the *ceiling* claim is wrong.

## Approach

**PIN entry UI: a randomized on-screen keypad** (owner's explicit pick,
variant 1 of 3 offered) — digits 0–9 reshuffled to new screen positions every
time the component mounts, click/tap-to-enter only, with no physical-keyboard
numeric entry path (which would reintroduce the exact keylogger exposure the
component exists to avoid). One component, two contexts:

- **Upload** — an opt-in "Protect with a PIN?" control per default wrap
  source (Master Seed, Standard Apollo), independently toggleable per the
  existing mutual-exclusivity rule (choosing PIN for a source replaces that
  source's `-Default` tag pair with `-Pin`; it is never additive, and the
  other source is unaffected either way). Entry requires typing the PIN
  twice (confirmation) plus a separately-clicked acknowledgment that
  forgetting it is exactly as unrecoverable as losing the seed words —
  gravity matching the existing seed-words warning in the app, not a lesser
  version of it.
- **Restore** — the same component, restore-framed copy ("Enter the PIN for
  this backup"), invoked only by topic 2 when a selected backup's tags show
  a `-Pin` pair for the chosen source. This topic ships the component and
  wires it into upload; topic 2 owns deciding *when* to show it during
  restore.

**Engine fix for the position-1 degeneracy:** exclude position 1 from the
reachable PIN-position space, in addition to position 0, so no PIN value can
ever land on a position whose private key material the app already stores
elsewhere. The exact arithmetic (e.g. mapping into `{2, ..., 0xffffffff}`
rather than `{1, ..., 0xffffffff}`) is a build-time detail; the acceptance
criterion below is the invariant, not a specific formula.

**Spec/copy correction, no behavior change:** fix the overclaiming language
in `ARWEAVE_TAG_SCHEMA.md` and any code comment echoing it, and make sure
this topic's own UI copy never implies more than the real 2^32-position
ceiling regardless of digits typed. The 6–15 digit validation range itself is
unchanged — the floor was already correct.

**Adapter shape:** `backupCodex` gains optional per-source PIN parameters.
Omitting them behaves exactly as today (Default tags only) — no behavior
change for any existing caller.

**Alternatives considered:**

- *Plain masked numeric input* — rejected per the owner's explicit pick and
  the original design doc's own stated concern about this exact threat
  model (keylogging/shoulder-surfing on a screen attackers specifically
  target).
- *Fixing only position 0 (today's behavior) and documenting position 1 as a
  known residual risk* — rejected: the fix is cheap (a formula change, no new
  cryptographic primitive) and the risk is concrete, not theoretical — an
  exported keyfile is a normal, expected artifact in this app.

## Acceptance criteria

- [ ] A user can opt a given wrap source into PIN protection at backup time,
      through the randomized keypad, with the PIN typed twice and an
      explicit unrecoverable-loss acknowledgment required before it is
      accepted.
- [ ] Opting a source into PIN protection posts that source's `-Pin` tag pair
      and never its `-Default` pair for the same source; the other source
      (used or not, PIN'd or not) is unaffected.
- [ ] No PIN value, across the full 6–15-digit range, derives a position
      whose private key material the app already stores elsewhere (today:
      positions 0 and 1).
- [ ] Entering the correct PIN round-trips to the original DEK; entering an
      incorrect PIN fails loudly, never silently and never ambiguously.
- [ ] No UI copy, existing or new, claims PIN strength beyond the real
      2^32-position ceiling.
- [ ] The keypad component is reusable as-is by topic 2 for the restore-side
      prompt, with no upload-specific assumption baked into it.

## Out of scope

- Deciding *when* to show the restore-side prompt during a restore flow —
  topic 2's acceptance criterion, not this one's. This topic only ships the
  reusable component and wires it into upload.
- Stoic PIN (the StoaChain/chainweb-derivation variant) — unrelated cost
  model, deferred separately, not touched here.
- Any change to the 6–15 digit validation range itself.
