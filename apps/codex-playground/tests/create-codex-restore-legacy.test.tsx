/**
 * "Restore Legacy" — the toggle on the playground's create form.
 *
 * NOTE: `CreateCodexScreen` is the playground's DEV-TOOL form, deliberately
 * not the product wizard (that lives in OuronetUI). It exists here so the
 * whole engine path is exercisable in this repo before OuronetUI adds its
 * own step — see `docs/work/restore-legacy-koala-seed/HANDOFF.md`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { CreateCodexScreen } from "../src/CreateCodexScreen";

const KOALA_WORDS =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const DALOS_WORDS = "orbit lantern meadow cobalt granite ember";

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function setup() {
  const onCreate = vi.fn();
  render(<CreateCodexScreen onCreate={onCreate} busy={false} />);
  return { onCreate };
}

function typeWords(value: string): void {
  // Addressed by id, not by label text: the Restore Legacy copy itself
  // contains the phrase "legacy (koala) seed words", so a /seed words/i
  // label query becomes ambiguous the moment the toggle renders.
  fireEvent.change(document.getElementById("new-codex-words")!, { target: { value } });
}

describe("CreateCodexScreen — Restore Legacy", () => {
  it("offers the toggle once the typed words are recognised as koala", async () => {
    setup();
    typeWords(KOALA_WORDS);
    expect(await screen.findByTestId("restore-legacy-toggle")).toBeInTheDocument();
  });

  it("does NOT offer it for DALOS words — the default for a new codex", async () => {
    setup();
    typeWords(DALOS_WORDS);
    await waitFor(() =>
      expect(screen.queryByTestId("restore-legacy-toggle")).not.toBeInTheDocument(),
    );
  });

  it("passes restoreLegacyKoalaSeed: true only when the user actually ticks it", async () => {
    const { onCreate } = setup();
    typeWords(KOALA_WORDS);
    await screen.findByTestId("restore-legacy-toggle");
    fireEvent.change(document.getElementById("new-codex-password")!, { target: { value: "pw" } });

    fireEvent.click(screen.getByTestId("restore-legacy-toggle"));
    fireEvent.click(screen.getByRole("button", { name: /create/i }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0]![0]).toMatchObject({ restoreLegacyKoalaSeed: true });
  });

  it("defaults to NOT restoring — an unticked box must never install a legacy seed", async () => {
    const { onCreate } = setup();
    typeWords(KOALA_WORDS);
    await screen.findByTestId("restore-legacy-toggle");
    fireEvent.change(document.getElementById("new-codex-password")!, { target: { value: "pw" } });

    fireEvent.click(screen.getByRole("button", { name: /create/i }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0]![0].restoreLegacyKoalaSeed).toBeFalsy();
  });

  it("drops a tick that is no longer applicable when the words stop being koala", async () => {
    // Tick, then edit the words. A stale `true` would ask the engine to
    // install a legacy seed for words the user never saw the option for.
    const { onCreate } = setup();
    typeWords(KOALA_WORDS);
    await screen.findByTestId("restore-legacy-toggle");
    fireEvent.click(screen.getByTestId("restore-legacy-toggle"));

    typeWords(DALOS_WORDS);
    await waitFor(() =>
      expect(screen.queryByTestId("restore-legacy-toggle")).not.toBeInTheDocument(),
    );
    fireEvent.change(document.getElementById("new-codex-password")!, { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: /create/i }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0]![0].restoreLegacyKoalaSeed).toBeFalsy();
  });

  it("never echoes the seed words into the Restore Legacy label", async () => {
    // Scoped to the LABEL, deliberately: a controlled <textarea>'s value
    // legitimately appears in `container.textContent`, so asserting over the
    // whole container would be testing jsdom, not hygiene. What matters is
    // that the new copy never quotes the user's words back at them.
    setup();
    typeWords(KOALA_WORDS);
    const label = await screen.findByTestId("restore-legacy-toggle");
    expect(label.closest("label")?.textContent ?? "").not.toContain("abandon");
  });
});
