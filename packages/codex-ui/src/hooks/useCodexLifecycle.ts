/**
 * useCodexLifecycle — codex-level kickstart / recovery actions (v0.2.0+).
 *
 * The package-owned half of the "first codex creation" flow. Consumers
 * derive keypairs upstream (DALOS via stoa-core for the prime ouro,
 * StoaChainWalletBuilder for the prime kadena seed), then call
 * `kickstart(args)` to atomically install both as the codex's prime
 * pair. The package handles isPrime flagging, parentSeedId linkage,
 * activeStoaChainWalletId / activeOuroAccountId selection, and persistence.
 *
 * Usage (OuronetUI / AncientHoldings):
 *
 *   const { kickstart } = useCodexLifecycle();
 *   const { seed, primeOuro } = await kickstart({
 *     seed: { id, name, secret, main, accounts, ... },          // pre-formed
 *     primeOuroAccount: { id, address, secret, backup, ... },   // pre-derived
 *   });
 *   // Codex now has exactly one IStoaChainSeed (isPrime: true) and one
 *   // IOuroAccount (isPrime: true, parentSeedId: seed.id). Both
 *   // structurally undeletable.
 *
 * Recovery uses the same shape:
 *
 *   const { recover } = useCodexLifecycle();
 *   await recover(args); // idempotent if codex already has the same prime
 *
 * On a device that may ALREADY hold a codex, clear it first — creation
 * refuses on an existing codex's existence markers and resets the rest:
 *
 *   const { resetCodex, kickstart } = useCodexLifecycle();
 *   await resetCodex();      // wipes state + every persisted codex key
 *   await kickstart(args);   // the new codex starts from nothing
 *
 * See docs/v0.2.0-design.md §5.2 and §5.3 for the full contract.
 */

import { useCodexStore } from "../provider/index.js";
import type {
  KickstartArgs,
  KickstartResult,
} from "@ancientpantheon/codex-ouronet/state";
import type {
  KickstartArgsV3,
  KickstartResultV3,
} from "@ancientpantheon/codex-ouronet/codex-identity";

export interface CodexLifecycleView {
  /** Atomically install the codex's prime entities on an empty codex.
   *  Accepts BOTH the v0.2 pre-formed shape (`{ seed, primeOuroAccount }` →
   *  `KickstartResult`) and the v0.3 atomic shape (`{ codexIdSeed, ... }` →
   *  `KickstartResultV3`, generating ICodexIdentity + CodexGuard + CodexPrime +
   *  DuoPrime). The store dispatches by shape; callers narrow the result by the
   *  shape they passed. Throws `CodexKickstartError` on pre-flight violations. */
  kickstart: (
    args: KickstartArgs | KickstartArgsV3,
  ) => Promise<KickstartResult | KickstartResultV3>;
  /** Recovery-flow variant — allows re-installing the same prime pair
   *  on a non-empty codex (idempotent), but refuses if the existing
   *  prime has a different id. v0.2-only in v0.3.0 (PAT-002). */
  recover: (args: KickstartArgs) => Promise<KickstartResult>;
  /** DESTRUCTIVE — wipe this device's codex and leave the store ready to
   *  hold a new one: every in-memory slice back to its default AND
   *  `adapter.clearAll()` (all 19 persisted keys, including the
   *  `uiSettings_enc` sidecar nothing else can reach).
   *
   *  This is THE supported "start fresh" entry point, and the reason it
   *  exists: until it shipped, `clearAll()` had no production caller in any
   *  repo, so a consumer creating a codex on a device that already held one
   *  inherited its pure keypairs and UI settings (incident 2026-12-13).
   *
   *  Leaves the SESSION alone (password cache + lock state survive, so the
   *  captured password still seals the new codex's secrets — call
   *  `useCodexAuth().lock()` too if the session should go), and does NOT
   *  clear redux-persist's `persist:root`: that key is the CONSUMER's own
   *  store, never the codex's. A consumer whose persisted state mirrors
   *  codex data must clear that itself. */
  resetCodex: () => Promise<void>;
}

export function useCodexLifecycle(): CodexLifecycleView {
  const store = useCodexStore();
  const actions = store((s) => s.actions);
  return {
    kickstart: actions.kickstartCodex,
    recover: actions.recoverCodexFromMnemonic,
    resetCodex: actions.resetCodex,
  };
}
