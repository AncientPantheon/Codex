/**
 * ChangePasswordCard — password-visibility toggle + live progress reporting.
 *
 * Both fixes came from a real downstream consumer report (OuronetUI,
 * 2026-10-15), against this EXACT component (confirmed: the literal button
 * text "Submitting…" in their screenshot is this card's own code, compiled
 * into their installed @ancientpantheon/codex dist — not a lookalike they
 * built themselves):
 *
 *   1. "i need to have view button for the password fields in order to see
 *      what i type" — each of the three password inputs gets its own
 *      independent show/hide toggle (not a single shared one), since a user
 *      may want to verify New/Confirm match without re-revealing Current.
 *   2. "It seems to have worked, but i need to see the progress view, of
 *      how it reencrypts everything anew, to see its not dead" — the card's
 *      own try/catch/finally around `onChangePassword` is already correct
 *      (confirmed by reading it: `busy` always clears once the consumer's
 *      promise settles, success or failure). A permanently-stuck
 *      "Submitting…" means the CONSUMER's own handler promise never
 *      settles — not a bug in this card. What this card *can* do is turn an
 *      indistinguishable freeze into a visible one: `onChangePassword` may
 *      now optionally receive a second argument, an `onProgress` reporter,
 *      mirroring the exact shape OuronetUI's own `upgradeCodexEncryption`
 *      already uses internally (`(password, onProgress) => Promise<...>`).
 *      The card shows whatever the consumer last reported while busy.
 *
 * Backward compatible: a consumer whose `onChangePassword` ignores the
 * second argument (or isn't even typed to expect it) behaves exactly as
 * before — no progress line ever renders, same as today.
 */

import * as React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

import { CodexProvider } from "../src/provider/index.js";
import { ChangePasswordCard } from "../src/ui/settings/ChangePasswordCard.js";

import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";

afterEach(cleanup);

/** `ChangePasswordCard` internally calls `useCodexAuth()` (for its own
 *  "Lock codex now" link, unrelated to these tests) — a real, freshly
 *  mounted `<CodexProvider>` per render is the minimal fixture that
 *  satisfies it, mirroring `hooks-use-request-logout.test.tsx`'s own
 *  pattern for the same requirement. */
function renderCard(
  onChangePassword: NonNullable<
    React.ComponentProps<typeof ChangePasswordCard>["onChangePassword"]
  >,
) {
  return render(
    <CodexProvider createStore={createCodexStore} adapter={new MemoryCodexAdapter()}>
      <ChangePasswordCard onChangePassword={onChangePassword} />
    </CodexProvider>,
  );
}

function openForm() {
  fireEvent.click(screen.getByRole("button", { name: "Change Password" }));
}

function fillValid() {
  fireEvent.change(screen.getByLabelText("Current password"), {
    target: { value: "oldpassword1" },
  });
  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: "newpassword1" },
  });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: "newpassword1" },
  });
}

describe("ChangePasswordCard — password visibility toggle", () => {
  it("each password field defaults to type=password (hidden)", () => {
    renderCard(async () => {});
    openForm();
    expect(screen.getByLabelText("Current password")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("New password")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute("type", "password");
  });

  it("toggling Current password's own visibility button reveals ONLY that field (type=text), the other two stay hidden", () => {
    renderCard(async () => {});
    openForm();
    fireEvent.click(screen.getByRole("button", { name: "Show current password" }));
    expect(screen.getByLabelText("Current password")).toHaveAttribute("type", "text");
    expect(screen.getByLabelText("New password")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute("type", "password");
  });

  it("clicking the same toggle again re-hides the field (type=password) and the button label flips back", () => {
    renderCard(async () => {});
    openForm();
    fireEvent.click(screen.getByRole("button", { name: "Show current password" }));
    expect(screen.getByLabelText("Current password")).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Hide current password" }));
    expect(screen.getByLabelText("Current password")).toHaveAttribute("type", "password");
  });

  it("New and Confirm each have their own independent toggle, operating only on their own field", () => {
    renderCard(async () => {});
    openForm();
    fireEvent.click(screen.getByRole("button", { name: "Show new password" }));
    expect(screen.getByLabelText("New password")).toHaveAttribute("type", "text");
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show confirm new password" }));
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute("type", "text");
  });
});

describe("ChangePasswordCard — live progress reporting", () => {
  it("while busy, with no progress reported yet, shows no progress line (just the existing 'Submitting…' button state)", async () => {
    let releaseHandler: (() => void) | null = null;
    const pending = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    renderCard(async () => {
      await pending;
    });
    openForm();
    fillValid();
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("button", { name: "Submitting…" })).toBeTruthy();
    expect(screen.queryByTestId("change-password-progress")).toBeNull();
    await act(async () => {
      releaseHandler?.();
      await pending;
    });
  });

  it("calling the onProgress reporter updates a visible progress line while busy", async () => {
    let reportStep: ((step: string) => void) | null = null;
    let releaseHandler: (() => void) | null = null;
    const pending = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    renderCard(async (_payload, onProgress) => {
      reportStep = onProgress ?? null;
      await pending;
    });
    openForm();
    fillValid();
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByRole("button", { name: "Submitting…" });

    act(() => {
      reportStep?.("Re-encrypting seed 1/3: Prime Seed…");
    });
    expect(await screen.findByTestId("change-password-progress")).toHaveTextContent(
      "Re-encrypting seed 1/3: Prime Seed…",
    );

    act(() => {
      reportStep?.("Re-encrypting seed 2/3: Secondary Seed…");
    });
    expect(screen.getByTestId("change-password-progress")).toHaveTextContent(
      "Re-encrypting seed 2/3: Secondary Seed…",
    );

    await act(async () => {
      releaseHandler?.();
      await pending;
    });
  });

  it("the progress line is cleared once the form closes after a successful submit", async () => {
    let reportStep: ((step: string) => void) | null = null;
    renderCard(async (_payload, onProgress) => {
      reportStep = onProgress ?? null;
      reportStep?.("Re-encrypting seed 1/1: Prime Seed…");
    });
    openForm();
    fillValid();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    });
    // Submit succeeded -> form collapses back to the closed "Change Password" button.
    expect(screen.getByRole("button", { name: "Change Password" })).toBeTruthy();
    expect(screen.queryByTestId("change-password-progress")).toBeNull();
  });

  it("a consumer whose onChangePassword never calls onProgress behaves exactly as before (no progress line ever appears)", async () => {
    renderCard(async () => {
      // Ignores the second argument entirely — the pre-existing contract.
    });
    openForm();
    fillValid();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    });
    expect(screen.queryByTestId("change-password-progress")).toBeNull();
  });
});

