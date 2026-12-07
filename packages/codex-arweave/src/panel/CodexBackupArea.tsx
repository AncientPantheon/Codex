// The CODEX-BACKUP area of the Arweave panel (arweave-upload-categories, T5).
//
// A small, separate component from `UploadArea.tsx`: backing up the codex
// itself is "back up the codex", not a file-picker flow, so it does not
// belong inside `UploadArea`'s file-selection UI and has its own dedicated
// entry point. A single "Back up codex to Arweave" button; on click, a
// MANDATORY confirm dialog renders `CODEX_BACKUP_PERMANENCE_WARNING` —
// DELIBERATELY a distinct constant/text from `UploadArea`'s
// `UPLOAD_PERMANENCE_WARNING`, naming the specific permanent-seed-lockin
// risk a codex backup carries (owner-reported bug, fixed: this text used to
// wrongly claim the CURRENT codex password was the long-term protection —
// it never is; see that constant's own doc comment for the real scheme). On
// confirm, the injected `getExportJson`
// getter is resolved FRESH (never at mount/render time — a click must
// always back up the codex's CURRENT state at the moment of the click, not
// a stale snapshot from an earlier render); a PIN-select phase then offers
// an opt-in, independently-switchable PIN toggle per wrap source (Master
// Seed, Standard Apollo) — toggling a source on renders `PinKeypad` (mode
// "set") to collect its PIN, and canceling that keypad simply turns the
// toggle back off without blocking the other source or the backup itself
// (`permaweb-pin-protection` T4). Only once the user proceeds past that
// phase is the injected `backupCodex` prop called, with the resolved export
// string and whichever PIN(s) were actually completed — this component does
// not know how to PRODUCE that export string (that is the consuming app's
// own export flow) or how to clear the codex's `dirty` flag (the consuming
// app's job, via whatever `backupCodex` closure wiring or subsequent
// success handling it chooses) — matching this package's
// existing dependency-injection pattern for every other panel area
// (`UploadArea.tsx`'s own `uploadAndTrack`/`uploadFilesAndTrack`/`openUrl`
// props). Mirrors `UploadArea.tsx`'s own idle/confirming/uploading/done/error
// phase-state-machine structure, extended with the "pin-select" phase above.
//
// Secret hygiene (N-06): the JWK never reaches this layer — `backupCodex` is
// injected and returns only a public data-item id. No key field is ever
// rendered.

import * as React from "react";
import { useState } from "react";

import { CODEX_BACKUP_PERMANENCE_WARNING } from "../library/constants.js";
import { PinKeypad } from "./PinKeypad.js";

/** The gold accent this package's own established visual language uses
 *  (`ArweaveAccountsArea.tsx`/`PureKeysArea.tsx`/`UploadWizard.tsx`'s own
 *  `ACCENT`) — this module's own local copy, following the same per-file
 *  convention every other panel area already uses (no shared/exported style
 *  helper exists across these components yet). */
const ACCENT = "#ceac5f";

/** The primary (filled-gold) action button — mirrors `UploadWizard.tsx`'s
 *  own `primaryButtonStyle()` exactly (solid `ACCENT` fill, near-black
 *  text). Used for "Back up codex to Arweave" and the permanence dialog's
 *  own "Confirm permanent backup" — the owner's own repeatedly-stated
 *  rejection of plain/default-styled buttons anywhere in this app, already
 *  applied elsewhere in this package. */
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

/** `primaryButtonStyle`'s disabled twin — mirrors `PinKeypad.tsx`'s own
 *  `primaryButtonDisabledStyle` exactly (same muted-gold/grey-text
 *  treatment). Used for "Continue" while a toggled-on PIN source hasn't
 *  finished its `PinKeypad` entry yet (`pinSelectIncomplete`). */
const primaryButtonDisabledStyle: React.CSSProperties = {
  ...primaryButtonStyle,
  cursor: "not-allowed",
  backgroundColor: "#4a4328",
  color: "#6b6b6b",
};

/** The outlined ("secondary") action button chrome — mirrors
 *  `UploadWizard.tsx`'s own `secondaryButtonStyle()` palette. Used for the
 *  permanence dialog's "Cancel". */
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

