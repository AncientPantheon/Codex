/**
 * RED matrix for `RestoreCodexWizard` — the restore wizard's first five
 * steps (seed words -> derive address -> query -> list -> fetch blob),
 * `permaweb-restore-findability` T4, EXTENDED by
 * `permaweb-restore-unlock-and-inject` T3 with the unlock/password/import
 * steps that follow "ready".
 *
 * `deriveArweaveSeedAtPositionZero`/`findCodexBackupUploads`/
 * `fetchArweaveBlob` are mocked at the module boundary — the SAME
 * `vi.mock(..., async (importOriginal) => ...)` idiom
 * `find-codex-backup-uploads.test.ts` already uses to fake one named export
 * while passing every other real export through. `resolveSeedBitString`
 * itself is NOT mocked — it is a pure, already-tested gate
 * (`e5-seed-resolve.test.ts`), so this file drives it with real word lists
 * (one valid BIP39 phrase, one glyph outside the DALOS charset) rather than
 * re-describing its own validation behavior.
 *
 * `determineBackupSourceRouting`/`restoreCodexFromBackupEnvelope`
 * (`../src/library/flow.js`) are mocked the SAME way for this extension's own
 * new cases — the real `determineBackupSourceRouting` is what the two
 * PRE-EXISTING "reaches ready" tests below now exercise unmocked (their
 * fixture tags carry no Master Seed wrap tags at all, so real routing
 * resolves "absent" and the wizard reaches "unsupported" — see the note on
 * each of those two tests for exactly why their final assertion changed from
 * `permaweb-restore-findability`'s own "ready" placeholder). `PinKeypad` is
 * NEVER mocked — its real "enter" mode is driven through actual digit-button
 * clicks, the same convention `pin-keypad.test.tsx` itself uses.
 *
 * Pins the contract the design/task text calls out explicitly:
 *   - valid words reach "list" with the newest match pre-selected, and
 *     `fetchArweaveBlob` is NEVER called before the user clicks confirm —
 *     the "never a silent auto-pick" rule;
 *   - invalid words show the REAL thrown message under
 *     `restore-wizard-words-error` and never advance past the words step;
 *   - a zero-match query shows `restore-wizard-not-found`, with a working
 *     "back to words" control;
 *   - a `fetchArweaveBlob` rejection shows `restore-wizard-fetch-error` with
 *     the real message, and its retry control re-invokes `fetchArweaveBlob`
 *     for the SAME id, without re-querying;
 *   - reaching "ready" routes IMMEDIATELY (no button) via
 *     `determineBackupSourceRouting`: "default" unlocks straight through to
 *     "unlocked" with no PinKeypad ever rendered; "pin" renders PinKeypad
 *     (mode="enter") and unlocks on the typed PIN; "absent" shows the honest
 *     "unsupported" refusal;
 *   - an unlock rejection (either route) shows the SAME retry-capable
 *     `restore-wizard-unlock-error` state, and retry replays the EXACT same
 *     `restoreCodexFromBackupEnvelope` call, never re-deriving/re-fetching;
 *   - from "unlocked", a new password (typed twice, matching) is required
 *     before `importRestoredCodex` is ever called;
 *   - a successful import reaches the genuinely-final "imported" screen; a
 *     rejected one (e.g. "a codex is already loaded in this browser") shows
 *     `restore-wizard-import-error` with a back control that does NOT
 *     re-unlock (the plaintext is already in hand).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, cleanup, fireEvent, waitFor } from "@testing-library/react";

import type { GatewayPool, ArweaveJwk } from "@ancientpantheon/arweave-core";
// `SeededKey` is not re-exported through the `../src/keygen/index.js`
// barrel (deliberately — see that barrel's own doc comment); same relative
// import `derivePrimeSeed.ts` itself uses.
import type { SeededKey } from "../src/keygen/KeygenRunner.js";
import type { CodexBackupUploadMatch } from "../src/library/findCodexBackupUploads.js";
import { resolveSeedBitString } from "../src/seeds/resolveSeedBitString.js";

const deriveArweaveSeedAtPositionZeroMock = vi.fn<(...args: unknown[]) => Promise<SeededKey>>();
vi.mock("../src/seeds/derivePrimeSeed", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    deriveArweaveSeedAtPositionZero: (...args: unknown[]) =>
      deriveArweaveSeedAtPositionZeroMock(...args),
  };
});

const findCodexBackupUploadsMock = vi.fn<
  (...args: unknown[]) => Promise<CodexBackupUploadMatch[]>
>();
vi.mock("../src/library/findCodexBackupUploads", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    findCodexBackupUploads: (...args: unknown[]) => findCodexBackupUploadsMock(...args),
  };
});

const fetchArweaveBlobMock = vi.fn<(...args: unknown[]) => Promise<Uint8Array>>();
vi.mock("../src/library/fetchArweaveBlob", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchArweaveBlob: (...args: unknown[]) => fetchArweaveBlobMock(...args),
  };
});

const determineBackupSourceRoutingMock = vi.fn<(...args: unknown[]) => "default" | "pin" | "absent">();
const restoreCodexFromBackupEnvelopeMock = vi.fn<(...args: unknown[]) => Promise<string>>();
vi.mock("../src/library/flow", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    determineBackupSourceRouting: (...args: unknown[]) => determineBackupSourceRoutingMock(...args),
    restoreCodexFromBackupEnvelope: (...args: unknown[]) =>
      restoreCodexFromBackupEnvelopeMock(...args),
  };
});

// Imported AFTER the mocks above so it picks up the mocked seams.
import { RestoreCodexWizard } from "../src/panel/RestoreCodexWizard.js";

const DERIVED_ADDRESS = "tzXauR_QBlPW3ZRey3xBzaiDqPqLfiqWk1SWmk2BjM4";
const fixtureJwk = {} as unknown as ArweaveJwk;
const fakePool = {} as unknown as GatewayPool;

/** A real 12-word BIP39 phrase — resolves to a real, valid 1600-bit
 *  bitstring through the UNMOCKED `resolveSeedBitString`. Same fixture
 *  `e5-seed-resolve.test.ts` already pins as a real passing case. */