/**
 * The 2026-12-14 report: "submitting, nothing happens". A change-password is
 * ~2 PBKDF2-SHA512/600k derivations PER SECRET FIELD — on a real codex (~105
 * fields) a minutes-long motionless wait. A text line alone cannot answer the
 * only question the owner has ("how much is left?"), so the engine's
 * `(done, total, stage)` shape gets an actual BAR. `total` is fixed before
 * the walk starts, so the bar must never re-scale mid-flight.
 */
describe("ChangePasswordCard — determinate progress bar", () => {
  /** Drives a submit whose handler parks until released, handing the test the
   *  card's own reporter so it can report progress exactly as the engine
   *  would. */
  async function submitWithReporter() {
    let report: ((...args: never[]) => void) | null = null;
    let release: (() => void) | null = null;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderCard(async (_payload, onProgress) => {
      report = onProgress as never;
      await pending;
    });
    openForm();
    fillValid();
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByRole("button", { name: "Submitting…" });
    return {
      /** The engine's canonical 3-argument call. */
      tick: (done: number, total: number, stage: string) =>
        act(() => {
          (report as unknown as (d: number, t: number, s: string) => void)?.(done, total, stage);
        }),
      /** The ORIGINAL 2026-10-15 single-string call. */
      say: (step: string) =>
        act(() => {
          (report as unknown as (s: string) => void)?.(step);
        }),
      finish: async () => {
        await act(async () => {
          release?.();
          await pending;
        });
      },
    };
  }

  it("renders a determinate bar that advances and reaches 100%, with a FIXED total", async () => {
    const run = await submitWithReporter();

    // The engine's opening call: 0 of a total it already knows.
    run.tick(0, 4, "Re-encrypting the codex");
    const bar = await screen.findByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuemax", "4");
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(screen.getByTestId("change-password-progress-fill")).toHaveStyle({ width: "0%" });

    run.tick(1, 4, "arweaveSeeds[as1].secret");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByTestId("change-password-progress-fill")).toHaveStyle({ width: "25%" });

    // A discovery mid-walk must NOT grow the denominator — the engine fixes
    // `total` before the walk, and a bar that re-scales reads as a stall.
    run.tick(4, 4, "codexIdentity.encryptedSeedWords");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "4");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "4");
    expect(screen.getByTestId("change-password-progress-fill")).toHaveStyle({ width: "100%" });

    await run.finish();
  });

  it("shows the stage (a field path, never a secret) alongside the bar", async () => {
    const run = await submitWithReporter();
    run.tick(2, 9, "arweaveSeeds[as1].wordsSecret");
    expect(await screen.findByTestId("change-password-progress")).toHaveTextContent(
      "arweaveSeeds[as1].wordsSecret",
    );
    expect(screen.getByTestId("change-password-progress-count")).toHaveTextContent("2 / 9");
    await run.finish();
  });

  it("a single-string reporter (the original shape) still renders the text line and NO bar", async () => {
    // There is no total to divide by, so an indeterminate consumer must get
    // the line it always got rather than a fake 0%-forever bar.
    const run = await submitWithReporter();
    run.say("Re-encrypting seed 1/3: Prime Seed…");
    expect(await screen.findByTestId("change-password-progress")).toHaveTextContent(
      "Re-encrypting seed 1/3: Prime Seed…",
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
    await run.finish();
  });
});