/** The idle-screen context lines (target/size/PIN hint) — plain, quiet
 *  text, distinct from the bold action buttons above. */
const contextLineStyle: React.CSSProperties = {
  fontSize: 12,
  color: "#888",
  margin: "0 0 8px 0",
};

/**
 * Owner report ("i dont know what button to press, where am at... this is
 * a mess"): the visible "Step N of 2 — <label>" heading for each numbered
 * step, reusing this codebase's own established wizard convention
 * (`LegacyPrimeMigrationWizard.tsx`'s "Step N of M" subtitle) — rendered
 * HERE, inside this component's own output, rather than via a modal
 * shell's `subtitle` prop, because `CodexBackupArea` is mounted two
 * different ways (wrapped in a `CodexModalShell` from `CodexIdPage.tsx`,
 * or inline with no modal wrapper at all from `ArweavePanel.tsx`) — only
 * one of those two mounts owns a modal shell to put a subtitle on.
 * Terminal screens (uploading/done/error) deliberately render NO step
 * label at all, mirroring that same convention's "finalize" step.
 */
const stepLabelStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: ACCENT,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  margin: "0 0 8px 0",
};

const eyeButtonStyle: React.CSSProperties = {
  ...secondaryButtonStyle,
  padding: "6px 10px",
  fontSize: 12,
};

/** The result `backupCodex` resolves — a public data-item id, nothing else. */
export interface CodexBackupResult {
  id: string;
}

export interface CodexBackupAreaProps {
  /** Resolves the codex's CURRENT export payload — called fresh, INSIDE the
   *  confirm handler, only after the user clicks confirm (never at mount or
   *  render time), so a backup always captures whatever's true at the
   *  moment of the click rather than a snapshot from an earlier render. The
   *  consuming app's own export flow produces this (this component does not
   *  know how to produce it, parse it, or interpret it; the resolved string
   *  is forwarded to `backupCodex` verbatim). */
  getExportJson: () => Promise<string>;
  /** Uploads the resolved export payload and resolves the resulting data-item id. This
   *  component does not clear the codex's `dirty` flag — that is the
   *  consuming app's job (via this closure or its own success handling).
   *
   *  Second, OPTIONAL `pins` parameter (`permaweb-pin-protection` T4): the
   *  PIN this component collected (via {@link PinKeypad}, mode "set") for
   *  each wrap source the user opted into, during the PIN-select phase
   *  rendered between the permanence confirm and this call. A source left
   *  toggled off is `undefined` in this object, never an empty string —
   *  this component never fabricates a PIN value. */
  backupCodex: (
    exportJson: string,
    pins?: { masterSeedPin?: string; standardApolloPin?: string },
    onEnvelopeProgress?: (done: number, total: number, stage: string) => void,
  ) => Promise<CodexBackupResult>;
  /** Whether the codex is currently locked. OPTIONAL and defaulting to
   *  unlocked, so existing mounts keep their behaviour.
   *
   *  Owner-reported 2026-12-06: with no lock check, the wizard ran an entire
   *  backup against a LOCKED codex and failed at the very end with "could not
   *  read this codex's envelope-wrap secrets right now (a locked codex or a
   *  transient reveal failure)" — raised deep inside `backupCodex`, AFTER the
   *  ~6.7 s eligibility re-derivation, and unable to tell those two causes
   *  apart. A backup is impossible without an unlocked codex, so this is
   *  checked FIRST. */
  isLocked?: boolean;
  /** Re-seals secrets sealed under a PREVIOUS password so they open under
   *  the codex's current one. OPTIONAL — when absent, the failure screen
   *  offers no repair.
   *
   *  Owner incident 2026-12-06: an unvalidated unlock cached a
   *  one-character password typo, and the structural migration run
   *  afterwards CREATED `arweaveSeeds[].wordsSecret` under it. Exactly one
   *  field of 105 sat on the wrong key, invisible until a backup touched
   *  it. The backup failure is where the owner finds out, so the repair
   *  belongs on that screen — not in a menu nobody would know to look in. */
  /** READ-ONLY scan for secrets that do not open under the codex's current
   *  password. OPTIONAL — absent means the idle screen offers no check.
   *
   *  Closes the DISCOVERY gap behind the 2026-12-06 incident: the stale
   *  field existed for six weeks and nothing surfaced it until a backup
   *  touched it mid-flight. Offered before the irreversible operation, so
   *  the finding arrives while nothing has been posted. */
  scanStaleSecrets?: (
    onProgress?: (done: number, total: number, stage: string) => void,
  ) => Promise<{ stale: Array<{ slice: string; id?: string; field: string }>; checked: number }>;
  resealStaleSecrets?: (
    previousPassword: string,
    onProgress?: (done: number, total: number, stage: string) => void,
  ) => Promise<{
    repaired: Array<{ slice: string; id?: string; field: string }>;
    stillStale: Array<{ slice: string; id?: string; field: string }>;
    alreadyCurrent: number;
  }>;
  /** Unlocks the codex with the supplied password. Resolves `true` when the
   *  password was correct (and the codex is now unlocked), `false` when it was
   *  not — the consuming app validates against real ciphertext
   *  (`verifyCodexPassword`) so a typo is rejected HERE, not 20 s later. */
  unlockCodex?: (password: string) => Promise<boolean>;
  /** Composes a healthy-gateway URL for a data-item id — the SAME seam
   *  `UploadArea.tsx`'s own `openUrl` prop follows. */
  openUrl: (id: string) => string;
  /**
   * Owner report ("I only have this ugly button, I don't see any detail —
   * not if it's for real or dry run"): the pool's current active endpoint
   * (`GatewayPool.getActiveEndpoint()`), OPTIONAL and purely for display —
   * shown as a target line on the idle screen so the user knows BEFORE
   * clicking whether this backup is headed to the real Arweave mainnet or
   * a local testbed. Omitted entirely (the default) renders no target
   * line at all, preserving `ArweavePanel.tsx`'s existing mount unchanged.
   */
  gatewayEndpoint?: string;
}