const VALID_WORDS =
  "abandon ability able about above absent absorb abstract absurd abuse access accident";

/** The exact bitstring the REAL (unmocked) `resolveSeedBitString` resolves
 *  `VALID_WORDS` to — computed once here so tests can assert
 *  `restoreCodexFromBackupEnvelope` was actually given the SAME bitstring
 *  the words step resolved, not just "some string". */
const VALID_WORDS_BITS = (() => {
  const resolved = resolveSeedBitString({ kind: "words", words: VALID_WORDS.split(" ") });
  if ("error" in resolved) throw new Error("fixture setup: VALID_WORDS failed to resolve");
  return resolved.bits;
})();

function match(id: string, timestamp: number | null): CodexBackupUploadMatch {
  return {
    id,
    tags: [{ name: "Codex-Category", value: "codex-backup" }],
    timestamp,
  };
}

const fakeCryptoSeam = {
  encrypt: vi.fn(async (plaintext: string) => plaintext),
  decrypt: vi.fn(async (ciphertext: string) => ciphertext),
};

type ImportRestoredCodexFn = (plaintextExportJson: string, newPassword: string) => Promise<void>;

function renderWizard(
  overrides: { importRestoredCodex?: ImportRestoredCodexFn; onRestored?: () => void } = {},
) {
  const openUrl = vi.fn((id: string) => `https://arweave.net/${id}`);
  const workerFactory = vi.fn(() => ({}) as unknown as Worker);
  const importRestoredCodex =
    overrides.importRestoredCodex ?? vi.fn<ImportRestoredCodexFn>(async () => undefined);
  const utils = render(
    <RestoreCodexWizard
      pool={fakePool}
      openUrl={openUrl}
      deriveAddressWorkerFactory={workerFactory}
      cryptoSeam={fakeCryptoSeam}
      importRestoredCodex={importRestoredCodex}
      onRestored={overrides.onRestored}
    />,
  );
  return { ...utils, openUrl, workerFactory, importRestoredCodex };
}

/** Drives the wizard from the words step all the way to "ready" (a single
 *  match, newest pre-selected, confirmed) — the common setup every unlock
 *  test below needs before `determineBackupSourceRouting`'s mocked return
 *  value takes over. */
