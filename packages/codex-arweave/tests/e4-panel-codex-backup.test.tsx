/**
 * RED matrix for the Arweave panel CODEX-BACKUP area (arweave-upload-categories, T5).
 *
 * Pins the `CodexBackupArea` contract: a single "Back up codex to Arweave"
 * button; a MANDATORY confirm dialog rendering `CODEX_BACKUP_PERMANENCE_WARNING`
 * verbatim (a DISTINCT text from `UploadArea`'s `UPLOAD_PERMANENCE_WARNING`);
 * on confirm, resolves the injected `getExportJson()` getter FRESH (never at
 * mount/render time — the backup must always capture the codex's CURRENT
 * state at the moment of the click, not a snapshot from an earlier render)
 * and calls `backupCodex(exportJson)` with the resolved value; a
 * non-re-entrant progress indicator; a result with a direct link on success;
 * a clear error view on failure. Mirrors `UploadArea.tsx`'s own
 * idle/confirming/uploading/done/error phase machine.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor, cleanup, fireEvent } from "@testing-library/react";

import { CodexBackupArea } from "../src/panel/CodexBackupArea";
import {
  UPLOAD_PERMANENCE_WARNING,
  CODEX_BACKUP_PERMANENCE_WARNING,
} from "../src/library/constants.js";

const RESULT_ID = "aXcDefGhIjKlMnOpQrStUvWxYz0123456789_-ABCDE";
const EXPORT_JSON = '{"labels":["seed-1"],"ciphertext":"opaque-blob"}';

/** Clicks the `PinKeypad` digit button currently showing `digit` — never
 *  assumes a screen POSITION, since `PinKeypad` reshuffles digits to new
 *  positions on every mount/re-entry (`PinKeypad.tsx`'s own `data-digit`
 *  convention, the same one `pin-keypad.test.tsx` drives directly). */
function clickPinDigit(digit: number): void {
  const target = screen
    .getAllByRole("button")
    .find(
      (b) =>
        b.getAttribute("data-testid")?.startsWith("pin-keypad-digit-") &&
        b.getAttribute("data-digit") === String(digit),
    );
  if (!target) {
    throw new Error(`No PinKeypad digit button found for digit ${digit}`);
  }
  fireEvent.click(target);
}

function typePin(pin: string): void {
  for (const ch of pin) {
    clickPinDigit(Number(ch));
  }
}

/** Drives a rendered `PinKeypad` (mode="set") through its full entry →
 *  re-entry → acknowledge sequence so it fires `onComplete(pin)` — the same
 *  user gesture sequence `pin-keypad.test.tsx` exercises on the component
 *  directly, driven here through `CodexBackupArea`'s own mounted instance. */
function completeSetPin(pin: string): void {
  typePin(pin);
  fireEvent.click(screen.getByTestId("pin-keypad-submit"));
  typePin(pin);
  fireEvent.click(screen.getByTestId("pin-keypad-submit"));
  fireEvent.click(screen.getByTestId("pin-keypad-acknowledge"));
  fireEvent.click(screen.getByTestId("pin-keypad-submit"));
}

function makeProps(overrides: Record<string, unknown> = {}) {
  return {
    getExportJson: vi.fn(async () => EXPORT_JSON),
    backupCodex: vi.fn(
      async (
        _exportJson: string,
        _pins?: { masterSeedPin?: string; standardApolloPin?: string },
      ) => ({ id: RESULT_ID }),
    ),
    openUrl: vi.fn((id: string) => `https://healthy.example/${id}`),
    ...overrides,
  };
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("CodexBackupArea — mandatory, DISTINCT permanence confirm", () => {
  it("clicking the button shows CODEX_BACKUP_PERMANENCE_WARNING verbatim, NOT UPLOAD_PERMANENCE_WARNING's text", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));

    const confirm = await screen.findByTestId("codex-backup-permanence-confirm");
    expect(confirm.textContent).toContain(CODEX_BACKUP_PERMANENCE_WARNING);
    expect(confirm.textContent).not.toContain(UPLOAD_PERMANENCE_WARNING);
    // The two warnings are genuinely distinct strings (not the same constant
    // re-exported under two names).
    expect(CODEX_BACKUP_PERMANENCE_WARNING).not.toBe(UPLOAD_PERMANENCE_WARNING);
    expect(props.backupCodex).not.toHaveBeenCalled();
  });

  it("cancel aborts with no backupCodex call", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-cancel"));
    expect(props.backupCodex).not.toHaveBeenCalled();
  });
});

