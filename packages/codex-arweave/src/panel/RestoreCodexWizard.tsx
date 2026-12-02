// RestoreCodexWizard — the "I lost my codex but still have my Master Seed
// words" recovery flow (`permaweb-restore-findability` T4).
//
// Mirrors `CodexBackupArea.tsx`'s own phase-state-machine shape (a plain
// `useState<Step>` plus one `<div data-testid=...>` per phase) and
// `LegacyPrimeMigrationWizard.tsx`'s general step-machine SHAPE (a string-
// union step type, never a boolean soup) — not a new wizard convention.
//
// Five real steps, built here: seed words -> derived address -> query ->
// list -> fetch. This topic stops at `"ready"` — a blob in hand, its tags
// untouched, nothing decrypted — per design.md's own scope line ("this
// topic does not render or reference anything past 'ready to unlock'").
// A LATER topic (`permaweb-restore-unlock-and-inject`) extends this exact
// file with the unlock/password/inject steps; `"ready"` is deliberately the
// honest "found it, not built yet yet" dead end rather than a silently
// unreachable/dead button — this codebase's own house rule (see T4's own
// task text) against shipping a trigger with no honest destination state.
//
// `resolveSeedBitString`/`deriveArweaveSeedAtPositionZero` are the EXACT
// same seed-words -> DALOS bitstring -> position-0 derivation
// `checkArweaveRestoreEligibility` already uses for eligibility checking —
// no second derivation implementation. `findCodexBackupUploads`/
// `fetchArweaveBlob` are T3/T2 of this same topic, called directly (not
// re-implemented).

import * as React from "react";
import { useState } from "react";

import type { GatewayPool } from "@ancientpantheon/arweave-core";

import { resolveSeedBitString } from "../seeds/resolveSeedBitString.js";
import { deriveArweaveSeedAtPositionZero } from "../seeds/derivePrimeSeed.js";
import {
  findCodexBackupUploads,
  type CodexBackupUploadMatch,
} from "../library/findCodexBackupUploads.js";
import { fetchArweaveBlob } from "../library/fetchArweaveBlob.js";

/** The gold accent this package's own established visual language uses
 *  (`CodexBackupArea.tsx`'s own local `ACCENT` copy — no shared/exported
 *  style helper exists across these components yet, so this is a per-file
 *  copy following that same precedent, not a new convention). */
const ACCENT = "#ceac5f";

const primaryButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "8px 16px",
  borderRadius: 10,
  fontSize: 13,
  fontWeight: 700,
  border: "none",
  cursor: "pointer",
  backgroundColor: ACCENT,
  color: "#0a0a0a",
};

const secondaryButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "8px 16px",
  borderRadius: 10,
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  border: "1px solid #262626",
  backgroundColor: "#111",
  color: "#888",
};

const textareaStyle: React.CSSProperties = {
  width: "100%",
  minHeight: 80,
  padding: 10,
  borderRadius: 8,
  backgroundColor: "#111",
  border: "1px solid #262626",
  color: "#d2d3d4",
  fontFamily: "var(--codex-font-mono, ui-monospace, monospace)",
  fontSize: 13,
  boxSizing: "border-box",
};

/**
 * The wizard's own step union — mirrors `LegacyPrimeMigrationWizardStep`'s
 * string-union idiom. `"ready"` is this task's final step; a LATER topic
 * extends from it.
 */
export type RestoreWizardStep =
  | "words" // typing seed words
  | "words-error" // resolveSeedBitString returned {error}
  | "deriving" // bitstring resolved, deriving address (async)
  | "querying" // address derived, calling findCodexBackupUploads (async)
  | "not-found" // query resolved, zero matches
  | "list" // matches shown, newest pre-selected, explicit confirm required
  | "fetching" // confirmed selection, calling fetchArweaveBlob (async)
  | "fetch-error" // fetchArweaveBlob rejected
  | "ready"; // blob in hand — a LATER topic extends from this step

export interface RestoreCodexWizardProps {
  pool: GatewayPool;
  openUrl: (id: string, opts: { pool: GatewayPool }) => string;
  /** INJECTED worker factory for `deriveArweaveSeedAtPositionZero` — never
   *  `new Worker(new URL(...))` here, matching this package's existing
   *  convention everywhere else a seeded keygen is needed. */
  deriveAddressWorkerFactory: () => Worker;
}

