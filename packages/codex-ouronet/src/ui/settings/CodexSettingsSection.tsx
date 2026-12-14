/**
 * CodexSettingsSection — the Ouronet-side aggregator that fills codex-ui's
 * chain-generic <CodexSettingsSectionShell> with the concrete settings cards +
 * the zbom-specific subtab taxonomy.
 *
 * The D5 carve moved the pure-layout pill-subtab bar + active-subtab switching
 * state into codex-ui's <CodexSettingsSectionShell>; this aggregator STAYS
 * Ouronet-side (it owns the Ouronet card taxonomy — the Operations/Debouncer/
 * Read-Functions subtabs are zbom-specific, and it statically imports the STAY
 * zbom cards + the @stoachain-edged CodexInfoCard/EncryptionCard). It injects
 * the whole `{subtabs, cards}` set through the shell's `subtabs` slot.
 *
 * MOVE cards (no chain edge) are imported from @ancientpantheon/codex-ui/ui; the
 * five STAY cards (the three zbom cards + CodexInfoCard + EncryptionCard, C4) are
 * imported locally. The public props (onChangePassword / onUpgradeEncryption /
 * consumerName / initialTab / className) stay byte-stable (N-04) — the only
 * change is that `onChangePassword` may now additionally receive the card's
 * progress reporter as an optional SECOND parameter, which a host seam
 * declared with one parameter is free to ignore.
 *
 * It also owns the password-change AFTERMATH: the default seam forwards that
 * reporter to `changeCodexPassword` (it used to drop it) and, when the change
 * leaves a secret sealed under a different password, feeds the skip report
 * into <SkippedSecretRecoveryPanel> through the card's `renderRecovery` slot
 * — the per-field consequence plus the two real repairs, in place of the
 * "contact support" dead end
 * (docs/work/password-change-skipped-secret-recovery/design.md).
 *
 * The Google Drive sync card is intentionally excluded (it stays
 * redux/localStorage-bound in OuronetUI). The card-owned consumer seams
 * (`onChangePassword`, `onUpgradeEncryption`) thread through as section props —
 * the package never re-encrypts or rotates passwords itself; it delegates to the
 * host app. All visual structure uses `--codex-*` tokens.
 */

import { type CSSProperties, useCallback, useState } from "react";
import { Wrench, Globe, Timer, Eye, ShieldCheck, Fingerprint, Settings2 } from "lucide-react";
import { useCodexStore } from "../../provider/index.js";
import type { CodexStoreState } from "../../state/store.js";
import { CodexPasswordChangeIncompleteError } from "../../errors/types.js";
import {
  describeSecretConsequence,
  describeSecretLocation,
  type SecretConsequence,
  type SecretLocation,
  type RekeyRepair,
} from "../../rekey/index.js";
import {
  ChangePasswordCard,
  type ChangePasswordPayload,
  DownloadCodexCard,
  ExperimentalCurvesCard,
  CodexIdentityCard,
  CodexGuardCard,
  ConsumerSettingsCard,
  PasswordCacheCard,
  GasSettingsCard,
  ObservationalCodexIdSettings,
  NetworkSettingsCard,
  type NetworkUrlPreset,
  PythiaConnectorCard,
} from "@ancientpantheon/codex-ui/ui";
import type { CodexSettingsSubtab } from "@ancientpantheon/codex-ui/ui";
import { CodexSettingsSectionShell } from "@ancientpantheon/codex-ui/ui";
import type { NetworkSettingsModel } from "@ancientpantheon/codex-core";
import { CodexInfoCard } from "./CodexInfoCard.js";
import { EncryptionCard } from "./EncryptionCard.js";
import { ZbomSettingsCard } from "./ZbomSettingsCard.js";
import { DebouncerSettingsCard } from "./DebouncerSettingsCard.js";
import { ReadFunctionsCard } from "./ReadFunctionsCard.js";

/**
 * The injected connection-layer config for the optional Network tab. The Codex
 * itself holds no connections — the consumer resolves the two-tier global⊕local
 * model (standalone = all local; managed = admin global + user local) and hands
 * it in here. When omitted, the Network tab is not rendered (existing consumers
 * are unaffected — additive, non-breaking).
 */