describe("CodexBackupArea — confirm calls the injected backupCodex prop", () => {
  it("resolves getExportJson and passes its resolved value to backupCodex", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    await waitFor(() => expect(props.backupCodex).toHaveBeenCalledTimes(1));
    const [exportJsonArg] = props.backupCodex.mock.calls[0]!;
    expect(exportJsonArg).toBe(EXPORT_JSON);
  });

  it("calls getExportJson fresh at CONFIRM-time — never at mount/render time — so a click always backs up the CURRENT codex state, not a stale render snapshot", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);

    // Rendering (and even opening the confirm dialog) must NOT resolve the
    // export yet — only the user's actual confirm click may trigger it,
    // otherwise the resolved value could go stale before the click lands.
    expect(props.getExportJson).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    await screen.findByTestId("codex-backup-permanence-confirm");
    expect(props.getExportJson).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    await waitFor(() => expect(props.getExportJson).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await waitFor(() => expect(props.backupCodex).toHaveBeenCalledTimes(1));
    const [exportJsonArg] = props.backupCodex.mock.calls[0]!;
    expect(exportJsonArg).toBe(EXPORT_JSON);
  });

  it("shows a progress indicator and is non-re-entrant while pending", async () => {
    let resolveBackup: (v: unknown) => void = () => {};
    const backupCodex = vi.fn(() => new Promise((res) => { resolveBackup = res; }));
    const props = makeProps({ backupCodex });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    await waitFor(() => expect(screen.getByTestId("codex-backup-progress")).toBeInTheDocument());
    expect(screen.getByTestId("codex-backup-start")).toBeDisabled();

    resolveBackup({ id: RESULT_ID });
    await waitFor(() => expect(backupCodex).toHaveBeenCalledTimes(1));
  });

  it("shows a direct result link on success", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    const result = await screen.findByTestId("codex-backup-result");
    expect(result.textContent).toContain(RESULT_ID);
    const link = within(result).getByRole("link");
    expect(link).toHaveAttribute("href", `https://healthy.example/${RESULT_ID}`);
    expect(props.openUrl).toHaveBeenCalledWith(RESULT_ID);
  });
});

describe("CodexBackupArea — failure", () => {
  it("shows a clear error view when backupCodex rejects", async () => {
    class UploadFailedError extends Error {
      override readonly name = "UploadFailedError";
    }
    const backupCodex = vi.fn(async () => {
      throw new UploadFailedError("gateway rejected the backup");
    });
    const props = makeProps({ backupCodex });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    expect(await screen.findByTestId("codex-backup-error")).toBeInTheDocument();
    expect(screen.queryByTestId("codex-backup-result")).not.toBeInTheDocument();
  });
});

describe("CodexBackupArea — per-source PIN protection (permaweb-pin-protection T4)", () => {
  it("toggling Master Seed's PIN on, completing PinKeypad, and proceeding calls backupCodex with { masterSeedPin: '<the typed PIN>', standardApolloPin: undefined }", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    fireEvent.click(await screen.findByTestId("codex-backup-pin-toggle-masterseed"));
    completeSetPin("246810");

    fireEvent.click(screen.getByTestId("codex-backup-pin-continue"));

    await waitFor(() => expect(props.backupCodex).toHaveBeenCalledTimes(1));
    // A THIRD argument now rides along — the envelope-progress callback
    // (2026-12-06). What this case is about is the PIN payload, so it is
    // asserted positionally rather than by whole-call equality, which would
    // otherwise break every time the call gains an unrelated parameter.
    expect(props.backupCodex.mock.calls[0]![0]).toBe(EXPORT_JSON);
    expect(props.backupCodex.mock.calls[0]![1]).toEqual({
      masterSeedPin: "246810",
      standardApolloPin: undefined,
    });
  });

  it("toggling neither source and proceeding calls backupCodex with no PIN fabricated (either no 2nd argument, or both fields undefined)", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    await waitFor(() => expect(props.backupCodex).toHaveBeenCalledTimes(1));
    const [, pins] = props.backupCodex.mock.calls[0]!;
    expect(
      pins === undefined ||
        ((pins as { masterSeedPin?: string }).masterSeedPin === undefined &&
          (pins as { standardApolloPin?: string }).standardApolloPin === undefined),
    ).toBe(true);
  });

  it("canceling a PinKeypad mid-entry leaves that source's toggle off and does not advance the backup", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    const toggle = await screen.findByTestId("codex-backup-pin-toggle-masterseed");
    fireEvent.click(toggle);
    expect(await screen.findByTestId("pin-keypad")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("pin-keypad-cancel"));

    expect(screen.queryByTestId("pin-keypad")).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(props.backupCodex).not.toHaveBeenCalled();

    // The OTHER source is unaffected by this cancel, and the backup itself
    // is not blocked — proceeding still reaches backupCodex.
    fireEvent.click(screen.getByTestId("codex-backup-pin-continue"));
    await waitFor(() => expect(props.backupCodex).toHaveBeenCalledTimes(1));
  });

  it("toggling a source on and leaving PinKeypad OPEN/INCOMPLETE disables Continue — clicking it anyway never calls backupCodex (review finding, permaweb-pin-protection: a toggled-on-but-unprotected source must never silently fall back to an unprotected Default wrap)", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    fireEvent.click(await screen.findByTestId("codex-backup-pin-toggle-masterseed"));
    expect(await screen.findByTestId("pin-keypad")).toBeInTheDocument();
    // Deliberately neither completing nor canceling the keypad — the user
    // toggled Master Seed's PIN on and simply never finished entering it.

    expect(screen.getByTestId("codex-backup-pin-continue")).toBeDisabled();

    fireEvent.click(screen.getByTestId("codex-backup-pin-continue"));

    // Give any (incorrect) async path a chance to run before asserting the
    // negative — a bare synchronous assertion right after a click on a
    // disabled button would pass even if the disabled attribute were
    // wired to the wrong boolean, as long as nothing else called backupCodex
    // synchronously either.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(props.backupCodex).not.toHaveBeenCalled();
  });
});

