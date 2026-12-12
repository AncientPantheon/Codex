/**
 * <ActiveWalletPicker> — switch the active kadena seed and/or ouro account.
 *
 * Renders two dropdowns by default: one for kadena seeds, one for ouro
 * accounts. Consumers can override either or both via render-prop slots,
 * or take full control with the `render` prop.
 *
 * Reads from useActiveWallet (for the current selections) + useCodex
 * (for the lists). Mutations go through useActiveWallet's setters,
 * which are non-persistent (active selection is runtime-only).
 *
 * The ouro-account dropdown splits OBSERVATIONAL accounts — the ones added by
 * address alone, with no derivation — into their own labelled `<optgroup>`
 * (design D7 of `docs/work/observational-ouronet-accounts/design.md`). They
 * stay SELECTABLE: provenance labels the pool, it never gates the selection.
 */

import * as React from "react";
import { useActiveWallet } from "../hooks/useActiveWallet.js";
import { useCodex } from "../hooks/useCodex.js";
import type { IStoaChainSeed, IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

/** The two `<optgroup>` headings (design D7 of
 *  `docs/work/observational-ouronet-accounts/design.md`). Observational
 *  accounts get their OWN labelled pool and stay fully SELECTABLE: picking one
 *  behaves exactly like picking a seed-derived account — the capability answer
 *  decides what is offered afterwards, and the chain decides what succeeds. */
const DERIVED_GROUP_LABEL = "Derived in this codex";
const OBSERVATIONAL_GROUP_LABEL = "Observational — added by address";

/**
 * Was this account added BY ADDRESS, with no derivation?
 *
 * MIRROR of codex-ouronet's `isObservationalAccount` (including the legacy
 * `isObserved` spelling design D2 keeps readable), deliberately NOT imported:
 * codex-ui's dependency on codex-ouronet is TYPE-ONLY — every existing import
 * from it in this package is an `import type`, erased under
 * `verbatimModuleSyntax` — and the two packages are a declared CIRCULAR pair
 * bootstrapped by `scripts/build-circular-pair.mjs`. A value edge from this
 * component into the Ouronet package would make that cycle real at runtime.
 * Both fields are typed on `IOuroAccount`, so this reads them rather than
 * hardcoding a string the way the design warns consumers not to.
 */
function isAddedByAddress(account: IOuroAccount): boolean {
  return account.isObservational === true || account.isObserved === true;
}

export interface ActiveWalletPickerRenderArgs {
  kadenaSeeds: IStoaChainSeed[];
  ouroAccounts: IOuroAccount[];
  activeStoaChainWalletId: string | null;
  activeOuroAccountId: string | null;
  setActiveStoaChainWallet: (id: string | null) => void;
  setActiveOuroAccount: (id: string | null) => void;
}

export interface ActiveWalletPickerProps {
  className?: string;
  render?: (args: ActiveWalletPickerRenderArgs) => React.ReactNode;
  /** Override individual kadena-seed option rendering. */
  renderStoaChainSeedOption?: (seed: IStoaChainSeed) => React.ReactNode;
  /** Override individual ouro-account option rendering. */
  renderOuroAccountOption?: (account: IOuroAccount) => React.ReactNode;
  /** Hide the kadena seed picker (e.g. consumer doesn't surface it). */
  hideStoaChainSeedPicker?: boolean;
  /** Hide the ouro account picker. */
  hideOuroAccountPicker?: boolean;
}

export function ActiveWalletPicker({
  className,
  render,
  renderStoaChainSeedOption,
  renderOuroAccountOption,
  hideStoaChainSeedPicker,
  hideOuroAccountPicker,
}: ActiveWalletPickerProps): React.JSX.Element {
  const codex = useCodex();
  const active = useActiveWallet();

  const observationalAccounts = codex.ouroAccounts.filter(isAddedByAddress);
  const derivedAccounts = codex.ouroAccounts.filter((a) => !isAddedByAddress(a));

  /** ONE option renderer for both the flat list and both `<optgroup>`s, so the
   *  `renderOuroAccountOption` seam keeps applying to every account whichever
   *  pool it lands in — a grouped branch that inlined its own `<option>` would
   *  silently drop a consumer's override for exactly the new kind. */
  const renderOption = (acc: IOuroAccount): React.ReactNode =>
    renderOuroAccountOption ? (
      <React.Fragment key={acc.id}>{renderOuroAccountOption(acc)}</React.Fragment>
    ) : (
      <option key={acc.id} value={acc.id}>
        {acc.name ?? acc.address}
        {acc.isPrime ? " ★" : ""}
      </option>
    );

  const renderArgs: ActiveWalletPickerRenderArgs = {
    kadenaSeeds: codex.kadenaSeeds,
    ouroAccounts: codex.ouroAccounts,
    activeStoaChainWalletId: active.activeStoaChainWalletId,
    activeOuroAccountId: active.activeOuroAccountId,
    setActiveStoaChainWallet: active.setActiveStoaChainWallet,
    setActiveOuroAccount: active.setActiveOuroAccount,
  };

  if (render) {
    return <>{render(renderArgs)}</>;
  }

  return (
    <div className={className}>
      {!hideStoaChainSeedPicker && (
        <label>
          StoaChain seed
          <select
            value={active.activeStoaChainWalletId ?? ""}
            onChange={(e) =>
              active.setActiveStoaChainWallet(e.target.value || null)
            }
          >
            <option value="">— none —</option>
            {codex.kadenaSeeds.map((seed) =>
              renderStoaChainSeedOption ? (
                <React.Fragment key={seed.id}>
                  {renderStoaChainSeedOption(seed)}
                </React.Fragment>
              ) : (
                <option key={seed.id} value={seed.id}>
                  {seed.name ?? seed.id} ({seed.seedType})
                </option>
              )
            )}
          </select>
        </label>
      )}
      {!hideOuroAccountPicker && (
        <label>
          Ouro account
          <select
            value={active.activeOuroAccountId ?? ""}
            onChange={(e) =>
              active.setActiveOuroAccount(e.target.value || null)
            }
          >
            <option value="">— none —</option>
            {/* Grouped ONLY once the codex actually holds an observational
                account (design D7). With none, this renders the original flat
                option list byte-identically — a lone `<optgroup>` heading on
                every existing consumer's picker would be a visual change in
                return for no information. */}
            {observationalAccounts.length === 0 ? (
              codex.ouroAccounts.map(renderOption)
            ) : (
              <>
                <optgroup label={DERIVED_GROUP_LABEL}>
                  {derivedAccounts.map(renderOption)}
                </optgroup>
                <optgroup label={OBSERVATIONAL_GROUP_LABEL}>
                  {observationalAccounts.map(renderOption)}
                </optgroup>
              </>
            )}
          </select>
        </label>
      )}
    </div>
  );
}
