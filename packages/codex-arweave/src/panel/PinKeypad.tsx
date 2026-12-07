// The randomized on-screen PIN keypad (permaweb-pin-protection, T3).
//
// A standalone, reusable component with NO upload-specific assumptions baked
// in — it knows nothing about Arweave tags, wrap sources, or the
// PIN→keygen-position formula (`flow.ts`'s own `pinToKeygenPosition`); it
// only collects a 6-to-15-digit PIN string and hands it back via
// `onComplete`. Two contexts share it: the "set" flow (new-PIN entry, typed
// twice, plus an explicit unrecoverable-loss acknowledgment) and the "enter"
// flow (existing-PIN entry, submit fires `onComplete` directly) — this
// module ships both modes but invokes neither; wiring belongs to whichever
// caller needs it (upload's "set" use, a later restore topic's "enter" use).
//
// Click/tap-to-enter ONLY: digits 0-9 are shuffled to new screen positions on
// every mount (and again on every entry→re-entry transition in "set" mode,
// so the re-entry screen is never a positional copy of the first entry) and
// the typed buffer is fed exclusively by those digit buttons plus a
// backspace/clear control. Deliberately no HTML input element anywhere in this file —
// that would be a focusable element a physical keyboard (and, with it, a
// keylogger) could type into, reintroducing the exact threat model this
// component exists to avoid. The buffer is displayed only as a masked dot
// count, never as the digits themselves.
//
// The shuffle uses `crypto.getRandomValues`, matching this package's own
// existing randomness convention for anything security-sensitive (IVs in
// `fileEncryption.ts`/`streamingFileEncryption.ts`, the account-key salt/IV
// in `CodexIdPage.tsx`, the direct-entry random bitstring in
// `ArweaveSeedsArea.tsx`'s own `randomBits()`) — never `Math.random()`.

import * as React from "react";
import { useState, useRef, useEffect } from "react";

import { INFORMATICS_WARNING_STYLE } from "./informaticsStyles.js";

/** The gold accent this package's own established visual language uses
 *  (`ArweaveAccountsArea.tsx`/`PureKeysArea.tsx`/`UploadWizard.tsx`/
 *  `CodexBackupArea.tsx`'s own `ACCENT`) — this module's own local copy,
 *  following the same per-file convention every other panel area already
 *  uses (no shared/exported style helper exists across these components for
 *  the primary/secondary button chrome). */
const ACCENT = "#ceac5f";

const primaryButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "8px 16px",
  borderRadius: 10,
  fontSize: 13,
  fontWeight: 700,
  border: "none",
  cursor: "pointer",
  backgroundColor: ACCENT,
  color: "#0a0a0a",
};

const primaryButtonDisabledStyle: React.CSSProperties = {
  ...primaryButtonStyle,
  cursor: "not-allowed",
  backgroundColor: "#4a4328",
  color: "#6b6b6b",
};

const secondaryButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "8px 16px",
  borderRadius: 10,
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  border: "1px solid #262626",
  backgroundColor: "#111",
  color: "#888",
};

const digitButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 48,
  height: 48,
  borderRadius: 10,
  fontSize: 18,
  fontWeight: 700,
  border: "1px solid #262626",
  backgroundColor: "#1a1a1a",
  color: "#e5e5e5",
  cursor: "pointer",
};

/** The PIN entry length bounds this component enforces. This is this
 *  component's own LOCAL copy — deliberately not imported from
 *  `library/flow.ts`'s `PIN_MIN_DIGITS`/`PIN_MAX_DIGITS` (whose home is the
 *  Arweave-PIN keygen-position derivation, an upload-specific concern this
 *  standalone keypad knows nothing about). The two happen to share the same
 *  6-to-15 value today; a future caller's own validation (e.g. the keygen
 *  path) is still the one that decides what a PIN round-trips to. */
const MIN_PIN_LENGTH = 6;
const MAX_PIN_LENGTH = 15;

/**
 * Owner request: a mistyped digit was impossible to catch — the buffer
 * showed only a masked dot count, never the digits themselves. Mirrors the
 * standard phone-keypad pattern: the just-typed digit renders in PLAIN TEXT
 * for this long, then masks itself; every earlier digit stays a dot the
 * entire time (only ever ONE digit revealed at once). Display-only — never
 * changes what's buffered or what `onComplete` receives.
 */
const PIN_REVEAL_MS = 1000;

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

type Screen = "entry" | "reentry" | "acknowledge";

/** A fresh shuffled ordering of the ten digits via `crypto.getRandomValues`
 *  (never `Math.random()`) — a Fisher-Yates shuffle of `[0..9]`. The
 *  returned array is read by SCREEN POSITION: `order[position]` is the
 *  digit currently shown at that position. */
function shuffleDigits(): number[] {
  const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const randomValues = new Uint32Array(digits.length);
  crypto.getRandomValues(randomValues);
  for (let i = digits.length - 1; i > 0; i--) {
    const j = randomValues[i]! % (i + 1);
    const swap = digits[i]!;
    digits[i] = digits[j]!;
    digits[j] = swap;
  }
  return digits;
}