// Owner report: "very badly done... i dont know what button to press,
// where am at... this is a mess". Restructures the SAME phases (confirming
// → pin-select → uploading → done/error) into a visible "Step N of 2 —
// <label>" wizard, reusing this codebase's own established convention
// (`LegacyPrimeMigrationWizard.tsx`'s "Step N of M" subtitle, an unnumbered
// terminal screen). `docs/work/codex-backup-wizard-steps/design.md`.
describe("CodexBackupArea — step wizard (owner report: 'i dont know what button to press, where am at')", () => {
  it("shows 'Step 1 of 2 — Review & Confirm' once the launcher button is clicked", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));

    const confirm = await screen.findByTestId("codex-backup-permanence-confirm");
    expect(within(confirm).getByTestId("codex-backup-step-label").textContent).toBe(
      "Step 1 of 2 — Review & Confirm",
    );
  });

  it("shows 'Step 2 of 2 — Protect with a PIN (optional)' once Step 1 is confirmed", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    const pinSelect = await screen.findByTestId("codex-backup-pin-select");
    expect(within(pinSelect).getByTestId("codex-backup-step-label").textContent).toBe(
      "Step 2 of 2 — Protect with a PIN (optional)",
    );
  });

  it("Step 2 has a working Back button that returns to Step 1 — the warning and step label render again", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    await screen.findByTestId("codex-backup-pin-select");

    fireEvent.click(screen.getByTestId("codex-backup-pin-back"));

    const confirm = await screen.findByTestId("codex-backup-permanence-confirm");
    expect(confirm.textContent).toContain(CODEX_BACKUP_PERMANENCE_WARNING);
    expect(within(confirm).getByTestId("codex-backup-step-label").textContent).toBe(
      "Step 1 of 2 — Review & Confirm",
    );
    expect(screen.queryByTestId("codex-backup-pin-select")).not.toBeInTheDocument();
  });

  it("going Back then re-confirming re-resolves getExportJson FRESH (the 'always current at confirm time' guarantee survives Back navigation)", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    await waitFor(() => expect(props.getExportJson).toHaveBeenCalledTimes(1));
    await screen.findByTestId("codex-backup-pin-select");

    fireEvent.click(screen.getByTestId("codex-backup-pin-back"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    await waitFor(() => expect(props.getExportJson).toHaveBeenCalledTimes(2));
  });

  it("Back preserves an already-set PIN toggle — re-entering Step 2 still shows 'PIN protected', no re-prompt", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-toggle-masterseed"));
    completeSetPin("246810");
    expect(screen.getByTestId("codex-backup-pin-toggle-masterseed")).toHaveTextContent(
      /pin protected/i,
    );

    fireEvent.click(screen.getByTestId("codex-backup-pin-back"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    const pinSelect = await screen.findByTestId("codex-backup-pin-select");
    expect(within(pinSelect).getByTestId("codex-backup-pin-toggle-masterseed")).toHaveTextContent(
      /pin protected/i,
    );
    expect(within(pinSelect).queryByTestId("pin-keypad")).not.toBeInTheDocument();
  });

  it("Step 2's Cancel button fully aborts to the launcher — the launcher button is visible again, backupCodex never called", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    await screen.findByTestId("codex-backup-pin-select");

    fireEvent.click(screen.getByTestId("codex-backup-pin-cancel"));

    expect(screen.queryByTestId("codex-backup-pin-select")).not.toBeInTheDocument();
    expect(screen.queryByTestId("codex-backup-permanence-confirm")).not.toBeInTheDocument();
    expect(screen.getByTestId("codex-backup-start")).toBeInTheDocument();
    expect(props.backupCodex).not.toHaveBeenCalled();
  });

  it("Step 2's Cancel resets any PIN toggle — starting over shows the toggle OFF again, not 'PIN protected'", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-toggle-masterseed"));
    completeSetPin("246810");

    fireEvent.click(screen.getByTestId("codex-backup-pin-cancel"));

    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    const pinSelect = await screen.findByTestId("codex-backup-pin-select");
    expect(within(pinSelect).getByTestId("codex-backup-pin-toggle-masterseed")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("the terminal screens are unnumbered — success says 'Backup complete', failure says 'Backup failed', neither shows a step label", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    const result = await screen.findByTestId("codex-backup-result");
    expect(result.textContent).toMatch(/backup complete/i);
    expect(screen.queryByTestId("codex-backup-step-label")).not.toBeInTheDocument();
  });

  it("a failed backup's terminal screen says 'Backup failed', with no step label", async () => {
    const backupCodex = vi.fn(async () => {
      throw new Error("gateway rejected the backup");
    });
    const props = makeProps({ backupCodex });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    const error = await screen.findByTestId("codex-backup-error");
    expect(error.textContent).toMatch(/backup failed/i);
    expect(screen.queryByTestId("codex-backup-step-label")).not.toBeInTheDocument();
  });

  // The launcher button stays mounted on the terminal screens, so it doubles
  // as the "start over" affordance after a failure — but it only ever set the
  // phase, never cleared the PIN state. A user whose backup failed at the
  // upload step and who clicks it again would silently re-enter Step 2 with
  // the PREVIOUS run's PIN still attached — a PIN they cannot see and did not
  // re-choose, about to be baked into a PERMANENT upload. `resetToIdle`'s own
  // contract already promises the opposite ("a fresh 'Back up codex to
  // Arweave' click must start completely over, never resume stale toggles
  // from an abandoned run"); these two cases hold the launcher to it.
  it("restarting after a FAILED backup clears the previous run's PIN toggle (no invisible PIN carried into a permanent upload)", async () => {
    const backupCodex = vi.fn(async () => {
      throw new Error("gateway rejected the backup");
    });
    const props = makeProps({ backupCodex });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-toggle-masterseed"));
    completeSetPin("246810");
    fireEvent.click(screen.getByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");

    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    const pinSelect = await screen.findByTestId("codex-backup-pin-select");
    expect(within(pinSelect).getByTestId("codex-backup-pin-toggle-masterseed")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("restarting after a SUCCESSFUL backup also clears the previous run's PIN toggle", async () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-toggle-masterseed"));
    completeSetPin("135791");
    fireEvent.click(screen.getByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-result");

    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));

    const pinSelect = await screen.findByTestId("codex-backup-pin-select");
    expect(within(pinSelect).getByTestId("codex-backup-pin-toggle-masterseed")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

describe("CodexBackupArea — secret hygiene", () => {
  it("never renders a JWK value in the DOM", () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    expect(document.body.innerHTML).not.toContain('"d":');
    expect(document.body.innerHTML).not.toContain('"qi":');
  });
});

// Owner report: the idle screen was a bare button with zero context — no
// indication of real-mainnet-vs-local-testbed target, no size/cost sense,
// no hint that a PIN option exists at all. These are all ADDITIVE to the
// idle screen (no phase-machine change) specifically so the existing
// `getExportJson` "never before confirm" contract above stays intact — no
// live size figure is shown, by design (see this topic's own design
// discussion: a real number would require resolving `getExportJson` before
// confirm, which the test above explicitly forbids).
describe("CodexBackupArea — idle-screen context (owner report: 'ugly button, no detail')", () => {
  it("labels a localhost/127.0.0.1 gatewayEndpoint as the local testbed, not real Arweave", () => {
    const props = makeProps({ gatewayEndpoint: "http://localhost:3018" });
    render(<CodexBackupArea {...props} />);

    const target = screen.getByTestId("codex-backup-target");
    expect(target.textContent).toMatch(/local testbed/i);
    expect(target.textContent).toContain("http://localhost:3018");
    expect(target.textContent).not.toMatch(/real arweave mainnet/i);
  });

  it("labels a real (non-local) gatewayEndpoint as real Arweave mainnet, with a cost warning", () => {
    const props = makeProps({ gatewayEndpoint: "https://arweave.net" });
    render(<CodexBackupArea {...props} />);

    const target = screen.getByTestId("codex-backup-target");
    expect(target.textContent).toMatch(/real arweave mainnet/i);
    expect(target.textContent).toContain("https://arweave.net");
    expect(target.textContent).not.toMatch(/local testbed/i);
  });

  it("renders no target line at all when gatewayEndpoint is omitted (backward compatible with the existing ArweavePanel mount)", () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);
    expect(screen.queryByTestId("codex-backup-target")).toBeNull();
  });

  it("always shows a generic size/contents line, computed with no live call to getExportJson", () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);

    expect(screen.getByTestId("codex-backup-size-hint")).toHaveTextContent(
      /entire encrypted codex/i,
    );
    // The size hint must never be the trigger for an early resolve — this
    // mirrors the file's own "never at mount/render time" contract above.
    expect(props.getExportJson).not.toHaveBeenCalled();
  });

  it("always mentions the PIN option up front, before any click — not hidden one screen deep", () => {
    const props = makeProps();
    render(<CodexBackupArea {...props} />);

    expect(screen.getByTestId("codex-backup-pin-hint")).toHaveTextContent(/pin/i);
  });
});

// ─── PRE-FLIGHT UNLOCK GATE ────────────────────────────────────────────────
//
// Owner-reported, 2026-12-06: the wizard happily ran a whole backup against a
// LOCKED codex and failed at the end with "could not read this codex's
// envelope-wrap secrets right now (a locked codex or a transient reveal
// failure)" — a message that fires deep inside `backupCodex`, AFTER the ~6.7 s
// eligibility re-derivation, and that cannot even tell the two causes apart.
// A backup is impossible without an unlocked codex, so lock state belongs at
// the FRONT of the wizard.

describe("CodexBackupArea — pre-flight unlock gate", () => {
  it("shows an unlock step instead of Review & Confirm when the codex is locked", async () => {
    const props = makeProps({ isLocked: true, unlockCodex: vi.fn(async () => true) });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));

    expect(await screen.findByTestId("codex-backup-unlock")).toBeInTheDocument();
    expect(screen.queryByTestId("codex-backup-permanence-confirm")).not.toBeInTheDocument();
  });

  it("never calls backupCodex while the codex is locked", async () => {
    const props = makeProps({ isLocked: true, unlockCodex: vi.fn(async () => true) });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    await screen.findByTestId("codex-backup-unlock");

    expect(props.backupCodex).not.toHaveBeenCalled();
  });

  it("a wrong password keeps the user on the unlock step and starts no backup", async () => {
    const unlockCodex = vi.fn(async () => false);
    const props = makeProps({ isLocked: true, unlockCodex });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));

    fireEvent.change(await screen.findByTestId("codex-backup-unlock-input"), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByTestId("codex-backup-unlock-submit"));

    await screen.findByRole("alert");
    expect(screen.getByTestId("codex-backup-unlock")).toBeInTheDocument();
    expect(props.backupCodex).not.toHaveBeenCalled();
  });

  it("a correct password advances to Step 1 — Review & Confirm", async () => {
    const unlockCodex = vi.fn(async () => true);
    const props = makeProps({ isLocked: true, unlockCodex });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));

    fireEvent.change(await screen.findByTestId("codex-backup-unlock-input"), {
      target: { value: "right" },
    });
    fireEvent.click(screen.getByTestId("codex-backup-unlock-submit"));

    expect(await screen.findByTestId("codex-backup-permanence-confirm")).toBeInTheDocument();
    expect(unlockCodex).toHaveBeenCalledWith("right");
  });

  it("skips the unlock step entirely when the codex is already unlocked", async () => {
    const props = makeProps({ isLocked: false });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));

    expect(await screen.findByTestId("codex-backup-permanence-confirm")).toBeInTheDocument();
    expect(screen.queryByTestId("codex-backup-unlock")).not.toBeInTheDocument();
  });

  it("never echoes the typed password into the DOM text", async () => {
    const props = makeProps({ isLocked: true, unlockCodex: vi.fn(async () => false) });
    const { container } = render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));

    const input = await screen.findByTestId("codex-backup-unlock-input");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.change(input, { target: { value: "s3cret-value" } });
    fireEvent.click(screen.getByTestId("codex-backup-unlock-submit"));
    await screen.findByRole("alert");

    expect(container.textContent ?? "").not.toContain("s3cret-value");
  });
});

