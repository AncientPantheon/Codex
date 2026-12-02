## Wave 1

- [x] T1: Fix the PIN→keygen-position formula so no PIN value can ever derive
      position 0 OR position 1 (today only position 0 is excluded), and
      correct the formula's own doc comment, which currently claims PIN
      collisions don't matter because "the ~6.7s cost is paid once per PIN
      VALUE an attacker tries, not once per distinct position" — backwards:
      an attacker holding the bitstring enumerates *positions* directly
      (≤ 2^32), never PIN strings, so a collision means one keygen opens
      multiple PIN values, and the real resistance ceiling is 2^32
      regardless of how many digits are typed (the 6-digit floor,
      10^6 < 2^32, was already correct and is unaffected).
      In `packages/codex-arweave/src/library/flow.ts`: change
      `pinToKeygenPosition` (currently `return 1 + (asNumber %
      RSA4096_MAX_INDEX);`) to `return 2 + (asNumber % (RSA4096_MAX_INDEX -
      1));` — this maps into `{2, ..., RSA4096_MAX_INDEX}`, excluding both 0
      and 1, still within the keygen primitive's `[0, RSA4096_MAX_INDEX]`
      uint32 range. Change `pinToKeygenPosition` from module-private to a
      named export (mirroring `deriveRsaKeypairAtPin`'s own existing export,
      for exactly the same reason: so the formula is cheaply, directly
      unit-testable without a real RSA-4096 keygen per case). Rewrite its
      doc comment (currently lines ~1103–1125) to: (a) state the real
      invariant — the result is never 0 or 1 — and why position 1 is
      excluded (it is one of the two positions,
      `MASTER_ARWEAVE_POSITIONS = [0,1]` in `CodexIdPage.tsx:148`, whose full
      private JWK this app already derives and stores; a PIN reducing to it,
      e.g. `"000000"` or any multiple of 4294967295 under the OLD formula,
      would have been openable by anyone holding an exported keyfile, with
      no PIN at all); (b) replace the backwards collision paragraph with the
      corrected reasoning above, stating the 2^32 ceiling explicitly.
      — done when: a new test in
      `packages/codex-arweave/tests/e3-library-flow.test.ts` (same file as
      the existing PIN describes, which start at `describe("E3 flow —
      Arweave-PIN wrap path...")` around line 1008) imports
      `pinToKeygenPosition` and asserts: (1) for every PIN in
      `["000000", "0000001", "4294967295", "8589934590", "999999999999999",
      "123456", "100000"]`, the returned position is neither `0` nor `1`;
      (2) the returned position is always within `[2, 0xffffffff]`. All
      EXISTING PIN tests in that file (the mutual-exclusivity describe at
      ~line 1060, the restore-side-correctness describe at ~line 1157, the
      shape-validation describe at ~line 1236) continue to pass UNMODIFIED —
      none of them assert a specific position number, only round-trip
      correctness and tag presence, so the formula change must not require
      touching them; verified by running
      `npx vitest run --root packages/codex-arweave tests/e3-library-flow.test.ts`
      and confirming no pre-existing test in that file needed an edit.
  - files: `packages/codex-arweave/src/library/flow.ts`,
    `packages/codex-arweave/tests/e3-library-flow.test.ts`

- [x] T2: Correct the same overclaim in the normative spec document, and add
      the position-1 exclusion this topic adds. In
      `packages/codex/ARWEAVE_TAG_SCHEMA.md`, in the "Arweave-PIN wrap path"
      section (currently lines ~420–442): (a) update the `position = 1 +
      (Number(pin) % RSA4096_MAX_INDEX)` formula line to `position = 2 +
      (Number(pin) % (RSA4096_MAX_INDEX - 1))`, and state it excludes BOTH
      position 0 (the seed's already-public primary address) AND position 1
      (one of the two positions, `[0,1]`, whose full private key material
      this app already derives and stores elsewhere — a PIN reducing to it
      would be openable with no PIN at all); (b) replace the parenthetical
      "(Two different PINs reducing to the same non-zero position does not
      weaken either PIN's brute-force resistance — the ~6.7s cost is paid
      once per PIN VALUE an attacker tries, not once per distinct
      position.)" with the corrected reasoning: an attacker holding the
      source bitstring enumerates *positions*, never PIN strings, so
      resistance is capped at 2^32 keygens regardless of PIN digit count: a
      15-digit PIN is worth at most 2^32 guesses, not 10^15; the stated
      6-digit floor (10^6 < 2^32) remains valid and is not affected by this
      correction.
      — done when: `grep -n "paid once per PIN VALUE" packages/codex/ARWEAVE_TAG_SCHEMA.md`
      returns no match, `grep -n "2 + (Number(pin)" packages/codex/ARWEAVE_TAG_SCHEMA.md`
      returns one match, and the document still states the 6-digit floor and
      15-digit ceiling unchanged.
  - files: `packages/codex/ARWEAVE_TAG_SCHEMA.md`

