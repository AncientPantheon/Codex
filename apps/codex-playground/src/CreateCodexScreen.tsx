// ============================================================================
// CreateCodexScreen — the minimal "create a brand-new codex" form (T4 of
// docs/work/codex-recovery-backup-tagging/plan.md).
//
// No file under `apps/` called `useCodexLifecycle()`'s `kickstart` before
// this task — there was no "create a brand-new codex" UI path in the
// playground at all, only "Load your Codex" (restore an existing encrypted
// backup). This is that path's minimal, real, clickable form half: a
// password + seed words pair, and a submit that kicks off kickstart + the
// Prime Arweave seed auto-install (wired by `App.tsx`'s `NewCodexSession`).
//
// PRESENTATIONAL + INJECTED (mirrors `ArweaveSeedsArea.tsx`'s own "reaches
// into NO store" discipline): this component owns ONLY its own form state —
// the password/words inputs — and never touches a hook, a store, or
// crypto itself. `onCreate` is the single seam; the host decides what
// happens with the typed values.
// ============================================================================

import { useState, useEffect, type FormEvent, type ReactElement } from "react";
import { isKoalaMnemonic } from "@ancientpantheon/codex-ouronet/codex-identity";

export interface CreateCodexScreenProps {
  /** Called with the typed password + seed words on submit. Never called
   *  with an empty password (the guard below never lets that through) — a
   *  `kickstart` call must never be seeded with an empty secret. */
  onCreate: (args: {
    password: string;
    words: string;
    /** "Restore Legacy" — true only when the typed words are a valid koala
     *  (BIP39) mnemonic AND the user actually ticked the box. Forwarded to
     *  `kickstartCodex` verbatim; the engine ignores it for non-koala words. */
    restoreLegacyKoalaSeed?: boolean;
  }) => void | Promise<void>;
  /** True while a create is in flight (kickstart + the ~6.7s Prime Arweave
   *  seed derivation) — disables the form so a second click can't race the
   *  first. */
  busy: boolean;
  /** The live in-progress label, surfaced as the button's own text WHILE
   *  `busy` — never a silent multi-second freeze. Omitted while idle. */
  progressLabel?: string | null;
  /** A secret-free error message from a failed create, rendered as an
   *  `alert`. */
  errorMessage?: string | null;
  /** Back to the load screen. Omitted hides the control entirely. */
  onCancel?: () => void;
}

/** A sensible, ready-to-click default so a dev can exercise the whole flow
 *  without first composing their own seed words — still fully editable. */
const DEFAULT_SEED_WORDS = "orbit lantern meadow cobalt granite ember";

export function CreateCodexScreen({
  onCreate,
  busy,
  progressLabel,
  errorMessage,
  onCancel,
}: CreateCodexScreenProps): ReactElement {
  const [password, setPassword] = useState("");
  const [words, setWords] = useState(DEFAULT_SEED_WORDS);
  // "Restore Legacy" (owner request, 2026-12-06). The option only exists for
  // words that are ALSO a valid koala (BIP39) mnemonic — detection lives in
  // `codex-ouronet` so this screen never needs to know koala is BIP39.
  const [isKoala, setIsKoala] = useState(false);
  const [restoreLegacy, setRestoreLegacy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void isKoalaMnemonic(words).then((koala) => {
      if (cancelled) return;
      setIsKoala(koala);
      // A tick that is no longer applicable is DROPPED, never carried: a
      // stale `true` would ask the engine to install a legacy seed for words
      // the user never saw the option for.
      if (!koala) setRestoreLegacy(false);
    });
    return () => {
      cancelled = true;
    };
  }, [words]);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    // Empty-secret guard — mirrors UnlockScreen's own: never seed kickstart
    // with an empty password, and never kickstart with no seed words either.
    if (password.length === 0 || words.trim().length === 0) {
      return;
    }
    void onCreate({
      password,
      words: words.trim(),
      restoreLegacyKoalaSeed: isKoala && restoreLegacy,
    });
  }

  return (
    <div className="cxpg-app cxpg-landing">
      <div className="cxpg-card">
        <div className="cxpg-logo" aria-hidden="true">
          ◈
        </div>
        <h1 className="cxpg-title">Create a new Codex</h1>
        <p className="cxpg-subtitle">
          Kickstarts a fresh codex AND installs its Prime Arweave seed
          automatically — derived from the same words as the new Prime
          Ouronet account, no separate step.
        </p>

        <form className="cxpg-form" onSubmit={handleSubmit}>
          <label htmlFor="new-codex-password" className="cxpg-field-label">
            Codex password
          </label>
          <input
            id="new-codex-password"
            className="cxpg-input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Set a password for this codex"
            autoComplete="new-password"
            disabled={busy}
          />

          <label htmlFor="new-codex-words" className="cxpg-field-label">
            Seed words
          </label>
          <textarea
            id="new-codex-words"
            className="cxpg-input"
            value={words}
            onChange={(event) => setWords(event.target.value)}
            placeholder="Space-separated seed words"
            rows={2}
            disabled={busy}
          />

          {errorMessage ? (
            <p className="cxpg-error" role="alert">
              {errorMessage}
            </p>
          ) : null}

          {/* "Restore Legacy" — the LAST step, offered only when the typed
              words are also valid koala (BIP39) seed words. A user whose
              ORIGINAL codex was made with these words has an on-chain Ouronet
              account keyed from that older derivation; without this they
              would have to add the koala seed by hand afterwards. */}
          {isKoala ? (
            <label
              htmlFor="restore-legacy-toggle"
              className="cxpg-field-label"
              style={{ display: "flex", gap: 8, alignItems: "flex-start", marginBottom: 12 }}
            >
              <input
                id="restore-legacy-toggle"
                data-testid="restore-legacy-toggle"
                type="checkbox"
                checked={restoreLegacy}
                onChange={(event) => setRestoreLegacy(event.target.checked)}
                disabled={busy}
              />
              <span>
                <strong>Restore Legacy</strong> — these words are also valid
                legacy (koala) seed words. Your existing Ouronet account&apos;s
                keys come from that older derivation. Tick this to also install
                your original seed as “Former Codex Prime Seed”, so this codex
                holds those keys too.
              </span>
            </label>
          ) : null}

          <button
            type="submit"
            className="cxpg-btn cxpg-btn--primary cxpg-btn--block"
            disabled={busy}
          >
            {busy ? (progressLabel ?? "Creating…") : "Create Codex"}
          </button>
        </form>

        {onCancel ? (
          <button
            type="button"
            className="cxpg-btn cxpg-btn--ghost cxpg-btn--sm"
            onClick={onCancel}
            disabled={busy}
          >
            Back
          </button>
        ) : null}

        <p className="cxpg-note">
          Your password and seed words never leave this device.
        </p>
      </div>
    </div>
  );
}