// ─── DETERMINATE PREPARATION PROGRESS ──────────────────────────────────────
//
// Preparation is ~105 PBKDF2-SHA512/600k derivations on a real codex plus a
// ~6.7 s RSA-4096 derivation — minutes under a static "Backing up…".

describe("CodexBackupArea — preparation progress", () => {
  /** Runs a backup whose `backupCodex` drives the progress callback the panel
   *  hands it, so the panel's RENDERING of progress is what is under test. */
  function makePropsReportingProgress(
    script: ReadonlyArray<[number, number, string]>,
  ): ReturnType<typeof makeProps> {
    const backupCodex = vi.fn(
      async (
        _json: string,
        _pins?: unknown,
        onEnvelopeProgress?: (d: number, t: number, s: string) => void,
      ) => {
        for (const [done, total, stage] of script) onEnvelopeProgress?.(done, total, stage);
        return { id: "tx-progress" };
      },
    );
    return makeProps({ backupCodex }) as ReturnType<typeof makeProps>;
  }

  it("renders a determinate bar reflecting done/total for counted steps", async () => {
    const props = makePropsReportingProgress([[3, 12, "Unsealing arweaveSeeds[as-1].secret"]]);
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    const bar = await screen.findByTestId("codex-backup-progress-bar");
    expect(bar).toHaveAttribute("aria-valuenow", "3");
    expect(bar).toHaveAttribute("aria-valuemax", "12");
  });

  it("shows the stage name, so the wait is explained rather than just measured", async () => {
    const props = makePropsReportingProgress([[1, 4, "Unsealing pureKeypairs[pk-1].encryptedPrivateKey"]]);
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    const stage = await screen.findByTestId("codex-backup-progress-stage");
    expect(stage.textContent ?? "").toContain("pureKeypairs[pk-1].encryptedPrivateKey");
  });

  it("renders a `total === 0` step as a named stage with NO percentage", async () => {
    const props = makePropsReportingProgress([[0, 0, "Sealing the backup envelope"]]);
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));

    const stage = await screen.findByTestId("codex-backup-progress-stage");
    expect(stage.textContent ?? "").toContain("Sealing the backup envelope");
    // No determinate bar for a step with no granularity — never done/0.
    expect(screen.queryByTestId("codex-backup-progress-bar")).not.toBeInTheDocument();
  });
});

