/**
 * RED matrix for the new `CodexUploadHistoryArea` component
 * (`codex-identity-onchain-tracking` T5).
 *
 * Pins the honest, never-collapsed rendering contract design.md's own
 * acceptance criterion demands: "The CodexID page shows every on-chain-
 * tracked upload for a registered identity, or an honest 'not registered
 * on-chain yet' distinct state when no identity row exists — never an
 * error, never a silently-empty list indistinguishable from 'zero uploads
 * so far.'" Six distinguishable renders are exercised directly against the
 * component (no `CodexIdPage` mount needed here — that wiring is covered by
 * `e4-panel-codex-id.test.tsx`): seam-absent, loading, not-registered,
 * registered-with-zero-uploads, registered-with-a-list, and a fetch
 * rejection with a retry control.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, cleanup, fireEvent, waitFor } from "@testing-library/react";

import { CodexUploadHistoryArea } from "../src/panel/CodexUploadHistoryArea";

const CODEX_ID = "₱.standard-payload:Π.smart-payload";

function makeProps(overrides: Record<string, unknown> = {}) {
  return {
    codexId: CODEX_ID,
    getArweaveUploadHistory: vi.fn(async () => ({ registered: false, uploads: [] })),
    openUrl: vi.fn((id: string) => `https://healthy.example/${id}`),
    ...overrides,
  };
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("CodexUploadHistoryArea — state 1: seam absent / not available", () => {
  it("shows the neutral 'not available' message and attempts no fetch when codexId is undefined", () => {
    const getArweaveUploadHistory = vi.fn();
    render(
      <CodexUploadHistoryArea
        codexId={undefined}
        getArweaveUploadHistory={getArweaveUploadHistory}
        openUrl={vi.fn()}
      />,
    );
    expect(screen.getByTestId("codex-upload-history-not-available")).toBeInTheDocument();
    expect(getArweaveUploadHistory).not.toHaveBeenCalled();
  });

  it("shows the neutral 'not available' message and attempts no fetch when getArweaveUploadHistory is undefined", () => {
    render(
      <CodexUploadHistoryArea codexId={CODEX_ID} getArweaveUploadHistory={undefined} openUrl={vi.fn()} />,
    );
    expect(screen.getByTestId("codex-upload-history-not-available")).toBeInTheDocument();
  });
});

describe("CodexUploadHistoryArea — state 2: loading", () => {
  it("shows a pending indicator while the fetch promise is in flight, distinct from every resolved/absent state", async () => {
    let resolveFetch: (v: unknown) => void = () => {};
    const getArweaveUploadHistory = vi.fn(
      () => new Promise((res) => { resolveFetch = res; }),
    );
    render(<CodexUploadHistoryArea {...makeProps({ getArweaveUploadHistory })} />);

    expect(await screen.findByTestId("codex-upload-history-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("codex-upload-history-not-available")).not.toBeInTheDocument();
    expect(screen.queryByTestId("codex-upload-history-not-registered")).not.toBeInTheDocument();

    resolveFetch({ registered: false, uploads: [] });
    await waitFor(() =>
      expect(screen.getByTestId("codex-upload-history-not-registered")).toBeInTheDocument(),
    );
  });
});

describe("CodexUploadHistoryArea — state 3: resolved registered:false", () => {
  it("shows the honest 'not registered on-chain yet' message — distinct from the empty-list state", async () => {
    const getArweaveUploadHistory = vi.fn(async () => ({ registered: false, uploads: [] }));
    render(<CodexUploadHistoryArea {...makeProps({ getArweaveUploadHistory })} />);

    const el = await screen.findByTestId("codex-upload-history-not-registered");
    expect(el.textContent).toMatch(/not registered on-chain yet/i);
    expect(screen.queryByTestId("codex-upload-history-empty")).not.toBeInTheDocument();
    expect(screen.queryByTestId("codex-upload-history-list")).not.toBeInTheDocument();
  });
});

describe("CodexUploadHistoryArea — state 4: resolved registered:true, zero uploads", () => {
  it("shows 'No uploads tracked on-chain yet' — distinct from the not-registered state", async () => {
    const getArweaveUploadHistory = vi.fn(async () => ({ registered: true, uploads: [] }));
    render(<CodexUploadHistoryArea {...makeProps({ getArweaveUploadHistory })} />);

    const el = await screen.findByTestId("codex-upload-history-empty");
    expect(el.textContent).toMatch(/no uploads tracked on-chain yet/i);
    expect(screen.queryByTestId("codex-upload-history-not-registered")).not.toBeInTheDocument();
  });
});

describe("CodexUploadHistoryArea — state 5: resolved registered:true, a real list", () => {
  it("renders every upload row with a truncated tx-id link (via the injected openUrl), the upload time, and the byte count", async () => {
    const rows = [
      { arweaveTxId: "aXcDefGhIjKlMnOpQrStUvWxYz0123456789_-ABCDE", uploadTime: "2026-01-01T00:00:00Z", uploadedBytes: 4096 },
      { arweaveTxId: "zZzDefGhIjKlMnOpQrStUvWxYz0123456789_-ZZZZZ", uploadTime: "2026-02-02T00:00:00Z", uploadedBytes: 8192 },
    ];
    const getArweaveUploadHistory = vi.fn(async () => ({ registered: true, uploads: rows }));
    const openUrl = vi.fn((id: string) => `https://healthy.example/${id}`);
    render(<CodexUploadHistoryArea {...makeProps({ getArweaveUploadHistory, openUrl })} />);

    const list = await screen.findByTestId("codex-upload-history-list");
    const links = within(list).getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", `https://healthy.example/${rows[0]!.arweaveTxId}`);
    expect(links[1]).toHaveAttribute("href", `https://healthy.example/${rows[1]!.arweaveTxId}`);
    expect(openUrl).toHaveBeenCalledWith(rows[0]!.arweaveTxId);
    expect(openUrl).toHaveBeenCalledWith(rows[1]!.arweaveTxId);

    // The full, un-truncated tx id must not appear verbatim as link text —
    // it is truncated for display (still reachable via href above).
    expect(links[0]!.textContent).not.toBe(rows[0]!.arweaveTxId);
    expect(list.textContent).toContain("4096");
    expect(list.textContent).toContain("8192");
    expect(list.textContent).toContain(rows[0]!.uploadTime);
  });
});

describe("CodexUploadHistoryArea — state 6: fetch rejects", () => {
  it("shows a visible error state, distinct from both the not-registered and empty-list states, with a retry control that re-fetches", async () => {
    const getArweaveUploadHistory = vi
      .fn()
      .mockRejectedValueOnce(new Error("gateway unreachable"))
      .mockResolvedValueOnce({ registered: true, uploads: [] });
    render(<CodexUploadHistoryArea {...makeProps({ getArweaveUploadHistory })} />);

    const errorEl = await screen.findByTestId("codex-upload-history-error");
    expect(errorEl.textContent).toMatch(/gateway unreachable/i);
    expect(screen.queryByTestId("codex-upload-history-not-registered")).not.toBeInTheDocument();
    expect(screen.queryByTestId("codex-upload-history-empty")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("codex-upload-history-retry"));

    await waitFor(() => expect(getArweaveUploadHistory).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("codex-upload-history-empty")).toBeInTheDocument();
  });
});
