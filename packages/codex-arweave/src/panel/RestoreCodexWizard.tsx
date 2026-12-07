// RestoreCodexWizard — the "I lost my codex but still have my Master Seed
// words" recovery flow (`permaweb-restore-findability` T4,
// `permaweb-restore-unlock-and-inject` T3).
//
// Mirrors `CodexBackupArea.tsx`'s own phase-state-machine shape (a plain
// `useState<Step>` plus one `<div data-testid=...>` per phase) and
// `LegacyPrimeMigrationWizard.tsx`'s general step-machine SHAPE (a string-
// union step type, never a boolean soup) — not a new wizard convention.
//
// `permaweb-restore-findability` built the first five steps: seed words ->
// derived address -> query -> list -> fetch, stopping at `"ready"` — a blob
// in hand, its tags untouched, nothing decrypted. `permaweb-restore-unlock-
// and-inject` (this extension) picks up exactly there: reaching `"ready"`
// now immediately routes (via `determineBackupSourceRouting`, tag presence
// only, no secret needed yet) to an unlock attempt — straight through for a
// `"default"`-wrapped backup, via `PinKeypad` (`mode="enter"`) for a
// `"pin"`-wrapped one, or an honest `"unsupported"` refusal for a backup
// never wrapped under the Master Seed at all — then to a new-password
// prompt and `importRestoredCodex`, reaching a genuinely-finished restore.
//
// `resolveSeedBitString`/`deriveArweaveSeedAtPositionZero` are the EXACT
// same seed-words -> DALOS bitstring -> position-0 derivation
// `checkArweaveRestoreEligibility` already uses for eligibility checking —
// no second derivation implementation. `findCodexBackupUploads`/
// `fetchArweaveBlob` are T3/T2 of the findability topic, called directly
// (not re-implemented). `determineBackupSourceRouting`/
// `restoreCodexFromBackupEnvelope` (`library/flow.ts`) are this extension's
// own first real production callers of both; `PinKeypad`
// (`permaweb-pin-protection` T3) is this extension's own first real
// production caller of it too.

import * as React from "react";
import { useEffect, useRef, useState } from "react";

import type { GatewayPool } from "@ancientpantheon/arweave-core";
import type { CryptoSeam } from "@ancientpantheon/codex-core";

