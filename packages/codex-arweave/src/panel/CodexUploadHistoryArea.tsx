// The on-chain UPLOAD HISTORY area of the Arweave panel
// (`codex-identity-onchain-tracking` T5).
//
// A small, read-only sibling to `CodexBackupArea.tsx`: this is the UI half
// of design.md's own acceptance criterion — "The CodexID page shows every
// on-chain-tracked upload for a registered identity, or an honest 'not
// registered on-chain yet' distinct state when no identity row exists —
// never an error, never a silently-empty list indistinguishable from 'zero
// uploads so far.'" Exactly one of six states renders at a time, NEVER
// collapsed into another:
//
//   1. seam absent (`codexId === undefined` or `getArweaveUploadHistory ===
//      undefined`) — a neutral "not available" message, no fetch attempted.
//      Mirrors `cryptoSeam`'s own "absent optional seam -> graceful
//      degradation" discipline (`context.tsx`).
//   2. loading — a pending indicator while the injected promise is in flight.
//   3. resolved `registered: false` — the HONEST not-registered state,
//      distinct from an empty list: registration depends on an external
//      party (Mnemosyne) this app cannot trigger (design.md).
//   4. resolved `registered: true`, `uploads.length === 0` — "no uploads
//      tracked on-chain yet", explicitly distinct from state 3.
//   5. resolved `registered: true`, `uploads.length > 0` — the list itself,
//      each row's tx id truncated + linked via the injected `openUrl` (the
//      SAME convention `UploadArea.tsx`'s own `openUrl` prop follows).
//   6. the fetch promise rejects — a visible error, distinct from both (3)
//      and (4)'s empty case, with a retry control that re-issues the fetch.
//
// This component does not know how the history is sourced (a plain
// `pactRead`-backed on-chain read, per `buildRealPanelDeps`'s
// `getArweaveUploadHistory` wiring) or how `openUrl` resolves a gateway —
// both are injected, matching this package's existing dependency-injection
// pattern for every other panel area.

import * as React from "react";
import { useEffect, useState } from "react";

import type { ArweavePanelDeps } from "./context.js";

/** The gold accent this package's own established visual language uses
 *  (`CodexBackupArea.tsx`'s own local `ACCENT` copy) — this module's own
 *  local copy, following the same per-file convention every other panel
 *  area already uses. */
const ACCENT = "#ceac5f";

const EMPTY_STYLE: React.CSSProperties = {
  fontSize: 13,
  color: "#888",
  padding: "8px 0",
};

const ERROR_STYLE: React.CSSProperties = {
  fontSize: 13,
  color: "#e0665a",
  padding: "8px 0",
};

const SECONDARY_BUTTON_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "6px 14px",
  borderRadius: 10,
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  border: "1px solid #262626",
  backgroundColor: "#111",
  color: "#888",
  marginTop: 6,
};

const LIST_STYLE: React.CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: 6,
};

const ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  fontSize: 13,
  color: "#d2d3d4",
};

/** Middle-truncates an Arweave tx id for display — mirrors
 *  `PureKeysArea.tsx`'s own `truncatePemField` head+tail-with-ellipsis
 *  convention. The full id is still reachable via the row's own link
 *  (`openUrl`), never only via this shortened display string. */
function truncateTxId(id: string): string {
  if (id.length <= 16) return id;
  return `${id.slice(0, 10)}…${id.slice(-6)}`;
}

/** One row from the resolved `getArweaveUploadHistory` history. */
type HistoryUploadRow = {
  arweaveTxId: string;
  uploadTime: string;
  uploadedBytes: number;
};

type HistoryResult = {
  registered: boolean;
  uploads: HistoryUploadRow[];
};

export interface CodexUploadHistoryAreaProps {
  /** The codex's own composite identity string (`identity.formatted`), or
   *  `undefined` when no codex identity exists yet — the component never
   *  fetches without one. */
  codexId: string | undefined;
  /** `ArweavePanelDeps.getArweaveUploadHistory` — see that field's own doc
   *  comment (`context.tsx`) for the full host-injection rationale. Absent
   *  means "on-chain tracking is not available," never a thrown error. */
  getArweaveUploadHistory?: ArweavePanelDeps["getArweaveUploadHistory"];
  /** Composes a healthy-gateway URL for an Arweave tx id — the SAME
   *  `openUrl`-style convention `UploadArea.tsx`/`CodexBackupArea.tsx`'s own
   *  `openUrl` props already follow. */
  openUrl: (id: string) => string;
}

type Phase = "not-available" | "loading" | "done" | "error";

export function CodexUploadHistoryArea(props: CodexUploadHistoryAreaProps): React.ReactElement {
  const { codexId, getArweaveUploadHistory, openUrl } = props;

  const [phase, setPhase] = useState<Phase>("not-available");
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Bumped by the retry control to re-run the fetch effect below without
  // introducing a second, parallel fetch mechanism.
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (codexId === undefined || getArweaveUploadHistory === undefined) {
      setPhase("not-available");
      return;
    }
    let cancelled = false;
    setPhase("loading");
    setErrorMessage(null);
    getArweaveUploadHistory(codexId)
      .then((res) => {
        if (cancelled) return;
        setResult(res);
        setPhase("done");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to load on-chain upload history.",
        );
        setPhase("error");
      });
    return () => {
      cancelled = true;
    };
    // `retryNonce` deliberately participates so the retry button re-runs
    // this exact effect without a second, parallel fetch path.
  }, [codexId, getArweaveUploadHistory, retryNonce]);

  function onRetry(): void {
    setRetryNonce((n) => n + 1);
  }

  return (
    <div data-testid="codex-upload-history-area">
      {phase === "not-available" ? (
        <div data-testid="codex-upload-history-not-available" style={EMPTY_STYLE}>
          On-chain upload tracking is not available.
        </div>
      ) : null}

      {phase === "loading" ? (
        <div data-testid="codex-upload-history-loading" role="status" style={EMPTY_STYLE}>
          Loading on-chain upload history…
        </div>
      ) : null}

      {phase === "error" ? (
        <div data-testid="codex-upload-history-error" role="alert" style={ERROR_STYLE}>
          <p>{errorMessage}</p>
          <button
            type="button"
            data-testid="codex-upload-history-retry"
            onClick={onRetry}
            style={SECONDARY_BUTTON_STYLE}
          >
            Retry
          </button>
        </div>
      ) : null}

      {phase === "done" && result && !result.registered ? (
        <div data-testid="codex-upload-history-not-registered" style={EMPTY_STYLE}>
          This codex is not registered on-chain yet.
        </div>
      ) : null}

      {phase === "done" && result && result.registered && result.uploads.length === 0 ? (
        <div data-testid="codex-upload-history-empty" style={EMPTY_STYLE}>
          No uploads tracked on-chain yet.
        </div>
      ) : null}

      {phase === "done" && result && result.registered && result.uploads.length > 0 ? (
        <ul data-testid="codex-upload-history-list" style={LIST_STYLE}>
          {result.uploads.map((row) => (
            <li key={row.arweaveTxId} style={ROW_STYLE}>
              <a href={openUrl(row.arweaveTxId)} style={{ color: ACCENT }}>
                {truncateTxId(row.arweaveTxId)}
              </a>
              <span>{row.uploadTime}</span>
              <span>{row.uploadedBytes} bytes</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default CodexUploadHistoryArea;
