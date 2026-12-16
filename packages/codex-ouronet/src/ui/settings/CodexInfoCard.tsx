/**
 * CodexInfoCard — token-styled, Redux-free port of OuronetUI's CodexInfoSection.
 *
 * A read-only status panel: schema version, codex shape version, encryption
 * level (V1/V2 derived from the codex secrets), last-updated timestamp +
 * device, live counts of each codex slice, and (added 2026-09-26) the
 * "Codex Package" build version + a blockchain-support breakdown. All data
 * flows through `useCodex` over a mounted <CodexProvider>; nothing here
 * mutates. Styled exclusively via `--codex-*` tokens so consumers reskin by
 * overriding tokens.
 *
 * THREE distinct version-shaped rows, each answering a DIFFERENT question —
 * never one repurposed as another (docs/work/codex-shape-version-stamp):
 *
 *  - "Schema Version" (`useCodex().schemaVersion`) — the at-rest, device-
 *    local migration-step counter (an integer state machine other code does
 *    arithmetic on, e.g. the V1→V2 encryption upgrade). Never travels in an
 *    export.
 *  - "Codex Shape" (`formatCodexShapeVersionLabel(useCodex().Codex_Shape_Version)`)
 *    — the REAL per-codex-instance data shape, sourced live from the store
 *    (`Codex_Shape_Version`). Travels in the export, grows independently
 *    per codex as the migration engine advances it, and reads "Unversioned"
 *    for a codex that predates the field — never silently stamped as
 *    current just because it loaded.
 *  - "Codex Package" (`CODEX_PACKAGE_VERSION_OUTPUT`) — a global, build-time
 *    constant: what version of the Codex app/package is running RIGHT NOW,
 *    identical for every codex opened in this session regardless of that
 *    codex's own age/shape. See `codexPackageVersionOutput.ts`'s own doc
 *    comment (codex-core) for the full reasoning.
 *
 * Conflating "Codex Shape" and "Codex Package" into one row (as this file
 * used to, under the single misleading label "Codex Form") is exactly how
 * every codex ended up visibly showing the same "v1.0.0" regardless of its
 * real age — the two are independently sourced here specifically so that
 * divergence is visible again.
 *
 * BLOCKCHAINS_SUPPORTED (owner ruling, 2026-09-26): "the Chainweb that we
 * are supporting now, is basically Stoa-Chainweb, but it isnt named as
 * such... and we'd be adding the third one Kadena-Chainweb." Kadena-Chainweb
 * is listed here as a SUPPORTED chain-identity (the same seeds/accounts are
 * already cryptographically Kadena-compatible) even though the actual
 * blockchain-switcher UI (repointing the Chainweb read-point at Kadena
 * mainnet, morphing the Stoa/UrStoa selector to Kadena-named) is explicit
 * FUTURE work — owner's own words: "that would be the next round of
 * refinement." Nothing here implies a working switcher exists yet.
 *
 * BAREBONE/ENRICHED BREAKDOWN (docs/work/codex-info-barebone-enriched): the
 * old inline addressBook/kadenaSeeds/ouroAccounts/pureKeypairs/watchList
 * counting (two of four Address Book types, one blended Watched total, no
 * App Data visibility at all) is replaced by a single call to
 * `classifyCodexInventory` — the shared pure classifier codex-ouronet's
 * state layer exposes. Its `classification` field ("barebone" | "enriched")
 * answers "is this codex fully reconstructible from the Master Seed alone,
 * or does it hold user-added material?" The Master Codex Seed row shows
 * whether the seed's words also validate under the legacy Koala/Chainweaver
 * checksum schemes — a cached field (`ICodexIdentity.masterSeedDictionaries`)
 * computed lazily, once per unlock, via `ensureMasterSeedDictionaryBadge()`.
 */

import { useEffect } from "react";
import {
  CODEX_PACKAGE_VERSION_OUTPUT,
  formatCodexShapeVersionLabel,
} from "@ancientpantheon/codex-core";
import { useCodex, useCodexIdentity } from "../../hooks/index.js";
import { useCodexStore } from "../../provider/index.js";
import type { CodexStoreState } from "../../state/store.js";
import { classifyCodexInventory } from "../../codex/classifyCodexInventory.js";
import { collectCodexSecrets, encryptionLevel } from "./encryptionState.js";

/**
 * The blockchains this Codex build supports, in the order they should list.
 * "Stoa-Chainweb" is the chain this package's `ChainwebPanel`/Ouronet stack
 * already talks to today (previously just labeled "Chainweb" — inaccurate,
 * since it is specifically Stoa's chainweb, not upstream Kadena mainnet).
 * "Kadena-Chainweb" is the third entry per the owner ruling above — a
 * chain-IDENTITY-level support claim (compatible seeds/keys/accounts), not
 * yet a live switcher; see this file's own doc comment.
 */
const BLOCKCHAINS_SUPPORTED = ["Arweave", "Stoa-Chainweb", "Kadena-Chainweb"] as const;