import { resolveSeedBitString } from "../seeds/resolveSeedBitString.js";
import { deriveArweaveSeedAtPositionZero } from "../seeds/derivePrimeSeed.js";
import {
  findCodexBackupUploads,
  type CodexBackupUploadMatch,
} from "../library/findCodexBackupUploads.js";
import { fetchArweaveBlob } from "../library/fetchArweaveBlob.js";
import { determineBackupSourceRouting, restoreCodexFromBackupEnvelope } from "../library/flow.js";
import { PinKeypad } from "./PinKeypad.js";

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
 * string-union idiom. `"ready"` is a momentary decision point, not a
 * user-facing screen: reaching it immediately routes on to one of
 * `"unlocking"`/`"pin-required"`/`"unsupported"` (see the `useEffect` below)
 * — `permaweb-restore-unlock-and-inject`'s own extension past the
 * findability topic's former dead end.
 *
 * `"set-password"` is declared but never actually transitioned into: the
 * new-password + confirm form it names is rendered WHILE `step === "unlocked"`
 * (the same screen, per this topic's own design note) rather than as a
 * separate step — kept in the union verbatim for documentation parity with
 * design.md, not because anything sets it.
 *
 * There is deliberately no separate `"unlock-error"` step: an unlock
 * rejection (whether from the `"default"` route or an incorrect PIN) is
 * rendered WHILE `step === "unlocking"`, gated on `unlockErrorMessage` being
 * non-null — the SAME single destination for both failure sources, so a
 * wrong PIN is never rendered any differently from a generic unlock failure.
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
  | "ready" // blob in hand — routes immediately, see the `useEffect` below
  | "unlocking" // determineBackupSourceRouting resolved for masterSeed, unwrapping (async)
  | "pin-required" // routing === "pin" — rendering PinKeypad mode="enter"
  | "unsupported" // routing === "absent" — honest refusal
  | "unlocked" // restoreCodexFromBackupEnvelope resolved to plaintext export JSON
  | "set-password" // new-password + confirm form (same screen as "unlocked" — see above)
  | "importing" // importRestoredCodex(...) in flight (async)
  | "imported" // success — DONE, not a placeholder
  | "import-error"; // importRestoredCodex rejected

export interface RestoreCodexWizardProps {
  pool: GatewayPool;
  openUrl: (id: string, opts: { pool: GatewayPool }) => string;
  /** INJECTED worker factory for `deriveArweaveSeedAtPositionZero` — never
   *  `new Worker(new URL(...))` here, matching this package's existing
   *  convention everywhere else a seeded keygen is needed. ALSO reused,
   *  unchanged, as the PIN unlock path's `pinKeygenWorkerFactory` — the SAME
   *  `runSeededBatch`-driven worker this package's PIN keygen already rides
   *  (`permaweb-pin-protection`'s own precedent of reusing one keygen worker
   *  factory for both purposes), never a second factory. */
  deriveAddressWorkerFactory: () => Worker;
  /** The real cipher this restore needs to unwrap a backup's wrapped DEKs
   *  and, later, encrypt the restored secrets under the user's new password
   *  — host-injected, same reason `backupCodex`'s own seam is (codex-arweave
   *  has no dependency on the real cipher package). */
  cryptoSeam: CryptoSeam;
  /** Host-injected: builds the final persisted snapshot and loads it as the
   *  live codex. Rejects with the real thrown message (incl. "a codex is
   *  already loaded in this browser") on any failure — never swallowed. */
  /** Called ONCE the restore has actually landed — the codex is persisted
   *  and `importRestoredCodex` has authenticated the store under the new
   *  password. OPTIONAL, but a host that mounts this wizard on an empty
   *  codex needs it: without a hand-off the wizard ends on "Your codex has
   *  been restored" with nowhere to go, and the only control left ("Back")
   *  resets to the landing screen — which reads as losing the restore that
   *  just succeeded (owner report, 2026-12-07). */
  onRestored?: () => void;
  importRestoredCodex: (
    plaintextExportJson: string,
    newPassword: string,
    /** OPTIONAL per-field progress — the re-seal walk is ~105
     *  PBKDF2-SHA512/600k derivations on a real codex. */
    onProgress?: (done: number, total: number, stage: string) => void,
  ) => Promise<void>;
}

/** The message of an unknown thrown value, without leaking `[object Object]`
 *  — mirrors `resolveSeedBitString.ts`'s own `messageOf` precedent. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** The determinate bar + named stage shared by both slow restore phases.
 *  `total === 0` means a step with no internal granularity — rendered as a
 *  name, never as `done/0`. */
function renderProgress(
  progress: { done: number; total: number; stage: string } | null,
): React.ReactNode {
  if (progress === null) return null;
  return (
    <div style={{ marginTop: 8 }}>
      <p data-testid="restore-progress-stage" style={{ fontSize: 12, color: "#888", margin: 0 }}>
        {progress.stage}
        {progress.total > 0 ? ` — ${progress.done} of ${progress.total}` : null}
      </p>
      {progress.total > 0 ? (
        <div
          data-testid="restore-progress-bar"
          role="progressbar"
          aria-valuenow={progress.done}
          aria-valuemin={0}
          aria-valuemax={progress.total}
          style={{
            width: "100%",
            height: 6,
            borderRadius: 999,
            backgroundColor: "#1a1a1a",
            overflow: "hidden",
            marginTop: 6,
          }}
        >
          <div
            style={{
              width: `${Math.round((progress.done / progress.total) * 100)}%`,
              height: "100%",
              backgroundColor: "#ceac5f",
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

export function RestoreCodexWizard({
  pool,
  openUrl,
  deriveAddressWorkerFactory,
  cryptoSeam,
  importRestoredCodex,
  onRestored,
}: RestoreCodexWizardProps): React.ReactElement {
  const [step, setStep] = useState<RestoreWizardStep>("words");
  /** The most recent progress report from whichever slow phase is running.
   *  Owner report, 2026-12-07: both "Unlocking your backup…" and "Restoring
   *  your codex…" were silent while doing ~105 PBKDF2-SHA512/600k
   *  derivations each — minutes of a motionless screen, indistinguishable
   *  from a hang. The backup side already reported this; restore did not. */
  const [progress, setProgress] = useState<
    { done: number; total: number; stage: string } | null
  >(null);
  const [wordsInput, setWordsInput] = useState("");
  const [wordsError, setWordsError] = useState<string | null>(null);
  const [matches, setMatches] = useState<CodexBackupUploadMatch[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fetchErrorMessage, setFetchErrorMessage] = useState<string | null>(null);

  // The resolved blob bytes for the chosen upload — read by the unlock step
  // below (`"ready"`'s own routing effect decodes this to the opaque string
  // `restoreCodexFromBackupEnvelope` expects).
  const [blob, setBlob] = useState<Uint8Array | null>(null);

  // The SAME Master Seed bitstring `handleWordsSubmit` already resolved via
  // `resolveSeedBitString` — captured here so the unlock step never asks the
  // user to re-type or re-derive anything they already provided.
  const [masterSeedBitstring, setMasterSeedBitstring] = useState<string | null>(null);

  // The chosen upload's own tags, captured once `"ready"`'s routing effect
  // resolves them — read by the unlock attempt (both the immediate
  // `"default"` call and the PIN path's `onComplete`) and by its retry.
  const [selectedMatchTags, setSelectedMatchTags] = useState<CodexBackupUploadMatch["tags"] | null>(
    null,
  );

  const [unlockErrorMessage, setUnlockErrorMessage] = useState<string | null>(null);
  const [plaintextExportJson, setPlaintextExportJson] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [importErrorMessage, setImportErrorMessage] = useState<string | null>(null);

  // The exact `{ tags, pin }` of the MOST RECENT unlock attempt — a ref (not
  // state) since it only ever needs to be read back by a later retry click,
  // never rendered itself. Lets `handleRetryUnlock` replay the SAME call
  // `restoreCodexFromBackupEnvelope` was given, whether that attempt came
  // from the `"default"` route or an incorrect PIN.
  const lastUnlockAttemptRef = useRef<{
    tags: CodexBackupUploadMatch["tags"];
    pin: string | undefined;
  } | null>(null);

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
    setMasterSeedBitstring(resolved.bits);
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

  /**
   * Attempts to unwrap `opaqueBlob` under `tags`/`masterSeedBitstring` (and
   * `pin`, when the PIN route supplied one) — the SAME single function both
   * the immediate `"default"`-route attempt (from the routing effect below)
   * and the PIN path's `onComplete` call, and their shared retry, all funnel
   * through. Records the exact args used in `lastUnlockAttemptRef` so a
   * later retry replays this SAME call, never re-deriving or re-fetching.
   */
  async function attemptUnlock(
    tags: CodexBackupUploadMatch["tags"],
    pin: string | undefined,
  ): Promise<void> {
    lastUnlockAttemptRef.current = { tags, pin };
    setUnlockErrorMessage(null);
    setStep("unlocking");
    try {
      // The opaque payload `restoreCodexFromBackupEnvelope` expects is the
      // UTF-8 STRING `uploadCodexBackup` actually posted — `fetchArweaveBlob`
      // hands back the raw bytes, so decode here (the exact inverse of
      // `backupCodexToLibrary`'s own UTF-8 encode before posting).
      const opaqueBlob = blob !== null ? new TextDecoder().decode(blob) : "";
      setProgress(null);
      const plaintext = await restoreCodexFromBackupEnvelope({
        tags,
        opaqueBlob,
        source: "masterSeed",
        bitstring: masterSeedBitstring ?? "",
        pin,
        // Reuses `deriveAddressWorkerFactory` unchanged — the SAME
        // `runSeededBatch`-driven worker this package's PIN keygen already
        // rides (`permaweb-pin-protection`'s own precedent). Only meaningful
        // (and only read) when `pin` is supplied.
        pinKeygenWorkerFactory: pin !== undefined ? deriveAddressWorkerFactory : undefined,
        cryptoSeam,
        onProgress: (done, total, stage) => setProgress({ done, total, stage }),
      });
      setPlaintextExportJson(plaintext);
      setStep("unlocked");
    } catch (cause) {
      // No separate "unlock-error" step — the error renders WHILE
      // `step === "unlocking"`, gated on this message (see the render
      // below), so a rejection from the `"default"` route and an incorrect
      // PIN rejection both land on the exact same, honest destination.
      setUnlockErrorMessage(messageOf(cause));
    }
  }

  function handleRetryUnlock(): void {
    const last = lastUnlockAttemptRef.current;
    if (last === null) return;
    void attemptUnlock(last.tags, last.pin);
  }

  function handlePinComplete(pin: string): void {
    void attemptUnlock(selectedMatchTags ?? [], pin);
  }

  function handlePinCancel(): void {
    setStep("list");
  }

  // Reaching "ready" is a decision point, not a user action: as soon as it
  // is reached, route immediately off the already-known tags — the user is
  // never asked to re-type or re-derive anything the findability steps
  // above already resolved.
  useEffect(() => {
    if (step !== "ready") return;
    const match = matches.find((m) => m.id === selectedId);
    const tags = match ? match.tags : [];
    setSelectedMatchTags(tags);
    const routing = determineBackupSourceRouting(tags, "masterSeed");
    if (routing === "default") {
      void attemptUnlock(tags, undefined);
    } else if (routing === "pin") {
      setStep("pin-required");
    } else {
      setStep("unsupported");
    }
    // Deliberately keyed on `step` alone: this effect's whole job is to fire
    // exactly once per arrival at "ready", reading whatever `matches`/
    // `selectedId`/`blob`/`masterSeedBitstring` already hold at that moment
    // — not to re-run when any of those (stable, by then) values change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  function handleNewPasswordSubmit(): void {
    if (newPassword === "" || newPassword !== newPasswordConfirm) return;
    setStep("importing");
    void doImport();
  }

  async function doImport(): Promise<void> {
    try {
      await importRestoredCodex(plaintextExportJson ?? "", newPassword, (done, total, stage) =>
        setProgress({ done, total, stage }),
      );
      // Announced only AFTER the import resolves — a rejected import must
      // never hand off a codex that was not actually restored.
      onRestored?.();
      setStep("imported");
    } catch (cause) {
      setImportErrorMessage(messageOf(cause));
      setStep("import-error");
    }
  }

  function handleBackToUnlocked(): void {
    // The plaintext is still in memory — no need to re-derive, re-fetch, or
    // re-unlock anything; only the new password needs re-entering.
    setImportErrorMessage(null);
    setStep("unlocked");
  }

  const onWordsStep = step === "words" || step === "words-error";
  const newPasswordSubmitDisabled =
    newPassword === "" || newPasswordConfirm === "" || newPassword !== newPasswordConfirm;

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

      {/* "ready" is a momentary decision point (the `useEffect` above routes
          off it immediately) — nothing renders for it; see this step's own
          doc comment on `RestoreWizardStep`. */}

      {step === "unlocking" ? (
        unlockErrorMessage !== null ? (
          <div data-testid="restore-wizard-unlock-error" role="alert">
            <p>{unlockErrorMessage}</p>
            <button
              type="button"
              data-testid="restore-wizard-unlock-error-retry"
              onClick={handleRetryUnlock}
              style={secondaryButtonStyle}
            >
              Try again
            </button>
          </div>
        ) : (
          <div data-testid="restore-wizard-unlocking" role="status">
            <p>Unlocking your backup…</p>
            {renderProgress(progress)}
          </div>
        )
      ) : null}

      {step === "pin-required" ? (
        <div data-testid="restore-wizard-pin-required">
          <PinKeypad
            mode="enter"
            sourceLabel="Master Seed"
            onComplete={handlePinComplete}
            onCancel={handlePinCancel}
          />
        </div>
      ) : null}

      {step === "unsupported" ? (
        <div data-testid="restore-wizard-unsupported">
          <p>
            This backup wasn&apos;t protected under your Master Seed, and this build can&apos;t
            yet unlock it another way.
          </p>
          <button
            type="button"
            data-testid="restore-wizard-unsupported-back"
            onClick={handleBackToWords}
            style={secondaryButtonStyle}
          >
            Try different words
          </button>
        </div>
      ) : null}

      {step === "unlocked" ? (
        <div data-testid="restore-wizard-unlocked">
          <p>Found it — choose a new password to finish restoring this codex.</p>
          <input
            type="password"
            data-testid="restore-wizard-new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password"
          />
          <input
            type="password"
            data-testid="restore-wizard-new-password-confirm"
            value={newPasswordConfirm}
            onChange={(e) => setNewPasswordConfirm(e.target.value)}
            placeholder="Confirm new password"
          />
          <div style={{ marginTop: 8 }}>
            <button
              type="button"
              data-testid="restore-wizard-new-password-submit"
              onClick={handleNewPasswordSubmit}
              disabled={newPasswordSubmitDisabled}
              style={primaryButtonStyle}
            >
              Restore codex
            </button>
          </div>
        </div>
      ) : null}

      {step === "importing" ? (
        <div data-testid="restore-wizard-importing" role="status">
          <p>Restoring your codex…</p>
          {renderProgress(progress)}
        </div>
      ) : null}

      {step === "imported" ? (
        <div data-testid="restore-wizard-imported">
          <p>Your codex has been restored.</p>
        </div>
      ) : null}

      {step === "import-error" ? (
        <div data-testid="restore-wizard-import-error" role="alert">
          <p>{importErrorMessage}</p>
          <button
            type="button"
            data-testid="restore-wizard-import-error-back"
            onClick={handleBackToUnlocked}
            style={secondaryButtonStyle}
          >
            Back
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default RestoreCodexWizard;
