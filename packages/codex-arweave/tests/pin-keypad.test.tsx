/**
 * RED matrix for the randomized on-screen PIN keypad (permaweb-pin-protection, T3).
 *
 * `PinKeypad` is a standalone, reusable component with no upload-specific
 * assumptions: it collects a 6-to-15-digit PIN via click-only digit buttons
 * (never a physical-keyboard-reachable `<input>`, which would reintroduce the
 * exact keylogger/shoulder-surfing exposure a randomized keypad exists to
 * avoid) and hands it back via `onComplete`. Two modes share the component:
 * "set" (new-PIN entry, typed twice, plus an explicit unrecoverable-loss
 * acknowledgment before `onComplete` fires) and "enter" (existing-PIN entry,
 * `onComplete` fires on submit with no confirmation step).
 *
 * This file pins: (1) the shuffle is REAL randomness (`crypto.getRandomValues`),
 * not a cosmetic fixed non-sequential order — observed by rendering many times
 * and checking for at least two distinct digit-to-position mappings; (2) the
 * "set" mode's full entry → re-entry → acknowledge → onComplete sequence,
 * including that the acknowledgment gate is a real gate (submit stays
 * disabled until it is actively clicked); (3) a re-entry mismatch shows the
 * mismatch message and restarts entry with a FRESH shuffle, never silently
 * accepting a near-match; (4) "enter" mode calls `onComplete` immediately on
 * submit with no re-entry/acknowledgment UI ever rendered; (5) no `<input`
 * exists anywhere in the component's source, proving there is no
 * physical-keyboard entry path; (6) `onCancel` fires (and `onComplete` never
 * does) from a cancel click at any screen — entry, re-entry, or acknowledge.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within, cleanup, fireEvent, act } from "@testing-library/react";

import { PinKeypad } from "../src/panel/PinKeypad";

beforeEach(() => {
  cleanup();
});

/** Reads the CURRENT position→digit mapping off a rendered keypad, by
 *  position (0..9) — NOT by digit, since position is what shuffles. */
function captureOrder(container: HTMLElement): string {
  return captureOrderArray(container).join(",");
}

/** Same read as {@link captureOrder}, as an array indexed by screen
 *  position (`array[position]` = the digit currently shown there) — used
 *  to check PER-DIGIT position variance, not just whole-layout distinctness
 *  (a degenerate shuffle that only ever swaps two fixed digits would still
 *  produce >= 2 distinct whole-layout strings, which is why that check
 *  alone is not sufficient — see the per-digit test below). */
function captureOrderArray(container: HTMLElement): string[] {
  const order: string[] = [];
  for (let position = 0; position < 10; position++) {
    const btn = within(container).getByTestId(`pin-keypad-digit-${position}`);
    order.push(btn.getAttribute("data-digit") ?? "");
  }
  return order;
}

/** Finds the digit button currently showing `digit`, regardless of which
 *  screen position the shuffle put it at — the whole point of keying
 *  `data-digit` by the digit it represents, not its position. */
function findDigitButton(container: HTMLElement, digit: number): HTMLElement {
  for (let position = 0; position < 10; position++) {
    const btn = within(container).getByTestId(`pin-keypad-digit-${position}`);
    if (btn.getAttribute("data-digit") === String(digit)) return btn;
  }
  throw new Error(`No digit button found showing ${digit}`);
}

function typePin(container: HTMLElement, pin: string): void {
  for (const ch of pin) {
    fireEvent.click(findDigitButton(container, Number(ch)));
  }
}

function makeProps(overrides: Partial<Parameters<typeof PinKeypad>[0]> = {}) {
  return {
    mode: "enter" as const,
    sourceLabel: "Master Seed",
    onComplete: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
}

describe("PinKeypad — real shuffle, not a cosmetic fixed order", () => {
  it("produces at least two DISTINCT digit-to-position mappings across 20 fresh mounts", () => {
    const seenOrders = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const { container, unmount } = render(<PinKeypad {...makeProps()} />);
      seenOrders.add(captureOrder(container));
      unmount();
    }
    // A single fixed (even non-sequential) order would collapse this set to
    // size 1 — the whole reason this test renders 20 times instead of once.
    expect(seenOrders.size).toBeGreaterThanOrEqual(2);
  });

  it("moves EVERY digit to more than one screen position across 20 fresh mounts — a degenerate shuffle that only swaps two fixed digits would still pass the whole-layout-distinctness check above, since that only needs 2 distinct full layouts, not real per-digit movement", () => {
    // positionsSeenFor[d] = the set of screen positions digit `d` has been
    // observed at across all 20 renders.
    const positionsSeenFor: Array<Set<number>> = Array.from({ length: 10 }, () => new Set());
    for (let i = 0; i < 20; i++) {
      const { container, unmount } = render(<PinKeypad {...makeProps()} />);
      const order = captureOrderArray(container);
      for (let position = 0; position < 10; position++) {
        const digit = Number(order[position]);
        positionsSeenFor[digit]!.add(position);
      }
      unmount();
    }
    for (let digit = 0; digit < 10; digit++) {
      expect(positionsSeenFor[digit]!.size, `digit ${digit} stayed at a single position across all 20 renders`).toBeGreaterThan(1);
    }
  });
});

describe("PinKeypad — 'set' mode: entry, matching re-entry, acknowledgment gate", () => {
  it("does not fire onComplete on re-entry submit until acknowledge is clicked, then fires with the exact typed PIN", () => {
    const onComplete = vi.fn();
    const props = makeProps({ mode: "set", onComplete });
    const { container } = render(<PinKeypad {...props} />);

    typePin(container, "123456");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    // Re-entry screen: same digits.
    typePin(container, "123456");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    // Acknowledgment screen: submit must be disabled (and a no-op) before
    // acknowledge is clicked.
    expect(screen.getByTestId("pin-keypad-submit")).toBeDisabled();
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));
    expect(onComplete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("pin-keypad-acknowledge"));
    expect(screen.getByTestId("pin-keypad-submit")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith("123456");
  });
});