export interface CodexNetworkTabConfig {
  /** The resolved per-chain network-settings model (from createConnectionResolver). */
  model: NetworkSettingsModel;
  /** Current per-chain LOCAL node/gateway URLs, keyed by chainId. */
  urls: Record<string, string>;
  /** Called when an enabled, unlocked per-chain (local) URL field is edited. */
  onSetChainUrl: (chainId: string, url: string) => void;
  /** The current Pythia (GLOBAL) base URL (empty = no global connector). */
  pythiaUrl: string;
  /** Called when the (unlocked) Pythia base-URL field is edited. */
  onSetPythiaUrl: (url: string) => void;
  /** OPTIONAL known-endpoint presets per chain (e.g. real mainnet vs. a local
   *  testbed) — forwarded verbatim to `NetworkSettingsCard`'s own `presets`
   *  prop. A chain with no entry renders no dropdown; the host decides what,
   *  if anything, is worth offering as a shortcut. */
  presets?: Record<string, ReadonlyArray<NetworkUrlPreset>>;
  /** Read-only override (e.g. a non-admin user in a managed consumer). */
  locked?: boolean;
}

/**
 * The change-password progress reporter, structurally identical to
 * `ChangePasswordCard`'s own `ChangePasswordProgressReporter` (codex-ui) —
 * declared here because the `@ancientpantheon/codex-ui/ui` barrel re-exports
 * the card and its props, not this companion type.
 *
 * `(done, total, stage)` is CANONICAL: `changeCodexPassword` emits it, with
 * `total` fixed before the walk so the bar never re-scales. `(step)` is the
 * original 2026-10-15 string shape, kept working.
 */
export interface ChangePasswordProgressReporter {
  (done: number, total: number, stage: string): void;
  (step: string): void;
}

export interface CodexSettingsSectionProps {
  /** Re-encryption seam forwarded to <ChangePasswordCard>. The package hands
   *  over a validated {currentPassword,newPassword} pair; the host owns the
   *  crypto + persistence.
   *
   *  The optional second parameter is the card's progress reporter. Its
   *  CANONICAL shape is `(done, total, stage)` — what the engine emits and
   *  what drives the determinate bar; `(step)` is the original string-only
   *  shape and still works. Purely additive: a host seam declared with one
   *  parameter is unaffected. */
  onChangePassword?: (
    payload: ChangePasswordPayload,
    onProgress?: ChangePasswordProgressReporter,
  ) => Promise<void> | void;
  /** V1→V2 upgrade seam forwarded to <EncryptionCard>. */
  onUpgradeEncryption?: () => Promise<void> | void;
  /** Consumer registry key for the embedded <ConsumerSettingsCard>. Defaults
   *  to "OuronetUI". */
  consumerName?: string;
  /** Subtab open on first render. Defaults to "operations". */
  initialTab?: SettingsTab;
  /** Consumer class merged onto the section root. */
  className?: string;
  /** When provided, renders the Network tab (Pythia · global + per-chain · local
   *  connectors). Omit to hide it (existing consumers unaffected). */
  network?: CodexNetworkTabConfig;
}

type SettingsTab =
  | "operations"
  | "network"
  | "debouncer"
  | "read-functions"
  | "security"
  | "identity"
  | "advanced";

/** Responsive auto-fit grid used to lay out the small action cards in a tab.
 *  `alignItems: stretch` makes every card in a row share the tallest card's
 *  height — so the rectangles line up cleanly instead of looking ragged. */
