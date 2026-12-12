// @ancientpantheon/codex-ouronet/types
//
// Canonical entity types for the package. See `./entities.ts` for the full
// inventory + per-field docs.
//
// Consumers depending on these shapes should import from this subpath
// rather than fishing types out of `OuronetUI/src/ouro.d.ts` (which will
// be removed during Phase 9 of the migration).

export type {
  // Enums
  SeedType,
  OuronetOriginCurve,
  OuroOriginMode,
  OuroOriginSeedTab,
  DeviceVariant,

  // Entity types
  IKeyset,
  WalletAccount,
  IStoaChainSeed,
  IStoaChainWallet,
  IPureKeypair,
  IOuroAccount,
  AddressBookEntry,
  AddressKind,
  UiSettings,
  PatronSelectionMode,
  ZbomProfile,
  WatchListEntry,
  IConsumerSettings,
  ICodexIdentity,
} from "./entities.js";

export { DEFAULT_UI_SETTINGS } from "./entities.js";

// Adapter contract types re-exported for convenience so consumers can
// `import type { CodexSnapshot, CodexAdapter } from "@ancientpantheon/codex-ouronet/types"`
// without reaching into the /adapters subpath.
export type { CodexSnapshot, CodexAdapter } from "../adapters/types.js";

// The observational-account flag (design D1/D2) — the predicate FIRST, so a
// consumer branches on the package's answer instead of hardcoding a key, plus
// both key names: the canonical one writers emit and the legacy one readers
// still accept.
export {
  isObservationalAccount,
  OBSERVATIONAL_FLAG,
  LEGACY_OBSERVATIONAL_FLAG,
} from "./entities.js";

// ── The account-domain primitives (design D3/D6) ────────────────────────────
//
// Re-exported from HERE rather than from an `accounts/index.ts`, because
// `accounts/accountControl.ts` and `accounts/ouronetAddress.ts` are deliberate
// runtime LEAVES with no barrel beside them: every in-package call site reaches
// them by direct relative path so that nothing can route an import back through
// the UI layer and close a cycle. This subpath is the published door to them —
// a type-only re-export would be useless (they are the two FUNCTIONS a consumer
// has to call), and both are React-free, chain-read-free and pure, so they are
// safe on an entry a headless consumer resolves.
//
// `describeAccountControl` is the one answer to "what can this codex sign for
// this account"; the React form is `useAccountControl` on the `./hooks`
// subpath. `parseOuronetAccountAddress` is the canonical address validator the
// add-by-address writer and every UI form must share — a consumer re-deriving
// `isSmart`/`originCurve` from a prefix by hand is the D6b defect.
export {
  describeAccountControl,
  canProveOwnership,
} from "../accounts/accountControl.js";
export type {
  AccountControl,
  AccountControlCodexKeys,
  ProvableAccount,
} from "../accounts/accountControl.js";

export { parseOuronetAccountAddress } from "../accounts/ouronetAddress.js";
// `parseObservableOuronetAccountAddress` is the ADD-BY-ADDRESS form: the same
// parse plus the APOLLO refusal the store enforces. Exported alongside the
// general parser so a consumer writing its own observe-an-account form can
// pre-validate with the SAME rule the store applies — without it, a consumer's
// form accepts a `₱.`/`Π.` address and only learns of the refusal from the
// store's throw, which is how our own modal advertised APOLLO as observable.
export { parseObservableOuronetAccountAddress } from "../accounts/ouronetAddress.js";
export type {
  OuronetAddressParsed,
  OuronetAddressRejected,
  OuronetAddressOutcome,
} from "../accounts/ouronetAddress.js";
