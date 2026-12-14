/**
 * ChangePasswordCard — token-styled change-password affordance.
 *
 * The package does NOT own codex-password rotation: re-encrypting every
 * secret under a new password is a crypto operation the consumer performs
 * (OuronetUI's ChangePasswordModal does this against its own wallet-context).
 * This card owns only the FORM + validation, then delegates the validated
 * pair to the `onChangePassword` seam — the same consumer-seam pattern the
 * Phase-14 tabs used. It also exposes `lock()` from `useCodexAuth` so the
 * user can drop the cached password without rotating it.
 *
 * Two things the card DOES own about the wait and its aftermath, both from
 * the 2026-12-14 report:
 *   - PROGRESS — the reporter it passes to `onChangePassword` now accepts the
 *     engine's `(done, total, stage)` and draws a DETERMINATE bar, because
 *     the real operation is ~2 PBKDF2-SHA512/600k derivations per secret
 *     field and "submitting, nothing happens" was a minutes-long motionless
 *     wait, not a hang. The original `(step)` string shape still works and
 *     still renders the text line alone.
 *   - RECOVERY — when the seam rejects, an optional `renderRecovery` slot is
 *     rendered under the error with the thrown error OBJECT, so a consumer
 *     can offer real repairs in place (codex-ouronet's
 *     `SkippedSecretRecoveryPanel`) instead of the dead end the message used
 *     to be. The card itself interprets nothing — it holds no value-level
 *     Ouronet import by contract.
 *
 * Styled exclusively via `--codex-*` tokens.
 */

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useCodexAuth } from "../../hooks/useCodexAuth.js";
import { useRequestLogout } from "../../hooks/useRequestLogout.js";

export interface ChangePasswordPayload {
  currentPassword: string;
  newPassword: string;
}

/** A field that was sealed under some OTHER password and which the NEW
 *  password turned out to open, so the change repaired it in passing. */
export interface ChangePasswordRepairedField {
  /** Human-readable location, e.g. `arweaveSeeds[as1].wordsSecret`. The card
   *  renders it verbatim and never parses it — codex-ui holds no value-level
   *  Ouronet import, so the seam formats it. It is a field PATH and never
   *  contains a secret. */
  readonly where: string;
}

/** What a SUCCESSFUL change has to say for itself.
 *
 *  Returning this is OPTIONAL and additive — a seam that resolves `void`
 *  behaves exactly as before. It exists because a change can succeed AND have
 *  silently rescued a field that was sealed under a different password: with
 *  nothing skipped there is no error to throw, so without this the user is
 *  told plain "success" and never learns a stray field was repaired. The
 *  owner asked for that case to be reported by name. */
export interface ChangePasswordOutcome {
  readonly repaired?: readonly ChangePasswordRepairedField[];
}

/**
 * The progress reporter the card hands to `onChangePassword`.
 *
 * CANONICAL SHAPE: `(done, total, stage)`. That is what the engine actually
 * emits (`changeCodexPassword` → `rekeyCodex`), `total` is fixed before the
 * walk begins, and it is the only shape that can drive a DETERMINATE bar —
 * which is what the 2026-12-14 report ("submitting, nothing happens") needed:
 * a change-password is ~2 PBKDF2-SHA512/600k derivations per secret field, so
 * on a real codex (~105 fields) the wait is minutes long and the owner's only
 * question is how much is left. `stage` is a field PATH
 * (`arweaveSeeds[as1].wordsSecret`) and never a secret value.
 *
 * `(step)` is the ORIGINAL 2026-10-15 shape and stays supported verbatim: a
 * consumer with no total renders the same indeterminate text line it always
 * did, never a fake 0%-forever bar. Widening, not replacing — every existing
 * caller keeps working untouched.
 */
export interface ChangePasswordProgressReporter {
  (done: number, total: number, stage: string): void;
  (step: string): void;
}

/** What the card last heard. `total` absent ⇒ indeterminate (text only). */
interface ChangePasswordProgress {
  stage: string;
  done?: number;
  total?: number;
}

/** One reporter satisfying both shapes. The single cast is the price of
 *  accepting two call signatures behind one closure; the branch below is the
 *  whole implementation. */
function createProgressReporter(
  onReport: (progress: ChangePasswordProgress) => void,
): ChangePasswordProgressReporter {
  return ((first: number | string, total?: number, stage?: string) => {
    if (typeof first === "string") {
      onReport({ stage: first });
      return;
    }
    onReport({ done: first, total, stage: stage ?? "" });
  }) as ChangePasswordProgressReporter;
}