/**
 * The recovery slot. A partial change (one secret left sealed under another
 * password) used to end at "contact support" — a dead end. The card cannot
 * interpret a codex-specific skip report (this package holds no value-level
 * Ouronet import by contract), so it renders a CONSUMER-supplied panel,
 * handing back the error it actually caught.
 */
describe("ChangePasswordCard — recovery slot", () => {
  const SLOT = "recovery-slot";
  const renderWithSlot = (
    onChangePassword: NonNullable<
      React.ComponentProps<typeof ChangePasswordCard>["onChangePassword"]
    >,
  ) =>
    render(
      <CodexProvider createStore={createCodexStore} adapter={new MemoryCodexAdapter()}>
        <ChangePasswordCard
          onChangePassword={onChangePassword}
          renderRecovery={(error) => (
            <div data-testid={SLOT}>
              {error instanceof Error ? `slot saw: ${error.message}` : "slot saw: not an Error"}
            </div>
          )}
        />
      </CodexProvider>,
    );

  it("renders nothing from the slot until a submit actually fails", async () => {
    renderWithSlot(async () => {});
    openForm();
    expect(screen.queryByTestId(SLOT)).toBeNull();
    fillValid();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    });
    // Succeeded -> the form closed and no recovery panel was ever offered.
    expect(screen.queryByTestId(SLOT)).toBeNull();
  });

  it("hands the slot the THROWN ERROR OBJECT, not just its message — the panel needs the skip payload", async () => {
    class SkipError extends Error {
      readonly skipped = [{ slice: "arweaveSeeds", field: "wordsSecret" }];
    }
    renderWithSlot(async () => {
      throw new SkipError("1 secret could not be moved to the new password");
    });
    openForm();
    fillValid();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    });
    expect(screen.getByTestId(SLOT)).toHaveTextContent(
      "slot saw: 1 secret could not be moved to the new password",
    );
    // The form stays open behind the panel — the repair affordances live in it.
    expect(screen.getByLabelText("Current password")).toBeTruthy();
  });

  it("drops the panel when the form is cancelled, so a stale report never outlives the attempt", async () => {
    renderWithSlot(async () => {
      throw new Error("1 secret could not be moved to the new password");
    });
    openForm();
    fillValid();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    });
    expect(screen.getByTestId(SLOT)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    openForm();
    expect(screen.queryByTestId(SLOT)).toBeNull();
  });
});

describe("ChangePasswordCard — the reveal toggle is an eye icon", () => {
  it("renders an icon (not the words Show/Hide) while keeping the aria-label seam", () => {
    // The owner replaced the words with an eye glyph; every spec here (and
    // CodexSettingsSection's own) selects the toggle by its accessible name,
    // so the name must survive the visual change.
    renderCard(async () => {});
    openForm();
    const toggle = screen.getByRole("button", { name: "Show current password" });
    expect(toggle.textContent).toBe("");
    expect(toggle.querySelector("svg")).toBeTruthy();
  });
});

/**
 * A CHANGE CAN SUCCEED AND STILL HAVE SOMETHING TO SAY.
 *
 * Nothing skipped means no error to throw — so a field that was sealed under
 * a DIFFERENT password and which the new password happened to open would have
 * resolved as plain "success" and closed the form, telling the user nothing.
 * That is the 2026-12-06 failure inverted: there, a stray field sat unnoticed
 * for six weeks precisely because nothing ever mentioned it.
 *
 * The owner asked for this case to be reported by name ("a field was
 * encrypted with another password, but it fitted the new password").
 */
describe("a successful change that repaired a stray field", () => {
  it("reports the repaired field by name and keeps the form open, instead of closing silently", async () => {
    renderCard(async () => ({
      repaired: [{ where: "arweaveSeeds[as1].wordsSecret" }],
    }));
    openForm();
    fillValid();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    });

    const notice = screen.getByTestId("change-password-repaired");
    expect(notice.textContent).toContain("arweaveSeeds[as1].wordsSecret");
    expect(notice.textContent).toMatch(/sealed under a different password/i);
    expect(notice.textContent).toMatch(/nothing is outstanding/i);
    // It is NOT framed as damage.
    expect(notice.textContent).not.toMatch(/could not|contact support/i);
    // The form stays open so the user can read it rather than having it flash past.
    expect(screen.getByLabelText("Current password")).toBeTruthy();
  });

  it("closes as before when there is nothing to report", async () => {
    renderCard(async () => undefined);
    openForm();
    fillValid();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    });

    expect(screen.queryByTestId("change-password-repaired")).toBeNull();
    expect(screen.queryByLabelText("Current password")).toBeNull();
  });
});