- [x] T3: Build the randomized on-screen PIN keypad as a standalone,
      reusable component with no upload-specific assumptions, supporting
      both the "set a new PIN" flow (this topic wires it into upload) and
      the "enter an existing PIN" flow (left unwired here; topic 2 wires it
      into restore later — this task only has to make that mode work and be
      tested, not invoke it from anywhere).
      Create `packages/codex-arweave/src/panel/PinKeypad.tsx` exporting:
      ```ts
      export interface PinKeypadProps {
        /** "set": new-PIN flow — entry, then a re-entry that must match,
         *  then an explicit acknowledgment before `onComplete` fires.
         *  "enter": existing-PIN flow — entry only, `onComplete` fires on
         *  submit with no confirmation/acknowledgment step. */
        mode: "set" | "enter";
        /** Names which source this PIN protects/unlocks, for copy only
         *  (e.g. "Master Seed", "Standard Apollo"). */
        sourceLabel: string;
        /** Fires once with the validated (6-15 digit) PIN string — after
         *  the full "set" sequence, or immediately on "enter" submit. */
        onComplete: (pin: string) => void;
        /** Fires when the user backs out without completing. */
        onCancel: () => void;
      }
      export function PinKeypad(props: PinKeypadProps): React.ReactElement;
      ```
      Mechanics: ten digit buttons (`data-testid="pin-keypad-digit-<label-position>"`,
      e.g. `pin-keypad-digit-0`..`pin-keypad-digit-9` keyed by their
      POSITION on screen, each carrying `data-digit="<the actual digit it
      currently represents>"` so a test can find "the button currently
      showing 7" regardless of shuffle) rendered in a shuffled order,
      re-shuffled on every mount AND again when moving from entry to
      re-entry in "set" mode (so the re-entry screen is never a positional
      copy of the entry screen) — use `crypto.getRandomValues` for the
      shuffle, not `Math.random()`, matching this package's existing
      randomness convention elsewhere (IVs, DEKs). The typed PIN is held in
      component state as a buffer fed ONLY by digit-button `onClick`
      handlers and a backspace/clear control (`data-testid="pin-keypad-backspace"`,
      `data-testid="pin-keypad-clear"`) — rendered WITHOUT any `<input>`
      element in the DOM at all (grep-able: no `<input` anywhere in this
      file), so there is no focusable element a physical keyboard could
      type digits into. The buffer displays as a masked count (e.g. dots),
      never the digits themselves. A submit control
      (`data-testid="pin-keypad-submit"`) is disabled until the buffer's
      length is within 6–15. In "set" mode: submitting the first entry moves
      to a re-entry screen (fresh shuffle); if the re-entry buffer doesn't
      match the first, show a mismatch message
      (`data-testid="pin-keypad-mismatch"`) and restart entry (fresh
      shuffle) from scratch — never silently accept a near-match; on a
      matching re-entry, render an explicit, separately-clicked
      acknowledgment control (`data-testid="pin-keypad-acknowledge"`, a
      checkbox or button whose label states plainly that forgetting this PIN
      is exactly as unrecoverable as losing the seed words — no "forgot PIN"
      reset, ever) that must be actively clicked before `onComplete(pin)`
      fires; the submit control that would fire `onComplete` is disabled
      until that acknowledgment is clicked. In "enter" mode: submitting
      calls `onComplete(pin)` directly, no re-entry, no acknowledgment. No
      copy anywhere in this component states or implies that PIN strength
      scales with digit count (grep-able: no occurrence of "digit" within 40
      characters of "strong"/"security"/"resistance" in this file).
      — done when: `packages/codex-arweave/tests/pin-keypad.test.tsx`
      (new) passes, asserting: (1) two consecutive renders produce
      DIFFERENT digit-button-to-digit mappings at least once across 20
      renders (shuffle is real, not cosmetic — a test that renders once and
      checks "not 0,1,2...9 in order" is not sufficient, since that could
      pass by writing a FIXED non-sequential order; the test must render
      multiple times and observe at least two distinct orderings); (2) in
      "set" mode, clicking digits for a 6-digit PIN, submitting, clicking
      the SAME digits again on re-entry, NOT yet clicking acknowledge, then
      clicking submit does NOT call `onComplete` (disabled); clicking
      acknowledge THEN submit DOES call `onComplete` with the exact typed
      PIN string; (3) in "set" mode, typing a different PIN on re-entry
      shows the mismatch message and returns to a fresh entry screen,
      confirmed by a NEW shuffle (the digit-button layout differs from the
      one shown for the original first entry); (4) in "enter" mode,
      clicking digits then submit calls `onComplete` immediately with no
      re-entry or acknowledgment UI ever rendered; (5) no `<input
      ` substring exists in `PinKeypad.tsx`'s source (a `grep -c` assertion
      or equivalent, proving no physical-keyboard path exists); (6) clicking
      cancel at any point (entry, re-entry, or the acknowledgment screen)
      calls `onCancel` and `onComplete` is never called.
  - files: `packages/codex-arweave/src/panel/PinKeypad.tsx`,
    `packages/codex-arweave/tests/pin-keypad.test.tsx`