// ─── STALE-SECRET REPAIR ───────────────────────────────────────────────────
//
// Owner incident, 2026-12-06, root cause fully traced: an unvalidated unlock
// cached a one-character password typo, and the structural migration run
// afterwards CREATED `arweaveSeeds[].wordsSecret` sealed under that typo.
// Exactly one field of 105 sat on the wrong key until the backup's per-field
// walk hit it. Validating the unlock prevents new ones; a codex that already
// has one needs repairing, and the backup failure is exactly where the user
// finds out — so the repair belongs right there, not in a menu they would
// have to be told about.

describe("CodexBackupArea — stale-secret repair from the failure screen", () => {
  function makeFailingProps(overrides: Record<string, unknown> = {}) {
    const backupCodex = vi.fn(async () => {
      throw new Error(
        "Could not decrypt arweaveSeeds[as-1].wordsSecret while preparing the " +
          "backup: AES-GCM auth-tag failure. This field and the key supplied do not match.",
      );
    });
    return makeProps({ backupCodex, ...overrides });
  }

  async function failABackup(props: ReturnType<typeof makeProps>): Promise<void> {
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");
  }

  it("offers a repair affordance when the failure names an undecryptable field", async () => {
    const props = makeFailingProps({ resealStaleSecrets: vi.fn(async () => ({ repaired: [], stillStale: [], alreadyCurrent: 0 })) });
    await failABackup(props);

    expect(screen.getByTestId("codex-backup-repair")).toBeInTheDocument();
  });

  it("does NOT offer repair for an unrelated failure — a gateway error is not a stale secret", async () => {
    const backupCodex = vi.fn(async () => {
      throw new Error("gateway rejected the backup");
    });
    const props = makeProps({
      backupCodex,
      resealStaleSecrets: vi.fn(async () => ({ repaired: [], stillStale: [], alreadyCurrent: 0 })),
    });
    await failABackup(props as ReturnType<typeof makeProps>);

    expect(screen.queryByTestId("codex-backup-repair")).not.toBeInTheDocument();
  });

  it("passes the typed previous password to the repair seam", async () => {
    const resealStaleSecrets = vi.fn(async (_previousPassword: string) => ({
      repaired: [{ slice: "arweaveSeeds", id: "as-1", field: "wordsSecret" }],
      stillStale: [],
      alreadyCurrent: 104,
    }));
    const props = makeFailingProps({ resealStaleSecrets });
    await failABackup(props);

    fireEvent.change(screen.getByTestId("codex-backup-repair-input"), {
      target: { value: "the-previous-password" },
    });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));

    // A SECOND argument now rides along — the repair-progress callback
    // (owner report: the repair walks ~105 derivations and must not be a
    // blind wait). Asserted positionally so this case keeps testing the
    // PASSWORD rather than the arity.
    await waitFor(() => expect(resealStaleSecrets).toHaveBeenCalledTimes(1));
    expect(resealStaleSecrets.mock.calls[0]![0]).toBe("the-previous-password");
  });

  it("reports how many fields were repaired, naming them", async () => {
    const resealStaleSecrets = vi.fn(async () => ({
      repaired: [{ slice: "arweaveSeeds", id: "as-1", field: "wordsSecret" }],
      stillStale: [],
      alreadyCurrent: 104,
    }));
    const props = makeFailingProps({ resealStaleSecrets });
    await failABackup(props);

    fireEvent.change(screen.getByTestId("codex-backup-repair-input"), {
      target: { value: "pw" },
    });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));

    const result = await screen.findByTestId("codex-backup-repair-result");
    expect(result.textContent ?? "").toMatch(/arweaveSeeds\[as-1\]\.wordsSecret/);
  });

  it("says so plainly when the supplied password repaired nothing", async () => {
    const resealStaleSecrets = vi.fn(async () => ({
      repaired: [],
      stillStale: [{ slice: "arweaveSeeds", id: "as-1", field: "wordsSecret" }],
      alreadyCurrent: 104,
    }));
    const props = makeFailingProps({ resealStaleSecrets });
    await failABackup(props);

    fireEvent.change(screen.getByTestId("codex-backup-repair-input"), {
      target: { value: "not-it" },
    });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));

    const result = await screen.findByTestId("codex-backup-repair-result");
    expect(result.textContent ?? "").toMatch(/did not open/i);
  });

  it("never echoes the typed previous password into the DOM", async () => {
    const props = makeFailingProps({
      resealStaleSecrets: vi.fn(async () => ({ repaired: [], stillStale: [], alreadyCurrent: 0 })),
    });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");

    const input = screen.getByTestId("codex-backup-repair-input");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.change(input, { target: { value: "s3cret-old-pw" } });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));
    await screen.findByTestId("codex-backup-repair-result");

    expect(document.body.textContent ?? "").not.toContain("s3cret-old-pw");
  });

  it("is absent entirely when no repair seam is wired", async () => {
    const props = makeFailingProps();
    await failABackup(props);
    expect(screen.queryByTestId("codex-backup-repair")).not.toBeInTheDocument();
  });
});

