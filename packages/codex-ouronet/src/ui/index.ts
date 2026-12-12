// @ancientpantheon/codex-ouronet/ui — the Ouronet-side UI barrel.
//
// The D5 carve moved the chain-generic, token-styled UI leaves + the two
// pure-layout slot shells into @ancientpantheon/codex-ui/ui. This barrel
// RECONSTITUTES the pre-carve `./ui` public surface BYTE-FOR-BYTE (N-04):
//
//   - the MOVE-set generic names are re-exported FROM `@ancientpantheon/codex-ui/ui`
//   - the STAY-set names (the 5 @stoachain/zbom-edged tabs, the zbom debouncer
//     trio, the 3 zbom settings cards, the @stoachain-edged CodexInfoCard +
//     EncryptionCard [C4], and the Ouronet-composed CodexTabs /
//     CodexSettingsSection aggregators) are exported LOCALLY.
//
// codex-ui's own `./ui` barrel CANNOT re-export the STAY names (they are value
// @stoachain/zbom edges the graph guard forbids), so this barrel is the single
// place the full pre-carve `./ui` name set is reassembled.
//
// The CSS sheet is a build artifact loaded once via
// `import "@ancientpantheon/codex-ouronet/ui.css"`, not a JS import.

// ── MOVE-set generic leaves re-exported from codex-ui ──
export {
  CodexUiRoot,
  StoicTagDisplay,
  CodexLockControl,
  CodexPasswordPrompt,
  ObservationalCodexIdSettings,
  ObservationalCodexIdDisplay,
} from "@ancientpantheon/codex-ui/ui";
export type {
  CodexUiRootProps,
  StoicTagDisplayProps,
  CodexLockControlProps,
  ObservationalCodexIdSettingsProps,
  ObservationalCodexIdDisplayProps,
  ObservationalCodexIdConfig,
} from "@ancientpantheon/codex-ui/ui";

// ── The header/master account selector, re-exported from codex-ui's
//    `/components` (NOT `/ui` — it is a headless, consumer-themed component,
//    and that is the barrel it lives in on the codex-ui side).
//
// WHY IT IS ON `./ui` AND NOT ON A `/components` SUBPATH OF THE AGGREGATOR:
// `@ancientpantheon/codex`'s exports map is exactly
// ['.', './provider', './hooks', './ui', './ouronet', './arweave',
// './ui.css'] — it has NO `./components` entry, and codex-ui is
// `"private": true` and bundled INTO codex's dist, so NOTHING in either
// `/components` barrel was reachable by a consumer. `<ActiveWalletPicker>`
// got design D7's observational `<optgroup>` grouping and shipped dead on
// arrival behind that gap (the only render sites in the repo were tests
// importing `@ancientpantheon/codex-ui` directly, the one specifier a
// consumer cannot use), while the suite reported green. The aggregator's
// `./ui` is `export *` of THIS barrel, so one line here is the whole fix;
// adding a seventh published subpath would instead expose the entire
// `/components` barrel — the @stoachain-edged rotation modals and both
// migration wizards included — as new public surface, plus a new tsup
// entry and a new browser-safety-guard target, to reach one component.
// Pinned from the consumer's side by
// `tests/ui-active-wallet-picker-published-reach.test.tsx` (source) and
// `packages/codex/tests/published-ui-component-reach.test.ts` (the built
// dist, which is what a consumer actually resolves).
export { ActiveWalletPicker } from "@ancientpantheon/codex-ui/components";
export type {
  ActiveWalletPickerProps,
  ActiveWalletPickerRenderArgs,
} from "@ancientpantheon/codex-ui/components";

// ── MOVE-set settings cards re-exported from codex-ui ──
export {
  ChangePasswordCard,
  DownloadCodexCard,
  ExperimentalCurvesCard,
  CodexIdentityCard,
  CodexGuardCard,
  ConsumerSettingsCard,
  GasSettingsCard,
} from "@ancientpantheon/codex-ui/ui";
export type {
  ChangePasswordCardProps,
  ChangePasswordPayload,
  DownloadCodexCardProps,
  ExperimentalCurvesCardProps,
  CodexIdentityCardProps,
  CodexGuardCardProps,
  ConsumerSettingsCardProps,
  GasSettingsCardProps,
} from "@ancientpantheon/codex-ui/ui";

// ── STAY-set: the five @stoachain/zbom-edged account tabs (local) ──
export { AddressBookTab } from "./tabs/AddressBookTab.js";
export type { AddressBookTabProps } from "./tabs/AddressBookTab.js";
export { PureKeypairsTab } from "./tabs/PureKeypairsTab.js";
export type { PureKeypairsTabProps } from "./tabs/PureKeypairsTab.js";
export { SeedWordsTab } from "./tabs/SeedWordsTab.js";
export type { SeedWordsTabProps } from "./tabs/SeedWordsTab.js";
export { StoaAccountsTab } from "./tabs/StoaAccountsTab.js";
export type { StoaAccountsTabProps } from "./tabs/StoaAccountsTab.js";
export { OuronetAccountsTab } from "./tabs/OuronetAccountsTab.js";
export type { OuronetAccountsTabProps } from "./tabs/OuronetAccountsTab.js";