export interface CodexInfoCardProps {
  /** Consumer class merged onto the card root. */
  className?: string;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

/** Visually chapters the card into named sections (General / Classification /
 *  Barebone / Enriched / Watched / Address Book / App Data / Blockchains
 *  Supported) — the owner's own complaint about the pre-chaptered layout:
 *  "so many fields, one under the other, it's easy to lose track." Purely
 *  structural/typographic — no new data, no change to any existing row's
 *  label, value, or `data-testid`. */
function SectionHeader({ label, testId }: { label: string; testId: string }) {
  return (
    <div
      data-testid={testId}
      style={{
        marginTop: "20px",
        marginBottom: "6px",
        paddingBottom: "4px",
        borderBottom: "1px solid var(--codex-border)",
        fontSize: "11px",
        fontWeight: 700,
        textTransform: "uppercase",
        letterSpacing: "0.1em",
        color: "var(--codex-text-dim)",
      }}
    >
      {label}
    </div>
  );
}

function InfoRow({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId?: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "4px 0",
        borderTop: "1px solid var(--codex-border)",
      }}
    >
      <span style={{ fontSize: "12px", color: "var(--codex-text-dim)" }}>
        {label}
      </span>
      <span
        data-testid={testId}
        style={{
          fontSize: "12px",
          fontFamily: "var(--codex-font-mono)",
          color: "var(--codex-text)",
        }}
      >
        {value}
      </span>
    </div>
  );
}