describe("CodexBackupArea — repair secret hygiene on the failure path", () => {
  it("clears the typed previous password even when the repair THROWS", async () => {
    // Review finding (secret-hygiene lens): the clear used to live only on
    // the success path, so a throw — realistic, since the repair reaches
    // `getPassword()` and `saveAll` — left a FORMER codex password live in
    // component state and as the input's value until the next reset.
    const resealStaleSecrets = vi.fn(async () => {
      throw new Error("Codex is locked; operation \"getPassword\" requires authentication.");
    });
    const backupCodex = vi.fn(async () => {
      throw new Error(
        "Could not decrypt arweaveSeeds[as-1].wordsSecret while preparing the " +
          "backup: AES-GCM auth-tag failure. This field and the key supplied do not match.",
      );
    });
    const props = makeProps({ backupCodex, resealStaleSecrets });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");

    const input = screen.getByTestId("codex-backup-repair-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "a-former-codex-password" } });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));
    await screen.findByTestId("codex-backup-repair-result");

    expect(input.value).toBe("");
    expect(document.body.textContent ?? "").not.toContain("a-former-codex-password");
  });
});

// ─── PRE-FLIGHT STALE-SECRET CHECK ─────────────────────────────────────────
//
// The discovery gap, closed. The owner's stale field was created in late
// October and nothing surfaced it until a backup touched it six weeks later
// — mid-flight, on the operation that is irreversible in production. A
// read-only check offered BEFORE the backup turns that into something you
// find out on purpose, cheaply, at a moment when nothing has been posted.

describe("CodexBackupArea — pre-flight stale-secret check", () => {
  it("offers the check on the idle screen when the seam is wired", () => {
    const props = makeProps({ scanStaleSecrets: vi.fn(async () => ({ stale: [], checked: 105 })) });
    render(<CodexBackupArea {...props} />);
    expect(screen.getByTestId("codex-backup-scan")).toBeInTheDocument();
  });

  it("is absent when no scan seam is wired", () => {
    render(<CodexBackupArea {...makeProps()} />);
    expect(screen.queryByTestId("codex-backup-scan")).not.toBeInTheDocument();
  });

  it("reports a clean codex, naming how many fields it checked", async () => {
    const props = makeProps({ scanStaleSecrets: vi.fn(async () => ({ stale: [], checked: 105 })) });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-scan"));

    const result = await screen.findByTestId("codex-backup-scan-result");
    // "nothing found" must be distinguishable from "nothing was looked at".
    expect(result.textContent ?? "").toMatch(/105/);
    expect(result.textContent ?? "").toMatch(/no secrets/i);
  });

  it("names each stale field it finds, without claiming a cause", async () => {
    const scanStaleSecrets = vi.fn(async () => ({
      stale: [{ slice: "arweaveSeeds", id: "as-1", field: "wordsSecret" }],
      checked: 105,
    }));
    const props = makeProps({ scanStaleSecrets });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-scan"));

    const result = await screen.findByTestId("codex-backup-scan-result");
    expect(result.textContent ?? "").toMatch(/arweaveSeeds\[as-1\]\.wordsSecret/);
  });

  it("never blocks the backup — the launcher stays usable after a scan finds something", async () => {
    // The scan informs; it does not gate. A codex with a stale field in a
    // slice the backup never touches is still perfectly backup-able.
    const props = makeProps({
      scanStaleSecrets: vi.fn(async () => ({
        stale: [{ slice: "arweaveSeeds", id: "as-1", field: "wordsSecret" }],
        checked: 105,
      })),
    });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-scan"));
    await screen.findByTestId("codex-backup-scan-result");

    expect(screen.getByTestId("codex-backup-start")).not.toBeDisabled();
  });
});

// ─── REPAIR: progress + reveal ─────────────────────────────────────────────
//
// Owner report: "we need a progress on repairing, and a view input typed keys
// with an eye button, so that we dont type blind." Both are real gaps — the
// repair walks ~105 PBKDF2-SHA512/600k derivations (tens of seconds of
// apparent hang), and a mistyped PREVIOUS password is exactly the failure
// mode that created this situation in the first place.

describe("CodexBackupArea — repair progress and password reveal", () => {
  function failingProps(overrides: Record<string, unknown> = {}) {
    const backupCodex = vi.fn(async () => {
      throw new Error(
        "Could not decrypt arweaveSeeds[as-1].wordsSecret while preparing the " +
          "backup: AES-GCM auth-tag failure. This field and the key supplied do not match.",
      );
    });
    return makeProps({ backupCodex, ...overrides });
  }

  async function reachRepair(props: ReturnType<typeof makeProps>): Promise<void> {
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");
  }

  it("renders a determinate bar driven by the repair's own progress", async () => {
    const resealStaleSecrets = vi.fn(
      async (
        _pw: string,
        onProgress?: (d: number, t: number, s: string) => void,
      ) => {
        onProgress?.(7, 105, "arweaveSeeds[as-1].wordsSecret");
        return { repaired: [], stillStale: [], alreadyCurrent: 105 };
      },
    );
    await reachRepair(failingProps({ resealStaleSecrets }));

    fireEvent.change(screen.getByTestId("codex-backup-repair-input"), {
      target: { value: "pw" },
    });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));

    const bar = await screen.findByTestId("codex-backup-repair-progress");
    expect(bar).toHaveAttribute("aria-valuenow", "7");
    expect(bar).toHaveAttribute("aria-valuemax", "105");
  });

  it("shows the field being checked, so the wait is explained", async () => {
    const resealStaleSecrets = vi.fn(
      async (_pw: string, onProgress?: (d: number, t: number, s: string) => void) => {
        onProgress?.(3, 105, "ouronetWallets[oa-9].backup");
        return { repaired: [], stillStale: [], alreadyCurrent: 105 };
      },
    );
    await reachRepair(failingProps({ resealStaleSecrets }));
    fireEvent.change(screen.getByTestId("codex-backup-repair-input"), { target: { value: "pw" } });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));

    const stage = await screen.findByTestId("codex-backup-repair-stage");
    expect(stage.textContent ?? "").toContain("ouronetWallets[oa-9].backup");
  });

  it("has an eye toggle that reveals the typed previous password", async () => {
    await reachRepair(failingProps({
      resealStaleSecrets: vi.fn(async () => ({ repaired: [], stillStale: [], alreadyCurrent: 0 })),
    }));
    const input = screen.getByTestId("codex-backup-repair-input") as HTMLInputElement;
    expect(input).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByTestId("codex-backup-repair-reveal"));
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByTestId("codex-backup-repair-reveal"));
    expect(input).toHaveAttribute("type", "password");
  });

  it("the unlock step has the same eye toggle — the same blind-typing problem", async () => {
    const props = makeProps({ isLocked: true, unlockCodex: vi.fn(async () => true) });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    const input = (await screen.findByTestId("codex-backup-unlock-input")) as HTMLInputElement;

    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByTestId("codex-backup-unlock-reveal"));
    expect(input).toHaveAttribute("type", "text");
  });

  it("re-masks the password once the repair runs, so a revealed secret does not linger", async () => {
    await reachRepair(failingProps({
      resealStaleSecrets: vi.fn(async () => ({ repaired: [], stillStale: [], alreadyCurrent: 0 })),
    }));
    const input = screen.getByTestId("codex-backup-repair-input") as HTMLInputElement;
    fireEvent.click(screen.getByTestId("codex-backup-repair-reveal"));
    expect(input).toHaveAttribute("type", "text");

    fireEvent.change(input, { target: { value: "pw" } });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));
    await screen.findByTestId("codex-backup-repair-result");

    expect(input).toHaveAttribute("type", "password");
  });
});