function cardGrid(min: number): CSSProperties {
  return {
    display: "grid",
    gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`,
    gap: "12px",
    alignItems: "stretch",
  };
}

/**
 * The signing half of a field's consequence, as a sentence.
 *
 * THREE-VALUED, and rendered as three distinct sentences: `"unknown"` is not
 * a disguised `false`. The whole reason this panel exists is that the shipped
 * message asserted `true` for every field alike, including one where it was
 * demonstrably false — so a field whose consumers have not been read says
 * exactly that instead of inheriting either answer.
 *
 * `CodexPasswordChangeIncompleteError` states the same three-valued answer in
 * its own message prose. That is not two sources of truth: both read
 * `affectsSigning` off `describeSecretConsequence`, which is THE classifier.
 * Only the wording differs, because one is a thrown error's single-line
 * message and this is a panel an owner reads.
 */
function signingLine(consequence: SecretConsequence): string {
  if (consequence.affectsSigning === true)
    return "Signing with it — and reproducing the keys under it — cannot run until it is recovered.";
  if (consequence.affectsSigning === false)
    return "Signing and key derivation are unaffected: the seed and every key derived from it keep working.";
  return "Whether signing is affected is unknown — treat it as key material until its consumers have been read.";
}

const panelHeadingStyle: CSSProperties = {
  fontSize: "11px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
};

const panelBodyStyle: CSSProperties = {
  fontSize: "11px",
  color: "var(--codex-text-dim)",
  lineHeight: 1.5,
};

/**
 * The aftermath of a password change that left a secret sealed under a
 * different password — the owner's three steps, in order, in place of the
 * "contact support" dead end (design D1–D4,
 * docs/work/password-change-skipped-secret-recovery/design.md).
 *
 *   1. REPAIRED AUTOMATICALLY — fields the NEW password itself opened during
 *      the change. Stated calmly: this is not damage.
 *   2. STILL SEALED — per field, its REAL consequence (from
 *      `describeSecretConsequence`, never a blanket claim), plus a candidate
 *      password to try in place. A wrong candidate fails loudly and changes
 *      nothing (`repairSkippedSecretsWithPassword` → `resealStaleSecrets`,
 *      which leaves healthy fields byte-identical).
 *   3. CANNOT BE RECOVERED — offered ONLY for `droppable` fields (optional,
 *      non-cryptographic records), never for key material, and never
 *      automatically: the words may still sit in a backup taken before the
 *      damage, and an owner who wants to hunt for the old password must be
 *      able to.
 *
 * Rendered through `<ChangePasswordCard renderRecovery>` because the card is
 * chain-generic and holds no value-level Ouronet import — the consequence
 * classifier and the two repairs live here.
 *
 * Exported for its own spec (`ui-change-password-recovery.test.tsx`); NOT
 * re-exported through the `./ui` barrel, since the card wires it by itself
 * and a consumer has nothing to do with it.
 *
 * State freshness: the card nulls its stored failure at the start of every
 * submit, so this panel unmounts and remounts per attempt — a report can
 * never outlive the change that produced it.
 */
export function SkippedSecretRecoveryPanel({
  error,
}: {
  error: CodexPasswordChangeIncompleteError;
}) {
  const actions = useCodexStore()((s: CodexStoreState) => s.actions);
  const [sealed, setSealed] = useState<SecretLocation[]>(() =>
    error.skipped.map(({ slice, id, field }) => ({ slice, id, field })),
  );
  const [candidate, setCandidate] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);

  const forget = (where: SecretLocation) =>
    setSealed((rest) =>
      rest.filter((w) => describeSecretLocation(w) !== describeSecretLocation(where)),
    );

  const tryCandidate = async () => {
    setBusy(true);
    setOutcome(null);
    try {
      // The destination is always the codex's OWN current password — this
      // action re-seals what `candidate` opens, never the other way round.
      const report = await actions.repairSkippedSecretsWithPassword(candidate);
      const repairedLabels = new Set(report.repaired.map(describeSecretLocation));
      setSealed((rest) => rest.filter((w) => !repairedLabels.has(describeSecretLocation(w))));
      setOutcome(
        report.repaired.length === 0
          ? {
              ok: false,
              text:
                "That password did not open anything, and nothing was changed. " +
                "Try another one, or leave it sealed.",
            }
          : {
              ok: true,
              text: `Repaired ${report.repaired.length} field${
                report.repaired.length === 1 ? "" : "s"
              }, now sealed under your new password: ${report.repaired
                .map(describeSecretLocation)
                .join(", ")}.`,
            },
      );
      setCandidate("");
    } catch (e) {
      setOutcome({ ok: false, text: e instanceof Error ? e.message : "The repair failed." });
    } finally {
      setBusy(false);
    }
  };

  const drop = async (where: SecretLocation) => {
    setBusy(true);
    setOutcome(null);
    try {
      await actions.dropSkippedSecretField(where);
      forget(where);
      setOutcome({
        ok: true,
        text: `Dropped ${describeSecretLocation(where)}. The seed and every key derived from it are untouched.`,
      });
    } catch (e) {
      setOutcome({ ok: false, text: e instanceof Error ? e.message : "Nothing was changed." });
    } finally {
      setBusy(false);
    }
  };

  const droppable = sealed.filter((w) => describeSecretConsequence(w).droppable);

  return (
    <div
      data-testid="skipped-secret-recovery"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        padding: "10px",
        borderRadius: "var(--codex-radius)",
        border: "1px solid var(--codex-border)",
        backgroundColor: "var(--codex-surface)",
        textAlign: "left",
      }}
    >
      {error.repaired.length > 0 && (
        <div data-testid="recovery-repaired">
          <p style={{ ...panelHeadingStyle, color: "var(--codex-success)" }}>
            Repaired automatically
          </p>
          <p style={panelBodyStyle}>
            {error.repaired.length === 1 ? "This field was" : "These fields were"} sealed under a
            different password. Your new password opened{" "}
            {error.repaired.length === 1 ? "it" : "them"}, so{" "}
            {error.repaired.length === 1 ? "it is" : "they are"} now sealed under it with
            everything else — nothing further to do:{" "}
            {error.repaired.map(describeSecretLocation).join(", ")}.
          </p>
        </div>
      )}

      {sealed.length > 0 ? (
        <>
          <div>
            <p style={panelHeadingStyle}>Still sealed under another password</p>
            {sealed.map((where) => {
              const consequence = describeSecretConsequence(where);
              return (
                <div
                  key={describeSecretLocation(where)}
                  data-testid={`recovery-sealed-${describeSecretLocation(where)}`}
                  style={{ ...panelBodyStyle, marginTop: "6px" }}
                >
                  <span style={{ color: "var(--codex-text)" }}>
                    {describeSecretLocation(where)}
                  </span>{" "}
                  — {consequence.summary} {signingLine(consequence)}
                </div>
              );
            })}
          </div>

          <label style={{ ...panelBodyStyle, display: "block" }}>
            The password you think this was sealed under
            <input
              type="password"
              aria-label="The password you think this was sealed under"
              value={candidate}
              onChange={(e) => setCandidate(e.target.value)}
              style={{
                display: "block",
                width: "100%",
                marginTop: "4px",
                padding: "6px 10px",
                borderRadius: "var(--codex-radius)",
                backgroundColor: "var(--codex-surface-2)",
                border: "1px solid var(--codex-border)",
                color: "var(--codex-text)",
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => void tryCandidate()}
            disabled={busy || candidate.length === 0}
            style={{
              padding: "6px 12px",
              borderRadius: "var(--codex-radius)",
              fontSize: "11px",
              fontWeight: 600,
              cursor: busy ? "default" : "pointer",
              backgroundColor: "var(--codex-accent)",
              color: "var(--codex-bg)",
              border: "none",
              opacity: busy || candidate.length === 0 ? 0.5 : 1,
            }}
          >
            {busy ? "Trying…" : "Try this password"}
          </button>
        </>
      ) : (
        <p data-testid="recovery-resolved" style={panelBodyStyle}>
          Nothing is left sealed under another password — the whole codex is on one key.
        </p>
      )}

      {droppable.length > 0 && (
        <div>
          <p style={panelHeadingStyle}>If it cannot be recovered</p>
          <p style={panelBodyStyle}>
            {/* The honest third option. "Remake it on the spot" is impossible
                for a words record and saying otherwise would be a lie dressed
                as a feature — words → bitstring is a one-way hash and the
                words were discarded the instant the bitstring was derived, so
                no seed, private key or bitstring can rebuild them. */}
            These are optional, non-cryptographic records and nothing can
            regenerate them: words → bitstring is one-way, and the words were
            discarded the moment the bitstring was derived, so no seed or
            private key can rebuild them. Dropping one costs the words display
            only — the seed and every key derived from it are untouched, and
            &quot;View Seed&quot; falls back to the bitstring view, exactly
            what a Direct-mode seed always shows. Never automatic: the words
            may still sit in a backup taken before this happened.
          </p>
          {droppable.map((where) => (
            <button
              key={describeSecretLocation(where)}
              type="button"
              data-testid={`recovery-drop-${describeSecretLocation(where)}`}
              onClick={() => void drop(where)}
              disabled={busy}
              style={{
                marginTop: "6px",
                padding: "6px 12px",
                borderRadius: "var(--codex-radius)",
                fontSize: "11px",
                cursor: busy ? "default" : "pointer",
                backgroundColor: "transparent",
                color: "var(--codex-text)",
                border: "1px solid var(--codex-border)",
                opacity: busy ? 0.5 : 1,
              }}
            >
              Drop {describeSecretLocation(where)}
            </button>
          ))}
        </div>
      )}

      {outcome && (
        <p
          data-testid="recovery-outcome"
          style={{
            ...panelBodyStyle,
            color: outcome.ok ? "var(--codex-success)" : "var(--codex-error)",
          }}
        >
          {outcome.text}
        </p>
      )}
    </div>
  );
}

export function CodexSettingsSection({
  onChangePassword,
  onUpgradeEncryption,
  consumerName = "OuronetUI",
  initialTab = "operations",
  className,
  network,
}: CodexSettingsSectionProps) {
  // Default the change-password seam to the store's own `changeCodexPassword`
  // (rekey every secret old→new + saveAll + re-cache the session), so the card
  // works out of the box. A consumer-supplied `onChangePassword` still wins.
  const actions = useCodexStore()((s: CodexStoreState) => s.actions);
  const defaultChangePassword = useCallback(
    async (
      { currentPassword, newPassword }: ChangePasswordPayload,
      onProgress?: ChangePasswordProgressReporter,
    ) => {
      // `changeCodexPassword` resolves (never rejects) even when `rekeyCodex`
      // had to skip a secret it couldn't decrypt under the old password —
      // skip-not-drop is the safe choice THERE, but discarding that report
      // HERE would tell the user "success" while a secret silently stays on
      // the old password forever (confirmed live: it then fails signing with
      // a genuine AES-GCM auth-tag mismatch, e.g. a stoic seed's `secret` the
      // next time Rotate Payment Key / Rotate Guard needs it — debug bug 1,
      // docs/work/debug/two-real-codex-bugs.md). Throwing surfaces it through
      // this card's own existing catch (ChangePasswordCard.tsx's handleSubmit)
      // at the one moment it's still cheap to fix.
      //
      // `onProgress` is forwarded, not dropped (owner-reported 2026-12-14,
      // "submitting, nothing happens"): this seam used to call
      // `changeCodexPassword` with two arguments, so the card's reporter —
      // which it has always passed — went nowhere and a minutes-long
      // ~2-PBKDF2-SHA512/600k-derivations-per-field walk looked like a dead
      // button.
      const { skipped, repaired } = await actions.changeCodexPassword(
        currentPassword,
        newPassword,
        onProgress,
      );
      if (skipped.length > 0) {
        // `repaired` rides along so the card's recovery panel can report what
        // the NEW password already rescued (design D1) instead of listing it
        // as damage.
        throw new CodexPasswordChangeIncompleteError(skipped, repaired);
      }
      // A change with ONLY repairs is genuinely complete — everything is on
      // the new password — so it resolves as SUCCESS. But it does not resolve
      // SILENTLY: a field was sealed under some other password and the new one
      // opened it, and the owner asked to be told so by name. Returning it
      // lets the card say that on the success path instead of routing a
      // non-failure through the error channel.
      if (repaired.length > 0) {
        return {
          // `r` is annotated explicitly, not inferred. `npm run typecheck` and
          // `npm run build` do NOT agree here: the build config sets
          // `"paths": {}`, so cross-package types resolve to emitted `.d.ts`
          // instead of `src` and the inference differs — this exact line was
          // clean under typecheck and TS7006 under the build.
          repaired: repaired.map((r: RekeyRepair) => ({ where: describeSecretLocation(r) })),
        };
      }
      return undefined;
    },
    [actions],
  );
  const changePasswordSeam = onChangePassword ?? defaultChangePassword;

  const subtabs: CodexSettingsSubtab[] = [
    {
      key: "operations",
      label: "Operations",
      color: "#ceac5f",
      Icon: Wrench,
      cards: (
        <div style={cardGrid(300)}>
          <ZbomSettingsCard />
          <GasSettingsCard />
        </div>
      ),
    },
    {
      key: "debouncer",
      label: "Debouncer",
      color: "#ec4899",
      Icon: Timer,
      cards: <DebouncerSettingsCard />,
    },
    {
      key: "read-functions",
      label: "Read Functions",
      color: "#06b6d4",
      Icon: Eye,
      cards: <ReadFunctionsCard />,
    },
    {
      key: "security",
      label: "Security",
      color: "#22c55e",
      Icon: ShieldCheck,
      cards: (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={cardGrid(220)}>
            <ChangePasswordCard
              onChangePassword={changePasswordSeam}
              renderRecovery={(error) =>
                error instanceof CodexPasswordChangeIncompleteError ? (
                  <SkippedSecretRecoveryPanel error={error} />
                ) : null
              }
            />
            <EncryptionCard onUpgradeEncryption={onUpgradeEncryption} />
            <CodexGuardCard />
          </div>
          <div
            style={{
              borderRadius: "var(--codex-radius)",
              border: "1px solid var(--codex-border)",
              padding: "16px",
            }}
          >
            <PasswordCacheCard />
          </div>
        </div>
      ),
    },
    {
      key: "identity",
      label: "Identity & Backup",
      color: "#8b5cf6",
      Icon: Fingerprint,
      cards: (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={cardGrid(240)}>
            <CodexIdentityCard />
            <DownloadCodexCard />
          </div>
          <div
            style={{
              borderRadius: "var(--codex-radius)",
              border: "1px solid #22c55e40",
              padding: "16px",
            }}
          >
            <ObservationalCodexIdSettings />
          </div>
          <CodexInfoCard />
        </div>
      ),
    },
    {
      key: "advanced",
      label: "Advanced",
      color: "#f59e0b",
      Icon: Settings2,
      cards: (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <ConsumerSettingsCard consumerName={consumerName} />
          {/* Was "Experimental Curves" / "observational" (warning-colored) —
              retired 2026-09-26, owner ruling: Apollo (₱./Π.) has graduated
              from experimental to always-on, representing both Pythia API
              keys and Codex halves. Relabeled + recolored so this section
              stops implying a live, user-controllable gate that no longer
              exists — see ExperimentalCurvesCard's own doc comment. */}
          <div
            style={{
              borderRadius: "var(--codex-radius)",
              border: "1px solid var(--codex-success)",
              padding: "16px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginBottom: "12px",
              }}
            >
              <span
                style={{
                  fontSize: "12px",
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "var(--codex-success)",
                }}
              >
                Apollo Curve
              </span>
              <span
                style={{
                  fontSize: "10px",
                  padding: "1px 8px",
                  borderRadius: "999px",
                  color: "var(--codex-success)",
                  border: "1px solid var(--codex-success)",
                }}
              >
                graduated
              </span>
            </div>
            <ExperimentalCurvesCard />
          </div>
        </div>
      ),
    },
  ];

  // The Network tab is INJECTED — the Codex holds no connections of its own. When
  // the consumer supplies the resolved two-tier model, surface it right after
  // Operations: the Pythia (global) connector above the per-chain (local) rows.
  if (network) {
    const coveredChains = network.model.chains
      .filter((c) => c.status === "live-global")
      .map((c) => c.chainId);
    subtabs.splice(1, 0, {
      key: "network",
      label: "Network",
      color: "#3b82f6",
      Icon: Globe,
      cards: (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <PythiaConnectorCard
            url={network.pythiaUrl}
            onSetUrl={network.onSetPythiaUrl}
            coveredChains={coveredChains}
            locked={network.locked}
          />
          <NetworkSettingsCard
            model={network.model}
            onSetChainUrl={network.onSetChainUrl}
            urls={network.urls}
            presets={network.presets}
            locked={network.locked}
          />
        </div>
      ),
    });
  }

  return (
    <CodexSettingsSectionShell
      subtabs={subtabs}
      className={className}
      initialTab={initialTab}
    />
  );
}

export default CodexSettingsSection;
