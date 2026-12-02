/**
 * RED matrix for `RestoreCodexWizard` — the restore wizard's first five
 * steps (seed words -> derive address -> query -> list -> fetch blob),
 * `permaweb-restore-findability` T4.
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
 *   - a `fetchArweaveBlob` success reaches "ready", showing ONLY the honest
 *     "not built yet" placeholder — no password/decrypt input of any kind.
 *
 * FAILS RED because `../src/panel/RestoreCodexWizard` does not exist yet.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, cleanup, fireEvent } from "@testing-library/react";

import type { GatewayPool, ArweaveJwk } from "@ancientpantheon/arweave-core";
// `SeededKey` is not re-exported through the `../src/keygen/index.js`
// barrel (deliberately — see that barrel's own doc comment); same relative
// import `derivePrimeSeed.ts` itself uses.
import type { SeededKey } from "../src/keygen/KeygenRunner.js";
import type { CodexBackupUploadMatch } from "../src/library/findCodexBackupUploads.js";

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

function match(id: string, timestamp: number | null): CodexBackupUploadMatch {
  return {
    id,
    tags: [{ name: "Codex-Category", value: "codex-backup" }],
    timestamp,
  };
}

function renderWizard(openUrl = vi.fn((id: string) => `https://arweave.net/${id}`)) {
  const workerFactory = vi.fn(() => ({}) as unknown as Worker);
  const utils = render(
    <RestoreCodexWizard
      pool={fakePool}
      openUrl={openUrl}
      deriveAddressWorkerFactory={workerFactory}
    />,
  );
  return { ...utils, openUrl, workerFactory };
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

    fetchArweaveBlobMock.mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    fireEvent.click(screen.getByTestId("restore-wizard-fetch-error-retry"));

    await screen.findByTestId("restore-wizard-ready");
    expect(fetchArweaveBlobMock).toHaveBeenCalledTimes(2);
    expect(fetchArweaveBlobMock.mock.calls[1]![0]).toBe("only-id");
    // The retry never re-queries — findCodexBackupUploads is still the one
    // call from the original words submission.
    expect(findCodexBackupUploadsMock).toHaveBeenCalledTimes(1);
  });

  it("confirming a selection, on a fetchArweaveBlob success, reaches 'ready' showing the honest 'not built yet' placeholder and no password/decrypt input of any kind", async () => {
    findCodexBackupUploadsMock.mockResolvedValueOnce([match("only-id", 500)]);
    fetchArweaveBlobMock.mockResolvedValueOnce(new Uint8Array([9, 9, 9]));
    renderWizard();

    fireEvent.change(screen.getByTestId("restore-wizard-words"), {
      target: { value: VALID_WORDS },
    });
    fireEvent.click(screen.getByTestId("restore-wizard-words-submit"));
    await screen.findByTestId("restore-wizard-list");

    fireEvent.click(screen.getByTestId("restore-wizard-confirm"));

    const ready = await screen.findByTestId("restore-wizard-ready");
    expect(ready).toHaveTextContent(/unlocking and restoring isn.t built yet/i);
    // No stray input of any kind survives from an earlier step into "ready".
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });
});
