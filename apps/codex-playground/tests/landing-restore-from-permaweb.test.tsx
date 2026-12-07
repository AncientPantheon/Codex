/**
 * The RECOVERY entry point — restoring a codex from the permaweb with
 * nothing but seed words.
 *
 * OWNER-REPORTED, 2026-12-07: "i have no option here to restore from
 * permaweb, only a json load button".
 *
 * It was worse than a missing button — it was a catch-22:
 *   - `RestoreCodexWizard` was mounted ONLY on `CodexIdPage`, which lives
 *     inside a LOADED codex;
 *   - `importRestoredCodex` REFUSES when a codex is loaded ("restore only
 *     works into an empty codex").
 * So the wizard was reachable only from the one state where restore is
 * guaranteed to fail, and the landing screen — exactly where someone stands
 * after losing their device — offered only the `.json` they would have lost,
 * or starting over.
 *
 * The permaweb backup exists for precisely this moment. Until now that
 * moment had no path.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { LoadCodexScreen } from "../src/App";

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LoadCodexScreen — restore from the permaweb", () => {
  it("offers a permaweb restore alongside the .json load", () => {
    render(
      <LoadCodexScreen
        onUploadBackup={vi.fn()}
        onStartNewCodex={vi.fn()}
        onRestoreFromPermaweb={vi.fn()}
      />,
    );
    expect(screen.getByTestId("landing-restore-permaweb")).toBeInTheDocument();
  });

  it("says what it needs — seed words, not a file", () => {
    render(
      <LoadCodexScreen
        onUploadBackup={vi.fn()}
        onStartNewCodex={vi.fn()}
        onRestoreFromPermaweb={vi.fn()}
      />,
    );
    const el = screen.getByTestId("landing-restore-permaweb");
    expect((el.textContent ?? "").toLowerCase()).toMatch(/seed words|master seed/);
  });

  it("invokes the handler", () => {
    const onRestoreFromPermaweb = vi.fn();
    render(
      <LoadCodexScreen
        onUploadBackup={vi.fn()}
        onStartNewCodex={vi.fn()}
        onRestoreFromPermaweb={onRestoreFromPermaweb}
      />,
    );
    fireEvent.click(screen.getByTestId("landing-restore-permaweb"));
    expect(onRestoreFromPermaweb).toHaveBeenCalledTimes(1);
  });

  it("is hidden when the host does not wire it — never a dead button", () => {
    render(<LoadCodexScreen onUploadBackup={vi.fn()} onStartNewCodex={vi.fn()} />);
    expect(screen.queryByTestId("landing-restore-permaweb")).not.toBeInTheDocument();
  });

  it("keeps the existing options intact", () => {
    render(
      <LoadCodexScreen
        onUploadBackup={vi.fn()}
        onStartNewCodex={vi.fn()}
        onRestoreFromPermaweb={vi.fn()}
      />,
    );
    expect(screen.getByText(/load your codex/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create a new codex/i })).toBeInTheDocument();
  });
});
