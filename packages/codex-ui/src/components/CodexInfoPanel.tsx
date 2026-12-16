/**
 * <CodexInfoPanel> — read-only stats panel.
 *
 * Useful for settings pages / dashboards that want to show "the codex
 * has N seeds, M accounts, K pure keypairs, last updated X ago". No
 * mutation, pure display.
 *
 * Default markup is a semantic <dl> with terms and definitions.
 * Consumers theme via className + render-prop slots, or take full
 * control via the `render` prop.
 */

import * as React from "react";
import { useCodex } from "../hooks/useCodex.js";

// codex-ui cannot import codex-ouronet's own `isObservationalAccount`
// predicate — the dependency only runs the other way (codex-ouronet depends
// on codex-ui, never the reverse), so this is a small, deliberately
// duplicated local copy of the same two-line check, not a shared import.
// Same justified-duplication pattern already used for `isObservationalCandidate`
// and the other structural copies logged in docs/work/backlog.md. See
// docs/work/codex-info-barebone-enriched/design.md's "Approach" section.
const isObservationalEntry = (a: {
  isObservational?: boolean;
  isObserved?: boolean;
}): boolean => a.isObservational === true || a.isObserved === true;

export interface CodexInfoRenderArgs {
  isReady: boolean;
  isLocked: boolean;
  isDirty: boolean;
  stoaChainSeedsCount: number;
  ouroAccountsCount: number;
  /** Ouro accounts the codex actually controls the keys for (not
   *  observational/observed). Additive alongside `ouroAccountsCount`, which
   *  keeps reporting the unblended total for existing consumers. */
  ouroAccountsOwnedCount: number;
  /** Ouro accounts added by address only (`isObservational` or the legacy
   *  `isObserved` flag) — no keys held, counted separately so the headline
   *  total never blends "owned" with "watched". */
  ouroAccountsObservationalCount: number;
  pureKeypairsCount: number;
  addressBookCount: number;
  watchListCount: number;
  schemaVersion: number;
  lastUpdatedAt: string | null;
  lastUpdatedDevice: string;
}

export interface CodexInfoPanelProps {
  className?: string;
  render?: (args: CodexInfoRenderArgs) => React.ReactNode;
}

export function CodexInfoPanel({
  className,
  render,
}: CodexInfoPanelProps): React.JSX.Element {
  const codex = useCodex();

  const ouroAccountsObservationalCount = codex.ouroAccounts.filter(
    isObservationalEntry
  ).length;
  const ouroAccountsOwnedCount =
    codex.ouroAccounts.length - ouroAccountsObservationalCount;

  const args: CodexInfoRenderArgs = {
    isReady: codex.isReady,
    isLocked: codex.isLocked,
    isDirty: codex.isDirty,
    stoaChainSeedsCount: codex.kadenaSeeds.length,
    ouroAccountsCount: codex.ouroAccounts.length,
    ouroAccountsOwnedCount,
    ouroAccountsObservationalCount,
    pureKeypairsCount: codex.pureKeypairs.length,
    addressBookCount: codex.addressBook.length,
    watchListCount: codex.watchList.length,
    schemaVersion: codex.schemaVersion,
    lastUpdatedAt: codex.lastUpdatedAt,
    lastUpdatedDevice: codex.lastUpdatedDevice,
  };

  if (render) {
    return <>{render(args)}</>;
  }

  return (
    <dl className={className}>
      <dt>Status</dt>
      <dd>
        {args.isReady ? "Ready" : "Initialising…"}
        {args.isLocked ? " · Locked" : " · Unlocked"}
        {args.isDirty ? " · Unsaved" : ""}
      </dd>
      <dt>StoaChain seeds</dt>
      <dd>{args.stoaChainSeedsCount}</dd>
      <dt>Ouro accounts</dt>
      <dd>{args.ouroAccountsOwnedCount}</dd>
      <dt>Observational Ouro accounts</dt>
      <dd>{args.ouroAccountsObservationalCount}</dd>
      <dt>Pure keypairs</dt>
      <dd>{args.pureKeypairsCount}</dd>
      <dt>Address book entries</dt>
      <dd>{args.addressBookCount}</dd>
      <dt>Watch list entries</dt>
      <dd>{args.watchListCount}</dd>
      <dt>Schema version</dt>
      <dd>{args.schemaVersion}</dd>
      <dt>Last updated</dt>
      <dd>
        {args.lastUpdatedAt
          ? `${args.lastUpdatedAt} (${args.lastUpdatedDevice})`
          : "never"}
      </dd>
    </dl>
  );
}
