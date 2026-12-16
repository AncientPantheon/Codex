/**
 * useCodexIdentity — read the codex's double-Apollo identity (v0.3.0+) and
 * build the unsigned on-chain registration tx.
 *
 * Thin wrapper: subscribes directly to the `codexIdentity` slice (NOT the
 * getter) so a component re-renders when kickstart/migration sets it, and
 * exposes `buildRegisterCodexIdentityTx` verbatim — the action does the
 * identity + active-CodexGuard integrity checks and throws on its own.
 */

import { useCodexStore } from "../provider/index.js";
import type { ICodexIdentity } from "@ancientpantheon/codex-ouronet/types";
import type { UnsignedPactTx } from "@ancientpantheon/codex-ouronet/state";

export interface CodexIdentityView {
  identity: ICodexIdentity | null;
  /** Real deployed `A_RegisterCodexIdentity` is 7 positional args with no
   *  optional trailing one — `patron`/`executor` (Mnemosyne's own accounts)
   *  and `registeredBy` are all REQUIRED, not defaulted or omitted. */
  buildRegisterTx: (opts: {
    patron: string;
    executor: string;
    registeredBy: string;
  }) => UnsignedPactTx;
  /** Compute-and-cache the Master Codex Seed's Koala/Chainweaver dictionary
   *  badges (docs/work/codex-info-barebone-enriched). Exposed verbatim — the
   *  action does the identity/password-cache checks and never throws. */
  ensureMasterSeedDictionaryBadge: () => Promise<{ koala: boolean; chainweaver: boolean } | null>;
}

export function useCodexIdentity(): CodexIdentityView {
  const store = useCodexStore();
  // Direct slice subscription — the state slot is undefined for fresh/legacy
  // codices; coalesce to null at the public boundary (matching the getter).
  const identity = store((s) => s.codexIdentity) ?? null;
  const actions = store((s) => s.actions);

  return {
    identity,
    buildRegisterTx: actions.buildRegisterCodexIdentityTx,
    ensureMasterSeedDictionaryBadge: actions.ensureMasterSeedDictionaryBadge,
  };
}