type CodexBackupPhase =
  | "idle"
  | "unlock"
  | "confirming"
  | "pin-select"
  | "uploading"
  | "done"
  | "error";

/** The most recent envelope-preparation progress report. `total === 0` means
 *  a named step with no internal granularity (a whole-blob seal, a PIN
 *  keygen) — rendered as a stage name, never as `done/0`. */
type EnvelopeProgress = { done: number; total: number; stage: string };

/** Local-loopback heuristic — the SAME one `local-permaweb-testbed`'s own
 *  gateway registration uses for "is this a local dry-run target." */
const LOCAL_ENDPOINT_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i;

/** Plain-language label for the idle screen's target line — real mainnet
 *  gets an explicit cost/permanence warning, a local endpoint gets an
 *  explicit "this is not real Arweave" reassurance. Never silent about
 *  which one it is. */
function describeGatewayTarget(endpoint: string): string {
  return LOCAL_ENDPOINT_PATTERN.test(endpoint)
    ? `Target: local testbed (${endpoint}) — zero cost, not real Arweave.`
    : `Target: real Arweave mainnet (${endpoint}) — costs real AR and cannot be undone.`;
}

export function CodexBackupArea(props: CodexBackupAreaProps): React.ReactElement {
  const { getExportJson, backupCodex, openUrl, gatewayEndpoint, isLocked, unlockCodex, resealStaleSecrets, scanStaleSecrets } =
    props;

  const [phase, setPhase] = useState<CodexBackupPhase>("idle");
  const [unlockPassword, setUnlockPassword] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [progress, setProgress] = useState<EnvelopeProgress | null>(null);
  const [repairPassword, setRepairPassword] = useState("");
  const [repairResult, setRepairResult] = useState<string | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [repairProgress, setRepairProgress] = useState<EnvelopeProgress | null>(null);
  // Owner report: "we need ... a view input typed keys with an eye button, so
  // that we dont type blind." A mistyped password is exactly what created the
  // mixed-password state these fields exist to repair, so typing blind here
  // is the worst place for it.
  const [revealUnlock, setRevealUnlock] = useState(false);
  const [revealRepair, setRevealRepair] = useState(false);
  const [result, setResult] = useState<CodexBackupResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Resolved once, at permanence-confirm time (never earlier), then carried
  // through the PIN-select phase below to the eventual `backupCodex` call —
  // the PIN-select phase must not re-resolve `getExportJson` a second time.
  const [pendingExportJson, setPendingExportJson] = useState<string | null>(null);

  // `permaweb-pin-protection` T4: the opt-in per-source PIN toggles. Each
  // source is independently switchable — toggling one off (either via its
  // own toggle or via PinKeypad's `onCancel`) always clears any PIN that
  // source had collected, so `backupCodex` never receives a stale PIN for a
  // source the user turned back off.
  const [masterSeedPinOn, setMasterSeedPinOn] = useState(false);
  const [masterSeedPin, setMasterSeedPin] = useState<string | undefined>(undefined);
  const [standardApolloPinOn, setStandardApolloPinOn] = useState(false);
  const [standardApolloPin, setStandardApolloPin] = useState<string | undefined>(undefined);

  const pending = phase === "uploading";

  /** The launcher. It stays mounted on the terminal screens, so it doubles as
   *  "start over" after a success or a failure — which means it must clear
   *  the finished run's state, not just change phase. Without the reset, a
   *  user restarting after a failed upload would silently re-enter Step 2
   *  with the previous run's PIN still attached: a PIN they cannot see and
   *  did not re-choose, about to be baked into a PERMANENT upload. */
  function onStart(): void {
    if (pending) return;
    resetToIdle();
    // Lock state is checked BEFORE anything else: a locked codex cannot
    // produce a backup, and discovering that at the END of the run (after the
    // eligibility derivation) is what made this unreadable for the owner.
    setPhase(isLocked === true ? "unlock" : "confirming");
  }

  /** Does this failure look like a secret sealed under another password?
   *  Matched on the attributed message `reencryptOneField` produces, so an
   *  unrelated failure (a gateway rejection, a fee cap) never offers a
   *  repair that could not possibly help. */
  const looksLikeStaleSecret =
    errorMessage !== null && /could not decrypt\s+\S+ while preparing the backup/i.test(errorMessage);

  async function onScan(): Promise<void> {
    if (scanning || scanStaleSecrets === undefined) return;
    setScanning(true);
    setScanResult(null);
    try {
      const report = await scanStaleSecrets();
      if (report.stale.length === 0) {
        setScanResult(
          `Checked ${report.checked} secrets — no secrets are sealed under a ` +
            `different password.`,
        );
        return;
      }
      const names = report.stale
        .map((r) => `${r.slice}${r.id === undefined ? "" : `[${r.id}]`}.${r.field}`)
        .join(", ");
      // States only what was OBSERVED, never a cause. An earlier version of
      // this codebase's error text asserted one ("sealed under an older
      // codex password by a previous password change") and was WRONG on the
      // real report, sending the investigation after the owner's keyring
      // instead of the password prompt.
      setScanResult(
        `Checked ${report.checked} secrets — ${report.stale.length} did not open ` +
          `under this codex's current password: ${names}. Backing up will fail ` +
          `on the first of these. If you know the password they were sealed ` +
          `under, the backup's failure screen can re-seal them.`,
      );
    } catch (err) {
      setScanResult(err instanceof Error ? err.message : "Check failed.");
    } finally {
      setScanning(false);
    }
  }

  async function onRepairSubmit(): Promise<void> {
    if (repairing || repairPassword.length === 0 || resealStaleSecrets === undefined) return;
    setRepairing(true);
    setRepairResult(null);
    setRepairProgress(null);
    try {
      const report = await resealStaleSecrets(repairPassword, (done, total, stage) =>
        setRepairProgress({ done, total, stage }),
      );
      if (report.repaired.length === 0) {
        setRepairResult(
          "That password did not open any of the affected secrets. Nothing was " +
            "changed. Try another password you may have used previously.",
        );
        return;
      }
      const names = report.repaired
        .map((r) => `${r.slice}${r.id === undefined ? "" : `[${r.id}]`}.${r.field}`)
        .join(", ");
      const remaining =
        report.stillStale.length === 0
          ? ""
          : ` ${report.stillStale.length} other field(s) still do not open — they were left untouched.`;
      setRepairResult(
        `Re-sealed ${report.repaired.length} field(s) under your current password: ` +
          `${names}.${remaining} You can run the backup again now.`,
      );
      // The previous attempt's "✗ Backup failed" is no longer the current
      // state — something WAS fixed. Leaving it up put a red failure banner
      // directly above a success line, which read as "nothing worked" (the
      // owner asked whether they had to close and relaunch the app).
      setErrorMessage(null);
      setPhase("idle");
    } catch (err) {
      setRepairResult(err instanceof Error ? err.message : "Repair failed.");
    } finally {
      // Cleared on EVERY path, not just success. `resealStaleSecrets` reaches
      // `getPassword()` (which throws on a TTL expiry) and `saveAll`, so a
      // throw here is realistic — and it is exactly the moment the user walks
      // away from the screen. A FORMER codex password left in component state
      // (and as the mounted input's `value`) stays reachable via DevTools, a
      // heap snapshot, or browser form-state restore until the next
      // `resetToIdle()`. Mirrors `onPinSelectContinue`'s own clear-on-both-
      // paths handling of a collected PIN.
      setRepairPassword("");
      // Re-mask on completion: a revealed secret must not linger on screen
      // after the one action that needed it.
      setRevealRepair(false);
      setRepairProgress(null);
      setRepairing(false);
    }
  }

  async function onUnlockSubmit(): Promise<void> {
    if (unlocking || unlockPassword.length === 0) return;
    setUnlockError(null);
    setUnlocking(true);
    try {
      const ok = (await unlockCodex?.(unlockPassword)) ?? false;
      if (!ok) {
        // Stay on this step. The password is NEVER echoed back into the
        // message — only the fact that it did not open the codex.
        setUnlockError(
          "Incorrect password — this codex could not be decrypted with it. " +
            "Check for a missing or extra character (including any trailing punctuation).",
        );
        return;
      }
      setUnlockPassword("");
      setPhase("confirming");
    } finally {
      setUnlocking(false);
    }
  }

  /** Full abort, all the way back to the launcher — resets every PIN
   *  selection too (a fresh "Back up codex to Arweave" click must start
   *  completely over, never resume stale toggles from an abandoned run). */
  function resetToIdle(): void {
    setPendingExportJson(null);
    setUnlockPassword("");
    setUnlockError(null);
    setProgress(null);
    setRepairPassword("");
    setRepairResult(null);
    setRepairProgress(null);
    setRevealUnlock(false);
    setRevealRepair(false);
    setMasterSeedPinOn(false);
    setMasterSeedPin(undefined);
    setStandardApolloPinOn(false);
    setStandardApolloPin(undefined);
    setPhase("idle");
  }

  function onCancelConfirm(): void {
    resetToIdle();
  }

  /** Step 2 → Step 1. Discards the resolved export (re-confirming re-
   *  resolves it fresh — the existing "always current at confirm time"
   *  guarantee survives Back navigation) but deliberately PRESERVES any
   *  already-set PIN toggle: glancing back at the warning shouldn't force
   *  re-entering a PIN you already typed. */
  function onBackToReview(): void {
    setPendingExportJson(null);
    setPhase("confirming");
  }

  async function onAcceptConfirm(): Promise<void> {
    setErrorMessage(null);
    try {
      // Resolved HERE, at confirm-time — never earlier — so the backup
      // always captures the codex's CURRENT state at the moment of the
      // click, not a value captured at whatever render produced this
      // closure.
      const exportJson = await getExportJson();
      setPendingExportJson(exportJson);
      setPhase("pin-select");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Codex backup failed.");
      setPhase("error");
    }
  }

  function onToggleMasterSeedPin(): void {
    setMasterSeedPinOn((prev) => !prev);
    setMasterSeedPin(undefined);
  }

  function onToggleStandardApolloPin(): void {
    setStandardApolloPinOn((prev) => !prev);
    setStandardApolloPin(undefined);
  }

  function onMasterSeedPinCancel(): void {
    setMasterSeedPinOn(false);
    setMasterSeedPin(undefined);
  }

  function onStandardApolloPinCancel(): void {
    setStandardApolloPinOn(false);
    setStandardApolloPin(undefined);
  }

  // A source toggled "on" but with no completed PinKeypad entry yet (the
  // keypad is still open, or was never finished) must never be allowed
  // through — the toggle's own label already tells the user that source
  // is "PIN protected", and letting Continue proceed anyway would silently
  // fall back to that source's unprotected Default wrap while the UI still
  // claims PIN protection (review finding, permaweb-pin-protection).
  const pinSelectIncomplete =
    (masterSeedPinOn && masterSeedPin === undefined) ||
    (standardApolloPinOn && standardApolloPin === undefined);

  async function onPinSelectContinue(): Promise<void> {
    if (pendingExportJson === null || pinSelectIncomplete) return;
    setPhase("uploading");
    setErrorMessage(null);
    setProgress(null);
    try {
      const res = await backupCodex(
        pendingExportJson,
        { masterSeedPin, standardApolloPin },
        // Envelope PREPARATION progress — the phase that dominates the wall
        // clock (~105 PBKDF2-SHA512/600k derivations on a real codex, plus a
        // ~6.7 s RSA-4096 eligibility derivation) and that used to render as
        // a static "Backing up…" with no way to tell work from a hang.
        (done, total, stage) => setProgress({ done, total, stage }),
      );
      // Never outlive the one call that needed them — a plaintext PIN has
      // no reason to stay in component state once backupCodex has settled
      // (review finding, permaweb-pin-protection).
      setMasterSeedPin(undefined);
      setStandardApolloPin(undefined);
      setResult(res);
      setPhase("done");
    } catch (err) {
      setMasterSeedPin(undefined);
      setStandardApolloPin(undefined);
      setErrorMessage(err instanceof Error ? err.message : "Codex backup failed.");
      setPhase("error");
    }
  }

  return (
    <div data-testid="codex-backup-area">
      {gatewayEndpoint !== undefined ? (
        <p data-testid="codex-backup-target" style={contextLineStyle}>
          {describeGatewayTarget(gatewayEndpoint)}
        </p>
      ) : null}
      <p data-testid="codex-backup-size-hint" style={contextLineStyle}>
        Uploads your entire encrypted codex (keys, seeds, settings) — typically a few KB.
      </p>
      <p data-testid="codex-backup-pin-hint" style={contextLineStyle}>
        You can optionally protect this backup with a PIN on the next screen.
      </p>
      {/* Survives the error phase being cleared: a successful repair drops
          the failure panel, and its own result must not vanish with it. */}
      {repairResult !== null ? (
        <p data-testid="codex-backup-repair-result" style={contextLineStyle}>
          {repairResult}
        </p>
      ) : null}

      {scanStaleSecrets !== undefined ? (
        <div style={{ marginBottom: 8 }}>
          <button
            type="button"
            data-testid="codex-backup-scan"
            disabled={scanning}
            onClick={() => {
              void onScan();
            }}
            style={secondaryButtonStyle}
          >
            {scanning ? "Checking secrets…" : "Check secrets before backing up"}
          </button>
          {scanResult !== null ? (
            <p data-testid="codex-backup-scan-result" style={contextLineStyle}>
              {scanResult}
            </p>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        data-testid="codex-backup-start"
        disabled={pending}
        onClick={onStart}
        style={primaryButtonStyle}
      >
        Back up codex to Arweave
      </button>

      {phase === "unlock" ? (
        <div data-testid="codex-backup-unlock">
          <p data-testid="codex-backup-step-label" style={stepLabelStyle}>
            Unlock required — the backup cannot be prepared while locked
          </p>
          <p style={contextLineStyle}>
            Backing up re-seals every secret in this codex, which requires
            decrypting them first. Enter your codex password to continue.
          </p>
          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            <input
              data-testid="codex-backup-unlock-input"
              type={revealUnlock ? "text" : "password"}
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              placeholder="Codex password"
              autoComplete="current-password"
              style={{
                flex: 1,
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid #262626",
                backgroundColor: "#0a0a0a",
                color: "#ddd",
                fontSize: 13,
              }}
            />
            <button
              type="button"
              data-testid="codex-backup-unlock-reveal"
              aria-pressed={revealUnlock}
              aria-label={revealUnlock ? "Hide password" : "Show password"}
              onClick={() => setRevealUnlock((v) => !v)}
              style={eyeButtonStyle}
            >
              {revealUnlock ? "Hide" : "Show"}
            </button>
          </div>
          {unlockError !== null ? (
            <p role="alert" style={{ ...contextLineStyle, color: "#f0a0a0" }}>
              {unlockError}
            </p>
          ) : null}
          <button
            type="button"
            data-testid="codex-backup-unlock-submit"
            disabled={unlocking}
            onClick={() => {
              void onUnlockSubmit();
            }}
            style={unlocking ? primaryButtonDisabledStyle : primaryButtonStyle}
          >
            {unlocking ? "Checking…" : "Unlock and continue"}
          </button>
          <button
            type="button"
            data-testid="codex-backup-unlock-cancel"
            onClick={resetToIdle}
            style={secondaryButtonStyle}
          >
            Cancel
          </button>
        </div>
      ) : null}

      {phase === "confirming" ? (
        <div data-testid="codex-backup-permanence-confirm" role="alertdialog">
          <p data-testid="codex-backup-step-label" style={stepLabelStyle}>
            Step 1 of 2 — Review &amp; Confirm
          </p>
          <p>{CODEX_BACKUP_PERMANENCE_WARNING}</p>
          <button
            type="button"
            data-testid="codex-backup-permanence-accept"
            onClick={() => {
              void onAcceptConfirm();
            }}
            style={primaryButtonStyle}
          >
            Confirm permanent backup
          </button>
          <button
            type="button"
            data-testid="codex-backup-permanence-cancel"
            onClick={onCancelConfirm}
            style={secondaryButtonStyle}
          >
            Cancel
          </button>
        </div>
      ) : null}

      {phase === "pin-select" ? (
        <div data-testid="codex-backup-pin-select">
          <p data-testid="codex-backup-step-label" style={stepLabelStyle}>
            Step 2 of 2 — Protect with a PIN (optional)
          </p>
          <p>Optionally protect either source with its own PIN before backing up.</p>

          <div>
            <button
              type="button"
              data-testid="codex-backup-pin-toggle-masterseed"
              aria-pressed={masterSeedPinOn}
              onClick={onToggleMasterSeedPin}
              style={masterSeedPinOn ? primaryButtonStyle : secondaryButtonStyle}
            >
              {masterSeedPinOn ? "Master Seed: PIN protected" : "Protect Master Seed with a PIN?"}
            </button>
            {masterSeedPinOn && masterSeedPin === undefined ? (
              <PinKeypad
                mode="set"
                sourceLabel="Master Seed"
                onComplete={setMasterSeedPin}
                onCancel={onMasterSeedPinCancel}
              />
            ) : null}
          </div>

          <div>
            <button
              type="button"
              data-testid="codex-backup-pin-toggle-standardapollo"
              aria-pressed={standardApolloPinOn}
              onClick={onToggleStandardApolloPin}
              style={standardApolloPinOn ? primaryButtonStyle : secondaryButtonStyle}
            >
              {standardApolloPinOn
                ? "Standard Apollo: PIN protected"
                : "Protect Standard Apollo with a PIN?"}
            </button>
            {standardApolloPinOn && standardApolloPin === undefined ? (
              <PinKeypad
                mode="set"
                sourceLabel="Standard Apollo"
                onComplete={setStandardApolloPin}
                onCancel={onStandardApolloPinCancel}
              />
            ) : null}
          </div>

          <button
            type="button"
            data-testid="codex-backup-pin-continue"
            disabled={pinSelectIncomplete}
            onClick={() => {
              void onPinSelectContinue();
            }}
            style={pinSelectIncomplete ? primaryButtonDisabledStyle : primaryButtonStyle}
          >
            Continue
          </button>
          <button
            type="button"
            data-testid="codex-backup-pin-back"
            onClick={onBackToReview}
            style={secondaryButtonStyle}
          >
            Back
          </button>
          <button
            type="button"
            data-testid="codex-backup-pin-cancel"
            onClick={resetToIdle}
            style={secondaryButtonStyle}
          >
            Cancel
          </button>
        </div>
      ) : null}

      {pending ? (
        <div data-testid="codex-backup-progress" role="status">
          <p data-testid="codex-backup-progress-stage" style={contextLineStyle}>
            {progress === null ? "Preparing the backup…" : progress.stage}
          </p>
          {progress !== null && progress.total > 0 ? (
            <div
              data-testid="codex-backup-progress-bar"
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
              }}
            >
              <div
                style={{
                  width: `${Math.round((progress.done / progress.total) * 100)}%`,
                  height: "100%",
                  backgroundColor: ACCENT,
                }}
              />
            </div>
          ) : null}
          {progress !== null && progress.total > 0 ? (
            <p style={contextLineStyle}>
              {progress.done} of {progress.total}
            </p>
          ) : null}
        </div>
      ) : null}

      {phase === "done" && result ? (
        <div data-testid="codex-backup-result">
          <p style={{ fontWeight: 700, color: "#7ee2a0" }}>✓ Backup complete</p>
          <p>{result.id}</p>
          <a href={openUrl(result.id)}>Open on the permaweb</a>
        </div>
      ) : null}

      {phase === "error" ? (
        <div data-testid="codex-backup-error" role="alert">
          <p style={{ fontWeight: 700, color: "#f0a0a0" }}>✗ Backup failed</p>
          <p>{errorMessage}</p>

          {looksLikeStaleSecret && resealStaleSecrets !== undefined ? (
            <div data-testid="codex-backup-repair" style={{ marginTop: 12 }}>
              <p style={contextLineStyle}>
                That secret is sealed under a different password than this
                codex currently uses — typically one written while the codex
                was unlocked with a mistyped password. Enter that PREVIOUS
                password below: it is used only to UNSEAL the affected
                secret, which is then re-sealed under this codex&apos;s
                CURRENT password. The password you type here does not become
                your codex password, and nothing else is touched.
              </p>
              <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                <input
                  data-testid="codex-backup-repair-input"
                  type={revealRepair ? "text" : "password"}
                  value={repairPassword}
                  onChange={(e) => setRepairPassword(e.target.value)}
                  placeholder="Previous codex password (used to unseal)"
                  autoComplete="off"
                  style={{
                    flex: 1,
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: "1px solid #262626",
                    backgroundColor: "#0a0a0a",
                    color: "#ddd",
                    fontSize: 13,
                  }}
                />
                <button
                  type="button"
                  data-testid="codex-backup-repair-reveal"
                  aria-pressed={revealRepair}
                  aria-label={revealRepair ? "Hide password" : "Show password"}
                  onClick={() => setRevealRepair((v) => !v)}
                  style={eyeButtonStyle}
                >
                  {revealRepair ? "Hide" : "Show"}
                </button>
              </div>
              <button
                type="button"
                data-testid="codex-backup-repair-submit"
                disabled={repairing}
                onClick={() => {
                  void onRepairSubmit();
                }}
                style={repairing ? primaryButtonDisabledStyle : primaryButtonStyle}
              >
                {repairing ? "Unsealing…" : "Unseal with this password"}
              </button>
              {repairProgress !== null && repairProgress.total > 0 ? (
                <div style={{ marginTop: 8 }}>
                  <p data-testid="codex-backup-repair-stage" style={contextLineStyle}>
                    Checking {repairProgress.stage} — {repairProgress.done} of{" "}
                    {repairProgress.total}
                  </p>
                  <div
                    data-testid="codex-backup-repair-progress"
                    role="progressbar"
                    aria-valuenow={repairProgress.done}
                    aria-valuemin={0}
                    aria-valuemax={repairProgress.total}
                    style={{
                      width: "100%",
                      height: 6,
                      borderRadius: 999,
                      backgroundColor: "#1a1a1a",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.round((repairProgress.done / repairProgress.total) * 100)}%`,
                        height: "100%",
                        backgroundColor: ACCENT,
                      }}
                    />
                  </div>
                </div>
              ) : null}

            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default CodexBackupArea;
