/**
 * ZBOM patron subsystem — package-local port of OuronetUI's patron-selection
 * hooks (cfm/usePatronSelection + usePatronAutoSelect). Store-backed
 * (Zustand) rather than Redux. Phase 5 (Wave 5).
 */

export { usePatronSelectionDefaults } from "./usePatronSelectionDefaults.js";
export type {
  PatronMode,
  PatronSelectionDefaults,
} from "./usePatronSelectionDefaults.js";
export {
  useMasterPatronAccount,
  useSettledMasterAccountId,
} from "./useMasterPatronAccount.js";
// The patron-eligibility filter for ONE slot. Exported beside the resolver it
// wraps because a consumer wiring its own patron zone needs it exactly as much
// as the nine CFM modals did: the Prime and Resident slots pay the IGNIS, and
// an account added by address may only fill them when this codex holds its
// payment key (design H3).
export { useEligiblePatronAccount } from "./useEligiblePatronAccount.js";
export { usePatronAutoSelect } from "./usePatronAutoSelect.js";
export type {
  PatronAutoSelectOptions,
  PatronAutoSelectResult,
} from "./usePatronAutoSelect.js";
