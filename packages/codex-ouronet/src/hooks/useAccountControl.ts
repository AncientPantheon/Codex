import { useMemo } from "react";
import { useCodex } from "@ancientpantheon/codex-ui/hooks";
// Imported by DIRECT path, never through a barrel: `accounts/accountControl.js`
// is a deliberate runtime LEAF with no `accounts/index.ts` beside it, so that
// nothing can route an import back through the UI layer and close a cycle.
// Same convention as `zbom/patron/usePatronAutoSelect.ts:47`.
import { describeAccountControl } from "../accounts/accountControl.js";
import type {
  AccountControl,
  AccountControlCodexKeys,
} from "../accounts/accountControl.js";
import type { IOuroAccount } from "../types/entities.js";

/**
 * What this codex can do with one Ouronet account, read off the LIVE store
 * (design D3's hook half).
 *
 * The whole point is that no consumer rebuilds the codex pub set.
 * `buildCodexPubSet`'s third argument (`pureKeypairs`) is silently droppable,
 * and dropping it omits every pure keypair from the set — which reports a
 * fully controllable account as UNREACHABLE. That under-selection has already
 * shipped twice in this repo (`PatronSpend.tsx:559`, two arguments; the
 * `Keyset failure (keys-all)` of 1.9.1 from the other end), so the argument
 * shape is expressed exactly once, inside {@link describeAccountControl}, and
 * every React surface comes through here.
 *
 * Returns the SAME object `describeAccountControl(account, { kadenaSeeds,
 * pureKeypairs })` returns — this hook adds no field and reinterprets none.
 * It only sources the two key slices from the store and memoizes on them, so
 * a consumer can put the answer in a dependency array (the obvious way to
 * react to "this account just became spendable") without re-rendering
 * forever.
 *
 * Lives in codex-ouronet, not codex-ui, for the same reason
 * {@link useNeedsStructuralUpgrade} does: it needs a codex-ouronet-owned
 * value (`describeAccountControl`, and through it `@stoachain`'s guard
 * analysis), and codex-ui must carry NO value edge into codex-ouronet or
 * @stoachain — the established core <- ui <- ouronet direction, enforced by
 * `tests/structural-guards.test.ts`. It still reads the store through
 * codex-ui's `useCodex()`, exactly as the zbom patron hook does.
 *
 * `null`/`undefined` is answered, never thrown on — a surface holding "the
 * selected account, or none yet" calls straight through.
 */
export function useAccountControl(
  account: IOuroAccount | null | undefined,
): AccountControl {
  const { kadenaSeeds, pureKeypairs } = useCodex();

  // The two key slices, memoized on their own identities first — the same
  // shape `zbom/patron/usePatronAutoSelect.ts:179` builds, so the answer
  // object below is recomputed only when the codex's key material or the
  // account itself actually changes.
  const codexKeys = useMemo<AccountControlCodexKeys>(
    () => ({ kadenaSeeds, pureKeypairs }),
    [kadenaSeeds, pureKeypairs],
  );

  return useMemo(
    () => describeAccountControl(account, codexKeys),
    [account, codexKeys],
  );
}
