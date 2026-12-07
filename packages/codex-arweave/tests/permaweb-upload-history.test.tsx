/**
 * PERMAWEB upload history — read from the Arweave network itself.
 *
 * Owner report, 2026-12-07: the existing "On-chain upload history" reads
 * StoaChain, and renders "not available" whenever the codex has no registered
 * Codex Identity. But the uploads EXIST on Arweave regardless — the network
 * is their own source of truth, queryable by owner address with no identity,
 * no registration and no chain involvement.
 *
 * `findCodexBackupUploads(pool, ownerAddress)` already does exactly that
 * query (it is how `RestoreCodexWizard` finds backups from seed words); it
 * was simply never surfaced as a history view. This component surfaces it.
 *
 * Distinct from the StoaChain view on purpose: one answers "what did this
 * codex record on-chain", the other "what is actually on the permaweb". They
 * can legitimately disagree — a successful upload whose on-chain tracking
 * write failed appears here and not there, which is worth seeing rather than
 * hiding.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { PermawebUploadHistoryArea } from "../src/panel/PermawebUploadHistoryArea";

const MATCHES = [
  {
    id: "B52NAroDnTr5FANoEp6S83BgGjllBByBNYDy4ANA3wQ",
    timestamp: 1765060175,
    tags: [
      { name: "Codex-Category", value: "codex-backup" },
      { name: "Codex-Backup-IDEK-MasterSeed-Pin", value: "x" },
    ],
  },
  {
    id: "RTlJNNfPFaJPLUPQQJ7E3370eJZknJxsllSV8z1kp7Q",
    timestamp: 1765037000,
    tags: [
      { name: "Codex-Category", value: "codex-backup" },
      { name: "Codex-Backup-IDEK-MasterSeed-Default", value: "x" },
    ],
  },
];

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function props(overrides: Record<string, unknown> = {}) {
  return {
    listPermawebUploads: vi.fn(async () => MATCHES),
    openUrl: (id: string) => `https://gw.example/${id}`,
    ...overrides,
  };
}

describe("PermawebUploadHistoryArea", () => {
  it("lists the backups found on the network, newest first", async () => {
    render(<PermawebUploadHistoryArea {...props()} />);
    const rows = await screen.findAllByTestId("permaweb-upload-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent ?? "").toContain("B52NAroD");
  });

  it("works with NO Codex Identity — it never asks for one", async () => {
    // The whole point: this view must not inherit the StoaChain view's
    // "not available" state, because the uploads exist regardless.
    const p = props();
    render(<PermawebUploadHistoryArea {...p} />);
    await screen.findAllByTestId("permaweb-upload-row");
    expect(p.listPermawebUploads).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/not available/i)).not.toBeInTheDocument();
  });

  it("marks which backups are PIN-protected, from their own tags", async () => {
    // Materially different recovery requirements: a PIN'd backup needs seed
    // words AND the PIN. Showing it here prevents the nasty discovery at
    // restore time, years later.
    render(<PermawebUploadHistoryArea {...props()} />);
    const rows = await screen.findAllByTestId("permaweb-upload-row");
    expect(rows[0]!.textContent ?? "").toMatch(/pin/i);
    expect(rows[1]!.textContent ?? "").not.toMatch(/pin/i);
  });

  it("links each upload through the injected openUrl", async () => {
    render(<PermawebUploadHistoryArea {...props()} />);
    const rows = await screen.findAllByTestId("permaweb-upload-row");
    const link = rows[0]!.querySelector("a");
    expect(link).toHaveAttribute("href", `https://gw.example/${MATCHES[0]!.id}`);
  });

  it("says so plainly when the network has no backups for this owner", async () => {
    render(<PermawebUploadHistoryArea {...props({ listPermawebUploads: vi.fn(async () => []) })} />);
    expect(await screen.findByTestId("permaweb-upload-empty")).toBeInTheDocument();
  });

  it("surfaces a query failure with a retry rather than an empty list", async () => {
    // An empty list and a failed query mean very different things. Showing
    // "no backups" for a gateway error would tell someone their backups are
    // gone.
    const listPermawebUploads = vi.fn(async () => {
      throw new Error("gateway unreachable");
    });
    render(<PermawebUploadHistoryArea {...props({ listPermawebUploads })} />);
    const err = await screen.findByTestId("permaweb-upload-error");
    expect(err.textContent ?? "").toMatch(/gateway unreachable/i);
    expect(screen.queryByTestId("permaweb-upload-empty")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("permaweb-upload-retry"));
    await waitFor(() => expect(listPermawebUploads).toHaveBeenCalledTimes(2));
  });

  it("renders nothing at all when the seam is not wired", () => {
    render(<PermawebUploadHistoryArea listPermawebUploads={undefined} openUrl={(i) => i} />);
    expect(screen.queryByTestId("permaweb-upload-history-area")).not.toBeInTheDocument();
  });

  it("shows an unconfirmed upload without pretending it has a date", async () => {
    const listPermawebUploads = vi.fn(async () => [{ ...MATCHES[0]!, timestamp: null }]);
    render(<PermawebUploadHistoryArea {...props({ listPermawebUploads })} />);
    const rows = await screen.findAllByTestId("permaweb-upload-row");
    expect(rows[0]!.textContent ?? "").toMatch(/unconfirmed/i);
  });
});