/** The message of an unknown thrown value, without leaking `[object Object]`
 *  — mirrors `resolveSeedBitString.ts`'s own `messageOf` precedent. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function RestoreCodexWizard({
  pool,
  openUrl,
  deriveAddressWorkerFactory,
}: RestoreCodexWizardProps): React.ReactElement {
  const [step, setStep] = useState<RestoreWizardStep>("words");
  const [wordsInput, setWordsInput] = useState("");
  const [wordsError, setWordsError] = useState<string | null>(null);
  const [matches, setMatches] = useState<CodexBackupUploadMatch[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fetchErrorMessage, setFetchErrorMessage] = useState<string | null>(null);

  // Never read by this task's own UI (`"ready"` renders only the honest
  // placeholder text) — held so a LATER topic extending this same file has
  // the blob already in hand, matching the design's own "hands the chosen
  // upload's tags + blob to whatever renders next" acceptance criterion.
  const [, setBlob] = useState<Uint8Array | null>(null);

  async function deriveAndQuery(bits: string): Promise<void> {
    try {
      const key = await deriveArweaveSeedAtPositionZero({
        bitstring: bits,
        workerFactory: deriveAddressWorkerFactory,
      });
      setStep("querying");
      const results = await findCodexBackupUploads(pool, key.address);
      if (results.length === 0) {
        setStep("not-found");
        return;
      }
      setMatches(results);
      setSelectedId(results[0]!.id);
      setStep("list");
    } catch (cause) {
      // Neither `deriveArweaveSeedAtPositionZero` nor `findCodexBackupUploads`
      // has a dedicated error step of its own in this task's step union —
      // falling back to the words-error display (rather than letting the
      // rejection go unhandled) is the same "never a silent hang" discipline
      // design.md calls out for invalid words / zero results, applied to the
      // one failure mode this task's step union has no named state for.
      setWordsError(messageOf(cause));
      setStep("words-error");
    }
  }

  function handleWordsSubmit(): void {
    const words = wordsInput.split(/\s+/).filter(Boolean);
    const resolved = resolveSeedBitString({ kind: "words", words });
    if ("error" in resolved) {
      setWordsError(resolved.error);
      setStep("words-error");
      return;
    }
    setWordsError(null);
    setStep("deriving");
    void deriveAndQuery(resolved.bits);
  }

  function handleBackToWords(): void {
    setStep("words");
    setWordsError(null);
  }

  async function doFetch(id: string): Promise<void> {
    try {
      const bytes = await fetchArweaveBlob(id, { pool, openUrl });
      setBlob(bytes);
      setStep("ready");
    } catch (cause) {
      setFetchErrorMessage(messageOf(cause));
      setStep("fetch-error");
    }
  }

  function handleConfirm(): void {
    if (selectedId === null) return;
    setStep("fetching");
    void doFetch(selectedId);
  }

  function handleRetryFetch(): void {
    if (selectedId === null) return;
    setStep("fetching");
    void doFetch(selectedId);
  }

  const onWordsStep = step === "words" || step === "words-error";

  return (
    <div data-testid="restore-codex-wizard">
      {onWordsStep ? (
        <div data-testid="restore-wizard-words-step">
          <p>Type your Master Seed words to look up any codex backups saved under them.</p>
          <textarea
            data-testid="restore-wizard-words"
            value={wordsInput}
            onChange={(e) => setWordsInput(e.target.value)}
            style={textareaStyle}
            placeholder="word1 word2 word3 …"
          />
          <div style={{ marginTop: 8 }}>
            <button
              type="button"
              data-testid="restore-wizard-words-submit"
              onClick={handleWordsSubmit}
              style={primaryButtonStyle}
            >
              Continue
            </button>
          </div>
          {step === "words-error" && wordsError !== null ? (
            <p data-testid="restore-wizard-words-error" role="alert">
              {wordsError}
            </p>
          ) : null}
        </div>
      ) : null}

      {step === "deriving" ? (
        <p data-testid="restore-wizard-deriving" role="status">
          Deriving your Arweave address…
        </p>
      ) : null}

      {step === "querying" ? (
        <p data-testid="restore-wizard-querying" role="status">
          Searching the permaweb for backups…
        </p>
      ) : null}

      {step === "not-found" ? (
        <div data-testid="restore-wizard-not-found">
          <p>No codex backups were found for this Master Seed.</p>
          <button
            type="button"
            data-testid="restore-wizard-not-found-back"
            onClick={handleBackToWords}
            style={secondaryButtonStyle}
          >
            Try different words
          </button>
        </div>
      ) : null}

      {step === "list" ? (
        <div data-testid="restore-wizard-list">
          <p>Choose which backup to restore — the newest is pre-selected.</p>
          <div role="radiogroup">
            {matches.map((match) => {
              const selected = match.id === selectedId;
              return (
                <label
                  key={match.id}
                  data-testid={`restore-wizard-match-${match.id}`}
                  aria-selected={selected}
                  style={{ display: "block", marginBottom: 6 }}
                >
                  <input
                    type="radio"
                    name="restore-wizard-match"
                    checked={selected}
                    onChange={() => setSelectedId(match.id)}
                  />{" "}
                  {match.timestamp !== null
                    ? new Date(match.timestamp * 1000).toLocaleString()
                    : "unconfirmed"}
                </label>
              );
            })}
          </div>
          <button
            type="button"
            data-testid="restore-wizard-confirm"
            onClick={handleConfirm}
            style={primaryButtonStyle}
          >
            Restore this backup
          </button>
        </div>
      ) : null}

      {step === "fetching" ? (
        <p data-testid="restore-wizard-fetching" role="status">
          Fetching the backup's bytes from the permaweb…
        </p>
      ) : null}

      {step === "fetch-error" ? (
        <div data-testid="restore-wizard-fetch-error" role="alert">
          <p>{fetchErrorMessage}</p>
          <button
            type="button"
            data-testid="restore-wizard-fetch-error-retry"
            onClick={handleRetryFetch}
            style={secondaryButtonStyle}
          >
            Try again
          </button>
        </div>
      ) : null}

      {step === "ready" ? (
        <div data-testid="restore-wizard-ready">
          <p>Found it — unlocking and restoring isn&apos;t built yet.</p>
        </div>
      ) : null}
    </div>
  );
}

export default RestoreCodexWizard;