## Wave 2 (depends on Wave 1)

- [x] T4: Thread optional per-source PIN protection end-to-end through the
      real upload path — from the "Back up codex to Arweave" button, through
      the `backupCodex` contract, to the real adapter — using `PinKeypad`
      (T3) for entry and `createKeygenWorker` (the existing worker factory
      already exported from `apps/codex-playground/src/realArweaveAdapter.ts:198`,
      already used for `runSeededBatch`-driven seeded RSA keygen elsewhere in
      that file) as the production `pinKeygenWorkerFactory`.
      In `packages/codex-arweave/src/panel/CodexBackupArea.tsx`: change the
      `backupCodex` prop type from `(exportJson: string) =>
      Promise<CodexBackupResult>` to `(exportJson: string, pins?: {
      masterSeedPin?: string; standardApolloPin?: string }) =>
      Promise<CodexBackupResult>`. After the existing permanence-confirm
      step (`onAcceptConfirm`'s current body) and before calling
      `backupCodex`, insert a new phase offering an opt-in PIN toggle for
      each of the two sources ("Master Seed", "Standard Apollo"),
      independently switchable
      (`data-testid="codex-backup-pin-toggle-masterseed"`,
      `data-testid="codex-backup-pin-toggle-standardapollo"`); toggling a
      source on renders `PinKeypad` with `mode="set"` and that source's
      label, collecting the PIN via its `onComplete`/`onCancel` (cancel
      turns that source's toggle back off and does not block the other
      source or the backup itself); once the user proceeds past this phase
      (a new `data-testid="codex-backup-pin-continue"` button, enabled
      regardless of whether either toggle is on), call `backupCodex` with
      `{ masterSeedPin, standardApolloPin }` built from whichever
      source(s) actually completed a PIN (a source left toggled off is
      `undefined` in the object, never an empty string). Update
      `packages/codex-arweave/src/panel/context.tsx`'s
      `ArweavePanelDeps.backupCodex` type identically (its own doc comment
      already states it "Matches `CodexBackupAreaProps.backupCodex`
      verbatim" — keep that true).
      In `apps/codex-playground/src/realArweaveAdapter.ts`: change the
      `backupCodex` closure (currently `async (payload: string) => {...}`,
      ~line 1250) to accept the same second `pins` parameter, and when
      building `backupOptions` (~line 1327), add `masterSeedPin:
      pins?.masterSeedPin`, `standardApolloPin: pins?.standardApolloPin`,
      and `pinKeygenWorkerFactory: pins?.masterSeedPin !== undefined ||
      pins?.standardApolloPin !== undefined ? createKeygenWorker :
      undefined` (never pass a worker factory when neither source is
      PIN'd, matching `backupCodexToLibrary`'s own existing contract that
      `pinKeygenWorkerFactory` is only required/used when a pin is
      supplied).
      — done when: (1) `packages/codex-arweave/tests/e4-panel-codex-backup.test.tsx`
      (extended) passes new cases: toggling Master Seed's PIN on, completing
      `PinKeypad`, and proceeding calls the injected `backupCodex` mock with
      a second argument `{ masterSeedPin: "<the typed PIN>", standardApolloPin:
      undefined }`; toggling neither and proceeding calls `backupCodex` with
      either no second argument or `{ masterSeedPin: undefined,
      standardApolloPin: undefined }` (either is acceptable — the
      criterion is that no PIN value is fabricated); canceling a PinKeypad
      mid-entry leaves that source's toggle off and does not advance the
      backup; (2) `apps/codex-playground/tests/codex-backup-wiring.test.ts`
      (extended) passes a new case: calling `buildRealPanelDeps(...).backupCodex(payload,
      { masterSeedPin: "123456" })` results in the mocked
      `backupCodexToLibrary` having been called with options containing
      `masterSeedPin: "123456"`, `standardApolloPin: undefined`, and
      `pinKeygenWorkerFactory` equal to `createKeygenWorker`; calling it with
      no `pins` argument results in `pinKeygenWorkerFactory: undefined` and
      neither pin field set; (3) `npx tsc --noEmit` is clean in both
      `packages/codex-arweave` and `apps/codex-playground`.
  - files: `packages/codex-arweave/src/panel/CodexBackupArea.tsx`,
    `packages/codex-arweave/src/panel/context.tsx`,
    `apps/codex-playground/src/realArweaveAdapter.ts`,
    `packages/codex-arweave/tests/e4-panel-codex-backup.test.tsx`,
    `apps/codex-playground/tests/codex-backup-wiring.test.ts`