describe("PinKeypad — 'set' mode: mismatched re-entry", () => {
  it("shows the mismatch message and restarts entry with a fresh shuffle, never accepting a near-match", () => {
    const onComplete = vi.fn();
    const props = makeProps({ mode: "set", onComplete });
    const { container } = render(<PinKeypad {...props} />);

    const firstEntryOrder = captureOrder(container);

    typePin(container, "123456");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    // Re-entry: a near-match (last digit differs) — must be rejected outright.
    typePin(container, "123457");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    expect(screen.getByTestId("pin-keypad-mismatch")).toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.queryByTestId("pin-keypad-acknowledge")).not.toBeInTheDocument();

    // Back on a fresh entry screen with a NEW shuffle — not a positional
    // copy of the original first-entry screen.
    const restartedEntryOrder = captureOrder(container);
    expect(restartedEntryOrder).not.toBe(firstEntryOrder);

    // The restarted entry screen's submit is still gated on a fresh 6-15
    // digit buffer, i.e. it did not silently carry over the old buffer.
    expect(screen.getByTestId("pin-keypad-submit")).toBeDisabled();
  });
});

describe("PinKeypad — 'enter' mode", () => {
  it("calls onComplete immediately on submit, with no re-entry or acknowledgment UI ever rendered", () => {
    const onComplete = vi.fn();
    const props = makeProps({ mode: "enter", sourceLabel: "Standard Apollo", onComplete });
    const { container } = render(<PinKeypad {...props} />);

    expect(screen.queryByTestId("pin-keypad-mismatch")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pin-keypad-acknowledge")).not.toBeInTheDocument();

    typePin(container, "654321");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith("654321");
    expect(screen.queryByTestId("pin-keypad-mismatch")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pin-keypad-acknowledge")).not.toBeInTheDocument();
  });
});

describe("PinKeypad — no physical-keyboard entry path", () => {
  it("contains no <input element anywhere in its source", () => {
    const sourcePath = join(dirname(fileURLToPath(import.meta.url)), "../src/panel/PinKeypad.tsx");
    const source = readFileSync(sourcePath, "utf8");
    expect(source.includes("<input")).toBe(false);
  });
});

describe("PinKeypad — cancel", () => {
  it("fires onCancel (never onComplete) from the entry screen", () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();
    const props = makeProps({ mode: "set", onComplete, onCancel });
    render(<PinKeypad {...props} />);

    fireEvent.click(screen.getByTestId("pin-keypad-cancel"));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("fires onCancel (never onComplete) from the re-entry screen", () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();
    const props = makeProps({ mode: "set", onComplete, onCancel });
    const { container } = render(<PinKeypad {...props} />);

    typePin(container, "123456");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    fireEvent.click(screen.getByTestId("pin-keypad-cancel"));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("fires onCancel (never onComplete) from the acknowledgment screen", () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();
    const props = makeProps({ mode: "set", onComplete, onCancel });
    const { container } = render(<PinKeypad {...props} />);

    typePin(container, "123456");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));
    typePin(container, "123456");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    // Now on the acknowledgment screen, cancel before ever clicking acknowledge.
    expect(screen.getByTestId("pin-keypad-acknowledge")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("pin-keypad-cancel"));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
  });
});

// Owner request: catching a mistyped digit was impossible — the buffer
// showed only a masked dot count, never the digits. Mirrors the standard
// phone-keypad pattern: the just-typed digit shows in plain text briefly,
// then masks itself — every OTHER digit (earlier, or after the window
// elapses) stays a dot throughout. The buffered/submitted PIN itself is
// completely unaffected either way (display-only).
describe("PinKeypad — briefly reveals the just-typed digit, then masks it", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the just-typed digit in plain text immediately, with every earlier digit still masked", () => {
    vi.useFakeTimers();
    const { container } = render(<PinKeypad {...makeProps()} />);

    typePin(container, "1");
    expect(screen.getByTestId("pin-keypad-buffer").textContent).toBe("1");

    typePin(container, "2");
    // "1" is no longer the most recent digit — masked; "2" is now revealed.
    expect(screen.getByTestId("pin-keypad-buffer").textContent).toBe("•2");
  });

  it("masks the revealed digit again once the reveal window elapses (~1s)", () => {
    vi.useFakeTimers();
    const { container } = render(<PinKeypad {...makeProps()} />);

    typePin(container, "7");
    expect(screen.getByTestId("pin-keypad-buffer").textContent).toBe("7");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("pin-keypad-buffer").textContent).toBe("•");
  });

  it("typing a new digit immediately re-arms the reveal window for that new digit", () => {
    vi.useFakeTimers();
    const { container } = render(<PinKeypad {...makeProps()} />);

    typePin(container, "3");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("pin-keypad-buffer").textContent).toBe("•");

    typePin(container, "4");
    // Buffer is now "34" (2 digits) — "3" masked (no longer most recent),
    // "4" revealed (the new most-recent digit).
    expect(screen.getByTestId("pin-keypad-buffer").textContent).toBe("•4");
  });

  it("the typed PIN itself (what onComplete/onSubmit receives) is unaffected by the reveal — display-only", () => {
    const onComplete = vi.fn();
    const { container } = render(<PinKeypad {...makeProps({ mode: "enter", onComplete })} />);

    typePin(container, "123456");
    fireEvent.click(screen.getByTestId("pin-keypad-submit"));

    expect(onComplete).toHaveBeenCalledWith("123456");
  });
});