export function PinKeypad(props: PinKeypadProps): React.ReactElement {
  const { mode, sourceLabel, onComplete, onCancel } = props;

  const [screen, setScreen] = useState<Screen>("entry");
  const [digitsOrder, setDigitsOrder] = useState<number[]>(() => shuffleDigits());
  const [buffer, setBuffer] = useState<string[]>([]);
  const [firstPin, setFirstPin] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  // The ONE buffer index (if any) currently shown in plain text — see
  // `PIN_REVEAL_MS`'s own doc comment. `null` means every digit is masked.
  const [revealedIndex, setRevealedIndex] = useState<number | null>(null);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Never let a stale timer outlive the component (e.g. the caller unmounts
  // mid-reveal) or fire against a buffer that's already moved on.
  useEffect(() => {
    return () => {
      if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
    };
  }, []);

  function clearReveal(): void {
    if (revealTimerRef.current !== null) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    setRevealedIndex(null);
  }

  /** Reveals exactly ONE index for `PIN_REVEAL_MS`, then masks it again.
   *  Typing a new digit before the window elapses cancels the PREVIOUS
   *  timer first — only ever one digit revealed at a time. */
  function armReveal(index: number): void {
    if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
    setRevealedIndex(index);
    revealTimerRef.current = setTimeout(() => {
      setRevealedIndex(null);
      revealTimerRef.current = null;
    }, PIN_REVEAL_MS);
  }

  const withinRange = buffer.length >= MIN_PIN_LENGTH && buffer.length <= MAX_PIN_LENGTH;

  function onDigitClick(digit: number): void {
    if (buffer.length >= MAX_PIN_LENGTH) return;
    armReveal(buffer.length);
    setBuffer((prev) => [...prev, String(digit)]);
  }

  function onBackspace(): void {
    clearReveal();
    setBuffer((prev) => prev.slice(0, -1));
  }

  function onClear(): void {
    clearReveal();
    setBuffer([]);
  }

  function onSubmitEntry(): void {
    if (!withinRange) return;
    const pin = buffer.join("");
    clearReveal();
    if (mode === "enter") {
      // Don't outlive the one call that needed it — clear the typed buffer
      // the instant it's handed off (review finding, permaweb-pin-protection).
      setBuffer([]);
      onComplete(pin);
      return;
    }
    // "set": move to a re-entry screen with a FRESH shuffle, so the
    // re-entry layout is never a positional copy of this entry's layout.
    setFirstPin(pin);
    setBuffer([]);
    setDigitsOrder(shuffleDigits());
    setScreen("reentry");
  }

  function onSubmitReentry(): void {
    if (!withinRange) return;
    const pin = buffer.join("");
    clearReveal();
    if (pin === firstPin) {
      setMismatch(false);
      setBuffer([]);
      setAcknowledged(false);
      setScreen("acknowledge");
      return;
    }
    // Never silently accept a near-match: restart entry from scratch with a
    // fresh shuffle, and surface the mismatch plainly.
    setMismatch(true);
    setFirstPin(null);
    setBuffer([]);
    setDigitsOrder(shuffleDigits());
    setScreen("entry");
  }

  function onAcknowledgeClick(): void {
    setAcknowledged(true);
  }

  function onAcknowledgeSubmit(): void {
    if (!acknowledged || firstPin === null) return;
    const pin = firstPin;
    // Same reasoning as the "enter"-mode submit above — clear before
    // handing off, not after.
    setFirstPin(null);
    setBuffer([]);
    onComplete(pin);
  }

  function renderDigitPad(onSubmit: () => void, submitDisabled: boolean): React.ReactElement {
    return (
      <>
        <div data-testid="pin-keypad-buffer" aria-label={`${buffer.length} digits entered`}>
          {buffer.map((d, i) => (i === revealedIndex ? d : "•")).join("")}
        </div>
        <div>
          {digitsOrder.map((digit, position) => (
            <button
              key={position}
              type="button"
              data-testid={`pin-keypad-digit-${position}`}
              data-digit={digit}
              style={digitButtonStyle}
              onClick={() => onDigitClick(digit)}
            >
              {digit}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="pin-keypad-backspace"
          style={secondaryButtonStyle}
          onClick={onBackspace}
        >
          Backspace
        </button>
        <button type="button" data-testid="pin-keypad-clear" style={secondaryButtonStyle} onClick={onClear}>
          Clear
        </button>
        <button
          type="button"
          data-testid="pin-keypad-submit"
          disabled={submitDisabled}
          style={submitDisabled ? primaryButtonDisabledStyle : primaryButtonStyle}
          onClick={onSubmit}
        >
          Continue
        </button>
      </>
    );
  }

  return (
    <div data-testid="pin-keypad">
      {mismatch && screen === "entry" ? (
        <p data-testid="pin-keypad-mismatch" role="alert">
          Those two PINs didn't match. Enter a PIN for {sourceLabel} again.
        </p>
      ) : null}

      {screen === "entry" ? (
        <>
          <p>
            {mode === "set"
              ? `Enter a PIN for ${sourceLabel}.`
              : `Enter the PIN for ${sourceLabel}.`}
          </p>
          {renderDigitPad(onSubmitEntry, !withinRange)}
        </>
      ) : null}

      {screen === "reentry" ? (
        <>
          <p>Enter the same PIN again to confirm.</p>
          {renderDigitPad(onSubmitReentry, !withinRange)}
        </>
      ) : null}

      {screen === "acknowledge" ? (
        <>
          <p style={INFORMATICS_WARNING_STYLE}>
            Forgetting this PIN is exactly as unrecoverable as losing the seed words — there is no
            "forgot PIN" reset, ever.
          </p>
          <button
            type="button"
            role="checkbox"
            aria-checked={acknowledged}
            data-testid="pin-keypad-acknowledge"
            style={acknowledged ? primaryButtonStyle : secondaryButtonStyle}
            onClick={onAcknowledgeClick}
          >
            {acknowledged ? "Acknowledged" : "I understand this cannot be recovered"}
          </button>
          <button
            type="button"
            data-testid="pin-keypad-submit"
            disabled={!acknowledged}
            style={!acknowledged ? primaryButtonDisabledStyle : primaryButtonStyle}
            onClick={onAcknowledgeSubmit}
          >
            Continue
          </button>
        </>
      ) : null}

      <button type="button" data-testid="pin-keypad-cancel" style={secondaryButtonStyle} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

export default PinKeypad;