export interface ChangePasswordCardProps {
  /** Consumer seam — re-encrypts the codex under `newPassword`. The card
   *  hands over a validated pair; the consumer owns the crypto + persistence.
   *  When omitted, the card renders but the submit button is disabled.
   *
   *  The second parameter, `onProgress`, is OPTIONAL and purely additive —
   *  a real downstream consumer (OuronetUI) already had this exact shape on
   *  its own internal `upgradeCodexEncryption(password, onProgress?)`, and
   *  reported a permanently-stuck "Submitting…" with no way to tell a real
   *  hang apart from a dead UI. This card's own try/catch/finally was
   *  already correct (busy always clears once the returned promise settles,
   *  success or failure) — the actual gap was that a MULTI-SECRET
   *  re-encryption can legitimately take a while, with zero feedback. Call
   *  `onProgress(step)` as many times as you like while re-encrypting; the
   *  card shows the latest string. A consumer that ignores the second
   *  argument behaves exactly as before — no progress line ever renders.
   *
   *  The reporter now accepts the engine's canonical `(done, total, stage)`
   *  as well as the original `(step)` — see
   *  {@link ChangePasswordProgressReporter} for which is which and why both
   *  exist. A three-argument report additionally renders a determinate BAR. */
  onChangePassword?: (
    payload: ChangePasswordPayload,
    onProgress?: ChangePasswordProgressReporter,
  ) => Promise<ChangePasswordOutcome | void> | ChangePasswordOutcome | void;
  /** OPTIONAL recovery slot, rendered INSIDE the open form directly under the
   *  error line when `onChangePassword` rejects — and never otherwise.
   *
   *  WHY A SLOT: a partial change (`changeCodexPassword` leaving one secret
   *  sealed under a different password) used to end at "contact support",
   *  with no action available. The repairs that fix it are codex-specific
   *  (per-field consequence, candidate-password re-seal, dropping an optional
   *  record) and this package holds NO value-level Ouronet import by
   *  contract, so the card cannot interpret the report itself. It hands the
   *  consumer the error OBJECT it caught — not just the message — because the
   *  panel needs the typed skip payload that rides on it.
   *
   *  Cleared whenever the form is reset (Cancel, or a later successful
   *  submit), so a stale report never outlives the attempt that produced it.
   *  Omitting this prop reproduces the previous behaviour exactly: the error
   *  line alone. */
  renderRecovery?: (error: unknown) => React.ReactNode;
  /** Minimum new-password length the form enforces before delegating.
   *  Defaults to 8 (matches OuronetUI). */
  minLength?: number;
  className?: string;
}

const inputStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  marginTop: "4px",
  padding: "8px 12px",
  borderRadius: "var(--codex-radius)",
  backgroundColor: "var(--codex-surface)",
  border: "1px solid var(--codex-border)",
  color: "var(--codex-text)",
};

const labelStyle: React.CSSProperties = {
  fontSize: "12px",
  color: "var(--codex-text-dim)",
};

const toggleButtonStyle: React.CSSProperties = {
  position: "absolute",
  right: "8px",
  top: "50%",
  transform: "translateY(calc(-50% + 7px))",
  background: "none",
  border: "none",
  padding: "2px 4px",
  // The toggle is an ICON now, not the words "Show"/"Hide" (owner request).
  // `aria-label` still carries the full sentence, which is what every test
  // and every screen reader selects on — so the visible affordance changed
  // and the accessible name did not.
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  lineHeight: 0,
  color: "var(--codex-text-dim)",
  cursor: "pointer",
};

/** A password `<input>` with its own independent show/hide toggle — a user
 *  revealing one field (e.g. New, to confirm it was typed correctly) should
 *  not also reveal Current or Confirm.
 *
 *  The toggle renders an EYE ICON (open = hidden, struck-through = revealed),
 *  not the words "Show"/"Hide". The button's `aria-label` still carries the
 *  full sentence ("Show current password" / "Hide current password"), which
 *  is the test/UX seam every spec selects on and what a screen reader
 *  announces — so the visible affordance changed and the accessible name did
 *  not. The icon is `aria-hidden` so the name is not announced twice. */