describe("CodexBackupArea — repair copy says what actually happens", () => {
  it("the button offers to UNSEAL with the typed password, never to re-seal with it", async () => {
    // Owner report: the button read "Re-seal with this password", which
    // implies the password you type becomes the NEW seal. It does the
    // opposite — the old password UNSEALS the stale fields, and they are
    // re-sealed under the codex's CURRENT password. On a screen about
    // irreplaceable key material, that inversion is not a wording nitpick.
    const backupCodex = vi.fn(async () => {
      throw new Error(
        "Could not decrypt arweaveSeeds[as-1].wordsSecret while preparing the " +
          "backup: AES-GCM auth-tag failure. This field and the key supplied do not match.",
      );
    });
    const props = makeProps({
      backupCodex,
      resealStaleSecrets: vi.fn(async () => ({ repaired: [], stillStale: [], alreadyCurrent: 0 })),
    });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");

    const button = screen.getByTestId("codex-backup-repair-submit");
    expect(button.textContent ?? "").toMatch(/unseal/i);
    expect(button.textContent ?? "").not.toMatch(/re-?seal with this password/i);

    // And the explanation must name BOTH halves, so the user knows which
    // password ends up protecting the field afterwards.
    const panel = screen.getByTestId("codex-backup-repair");
    expect(panel.textContent ?? "").toMatch(/unseal/i);
    expect(panel.textContent ?? "").toMatch(/current password/i);
  });
});