export function CodexInfoCard({ className }: CodexInfoCardProps) {
  const {
    schemaVersion,
    Codex_Shape_Version,
    lastUpdatedAt,
    lastUpdatedDevice,
    kadenaSeeds,
    ouroAccounts,
    pureKeypairs,
    addressBook,
    watchList,
    isLocked,
  } = useCodex();

  // `useCodex()` doesn't expose arweaveSeeds/foreignKeys/consumerSettings —
  // read them directly off the full store, the same pattern
  // CodexSettingsSection.tsx (one file up) already uses.
  const store = useCodexStore();
  const arweaveSeeds = store((s: CodexStoreState) => s.arweaveSeeds);
  const foreignKeys = store((s: CodexStoreState) => s.foreignKeys);
  const consumerSettings = store((s: CodexStoreState) => s.consumerSettings);

  const breakdown = classifyCodexInventory({
    kadenaSeeds,
    arweaveSeeds,
    foreignKeys,
    pureKeypairs,
    ouroAccounts,
    addressBook,
    watchList,
    consumerSettings,
  });

  const { identity, ensureMasterSeedDictionaryBadge } = useCodexIdentity();
  const masterSeedDictionaries = identity?.masterSeedDictionaries;

  // Compute-and-cache the Koala/Chainweaver badges at most once per unlock:
  // never while locked (no cached password to decrypt with), never again
  // once the field is populated (cached — `ensureMasterSeedDictionaryBadge`
  // itself also short-circuits, but gating the effect too avoids firing it
  // redundantly on every render while waiting for the result).
  useEffect(() => {
    if (!isLocked && identity && masterSeedDictionaries === undefined) {
      void ensureMasterSeedDictionaryBadge();
    }
  }, [isLocked, identity, masterSeedDictionaries]);

  const masterSeedBadges = ["DALOS"];
  if (masterSeedDictionaries?.koala) masterSeedBadges.push("Koala");
  if (masterSeedDictionaries?.chainweaver) masterSeedBadges.push("Chainweaver");

  const secrets = collectCodexSecrets({
    kadenaSeeds,
    ouroAccounts,
    pureKeypairs,
  });
  const level = encryptionLevel(secrets);
  const encryptionLabel =
    level === "none"
      ? "No secrets"
      : level === "v2"
        ? "V2 (PBKDF2 600k SHA-512)"
        : "V1 Legacy (PBKDF2 10k SHA-256)";

  return (
    <div
      className={className}
      style={{
        borderRadius: "var(--codex-radius-lg)",
        border: "1px solid var(--codex-border)",
        backgroundColor: "var(--codex-surface-2)",
        padding: "16px",
        fontFamily: "var(--codex-font)",
        color: "var(--codex-text)",
      }}
    >
      <h3
        style={{
          fontSize: "12px",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.08em",
          marginBottom: "12px",
          color: "var(--codex-text-dim)",
        }}
      >
        Codex Info
      </h3>
      <div>
        <SectionHeader label="General" testId="info-section-general" />
        <InfoRow
          label="Codex Shape"
          value={formatCodexShapeVersionLabel(Codex_Shape_Version)}
          testId="info-shape-version"
        />
        <InfoRow
          label="Codex Package"
          value={CODEX_PACKAGE_VERSION_OUTPUT}
          testId="info-form-version"
        />
        <InfoRow
          label="Schema Version"
          value={String(schemaVersion)}
          testId="info-schema"
        />
        <InfoRow
          label="Encryption"
          value={encryptionLabel}
          testId="info-encryption"
        />
        <InfoRow
          label="Last Updated"
          value={formatDate(lastUpdatedAt)}
          testId="info-updated"
        />
        <InfoRow
          label="Device"
          value={lastUpdatedDevice}
          testId="info-device"
        />
        <SectionHeader label="Classification" testId="info-section-classification" />
        <InfoRow
          label="Classification"
          value={breakdown.classification === "barebone" ? "Barebone" : "Enriched"}
          testId="info-classification"
        />
        <InfoRow
          label="Master Codex Seed"
          value={masterSeedBadges.join(", ")}
          testId="info-master-seed-badges"
        />
        <SectionHeader label="Barebone" testId="info-section-barebone" />
        <InfoRow
          label="Ouronet Account(s)"
          value={String(breakdown.barebone.ouronetAccounts)}
          testId="info-barebone-ouronet"
        />
        <InfoRow
          label="Chainweb Keys"
          value={String(breakdown.barebone.chainwebKeys)}
          testId="info-barebone-chainweb-keys"
        />
        <InfoRow
          label="Arweave Accounts"
          value={String(breakdown.barebone.arweaveAccounts)}
          testId="info-barebone-arweave"
        />
        {breakdown.barebone.structuralPureKeys > 0 && (
          <InfoRow
            label="Structural Pure Keys"
            value={String(breakdown.barebone.structuralPureKeys)}
            testId="info-barebone-pure-keys"
          />
        )}
        <SectionHeader label="Enriched" testId="info-section-enriched" />
        {breakdown.classification === "barebone" ? (
          <InfoRow
            label="Enriched"
            value="Nothing extra"
            testId="info-enriched-empty"
          />
        ) : (
          <>
            <InfoRow
              label="Ouronet Accounts (extra)"
              value={String(breakdown.enriched.ouronetAccountsOwnedExtra)}
              testId="info-enriched-ouronet-extra"
            />
            <InfoRow
              label="Observational Ouronet Accounts"
              value={String(breakdown.enriched.ouronetAccountsObservational)}
              testId="info-enriched-ouronet-observational"
            />
            <InfoRow
              label="Chainweb Seeds (extra)"
              value={String(breakdown.enriched.chainwebSeedsExtra)}
              testId="info-enriched-chainweb-seeds"
            />
            <InfoRow
              label="Arweave Seeds (extra)"
              value={String(breakdown.enriched.arweaveSeedsExtra)}
              testId="info-enriched-arweave-seeds"
            />
            <InfoRow
              label="Seed-based Chainweb Keys (extra)"
              value={String(breakdown.enriched.seedBasedChainwebKeysExtra)}
              testId="info-enriched-chainweb-keys"
            />
            <InfoRow
              label="Pure Chainweb Keys"
              value={String(breakdown.enriched.pureChainwebKeysExtra)}
              testId="info-enriched-pure-keys"
            />
            <InfoRow
              label="Arweave Accounts (extra)"
              value={String(breakdown.enriched.arweaveAccountsExtra)}
              testId="info-enriched-arweave-accounts"
            />
          </>
        )}
        <SectionHeader label="Watched" testId="info-section-watched" />
        <InfoRow
          label="Watched Ouronet"
          value={String(breakdown.watched.ouronet)}
          testId="info-watched-ouronet"
        />
        <InfoRow
          label="Watched Chainweb"
          value={String(breakdown.watched.chainweb)}
          testId="info-watched-chainweb"
        />
        <InfoRow
          label="Watched Arweave"
          value={String(breakdown.watched.arweave)}
          testId="info-watched-arweave"
        />
        <SectionHeader label="Address Book" testId="info-section-address-book" />
        <InfoRow
          label="AddressBook Ouronet Accounts"
          value={String(breakdown.addressBook.ouronet)}
          testId="info-ab-ouronet"
        />
        <InfoRow
          label="AddressBook Stoic Tags"
          value={String(breakdown.addressBook.stoicTags)}
          testId="info-ab-stoic-tags"
        />
        <InfoRow
          label="AddressBook Chainweb Accounts"
          value={String(breakdown.addressBook.chainweb)}
          testId="info-ab-chainweb"
        />
        <InfoRow
          label="AddressBook Arweave Accounts"
          value={String(breakdown.addressBook.arweave)}
          testId="info-ab-arweave"
        />
        <SectionHeader label="App Data" testId="info-section-app-data" />
        <InfoRow
          label="App Data"
          value={`${breakdown.appData.count} Apps data stored`}
          testId="info-app-data"
        />
        <SectionHeader label="Blockchains Supported" testId="info-section-blockchains" />
        <InfoRow
          label="Blockchains Supported"
          value={String(BLOCKCHAINS_SUPPORTED.length)}
          testId="info-chains-count"
        />
        {BLOCKCHAINS_SUPPORTED.map((chain) => (
          <InfoRow
            key={chain}
            label={chain}
            value="Supported"
            testId={`info-chain-${chain.toLowerCase()}`}
          />
        ))}
      </div>
      <p
        style={{
          marginTop: "12px",
          fontSize: "10px",
          color: "var(--codex-text-dim)",
        }}
      >
        Encrypted locally. Cloud sync stores encrypted data only.
      </p>
    </div>
  );
}

export default CodexInfoCard;