// ── STAY-set: the Chainweb chain panel (re-parents the three @stoachain-edged
//    Chainweb tabs under Seeds / Pure Keys / Accounts for codex-ui's
//    ForeignChainsTab slot) ──
export { ChainwebPanel } from "./chains/ChainwebPanel.js";

// ── STAY-set: the Ouronet-composed tabs aggregator (fills CodexTabsShell) ──
export { CodexTabs } from "./CodexTabs.js";
export type { CodexTabsProps, CodexTabKey } from "./CodexTabs.js";

// ── STAY-set: the zbom debouncer trio (value zbom edge) ──
export { CodexDebouncerPanel } from "../zbom/debouncer/CodexDebouncerPanel.js";
export type { CodexDebouncerPanelProps } from "../zbom/debouncer/CodexDebouncerPanel.js";
export { codexClock } from "../zbom/debouncer/codexClock.js";
export { CODEX_READ_REGISTRY } from "../zbom/debouncer/readRegistry.js";
export type { CodexReadFn } from "../zbom/debouncer/readRegistry.js";
// `CodexDebouncerPanel`'s own "What is this?" trigger (`onInfo`) is an
// injected callback (this package has no router) — this is the full-screen
// explainer a host wires it to. See its own doc comment.
export { DebouncerInfoModal } from "../zbom/debouncer/DebouncerInfoModal.js";
export type { DebouncerInfoModalProps } from "../zbom/debouncer/DebouncerInfoModal.js";

// ── STAY-set: the @stoachain-edged settings cards (C4 — CodexInfoCard +
//    EncryptionCard transitively edge @stoachain via encryptionState) ──
export { CodexInfoCard } from "./settings/CodexInfoCard.js";
// ── stage 3A: the OPTIONAL key changes a user chose that are not yet in
// force on chain. Exported for the Codex ID page, which composes it.
export { PendingKeyChangesCard } from "./settings/PendingKeyChangesCard.js";
export { PendingKeyChangesSection } from "./settings/PendingKeyChangesSection.js";
export type { PendingKeyChangesCardProps } from "./settings/PendingKeyChangesCard.js";
export { computeOutstandingKeyChanges } from "./internal/outstandingKeyChanges.js";
export type {
  PendingKeyChange,
  OutstandingKeyChanges,
} from "./internal/outstandingKeyChanges.js";
export type { CodexInfoCardProps } from "./settings/CodexInfoCard.js";
export { EncryptionCard } from "./settings/EncryptionCard.js";
export type { EncryptionCardProps } from "./settings/EncryptionCard.js";

// ── STAY-set: the three zbom settings cards (value zbom edge) ──
export { ZbomSettingsCard } from "./settings/ZbomSettingsCard.js";
export type { ZbomSettingsCardProps } from "./settings/ZbomSettingsCard.js";
export { DebouncerSettingsCard } from "./settings/DebouncerSettingsCard.js";
export type { DebouncerSettingsCardProps } from "./settings/DebouncerSettingsCard.js";
export { ReadFunctionsCard } from "./settings/ReadFunctionsCard.js";
export type { ReadFunctionsCardProps } from "./settings/ReadFunctionsCard.js";

// ── STAY-set: the Ouronet-composed settings aggregator (fills the section
//    shell with the concrete cards + the zbom-specific subtab taxonomy) ──
export { CodexSettingsSection } from "./settings/CodexSettingsSection.js";
export type { CodexSettingsSectionProps, CodexNetworkTabConfig } from "./settings/CodexSettingsSection.js";

// ── STAY-set: the DALOS secret reveal (Seed/Bitmap/BitString/Base-10/Base-49
//    tabbed view), decoupled from `IOuroAccount` — takes plaintext + origin
//    mode/curve and re-derives via `rebuildFullKey`. Reused by
//    `@ancientpantheon/codex-arweave`'s per-seed "View Seed" reveal. ──
export { DalosSecretReveal } from "./internal/DalosSecretReveal.js";
export type { DalosSecretRevealProps } from "./internal/DalosSecretReveal.js";

export { CodexModalShell } from "./internal/CodexModalShell.js";
export type { CodexModalShellProps } from "./internal/CodexModalShell.js";

// The real Ouronet-account seed-reveal modal — a consumer wires this in as
// `ObservationalCodexIdDisplay`'s `renderViewSeedModal` injection slot
// (docs/work/codex-ui-mobile/design.md §8) so the CodexID Zone 2's Reveal
// Seed buttons open the SAME secret-reveal UI a real Ouronet account uses,
// full-screen on mobile (via `CodexModalShell`'s existing flip — no separate
// mobile variant needed).
export { ViewSeedModal } from "./internal/ViewSeedModal.js";
export type { ViewSeedModalProps } from "./internal/ViewSeedModal.js";

export { BitmapKeyInput } from "./internal/BitmapKeyInput.js";
export type { BitmapKeyInputProps } from "./internal/BitmapKeyInput.js";

// ── Apollo-ownership verifier (/apollo-verify) — generic RP verify page +
//    signing seam (the Apollo-curve `@stoachain` value edge) ──
export { ApolloVerifyView } from "../apollo-verify/ApolloVerifyView.js";
export type { ApolloVerifyViewProps } from "../apollo-verify/ApolloVerifyView.js";
export {
  signApolloOwnership,
  buildApolloOwnershipMessage,
} from "../apollo-verify/signApolloOwnership.js";
export type { ApolloProof } from "../apollo-verify/signApolloOwnership.js";