describe("CodexBackupArea — a successful repair clears the stale failure", () => {
  it("drops the '✗ Backup failed' panel once the repair succeeds", async () => {
    // Owner report: after a successful re-seal the screen still showed the
    // PREVIOUS attempt's red "Backup failed" above the success line, so it
    // read as though nothing had worked — the owner asked whether they had
    // to close and relaunch. The stale error is from a run that is no longer
    // the current state.
    const backupCodex = vi.fn(async () => {
      throw new Error(
        "Could not decrypt arweaveSeeds[as-1].wordsSecret while preparing the " +
          "backup: AES-GCM auth-tag failure. This field and the key supplied do not match.",
      );
    });
    const resealStaleSecrets = vi.fn(async () => ({
      repaired: [{ slice: "arweaveSeeds", id: "as-1", field: "wordsSecret" }],
      stillStale: [],
      alreadyCurrent: 104,
    }));
    const props = makeProps({ backupCodex, resealStaleSecrets });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");

    fireEvent.change(screen.getByTestId("codex-backup-repair-input"), { target: { value: "pw" } });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));

    const result = await screen.findByTestId("codex-backup-repair-result");
    expect(result.textContent ?? "").toMatch(/re-sealed 1 field/i);
    // The contradiction is gone...
    expect(screen.queryByTestId("codex-backup-error")).not.toBeInTheDocument();
    // ...and the next action is right there, enabled.
    expect(screen.getByTestId("codex-backup-start")).not.toBeDisabled();
  });

  it("KEEPS the failure panel when the repair fixed nothing — that run really did fail", async () => {
    const backupCodex = vi.fn(async () => {
      throw new Error(
        "Could not decrypt arweaveSeeds[as-1].wordsSecret while preparing the " +
          "backup: AES-GCM auth-tag failure. This field and the key supplied do not match.",
      );
    });
    const resealStaleSecrets = vi.fn(async () => ({
      repaired: [],
      stillStale: [{ slice: "arweaveSeeds", id: "as-1", field: "wordsSecret" }],
      alreadyCurrent: 104,
    }));
    const props = makeProps({ backupCodex, resealStaleSecrets });
    render(<CodexBackupArea {...props} />);
    fireEvent.click(screen.getByTestId("codex-backup-start"));
    fireEvent.click(await screen.findByTestId("codex-backup-permanence-accept"));
    fireEvent.click(await screen.findByTestId("codex-backup-pin-continue"));
    await screen.findByTestId("codex-backup-error");

    fireEvent.change(screen.getByTestId("codex-backup-repair-input"), { target: { value: "nope" } });
    fireEvent.click(screen.getByTestId("codex-backup-repair-submit"));

    await screen.findByTestId("codex-backup-repair-result");
    expect(screen.getByTestId("codex-backup-error")).toBeInTheDocument();
  });
});
