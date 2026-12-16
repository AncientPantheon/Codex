/**
 * Pure classifier behind the Codex Info display's Barebone/Enriched
 * breakdown (docs/work/codex-info-barebone-enriched/design.md).
 *
 * Barebone = system-created material only: the one prime Chainweb seed and
 * its accounts, the one prime Ouronet account derived from it, the prime
 * Arweave seed and its accounts, and any structural pure keys
 * (`isCodexGuard` / `isDuoPurePrime`) — none of these are ever user-added,
 * regardless of which internal path created them.
 *
 * Enriched = anything the user added on top of that: extra seeds, extra
 * accounts, extra pure keys, extra Arweave material.
 *
 * A pure function — no store, adapter, or React import. `CodexInfoCard`
 * (T4) feeds it a slice of `CodexStoreState`; `CodexInfoPanel` (codex-ui)
 * cannot call it at all (architectural boundary — codex-ui does not depend
 * on codex-ouronet; see design.md's Approach).
 */

import type { CodexStoreState } from "../state/store.js";
import { isObservationalAccount } from "../types/entities.js";

export interface CodexInventoryBreakdown {
  classification: "barebone" | "enriched";
  barebone: {
    chainwebSeeds: number;
    chainwebKeys: number;
    ouronetAccounts: number;
    arweaveAccounts: number;
    structuralPureKeys: number;
  };
  enriched: {
    ouronetAccountsOwnedExtra: number;
    ouronetAccountsObservational: number;
    chainwebSeedsExtra: number;
    arweaveSeedsExtra: number;
    seedBasedChainwebKeysExtra: number;
    pureChainwebKeysExtra: number;
    arweaveAccountsExtra: number;
  };
  watched: { ouronet: number; chainweb: number; arweave: number };
  addressBook: { ouronet: number; stoicTags: number; chainweb: number; arweave: number };
  appData: { count: number };
}

type ClassifyCodexInventoryState = Pick<
  CodexStoreState,
  | "kadenaSeeds"
  | "arweaveSeeds"
  | "foreignKeys"
  | "pureKeypairs"
  | "ouroAccounts"
  | "addressBook"
  | "watchList"
  | "consumerSettings"
>;

/** A structural pure key is never user-added — it exists only because a
 *  system-driven path (kickstart's CodexGuard, or auto-pure-keys mode's Duo
 *  Pure Prime pair) created it. */
function isStructuralPureKey(key: { isCodexGuard?: boolean; isDuoPurePrime?: boolean }): boolean {
  return key.isCodexGuard === true || key.isDuoPurePrime === true;
}

/** "Owned, non-prime" — an Ouronet account this codex holds key material
 *  for, that isn't the system-created prime account. Excludes observational/
 *  observed accounts, which get their own row (see
 *  {@link CodexInventoryBreakdown.enriched.ouronetAccountsObservational}) and
 *  must never be folded into this count. */
function isOwnedExtraOuroAccount(account: {
  isPrime?: boolean;
  isObservational?: true;
  isObserved?: boolean;
}): boolean {
  return account.isPrime !== true && !isObservationalAccount(account);
}

export function classifyCodexInventory(
  state: ClassifyCodexInventoryState
): CodexInventoryBreakdown {
  const { kadenaSeeds, arweaveSeeds, foreignKeys, pureKeypairs, ouroAccounts, addressBook, watchList, consumerSettings } =
    state;

  const primeSeeds = kadenaSeeds.filter((seed) => seed.isPrime === true);
  const chainwebSeeds = primeSeeds.length;
  const chainwebKeys = primeSeeds.reduce((sum, seed) => sum + seed.accounts.length, 0);

  const ouronetAccounts = ouroAccounts.filter((account) => account.isPrime === true).length;

  // Helper, not a return field: the id of the prime Arweave seed, or
  // undefined if none has been kickstarted yet.
  const primeArweaveSeedId = arweaveSeeds.find((seed) => seed.isPrime === true)?.id;

  const arweaveForeignKeys = foreignKeys.filter((entry) => entry.chainId.startsWith("arweave"));
  const arweaveAccounts = arweaveForeignKeys.filter(
    (entry) => primeArweaveSeedId !== undefined && entry.seedId === primeArweaveSeedId
  ).length;

  const structuralPureKeys = pureKeypairs.filter(isStructuralPureKey).length;

  const ouronetAccountsOwnedExtra = ouroAccounts.filter(isOwnedExtraOuroAccount).length;
  const ouronetAccountsObservational = ouroAccounts.filter(isObservationalAccount).length;

  // A non-prime seed holding NO material (zero derived chainweb accounts,
  // zero linked foreignKeys) is never "user-added enrichment" — it is
  // structurally empty. This is not hypothetical: kickstartCodex's own
  // "fresh-dalos backing seed" (F-012, store.ts) is ALWAYS created,
  // ALWAYS non-prime, and ALWAYS has `accounts: []` — found via behavioral
  // verification of this classifier against a real kickstarted codex, which
  // otherwise reported "Enriched" for a codex nothing had been added to.
  const chainwebSeedsExtra = kadenaSeeds.filter(
    (seed) => seed.isPrime !== true && seed.accounts.length > 0
  ).length;
  const arweaveSeedsExtra = arweaveSeeds.filter(
    (seed) => seed.isPrime !== true && arweaveForeignKeys.some((entry) => entry.seedId === seed.id)
  ).length;

  const allChainwebKeys = kadenaSeeds.reduce((sum, seed) => sum + seed.accounts.length, 0);
  const seedBasedChainwebKeysExtra = allChainwebKeys - chainwebKeys;

  const pureChainwebKeysExtra = pureKeypairs.filter((key) => !isStructuralPureKey(key)).length;

  const arweaveAccountsExtra = arweaveForeignKeys.length - arweaveAccounts;

  const watched = {
    ouronet: watchList.filter((entry) => entry.type === "ouronet").length,
    chainweb: watchList.filter((entry) => entry.type === "stoa").length,
    arweave: watchList.filter((entry) => entry.type === "arweave").length,
  };

  const addressBookBreakdown = {
    ouronet: addressBook.filter((entry) => entry.type === "ouronet").length,
    stoicTags: addressBook.filter((entry) => entry.type === "stoic-tag").length,
    chainweb: addressBook.filter((entry) => entry.type === "stoa").length,
    arweave: addressBook.filter((entry) => entry.type === "arweave").length,
  };

  const enriched = {
    ouronetAccountsOwnedExtra,
    ouronetAccountsObservational,
    chainwebSeedsExtra,
    arweaveSeedsExtra,
    seedBasedChainwebKeysExtra,
    pureChainwebKeysExtra,
    arweaveAccountsExtra,
  };

  const classification: CodexInventoryBreakdown["classification"] = Object.values(
    enriched
  ).every((count) => count === 0)
    ? "barebone"
    : "enriched";

  return {
    classification,
    barebone: {
      chainwebSeeds,
      chainwebKeys,
      ouronetAccounts,
      arweaveAccounts,
      structuralPureKeys,
    },
    enriched,
    watched,
    addressBook: addressBookBreakdown,
    appData: { count: Object.keys(consumerSettings).length },
  };
}
