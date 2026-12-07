// PERMAWEB upload history — the backups that actually exist on the network.
//
// Owner report (2026-12-07): the sibling "On-chain upload history" reads
// StoaChain and renders "not available" whenever the codex has no registered
// Codex Identity. But the uploads EXIST on Arweave regardless — the network
// is their own source of truth, queryable by owner address alone, with no
// identity, no registration and no chain involvement.
//
// `findCodexBackupUploads(pool, ownerAddress)` already performs exactly that
// query (it is how `RestoreCodexWizard` locates backups from seed words); it
// had simply never been surfaced as a history view. This component surfaces
// it, through an injected seam so this layer never touches a gateway itself.
//
// DELIBERATELY SEPARATE from the StoaChain view. One answers "what did this
// codex record on-chain", the other "what is actually on the permaweb". They
// can legitimately disagree — a successful upload whose on-chain tracking
// write failed (that write is best-effort by design) appears here and not
// there. That disagreement is worth seeing, not hiding behind one merged
// list.

import * as React from "react";
import { useCallback, useEffect, useState } from "react";

const ACCENT = "#ceac5f";

const EMPTY_STYLE: React.CSSProperties = { fontSize: 12, color: "#888", margin: 0 };

const ROW_STYLE: React.CSSProperties = {
  display: "flex",
  gap: 12,
  alignItems: "baseline",
  padding: "6px 0",
  borderBottom: "1px solid #1a1a1a",
  fontSize: 12,
};

/** One backup as the network reports it. Mirrors `CodexBackupUploadMatch`
 *  without importing it, so this presentational component stays free of the
 *  library layer. */
export interface PermawebUpload {
  id: string;
  timestamp: number | null;
  tags: ReadonlyArray<{ name: string; value: string }>;
}

export interface PermawebUploadHistoryAreaProps {
  /** Queries the network for this owner's codex backups. OPTIONAL — absent
   *  renders nothing at all, rather than an empty list that would read as
   *  "you have no backups". */
  listPermawebUploads?: () => Promise<readonly PermawebUpload[]>;
  openUrl: (id: string) => string;
}

/** A PIN-wrapped backup needs seed words AND the PIN to restore. Surfacing it
 *  here prevents discovering that at restore time, years later, which is the
 *  worst possible moment. */
function isPinProtected(upload: PermawebUpload): boolean {
  return upload.tags.some((t) => t.name.endsWith("-Pin"));
}

export function PermawebUploadHistoryArea(
  props: PermawebUploadHistoryAreaProps,
): React.ReactElement | null {
  const { listPermawebUploads, openUrl } = props;
  const [phase, setPhase] = useState<"loading" | "done" | "error">("loading");
  const [uploads, setUploads] = useState<readonly PermawebUpload[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const run = useCallback(async () => {
    if (listPermawebUploads === undefined) return;
    setPhase("loading");
    setErrorMessage(null);
    try {
      setUploads(await listPermawebUploads());
      setPhase("done");
    } catch (err) {
      // An empty list and a failed query mean very different things.
      // Rendering "no backups" for a gateway error would tell someone their
      // backups are gone.
      setErrorMessage(err instanceof Error ? err.message : "Could not read the network.");
      setPhase("error");
    }
  }, [listPermawebUploads]);

  useEffect(() => {
    void run();
  }, [run, retryNonce]);

  if (listPermawebUploads === undefined) return null;

  return (
    <div data-testid="permaweb-upload-history-area">
      {phase === "loading" ? (
        <p role="status" style={EMPTY_STYLE}>
          Reading the permaweb for your backups…
        </p>
      ) : null}

      {phase === "error" ? (
        <div>
          <p data-testid="permaweb-upload-error" role="alert" style={{ ...EMPTY_STYLE, color: "#f0a0a0" }}>
            Could not read the permaweb: {errorMessage}
          </p>
          <button
            type="button"
            data-testid="permaweb-upload-retry"
            onClick={() => setRetryNonce((n) => n + 1)}
            style={{
              marginTop: 6,
              padding: "4px 10px",
              borderRadius: 8,
              border: "1px solid #262626",
              backgroundColor: "#111",
              color: "#888",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Retry
          </button>
        </div>
      ) : null}

      {phase === "done" && uploads.length === 0 ? (
        <p data-testid="permaweb-upload-empty" style={EMPTY_STYLE}>
          No codex backups found on the permaweb for this account.
        </p>
      ) : null}

      {phase === "done" && uploads.length > 0
        ? uploads.map((upload) => (
            <div key={upload.id} data-testid="permaweb-upload-row" style={ROW_STYLE}>
              <a
                href={openUrl(upload.id)}
                style={{ color: ACCENT, flex: 1, wordBreak: "break-all" }}
              >
                {upload.id}
              </a>
              <span style={{ color: "#888", whiteSpace: "nowrap" }}>
                {upload.timestamp === null
                  ? "unconfirmed"
                  : new Date(upload.timestamp * 1000).toLocaleString()}
              </span>
              {isPinProtected(upload) ? (
                <span style={{ color: ACCENT, whiteSpace: "nowrap" }}>PIN</span>
              ) : null}
            </div>
          ))
        : null}
    </div>
  );
}