async function reachReady(id = "only-id", blobText = "opaque-blob-text"): Promise<void> {
  findCodexBackupUploadsMock.mockResolvedValueOnce([match(id, 500)]);
  fetchArweaveBlobMock.mockResolvedValueOnce(new TextEncoder().encode(blobText));

  fireEvent.change(screen.getByTestId("restore-wizard-words"), {
    target: { value: VALID_WORDS },
  });
  fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));
  await screen.findByTestId("restore-wizard-list");

  fireEvent.click(screen.getByTestId("restore-wizard-confirm"));
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  deriveArweaveSeedAtPositionZeroMock.mockResolvedValue({
    index: 0,
    jwk: fixtureJwk,
    address: DERIVED_ADDRESS,
  });
});

describe("RestoreCodexWizard", () => {
  it("reaches 'list' with the newest match pre-selected after valid words, and never calls fetchArweaveBlob before confirm is clicked", async () => {
    findCodexBackupUploadsMock.mockResolvedValueOnce([
      match("newest-id", 300),
      match("older-id", 100),
    ]);
    renderWizard();

    fireEvent.change(screen.getByTestId("restore-wizard-words"), {
      target: { value: VALID_WORDS },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));

    const list = await screen.findByTestId("restore-wizard-list");
    expect(within(list).getByTestId("restore-wizard-match-newest-id")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(list).getByTestId("restore-wizard-match-older-id")).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(findCodexBackupUploadsMock).toHaveBeenCalledWith(fakePool, DERIVED_ADDRESS);
    expect(fetchArweaveBlobMock).not.toHaveBeenCalled();
  });

  it("shows the REAL resolveSeedBitString error message under restore-wizard-words-error and never advances past the words step", async () => {
    renderWizard();

    fireEvent.change(screen.getByTestId("restore-wizard-words"), {
      target: { value: "hello wor中ld" },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));

    const error = await screen.findByTestId("restore-wizard-words-error");
    expect(error).toHaveTextContent("wor中ld");
    // Still on the words step — the textarea is still here, and nothing past
    // it (derive/query) was ever reached.
    expect(screen.getByTestId("restore-wizard-words")).toBeInTheDocument();
    expect(deriveArweaveSeedAtPositionZeroMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("restore-wizard-list")).toBeNull();
  });

  it("a zero-match query shows restore-wizard-not-found, with a working back control returning to the words step", async () => {
    findCodexBackupUploadsMock.mockResolvedValueOnce([]);
    renderWizard();

    fireEvent.change(screen.getByTestId("restore-wizard-words"), {
      target: { value: VALID_WORDS },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));

    await screen.findByTestId("restore-wizard-not-found");
    expect(screen.queryByTestId("restore-wizard-words")).toBeNull();

    fireEvent.click(screen.getByTestId("restore-wizard-not-found-back"));

    expect(screen.getByTestId("restore-wizard-words")).toBeInTheDocument();
    expect(screen.queryByTestId("restore-wizard-not-found")).toBeNull();

    // The back control's whole reason for existing is letting the user try
    // again — prove this is a REAL round trip, not just a view toggle: a
    // second submission must genuinely re-invoke findCodexBackupUploads and
    // reach a fresh, correct state (review finding, permaweb-restore-findability).
    findCodexBackupUploadsMock.mockResolvedValueOnce([match("second-attempt-id", 400)]);
    fireEvent.change(screen.getByTestId("restore-wizard-words"), {
      target: { value: VALID_WORDS },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));

    const list = await screen.findByTestId("restore-wizard-list");
    expect(within(list).getByTestId("restore-wizard-match-second-attempt-id")).toBeInTheDocument();
    expect(findCodexBackupUploadsMock).toHaveBeenCalledTimes(2);
  });

  it("confirming a selection, on a fetchArweaveBlob rejection, shows restore-wizard-fetch-error with the real message, and its retry re-invokes fetchArweaveBlob with the SAME id without re-querying", async () => {
    findCodexBackupUploadsMock.mockResolvedValueOnce([match("only-id", 500)]);
    const fetchFailure = new Error("fetchArweaveBlob: https://arweave.net/only-id responded 404");
    fetchArweaveBlobMock.mockRejectedValueOnce(fetchFailure);
    renderWizard();

    fireEvent.change(screen.getByTestId("restore-wizard-words"), {
      target: { value: VALID_WORDS },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));
    await screen.findByTestId("restore-wizard-list");

    fireEvent.click(screen.getByTestId("restore-wizard-confirm"));

    const errorEl = await screen.findByTestId("restore-wizard-fetch-error");
    expect(errorEl).toHaveTextContent(fetchFailure.message);
    expect(fetchArweaveBlobMock).toHaveBeenCalledTimes(1);
    expect(fetchArweaveBlobMock).toHaveBeenCalledWith(
      "only-id",
      expect.objectContaining({ pool: fakePool }),
    );

    // `permaweb-restore-unlock-and-inject` T3: retrying now reaches "ready",
    // which routes IMMEDIATELY off the real (unmocked in this test)
    // `determineBackupSourceRouting` — this fixture's tags carry no Master
    // Seed wrap tags at all, so real routing resolves "absent" and the
    // wizard lands on "unsupported" rather than the findability topic's own
    // former "ready" placeholder (which no longer renders anything).
    fetchArweaveBlobMock.mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    fireEvent.click(screen.getByTestId("restore-wizard-fetch-error-retry"));

    await screen.findByTestId("restore-wizard-unsupported");
    expect(fetchArweaveBlobMock).toHaveBeenCalledTimes(2);
    expect(fetchArweaveBlobMock.mock.calls[1]![0]).toBe("only-id");
    // The retry never re-queries — findCodexBackupUploads is still the one
    // call from the original words submission.
    expect(findCodexBackupUploadsMock).toHaveBeenCalledTimes(1);
  });

  it("confirming a selection, on a fetchArweaveBlob success, routes immediately (via the REAL, unmocked determineBackupSourceRouting) to 'unsupported' since this fixture's tags carry no Master Seed wrap tags, with no password/decrypt input of any kind", async () => {
    findCodexBackupUploadsMock.mockResolvedValueOnce([match("only-id", 500)]);
    fetchArweaveBlobMock.mockResolvedValueOnce(new Uint8Array([9, 9, 9]));
    renderWizard();

    fireEvent.change(screen.getByTestId("restore-wizard-words"), {
      target: { value: VALID_WORDS },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));
    await screen.findByTestId("restore-wizard-list");

    fireEvent.click(screen.getByTestId("restore-wizard-confirm"));

    const unsupported = await screen.findByTestId("restore-wizard-unsupported");
    expect(unsupported).toHaveTextContent(/wasn.t protected under your Master Seed/i);
    // No stray input of any kind survives from an earlier step into
    // "unsupported".
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  describe("unlock routing (permaweb-restore-unlock-and-inject T3)", () => {
    it("routing 'default' reaches 'unlocked' with no PinKeypad ever rendered, and restoreCodexFromBackupEnvelope was called with source: 'masterSeed' and the bitstring captured from the words step", async () => {
      determineBackupSourceRoutingMock.mockReturnValue("default");
      restoreCodexFromBackupEnvelopeMock.mockResolvedValueOnce("plaintext-export-json");
      renderWizard();

      await reachReady();

      await screen.findByTestId("restore-wizard-unlocked");
      expect(screen.queryByTestId("pin-keypad")).toBeNull();
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledTimes(1);
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledWith(
        expect.objectContaining({
          source: "masterSeed",
          bitstring: VALID_WORDS_BITS,
          tags: [{ name: "Codex-Category", value: "codex-backup" }],
        }),
      );
    });

    it("routing 'pin' renders PinKeypad mode='enter', and typing a PIN + submit calls restoreCodexFromBackupEnvelope with that PIN, reaching 'unlocked' on a mocked success", async () => {
      determineBackupSourceRoutingMock.mockReturnValue("pin");
      restoreCodexFromBackupEnvelopeMock.mockResolvedValueOnce("plaintext-export-json");
      const { container } = renderWizard();

      await reachReady();

      await screen.findByTestId("restore-wizard-pin-required");
      expect(restoreCodexFromBackupEnvelopeMock).not.toHaveBeenCalled();

      // Type "123456" via the real PinKeypad digit buttons, keyed by
      // `data-digit` (its screen POSITION is randomized every mount — see
      // `pin-keypad.test.tsx`'s own `findDigitButton` convention).
      for (const digit of "123456") {
        const buttons = within(container).getAllByTestId(/pin-keypad-digit-\d+/);
        const button = buttons.find((b) => b.getAttribute("data-digit") === digit);
        if (!button) throw new Error(`no digit button found for ${digit}`);
        fireEvent.click(button);
      }
      fireEvent.click(screen.getByTestId("pin-keypad-submit"));

      await screen.findByTestId("restore-wizard-unlocked");
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledTimes(1);
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledWith(
        expect.objectContaining({
          source: "masterSeed",
          pin: "123456",
          bitstring: VALID_WORDS_BITS,
        }),
      );
      expect(screen.queryByTestId("pin-keypad")).toBeNull();
    });

    it("routing 'absent' reaches 'unsupported' with the named message, and a back-to-words control that works", async () => {
      determineBackupSourceRoutingMock.mockReturnValue("absent");
      renderWizard();

      await reachReady();

      const unsupported = await screen.findByTestId("restore-wizard-unsupported");
      expect(unsupported).toHaveTextContent(
        "This backup wasn't protected under your Master Seed, and this build can't yet unlock it another way.",
      );
      expect(restoreCodexFromBackupEnvelopeMock).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId("restore-wizard-unsupported-back"));

      expect(screen.getByTestId("restore-wizard-words")).toBeInTheDocument();
      expect(screen.queryByTestId("restore-wizard-unsupported")).toBeNull();
    });

    it("a rejected unlock shows the retry-capable error state, and retry re-calls restoreCodexFromBackupEnvelope with the SAME arguments (same selected id's tags, same bitstring) — not re-deriving/re-fetching", async () => {
      determineBackupSourceRoutingMock.mockReturnValue("default");
      const unlockFailure = new Error("restoreCodexFromBackupEnvelope: wrong key material");
      restoreCodexFromBackupEnvelopeMock.mockRejectedValueOnce(unlockFailure);
      renderWizard();

      await reachReady();

      const errorEl = await screen.findByTestId("restore-wizard-unlock-error");
      expect(errorEl).toHaveTextContent(unlockFailure.message);
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledTimes(1);

      restoreCodexFromBackupEnvelopeMock.mockResolvedValueOnce("plaintext-export-json");
      fireEvent.click(screen.getByTestId("restore-wizard-unlock-error-retry"));

      await screen.findByTestId("restore-wizard-unlocked");
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledTimes(2);
      const firstCallArgs = restoreCodexFromBackupEnvelopeMock.mock.calls[0]![0] as Record<
        string,
        unknown
      >;
      const secondCallArgs = restoreCodexFromBackupEnvelopeMock.mock.calls[1]![0] as Record<
        string,
        unknown
      >;
      expect(secondCallArgs.tags).toEqual(firstCallArgs.tags);
      expect(secondCallArgs.bitstring).toEqual(firstCallArgs.bitstring);
      expect(secondCallArgs.bitstring).toBe(VALID_WORDS_BITS);
      // Never re-derived or re-fetched: exactly the original one call each.
      expect(deriveArweaveSeedAtPositionZeroMock).toHaveBeenCalledTimes(1);
      expect(fetchArweaveBlobMock).toHaveBeenCalledTimes(1);
      expect(findCodexBackupUploadsMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("new password + import (permaweb-restore-unlock-and-inject T3)", () => {
    async function reachUnlocked(): Promise<void> {
      determineBackupSourceRoutingMock.mockReturnValue("default");
      restoreCodexFromBackupEnvelopeMock.mockResolvedValueOnce("plaintext-export-json");
      await reachReady();
      await screen.findByTestId("restore-wizard-unlocked");
    }

    it("disables the new-password submit until both fields are non-empty and equal, then enables it, and submitting calls importRestoredCodex with the plaintext JSON and the typed password", async () => {
      const importRestoredCodex = vi.fn(async () => undefined);
      renderWizard({ importRestoredCodex });
      await reachUnlocked();

      const submit = screen.getByTestId("restore-wizard-new-password-submit");
      expect(submit).toBeDisabled();

      fireEvent.change(screen.getByTestId("restore-wizard-new-password"), {
        target: { value: "correct-horse" },
      });
      expect(submit).toBeDisabled();

      fireEvent.change(screen.getByTestId("restore-wizard-new-password-confirm"), {
        target: { value: "correct-horse-MISMATCH" },
      });
      expect(submit).toBeDisabled();

      fireEvent.change(screen.getByTestId("restore-wizard-new-password-confirm"), {
        target: { value: "correct-horse" },
      });
      expect(submit).not.toBeDisabled();

      fireEvent.click(submit);

      await screen.findByTestId("restore-wizard-imported");
      // A THIRD argument now rides along — the re-seal progress callback
      // (owner report, 2026-12-07). Asserted positionally so this case keeps
      // testing the PAYLOAD rather than the arity.
      const importCalls = importRestoredCodex.mock.calls as unknown as Array<
        [string, string, ((d: number, t: number, s: string) => void)?]
      >;
      expect(importCalls[0]![0]).toBe("plaintext-export-json");
      expect(importCalls[0]![1]).toBe("correct-horse");
    });

    it("a mocked importRestoredCodex rejection ('a codex is already loaded in this browser') shows restore-wizard-import-error with that exact message and a back control that does NOT re-call restoreCodexFromBackupEnvelope", async () => {
      const importFailure = new Error("a codex is already loaded in this browser");
      const importRestoredCodex = vi.fn(async () => {
        throw importFailure;
      });
      renderWizard({ importRestoredCodex });
      await reachUnlocked();

      fireEvent.change(screen.getByTestId("restore-wizard-new-password"), {
        target: { value: "correct-horse" },
      });
      fireEvent.change(screen.getByTestId("restore-wizard-new-password-confirm"), {
        target: { value: "correct-horse" },
      });
      fireEvent.click(screen.getByTestId("restore-wizard-new-password-submit"));

      const errorEl = await screen.findByTestId("restore-wizard-import-error");
      expect(errorEl).toHaveTextContent("a codex is already loaded in this browser");
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByTestId("restore-wizard-import-error-back"));

      expect(screen.getByTestId("restore-wizard-unlocked")).toBeInTheDocument();
      // The plaintext is already in hand — back never re-unlocks.
      expect(restoreCodexFromBackupEnvelopeMock).toHaveBeenCalledTimes(1);
    });

    it("a mocked importRestoredCodex success reaches 'imported' showing 'Your codex has been restored.'", async () => {
      const importRestoredCodex = vi.fn(async () => undefined);
      renderWizard({ importRestoredCodex });
      await reachUnlocked();

      fireEvent.change(screen.getByTestId("restore-wizard-new-password"), {
        target: { value: "correct-horse" },
      });
      fireEvent.change(screen.getByTestId("restore-wizard-new-password-confirm"), {
        target: { value: "correct-horse" },
      });
      fireEvent.click(screen.getByTestId("restore-wizard-new-password-submit"));

      const imported = await screen.findByTestId("restore-wizard-imported");
      expect(imported).toHaveTextContent("Your codex has been restored.");
    });
  });
});

/**
 * RESTORE PROGRESS (owner report, 2026-12-07: "restoring took a while, we
 * need a progress bar ... no progress bar we need one").
 *
 * Both slow phases were silent. "Unlocking your backup…" unwraps every
 * secret field in the envelope; "Restoring your codex…" then RE-SEALS every
 * one under the new password — ~105 PBKDF2-SHA512/600k derivations on a real
 * codex. Under browser WebCrypto that is minutes of a motionless screen,
 * indistinguishable from a hang. The BACKUP side already had this; restore
 * never got it.
 */
describe("RestoreCodexWizard — progress on the slow phases", () => {
  it("shows a determinate bar, and the field, while unlocking the backup", async () => {
    determineBackupSourceRoutingMock.mockReturnValue("default");
    // The phase is held OPEN while we assert: the wizard only renders
    // progress WHILE `step === "unlocking"`, so a mock that resolves
    // immediately would move to "unlocked" before anything could be seen.
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    restoreCodexFromBackupEnvelopeMock.mockImplementationOnce(
      async (...args: unknown[]) => {
        const opts = args[0] as {
          onProgress?: (d: number, t: number, s: string) => void;
        };
        opts.onProgress?.(9, 105, "Unwrapping ouronetWallets[oa-3].backup");
        await held;
        return "plaintext-export-json";
      },
    );
    renderWizard();
    await reachReady();

    const bar = await screen.findByTestId("restore-progress-bar");
    expect(bar).toHaveAttribute("aria-valuenow", "9");
    expect(bar).toHaveAttribute("aria-valuemax", "105");
    expect(screen.getByTestId("restore-progress-stage").textContent ?? "").toContain(
      "ouronetWallets[oa-3].backup",
    );
    release();
  });

  it("reports the RE-SEALING phase too — the slowest part of a restore", async () => {
    determineBackupSourceRoutingMock.mockReturnValue("default");
    restoreCodexFromBackupEnvelopeMock.mockResolvedValueOnce("plaintext-export-json");
    const importRestoredCodex = vi.fn(
      async (
        _json: string,
        _pw: string,
        onProgress?: (d: number, t: number, s: string) => void,
      ) => {
        onProgress?.(40, 105, "Re-sealing kadenaWallets[kw-2].secret");
      },
    ) as unknown as ImportRestoredCodexFn;
    renderWizard({ importRestoredCodex });
    await reachReady();

    await screen.findByTestId("restore-wizard-unlocked");
    fireEvent.change(screen.getByTestId("restore-wizard-new-password"), {
      target: { value: "a-new-codex-password" },
    });
    fireEvent.change(screen.getByTestId("restore-wizard-new-password-confirm"), {
      target: { value: "a-new-codex-password" },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-new-password-submit"));

    const stage = await screen.findByTestId("restore-progress-stage");
    expect(stage.textContent ?? "").toContain("Re-sealing");
  });

  it("never leaks a secret into a progress label", async () => {
    determineBackupSourceRoutingMock.mockReturnValue("default");
    let release2: () => void = () => {};
    const held2 = new Promise<void>((r) => {
      release2 = r;
    });
    restoreCodexFromBackupEnvelopeMock.mockImplementationOnce(
      async (...args: unknown[]) => {
        const opts = args[0] as {
          onProgress?: (d: number, t: number, s: string) => void;
        };
        opts.onProgress?.(1, 2, "Unwrapping arweaveSeeds[as-1].secret");
        await held2;
        return "plaintext-export-json";
      },
    );
    renderWizard();
    await reachReady();

    const stage = await screen.findByTestId("restore-progress-stage");
    // No long base64 run — a ciphertext would show up as one.
    expect(stage.textContent ?? "").not.toMatch(/[A-Za-z0-9+/]{80,}/);
    release2();
  });
});

/**
 * COMPLETION HAND-OFF (owner report, 2026-12-07: "restore worked, but it
 * remains here, it doesnt load it, if i click back, it brings me to the
 * initial screen of loading the codex").
 *
 * The wizard ended at "Your codex has been restored." and stopped. The codex
 * really was restored — `importRestoredCodex` persists it AND calls
 * `authenticate(newPassword)`, so the store is live and unlocked — but the
 * wizard had no way to tell its host that, so the host had nothing to switch
 * to. "Back" was therefore the only control, and it resets to the landing
 * screen, which reads as having lost the restore that just succeeded.
 */
describe("RestoreCodexWizard — hands off when the restore completes", () => {
  it("calls onRestored once the import succeeds", async () => {
    determineBackupSourceRoutingMock.mockReturnValue("default");
    restoreCodexFromBackupEnvelopeMock.mockResolvedValueOnce("plaintext-export-json");
    const onRestored = vi.fn();
    renderWizard({ onRestored });
    await reachReady();

    await screen.findByTestId("restore-wizard-unlocked");
    fireEvent.change(screen.getByTestId("restore-wizard-new-password"), {
      target: { value: "a-new-codex-password" },
    });
    fireEvent.change(screen.getByTestId("restore-wizard-new-password-confirm"), {
      target: { value: "a-new-codex-password" },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-new-password-submit"));

    await screen.findByTestId("restore-wizard-imported");
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  it("does NOT call it when the import fails — a failed restore must not hand off", async () => {
    determineBackupSourceRoutingMock.mockReturnValue("default");
    restoreCodexFromBackupEnvelopeMock.mockResolvedValueOnce("plaintext-export-json");
    const onRestored = vi.fn();
    const importRestoredCodex = vi.fn(async () => {
      throw new Error("a codex is already loaded in this browser");
    }) as unknown as ImportRestoredCodexFn;
    renderWizard({ importRestoredCodex, onRestored });
    await reachReady();

    await screen.findByTestId("restore-wizard-unlocked");
    fireEvent.change(screen.getByTestId("restore-wizard-new-password"), {
      target: { value: "pw" },
    });
    fireEvent.change(screen.getByTestId("restore-wizard-new-password-confirm"), {
      target: { value: "pw" },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-new-password-submit"));

    await waitFor(() => expect(importRestoredCodex).toHaveBeenCalled());
    expect(onRestored).not.toHaveBeenCalled();
  });
});