function ToggleablePasswordField({
  label,
  ariaLabel,
  value,
  onChange,
  show,
  onToggleShow,
}: {
  label: string;
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
  show: boolean;
  onToggleShow: () => void;
}) {
  return (
    <label style={labelStyle}>
      {label}
      <div style={{ position: "relative" }}>
        <input
          type={show ? "text" : "password"}
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={{ ...inputStyle, paddingRight: "34px" }}
        />
        <button
          type="button"
          aria-label={`${show ? "Hide" : "Show"} ${ariaLabel.toLowerCase()}`}
          onClick={onToggleShow}
          style={toggleButtonStyle}
        >
          {show
            ? <EyeOff aria-hidden="true" style={{ width: 16, height: 16 }} />
            : <Eye aria-hidden="true" style={{ width: 16, height: 16 }} />}
        </button>
      </div>
    </label>
  );
}

export function ChangePasswordCard({
  onChangePassword,
  renderRecovery,
  minLength = 8,
  className,
}: ChangePasswordCardProps) {
  const { lock } = useCodexAuth();
  const requestLogout = useRequestLogout();

  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The thrown error OBJECT, kept alongside its message: the recovery slot is
  // handed the real error because the panel reads a typed payload off it
  // (the skipped-secret list), which a formatted string cannot carry.
  const [failure, setFailure] = useState<unknown>(null);
  const [repaired, setRepaired] = useState<readonly ChangePasswordRepairedField[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ChangePasswordProgress | null>(null);
  // Three INDEPENDENT reveal toggles — a user may want to confirm New/Confirm
  // match without re-revealing Current, so this is deliberately not one
  // shared "show all" flag.
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const reset = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
    setFailure(null);
    setRepaired([]);
    setBusy(false);
    setProgress(null);
    setShowCurrent(false);
    setShowNext(false);
    setShowConfirm(false);
  };

  const validate = (): string | null => {
    if (!current) return "Enter your current password.";
    if (!next) return "Enter a new password.";
    if (next.length < minLength)
      return `New password must be at least ${minLength} characters.`;
    if (next !== confirm) return "New passwords do not match.";
    if (current === next)
      return "New password must be different from the current password.";
    return null;
  };

  const handleSubmit = async () => {
    const err = validate();
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setFailure(null);
    setRepaired([]);
    if (!onChangePassword) return;
    setBusy(true);
    setProgress(null);
    try {
      const outcome = await onChangePassword(
        { currentPassword: current, newPassword: next },
        createProgressReporter(setProgress),
      );
      const rescued = outcome?.repaired ?? [];
      if (rescued.length > 0) {
        // SUCCESS, but not silently. Nothing was skipped — every secret is on
        // the new password — yet one was sealed under a DIFFERENT password and
        // the new one happened to open it. Closing the form here would be the
        // old failure mode inverted: the user is told everything is fine and
        // never learns a stray field existed, which is exactly the state that
        // went unnoticed for six weeks after the 2026-12-06 typo incident.
        setRepaired(rescued);
        setBusy(false);
        setProgress(null);
        return;
      }
      setOpen(false);
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to change password.");
      setFailure(e);
      setBusy(false);
      setProgress(null);
    }
  };

  // A determinate bar needs a denominator. The engine fixes `total` BEFORE
  // the walk (so the bar never re-scales mid-flight, which reads as a stall);
  // a single-string reporter has none, and gets the text line only.
  const determinate =
    typeof progress?.total === "number" && progress.total > 0 && typeof progress.done === "number";
  const percent = determinate
    ? Math.min(100, Math.round((progress!.done! / progress!.total!) * 100))
    : 0;

  return (
    <div
      className={className}
      style={{
        borderRadius: "var(--codex-radius)",
        border: "1px solid var(--codex-border)",
        backgroundColor: "var(--codex-surface-2)",
        padding: "16px",
        display: "flex",
        flexDirection: "column",
        gap: "12px",
        alignItems: "center",
        textAlign: "center",
        fontFamily: "var(--codex-font)",
        color: "var(--codex-text)",
      }}
    >
      <div>
        <p style={{ fontSize: "14px", fontWeight: 600 }}>Change Password</p>
        <p
          style={{
            fontSize: "11px",
            marginTop: "4px",
            color: "var(--codex-text-dim)",
          }}
        >
          Update the codex encryption password
        </p>
      </div>

      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          style={{
            width: "100%",
            marginTop: "auto",
            padding: "8px 16px",
            borderRadius: "var(--codex-radius)",
            cursor: "pointer",
            backgroundColor: "transparent",
            color: "var(--codex-text)",
            border: "1px solid var(--codex-border)",
            fontWeight: 600,
          }}
        >
          Change Password
        </button>
      ) : (
        <div
          style={{
            width: "100%",
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            textAlign: "left",
          }}
        >
          <ToggleablePasswordField
            label="Current Password"
            ariaLabel="Current password"
            value={current}
            onChange={setCurrent}
            show={showCurrent}
            onToggleShow={() => setShowCurrent((s) => !s)}
          />
          <ToggleablePasswordField
            label="New Password"
            ariaLabel="New password"
            value={next}
            onChange={setNext}
            show={showNext}
            onToggleShow={() => setShowNext((s) => !s)}
          />
          <ToggleablePasswordField
            label="Confirm New Password"
            ariaLabel="Confirm new password"
            value={confirm}
            onChange={setConfirm}
            show={showConfirm}
            onToggleShow={() => setShowConfirm((s) => !s)}
          />

          {error && (
            <p style={{ fontSize: "11px", color: "var(--codex-error)" }}>
              {error}
            </p>
          )}

          {busy && progress && (
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "8px",
                  fontSize: "11px",
                  color: "var(--codex-text-dim)",
                }}
              >
                {/* The stage is a field PATH, never a secret value — safe to
                    show, and the only thing that tells an owner the walk is
                    moving rather than wedged. */}
                <span data-testid="change-password-progress">{progress.stage}</span>
                {determinate && (
                  <span data-testid="change-password-progress-count">
                    {progress.done} / {progress.total}
                  </span>
                )}
              </div>
              {determinate && (
                <div
                  role="progressbar"
                  aria-label="Password change progress"
                  aria-valuemin={0}
                  aria-valuemax={progress.total}
                  aria-valuenow={progress.done}
                  style={{
                    height: "4px",
                    width: "100%",
                    borderRadius: "999px",
                    backgroundColor: "var(--codex-surface)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    data-testid="change-password-progress-fill"
                    style={{
                      height: "100%",
                      width: `${percent}%`,
                      backgroundColor: "var(--codex-accent)",
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {repaired.length > 0 && (
            <div
              role="status"
              data-testid="change-password-repaired"
              style={{
                border: "1px solid var(--codex-border)",
                borderRadius: "var(--codex-radius)",
                padding: "10px 12px",
                fontSize: "12px",
                lineHeight: 1.5,
                color: "var(--codex-text)",
              }}
            >
              <strong>Password changed.</strong>{" "}
              {repaired.length === 1 ? "One field was" : `${repaired.length} fields were`}{" "}
              sealed under a different password, and your new password opened{" "}
              {repaired.length === 1 ? "it" : "them"} — so{" "}
              {repaired.length === 1 ? "it has" : "they have"} been repaired and{" "}
              {repaired.length === 1 ? "now uses" : "now use"} the new password
              like everything else. Nothing is outstanding.
              <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
                {repaired.map((r) => (
                  <li key={r.where} style={{ fontFamily: "var(--codex-mono, monospace)" }}>
                    {r.where}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {failure !== null && renderRecovery ? renderRecovery(failure) : null}

          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={busy || !onChangePassword}
              style={{
                flex: 1,
                padding: "8px 16px",
                borderRadius: "var(--codex-radius)",
                fontWeight: 600,
                cursor: busy ? "default" : "pointer",
                backgroundColor: "var(--codex-accent)",
                color: "var(--codex-bg)",
                border: "none",
                opacity: busy || !onChangePassword ? 0.5 : 1,
              }}
            >
              {busy ? "Submitting…" : "Submit"}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                reset();
              }}
              style={{
                padding: "8px 16px",
                borderRadius: "var(--codex-radius)",
                cursor: "pointer",
                backgroundColor: "transparent",
                color: "var(--codex-text)",
                border: "1px solid var(--codex-border)",
              }}
            >
              Cancel
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              // Same save-reminder gate CodexLockControl's "Lock Codex"
              // button uses — a UX convenience checkpoint only (see
              // SESSION_LIFECYCLE_CONTRACT.md), never a block.
              void requestLogout().then((outcome) => {
                if (outcome !== "cancelled") lock();
              });
            }}
            style={{
              alignSelf: "flex-start",
              background: "none",
              border: "none",
              padding: 0,
              fontSize: "11px",
              color: "var(--codex-text-dim)",
              cursor: "pointer",
              textDecoration: "underline",
            }}
          >
            Lock codex now
          </button>
        </div>
      )}
    </div>
  );
}

export default ChangePasswordCard;
