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
 * consumerName / initialTab / className) stay byte-stable (N-04).
 *
 * The Google Drive sync card is intentionally excluded (it stays
 * redux/localStorage-bound in OuronetUI). The card-owned consumer seams
 * (`onChangePassword`, `onUpgradeEncryption`) thread through as section props —
 * the package never re-encrypts or rotates passwords itself; it delegates to the
 * host app. All visual structure uses `--codex-*` tokens.
 */

import { type CSSProperties, useCallback } from "react";
import { Wrench, Globe, Timer, Eye, ShieldCheck, Fingerprint, Settings2 } from "lucide-react";
import { useCodexStore } from "../../provider/index.js";
import type { CodexStoreState } from "../../state/store.js";
import { CodexPasswordChangeIncompleteError } from "../../errors/types.js";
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

export interface CodexSettingsSectionProps {
  /** Re-encryption seam forwarded to <ChangePasswordCard>. The package hands
   *  over a validated {currentPassword,newPassword} pair; the host owns the
   *  crypto + persistence. */
  onChangePassword?: (payload: ChangePasswordPayload) => Promise<void> | void;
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
    async ({ currentPassword, newPassword }: ChangePasswordPayload) => {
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
      const { skipped } = await actions.changeCodexPassword(currentPassword, newPassword);
      if (skipped.length > 0) {
        throw new CodexPasswordChangeIncompleteError(skipped);
      }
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
            <ChangePasswordCard onChangePassword={changePasswordSeam} />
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
