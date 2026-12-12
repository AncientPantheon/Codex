// ============================================================================
// ForeignChainsWiring — the playground's app-side wiring of the E4 generic
// Foreign Chains tab to the concrete Arweave panel (the wiring E4 scope-fenced
// out to E5).
//
// `buildArweaveWiring({ mode })` builds a fresh `createForeignChainRegistry()`
// INSTANCE, registers the mode's adapter (mock in mock mode), and returns:
//   - `foreignChains`      — `registry.list()` (the injected id list the generic
//                            tab dispatches off; NO module-global accessor, D3 F-001)
//   - `foreignChainPanels` — `{ [ARWEAVE_CHAIN_ID]: ArweavePanel,
//                            [CHAINWEB_RAIL_ID]: ChainwebPanel }` (the app wires
//                            the panels; codex-ui stays chain-free — no edge).
//                            Together with the id list above this IS Class 2:
//                            the vertical blockchain rail + the selected chain's
//                            own category strip.
//   - `panelDeps`          — the E4 `ArweavePanelDeps` bundle fed into the panel
//                            context provider
//
// The address book the panel's Send recipient picker offers is NOT a fake: the
// component reads the REAL codex slice (`useAddressBook`) and maps it through
// `toPanelAddressBook`, which is where an `arweave`-typed entry acquires the
// `chainId` the Send area filters on.
//
// The `mode` param keeps the wiring MODE-SWAPPABLE for the real toggle (T15.6
// adds `ARWEAVE_WIRING_MODE_REAL` + the real adapter/seams; this file owns the
// switch). The `ForeignChainsWiring` component mounts the WHOLE `CodexTabs`
// shell — Class 2 already fed the rail — wrapped in the `ArweavePanelProvider`
// so the panel + its 5 areas read their fake seams. The app renders this one
// surface; there is no second, parallel foreign-chains section.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { createForeignChainRegistry } from "@ancientpantheon/codex-core";
import {
  ARWEAVE_CHAIN_ID,
  registerArweaveAddressValidator,
} from "@ancientpantheon/codex-arweave/address-book";
import {
  ArweavePanel,
  ArweavePanelProvider,
  CodexIdPage,
  type ArweavePanelDeps,
  type PanelAddressBookEntry,
} from "@ancientpantheon/codex-arweave/panel";
import {
  MemoryLibraryStore,
  rebuildLibraryForAllOwners,
  type LibraryStore,
  type MultiOwnerRebuildProgress,
} from "@ancientpantheon/codex-arweave/library";
import {
  ChainwebPanel,
  CodexTabs,
  type CodexTabKey,
} from "@ancientpantheon/codex-ouronet/ui";
import {
  getRegisteredChains,
  useAddressBook,
  useCodex,
  useCodexAuth,
  useCodexIdentity,
  useOuroAccounts,
  useSignTransaction,
  useStoaChainSeeds,
  useWatchList,
} from "@ancientpantheon/codex-ouronet/hooks";
import type { SignTransactionView } from "@ancientpantheon/codex-ouronet/hooks";
import { useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { verifyCodexPassword } from "@ancientpantheon/codex-ouronet/rekey";
import type { CodexSnapshot } from "@ancientpantheon/codex-ouronet/types";
import { curveOf } from "@ancientpantheon/codex-ouronet/codex-identity";
import {
  buildRecordArweaveUploadPactCode,
  isCodexIdentityRegisteredOnChain,
  openBatch,
  closeBatch,
  abandonBatch,
  preflightSigned,
  type PreflightOutcome,
} from "@ancientpantheon/codex-ouronet/zbom";
import type {
  AddressBookEntry,
  ICodexIdentity,
  IOuroAccount,
  IStoaChainSeed,
} from "@ancientpantheon/codex-ouronet/types";
import type { WatchListEntry } from "@ancientpantheon/codex-ouronet/types";
import type { ForeignChainPanels } from "@ancientpantheon/codex-ui/ui/foreign-chains";
import { encryptStringV2, smartDecrypt } from "@stoachain/stoa-core/crypto";
import {
  KADENA_CHAIN_ID as STOACHAIN_CHAIN_ID,
  KADENA_NETWORK as STOACHAIN_NETWORK,
} from "@stoachain/stoa-core/constants";
import {
  KADENA_NAMESPACE as STOACHAIN_NAMESPACE,
  STOA_AUTONOMIC_OURONETGASSTATION,
} from "@ouronet/ouronet-core/constants";
import { Pact } from "@stoachain/kadena-stoic-legacy/client";

import { createGatewayPool, type GatewayPool } from "@ancientpantheon/arweave-core";
import type { ForeignChainAdapter, ForeignKeyEntry } from "@ancientpantheon/codex-core";

import { createWorkerKeygenRunner } from "@ancientpantheon/codex-arweave/keygen";

import { buildMockPanelDeps, createMockArweaveAdapter } from "./mockArweaveAdapter";
import {
  buildRealPanelDeps,
  createArweaveKeyPersistence,
  createKeygenWorker,
  createRealArweaveAdapter,
} from "./realArweaveAdapter";
import { DEFAULT_GATEWAY_URL } from "./ArweaveModeToggle";
import { masterChainwebSeedName } from "@ancientpantheon/codex-core";
import { MASTER_ARWEAVE_SEED } from "@ancientpantheon/codex-core";

// Register the Arweave address-book validator on the module-level default
// registry, mirroring how packages/codex/src/ui/CodexTabsWired.tsx does it for
// ITS OWN composition — this app does not depend on or import that package, so
// without this call `validateAddress(ARWEAVE_CHAIN_ID, ...)` throws
// UnknownChainError the moment anything in THIS app's real tree calls it (found
// via ArweaveAccountsArea's "Watch" button, the first real reachable call site
// in this app; SendArweaveModal, the actually-mounted send modal, never calls
// validateAddress at all, so that feature is unaffected). Guarded so a
// re-import (HMR / repeated module eval) doesn't re-register.
if (!getRegisteredChains().includes(ARWEAVE_CHAIN_ID)) {
  registerArweaveAddressValidator();
}

/**
 * The Class 2 rail id for Chainweb. It is the CHAIN-RAIL vocabulary shared with
 * `ForeignChainAdapter.id` / `ForeignKeyEntry.chainId` — deliberately NOT
 * `STOACHAIN_CHAIN_ID` ("kadena:mainnet"), which is the ADDRESS-BOOK chain id in
 * a different namespace. Chainweb contributes a PANEL only (its keys live in the
 * codex itself), so it has no registry adapter and is appended to the rail
 * behind the registry's own ids.
 */
export const CHAINWEB_RAIL_ID = "chainweb";

/**
 * Display-label override for the Chainweb rail id (owner ruling, 2026-09-26:
 * "Chainweb that we are supporting now, is basically Stoa-Chainweb, but it
 * isnt named as such, so it should be named, Stoa-Chainweb"). The rail id
 * itself (`CHAINWEB_RAIL_ID`, "chainweb") is UNCHANGED — renaming the id
 * would ripple into every test/persisted-state reference keyed on it, for a
 * purely cosmetic ask. `ForeignChainsTab`'s `chainLabels` override exists
 * exactly for this: fix the DISPLAYED text without touching the id. Also
 * fixes the auto-capitalize casing bug a bare rename would hit anyway —
 * `chainLabel()`'s fallback only title-cases the first character, so a
 * hyphenated id like "stoa-chainweb" would otherwise render "Stoa-chainweb"
 * (lowercase second word).
 */
/** The display text the Chainweb rail id renders as — exported so tests don't
 *  hardcode the string a second time (see `CHAIN_RAIL_LABELS` below). */
export const CHAINWEB_RAIL_LABEL = "Stoa-Chainweb";

const CHAIN_RAIL_LABELS: Record<string, string> = {
  [CHAINWEB_RAIL_ID]: CHAINWEB_RAIL_LABEL,
};

/**
 * Map the CODEX address-book slice onto the panel's `addressBook` seam.
 *
 * The Address Book tab stores an Arweave recipient as `type: "arweave"` and
 * writes NO `chainId`, while `SendArea` filters its seam by
 * `chainId === ARWEAVE_CHAIN_ID` — so the chain has to be derived HERE or a
 * saved Arweave address never reaches the recipient picker. Entries of other
 * kinds keep whatever `chainId` they carry (usually none) and are therefore
 * filtered out by the Send area, exactly as intended.
 */
export function toPanelAddressBook(
  entries: AddressBookEntry[],
): PanelAddressBookEntry[] {
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    address: entry.address,
    chainId: entry.type === "arweave" ? ARWEAVE_CHAIN_ID : entry.chainId,
  }));
}

/**
 * Option 2's candidate shape in `ArweaveSeedsArea` (`ArweaveSeedAccountSource`):
 * an Ouronet account whose private key ALREADY is a 1600-bit DALOS bitstring.
 *
 * Declared structurally HERE rather than imported because codex-arweave's
 * `./panel` barrel does not export the Seeds-area prop types — the app can only
 * reach them through a deep source path, which resolves under the playground's
 * src alias but NOT through the package's `exports` map. Structural typing makes
 * this assignable to the component's prop the moment the panel forwards it.
 */
export interface ArweaveSeedAccountSource {
  id: string;
  label: string;
  account: IOuroAccount;
  /** The default selection — CodexPrime. */
  isDefault?: boolean;
}

/**
 * Was this account added BY ADDRESS, with no derivation
 * (`IOuroAccount.isObservational`, design H6)? Read structurally under both
 * the canonical and the legacy (`isObserved`) key — the same way
 * `codex-core/src/codex/masterOuronetAccount.ts` reads it — because
 * codex-ouronet's own `isObservationalAccount` is not on a subpath this app
 * can import yet. Replace this with that import once it is public.
 */
function isObservationalAccountEntry(account: IOuroAccount): boolean {
  return account.isObservational === true || account.isObserved === true;
}

/**
 * Map the codex's Ouronet accounts onto Option 2 of the Arweave define-seed
 * flow: the ACTIVATED (`isActive === true`), `dalos`-curve accounts — WITH ONE
 * carve-out, the prime account is offered regardless of activation.
 *
 * The filters are load-bearing:
 *   - `dalos` only — design.md defers APOLLO (1024-bit) bitstrings, and
 *     `resolveSeedBitString` REFUSES anything that is not exactly 1600 bits
 *     rather than padding it, so an Apollo row could only ever fail.
 *   - activated, UNLESS PRIME — an unactivated non-prime account is not a
 *     usable Ouronet identity yet, so offering it would seed Arweave material
 *     off a half-made account. The prime/CodexPrime account is exempted: it is
 *     the Codex's central, long-lived identity, and `isActive` tracks ON-CHAIN
 *     registration only — a fact with no bearing on whether its private key
 *     material can be decrypted. Requiring it anyway hid CodexPrime from
 *     `ouronetAccounts` whenever the real account had never been activated,
 *     which left Quick Define (and Option 2) permanently disabled with "No
 *     default (CodexPrime) Ouronet account exists in this Codex" even though
 *     CodexPrime very much existed — the reported bug this carve-out fixes.
 *
 * `curveOf` (codex-identity, T1) is the single source of the curve decision: it
 * prefers the recorded `originCurve` and falls back to the address prefix, so
 * accounts written before `originCurve` existed still classify correctly.
 */
export function toArweaveSeedAccounts(
  accounts: IOuroAccount[],
): ArweaveSeedAccountSource[] {
  return accounts
    .filter(
      (account) =>
        (account.isActive === true || account.isPrime === true) &&
        // An account added by address has NO seed material (`secret: ""`), so
        // it can never source a seed here. Excluded explicitly because the
        // `originMode ?? "seedWords"` default below cannot tell it apart from
        // the legacy accounts that default exists for — both have no
        // `originMode` (design H6).
        !isObservationalAccountEntry(account) &&
        curveOf(account) === "dalos" &&
        // The Seed-Based generator's whole premise is that its 1600 bits
        // come from words — an account made from a bitmap/bitstring/scalar
        // has none to show and belongs exclusively to the (separate) Direct
        // generator. A missing originMode (a legacy account predating that
        // field) defaults to "seedWords", matching `bitStringOf`'s own
        // fallback — it is NOT treated as "no words".
        (account.originMode ?? "seedWords") === "seedWords",
    )
    .map((account) => ({
      id: account.id,
      label: account.name ?? account.address,
      account,
      isDefault: account.isPrime === true,
    }));
}

/**
 * Option 3's candidate shape in `ArweaveSeedsArea` (`ArweaveSeedChainwebSource`):
 * an existing Chainweb (StoaChain) seed, captured directly.
 *
 * Carries NO words: the seed's mnemonic stays encrypted in the store and is
 * decrypted LAZILY, for the one seed the user picks, through
 * {@link createRevealSeedWords}. Mapping every seed eagerly would hold every
 * mnemonic of the Codex in memory just to paint a `<select>`.
 *
 * Declared structurally here for the same reason as
 * {@link ArweaveSeedAccountSource} — codex-arweave's `./panel` barrel does not
 * export the Seeds-area prop types.
 */
export interface ArweaveSeedChainwebSource {
  id: string;
  label: string;
  /** The default selection — the Prime Codex Seed. */
  isDefault: boolean;
}

/**
 * Map the codex's Chainweb seeds onto Option 3 of the define-seed flow.
 *
 * The label follows the Chainweb Seed Words surface exactly
 * (`SeedWordsTab`/`StoaAccountsTab`): the prime seed is "Prime Codex Seed" (it
 * carries no `name`, so without this it would render as a blank row) and any
 * other seed falls back to its position. The prime seed is also design.md's
 * default selection for Option 3.
 */
export function toArweaveSeedChainwebSources(
  seeds: IStoaChainSeed[],
): ArweaveSeedChainwebSource[] {
  return seeds.map((seed, i) => ({
    id: seed.id,
    label: masterChainwebSeedName(i, seed.isPrime, seed.name),
    isDefault: seed.isPrime === true,
  }));
}

/**
 * Build Option 2's unlock-gated reveal seam: decrypt ONE account's stored
 * `secret` so the Seeds area can re-derive its 1600-bit DALOS bitstring.
 *
 * The decrypt recipe is `ViewSeedModal`'s, verbatim — `smartDecrypt(
 * account.secret, getCurrentPassword())` — so a secret written under either the
 * V1 or the V2 envelope is readable.
 *
 * RETURNS `null` on every failure (unknown account, locked codex, wrong
 * password) and NEVER throws: the area renders a `null` as an inline "could not
 * read the key material" refusal, while an escaping throw would surface as an
 * unhandled rejection. The plaintext is returned to the caller and never logged,
 * stored or cached here.
 */
export function createRevealAccountSecret({
  accounts,
  getPassword,
}: {
  accounts: readonly IOuroAccount[];
  getPassword: () => string;
}): (accountId: string) => Promise<string | null> {
  return async (accountId: string): Promise<string | null> => {
    const account = accounts.find((entry) => entry.id === accountId);
    if (account === undefined) return null;
    try {
      // `getPassword()` throws on a locked codex — inside the try on purpose.
      return await smartDecrypt(account.secret, getPassword());
    } catch {
      return null;
    }
  };
}

/**
 * Build Option 3's LAZY reveal seam: decrypt ONE Chainweb seed's mnemonic and
 * split it into the words the DALOS ellipse converts.
 *
 * The split is what makes this usable: the store holds the mnemonic as a single
 * ciphertext STRING, and handing that string over whole would be read as one
 * 12-word-long "word" and resolve to a different bitstring — i.e. a seed that
 * silently does not match the Chainweb seed it claims to be.
 *
 * Same failure contract as {@link createRevealAccountSecret}: `null`, never a
 * throw.
 */
export function createRevealSeedWords({
  seeds,
  getPassword,
}: {
  seeds: readonly IStoaChainSeed[];
  getPassword: () => string;
}): (seedId: string) => Promise<readonly string[] | null> {
  return async (seedId: string): Promise<readonly string[] | null> => {
    const seed = seeds.find((entry) => entry.id === seedId);
    if (seed === undefined) return null;
    try {
      const mnemonic = await smartDecrypt(seed.secret, getPassword());
      const words = mnemonic.trim().split(/\s+/).filter(Boolean);
      return words.length === 0 ? null : words;
    } catch {
      return null;
    }
  };
}

/**
 * Build the Prime Arweave seed's ON-DEMAND plaintext-bits reveal seam — the
 * Arweave-SEED counterpart of {@link createRevealAccountSecret} (which
 * reveals an Ouronet ACCOUNT's secret) and {@link createRevealSeedWords}
 * (which reveals a CHAINWEB seed's mnemonic words).
 *
 * `codex-seed-restore-activation` T3: `ArweaveSeedsArea.tsx`'s own "decrypt
 * on demand" pattern covers exactly those two cases — NEITHER reveals an
 * ARWEAVE seed's own bits by id, so this is a genuinely NEW seam, not a
 * reuse of an existing one. (This file's own `revealArweaveSeedBits` above
 * is a different shape: it decrypts EVERY stored seed EAGERLY, in an
 * effect, to populate the Seeds area's synchronous row list — this
 * function instead decrypts exactly ONE seed, on demand, for
 * `checkArweaveRestoreEligibility`/`backupCodex`'s own one-off need.)
 *
 * Same failure contract as `createRevealAccountSecret`/`createRevealSeedWords`:
 * `null`, NEVER a throw — an unknown seed id or a decrypt failure (locked
 * codex, wrong password) both fold into "cannot read this seed's bits right
 * now", which the caller treats as "no recovery tag this time", never an
 * error.
 */
export function createRevealArweaveSeedSecret({
  seeds,
  getPassword,
}: {
  seeds: readonly StoredArweaveSeed[];
  getPassword: () => string;
}): (seedId: string) => Promise<string | null> {
  return async (seedId: string): Promise<string | null> => {
    const seed = seeds.find((entry) => entry.id === seedId);
    if (seed === undefined) return null;
    try {
      // `getPassword()` throws on a locked codex — inside the try on purpose.
      return await smartDecrypt(seed.secret, getPassword());
    } catch {
      return null;
    }
  };
}

/**
 * Build the Codex Identity's Standard half's ON-DEMAND plaintext-bitstring
 * reveal seam (`codex-backup-envelope-encryption`'s new "Standard Apollo"
 * default wrap source — `BackupCodexToLibraryOptions.standardApolloBitstring`).
 * Mirrors {@link createRevealArweaveSeedSecret}'s exact shape/failure
 * contract, EXCEPT there is only ever ONE Codex Identity per codex, so this
 * seam takes NO id argument (unlike the seed-keyed reveal above).
 *
 * `identity` is the SAME `codexIdentity` slice `useCodexIdentity()` exposes
 * — a codex with no Codex Identity yet (`identity === null`) resolves
 * `null`, never a throw. Same failure contract otherwise: a locked codex /
 * wrong password both fold into "cannot read this right now".
 */
export function createRevealStandardApolloBitstring({
  identity,
  getPassword,
}: {
  identity: ICodexIdentity | null;
  getPassword: () => string;
}): () => Promise<string | null> {
  return async (): Promise<string | null> => {
    if (identity === null) return null;
    try {
      // `getPassword()` throws on a locked codex — inside the try on purpose.
      return await smartDecrypt(identity.encryptedStandardBitstring, getPassword());
    } catch {
      return null;
    }
  };
}

/**
 * A codex Arweave seed as the panel's Seeds area consumes it
 * (`ArweaveSeedRecord`): id, label, the 1600-bit `bits` and the prime marker.
 *
 * Declared structurally HERE for the same reason as
 * {@link ArweaveSeedAccountSource} — codex-arweave's `./panel` barrel does not
 * export the Seeds-area prop types.
 */
export interface PanelArweaveSeed {
  id: string;
  label: string;
  /** The 1600-bit DALOS bitstring. SECRET — decrypted from the codex only while
   *  it is unlocked; `""` when it could not be read (locked / wrong password),
   *  which still LISTS the seed rather than making it vanish. */
  bits: string;
  isPrime?: boolean;
  /**
   * Round 25 owner correction ("does this mean i would need to remove it
   * and recreated it, because now the seed is captured?" — yes, for any
   * seed defined BEFORE this field existed; going forward, defining OR
   * reloading a seed captures/restores this automatically). The seed's
   * real word list, decrypted from the codex's separate `wordsSecret`
   * envelope alongside `bits` — `undefined` for a Direct-mode (bitstring/
   * bitmap/scalar-origin) seed, which never has words at all, or for a
   * seed stored before this field existed. Mirrors
   * `ArweaveSeedRecord.words`'s own exact shape (the type this structural
   * interface stands in for) — `ArweaveSeedsArea.tsx`'s "View Seed"
   * reveal already branches on it to show the real Seed (words) tab.
   */
  words?: readonly string[];
}

/** The codex's stored Arweave seed. Structural (the `/types` barrel does not
 *  re-export `IArweaveSeed`); `secret` is CIPHERTEXT. */
export interface StoredArweaveSeed {
  id: string;
  name?: string;
  secret: string;
  createdAt: string;
  isPrime?: boolean;
  /** See `PanelArweaveSeed.words`'s own doc comment — CIPHERTEXT, decrypted
   *  by `revealArweaveSeedWords` the same way `secret`/`revealArweaveSeedBits`
   *  already work. Mirrors `IStoaChainSeed.wordsSecret` exactly. */
  wordsSecret?: string;
}

/** The label a stored seed shows. The Prime Arweave Seed keeps its name even if
 *  the row was stored without one — a blank row would read as "undefined seed",
 *  which is exactly what the Seeds area renders for a seed that does NOT exist. */
function labelOfStoredSeed(seed: StoredArweaveSeed): string {
  const name = seed.name?.trim();
  if (name !== undefined && name !== "") return name;
  return seed.isPrime === true ? MASTER_ARWEAVE_SEED : "Arweave Seed";
}

/**
 * Map the codex's stored Arweave seeds onto the panel's seed records.
 *
 * PURE and SYNCHRONOUS on purpose: the row must appear the instant the panel
 * mounts. The seed is stored as CIPHERTEXT, so the bitstring arrives separately
 * through {@link revealArweaveSeedBits} and is looked up here by id — a seed
 * whose bits are not (yet) readable still LISTS, with `bits: ""`. Deriving the
 * list from the decrypt instead would blank the Seeds area for as long as the
 * PBKDF2 unseal takes, i.e. show "Prime Arweave Seed — undefined" for a seed
 * that very much exists.
 */
export function toPanelArweaveSeeds(
  seeds: readonly StoredArweaveSeed[],
  bitsById: Readonly<Record<string, string>> = {},
  // Round 25 — parallel to `bitsById`, same "seed still lists even before
  // this resolves" contract. See `revealArweaveSeedWords`.
  wordsById: Readonly<Record<string, readonly string[]>> = {},
): PanelArweaveSeed[] {
  return seeds.map((seed) => {
    const record: PanelArweaveSeed = {
      id: seed.id,
      label: labelOfStoredSeed(seed),
      bits: bitsById[seed.id] ?? "",
    };
    if (seed.isPrime !== undefined) record.isPrime = seed.isPrime;
    const words = wordsById[seed.id];
    if (words !== undefined && words.length > 0) record.words = words;
    return record;
  });
}

/**
 * Unseal the stored seeds' 1600-bit bitstrings — the unlock-gated reveal seam
 * for the Arweave seeds, the counterpart of {@link createRevealAccountSecret}.
 *
 * Returns an id → bits map. NEVER throws and never logs: a locked codex (or a
 * seed sealed under an older password) simply contributes no entry for that
 * seed, which leaves its row listed but without material — a seed that
 * disappears is the bug this slice exists to fix, and a throw here would take
 * the whole Seeds area down with it.
 */
export async function revealArweaveSeedBits(
  seeds: readonly StoredArweaveSeed[],
  getPassword: () => string,
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    seeds.map(async (seed): Promise<[string, string] | null> => {
      try {
        // `getPassword()` throws on a locked codex — inside the try on purpose.
        return [seed.id, await smartDecrypt(seed.secret, getPassword())];
      } catch {
        return null;
      }
    }),
  );
  return Object.fromEntries(entries.filter((e): e is [string, string] => e !== null));
}

/**
 * Round 25 owner correction: "this seed, still doesnt show the seed words
 * when looking only the bitstring elements. Is this becuase it was created
 * before that could be captured..." — yes, exactly that; this is the fix.
 * Unseals `wordsSecret`, the SEPARATE envelope `createArweaveSeedPersistence`
 * below now writes whenever real words were in hand at define time. Mirrors
 * `revealArweaveSeedBits` exactly — same "never throws, a seed with no
 * words (or not yet readable) just contributes no entry" contract, so a
 * genuinely wordless (Direct-mode) seed and a locked codex are both
 * indistinguishable from "no words to show" here, same as the one existing
 * "no words" note in `ArweaveSeedsArea.tsx`'s own reveal already documents.
 */
export async function revealArweaveSeedWords(
  seeds: readonly StoredArweaveSeed[],
  getPassword: () => string,
): Promise<Record<string, readonly string[]>> {
  const entries = await Promise.all(
    seeds.map(async (seed): Promise<[string, readonly string[]] | null> => {
      if (seed.wordsSecret === undefined) return null;
      try {
        const plain = await smartDecrypt(seed.wordsSecret, getPassword());
        const words = plain.trim().split(/\s+/).filter(Boolean);
        return words.length > 0 ? [seed.id, words] : null;
      } catch {
        return null;
      }
    }),
  );
  return Object.fromEntries(
    entries.filter((e): e is [string, readonly string[]] => e !== null),
  );
}

/**
 * Build the define-seed PERSIST seam: seal a newly defined seed at the codex
 * password and hand it to the store.
 *
 * RECOVERY-CRITICAL and the fix for the reported bug — before this, a defined
 * seed lived in `ArweavePanel` state and was destroyed the moment the Class-2
 * chain rail unmounted the panel, leaving its RSA keys orphaned in Accounts
 * with nothing able to regenerate them.
 *
 * The plaintext bitstring exists only as the argument: what leaves is the
 * `encryptStringV2` ciphertext (the same V2 envelope account secrets and
 * foreign keys use, so ONE codex password unlocks everything). It is never
 * logged, never stored in the clear and never put in an error message.
 *
 * `isPrime` is deliberately NOT forwarded: the codex owns primality (the first
 * seed it ever stores becomes the Prime Arweave Seed), so the UI's positional
 * notion can never conflict with the store's.
 */
export function createArweaveSeedPersistence({
  getPassword,
  addArweaveSeed,
}: {
  getPassword: () => string;
  addArweaveSeed: (seed: StoredArweaveSeed) => Promise<void>;
}): (seed: PanelArweaveSeed) => Promise<void> {
  return async (seed: PanelArweaveSeed): Promise<void> => {
    const secret = await encryptStringV2(seed.bits, getPassword());
    // Round 25 — see `PanelArweaveSeed.words`'s own doc comment: a SEPARATE
    // encrypted field, only written when real words are actually in hand
    // (never derivable back from `bits` alone — `seedWordsToBitString` is
    // one-way). `words?.length` guards against persisting an empty-but-
    // defined array as a falsely "real" `wordsSecret`.
    const wordsSecret =
      seed.words && seed.words.length > 0
        ? await encryptStringV2(seed.words.join(" "), getPassword())
        : undefined;
    await addArweaveSeed({
      id: seed.id,
      name: seed.label,
      secret,
      wordsSecret,
      createdAt: new Date().toISOString(),
    });
  };
}

/** What a seed deletion must remove — the seed's OWN key ids, resolved by the
 *  Seeds area from the entries it already holds. Mirrors the area's
 *  `ArweaveSeedDeletion` (which the panel barrel does not export). */
export interface ArweaveSeedDeletionRequest {
  seedId: string;
  keyIds: readonly string[];
}

/**
 * Build the seed→keys delete cascade: remove every `ForeignKeyEntry` the deleted
 * seed produced. Without it the seed row disappears and its RSA keys ORPHAN in
 * Arweave → Accounts — entries no seed can ever regenerate, which is exactly
 * what design.md rules out.
 *
 * SEQUENTIAL, deliberately: the store's `deleteForeignKey` is a read-modify-write
 * over the whole `foreignKeys` slice followed by a full-snapshot save, so firing
 * them in parallel would have each call start from the same pre-delete array and
 * resurrect the keys of its siblings.
 */
export function createSeedKeyDeleter({
  deleteForeignKey,
  deleteArweaveSeed,
}: {
  deleteForeignKey: (id: string) => Promise<void>;
  /** Removes the SEED itself from the codex. Optional so the pure key-cascade
   *  contract still stands on its own; wired, the delete is complete — seed and
   *  keys gone together, which is what design.md requires. */
  deleteArweaveSeed?: (id: string) => Promise<void>;
}): (request: ArweaveSeedDeletionRequest) => Promise<void> {
  return async ({ seedId, keyIds }: ArweaveSeedDeletionRequest): Promise<void> => {
    for (const id of keyIds) {
      await deleteForeignKey(id);
    }
    // The seed goes LAST: if a key delete fails, the seed that can regenerate
    // that key is still there.
    await deleteArweaveSeed?.(seedId);
  };
}

/**
 * `codex-identity-onchain-tracking` T4: build the self-service
 * `C_RecordArweaveUpload` seam — forwarded to `buildRealPanelDeps`'s
 * `recordArweaveUpload` option, which `backupCodex` fires (non-blocking)
 * after a successful upload. Degrades HONESTLY at every step, exactly like
 * design.md's "Recording failures never block or fail the backup itself"
 * and "Honest 'not registered' state, always" — every missing precondition
 * is a quiet no-op, never a thrown error, so a recording attempt can never
 * surface as (or delay) a backup failure.
 *
 * `getCodexIdentity`/`getCodexGuardPublic` are read FRESH at call time
 * (`store.getState().actions...`, never a value closed over at render
 * time) — this seam runs well after the render that built it, against
 * whatever the codex's identity/guard actually are at that later moment.
 * `ouronetAccounts` is the SAME `isDefault`-prime resolution Option 2 of
 * the define-seed flow already uses (`toArweaveSeedAccounts`) — not a
 * second "find the prime" query. `execute` is `useSignTransaction().execute`,
 * the SAME CFM strategy wrapper `RegisterStoicTagModal.tsx`'s own
 * `handleExecute` drives.
 *
 * `docs/work/zbom-verify-without-sending/` Pass 1: the returned function
 * also accepts an optional `verifyOnly` — when true, it wraps the SAME
 * `execute({build, guards})` call the same way `RegisterStoicTagModal.tsx`'s
 * own `handleExecute` does (`openBatch()` before, `closeBatch()` +
 * `preflightSigned()` after, `abandonBatch()` in `finally` GATED on
 * `openedBatch` — this call's own `openBatch()` having actually succeeded —
 * not on `verifyOnly` alone, so a verify that throws mid-build can never
 * leave a batch open for a later real call, AND a losing `openBatch()`
 * attempt (because a DIFFERENT, still in-flight caller already owns the
 * batch) can never abandon that other caller's batch) and RESOLVES the
 * `PreflightOutcome` instead of `void`.
 * Nothing was actually sent; a `void`-returning no-op guard above (no
 * identity / not registered / no prime account / no guard) stays a no-op
 * either way — there is nothing to verify when there is nothing to send.
 * No UI calls this with `verifyOnly: true` yet (Pass 1 scope) — a working,
 * tested, programmatic capability only.
 */
export function createRecordArweaveUpload({
  getCodexIdentity,
  getCodexGuardPublic,
  ouronetAccounts,
  execute,
}: {
  getCodexIdentity: () => ICodexIdentity | null;
  getCodexGuardPublic: () => string | null;
  ouronetAccounts: readonly ArweaveSeedAccountSource[];
  execute: SignTransactionView["execute"];
}): (params: {
  arweaveTxId: string;
  uploadedBytes: number;
  verifyOnly?: boolean;
}) => Promise<PreflightOutcome | void> {
  return async ({ arweaveTxId, uploadedBytes, verifyOnly }): Promise<PreflightOutcome | void> => {
    // (1) No identity at all — nothing to record against.
    const identity = getCodexIdentity();
    if (identity === null) return;

    // (2) The honest "not registered yet" no-op (design.md) — never attempt
    // a submission `C_RecordArweaveUpload` would refuse.
    const codexId = identity.formatted;
    const registered = await isCodexIdentityRegisteredOnChain(codexId);
    if (!registered) return;

    // (3) The self-service call's own patron/executor — no prime Ouronet
    // account to self-serve as means no attempt.
    const patron = ouronetAccounts.find((a) => a.isDefault === true)?.account?.address;
    const executor = ouronetAccounts.find((a) => a.isDefault === true)?.account?.address;
    if (patron === undefined || executor === undefined) return;

    // (4) `C_RecordArweaveUpload` is gated only by the codex's OWN rotatable
    // guard (self-service, not admin) — no guard means no attempt.
    const guardPub = getCodexGuardPublic();
    if (guardPub === null) return;

    const pactCode = buildRecordArweaveUploadPactCode({
      patron,
      executor,
      codexId,
      arweaveTxId,
      uploadedBytes,
    });

    // The SAME build-closure shape `RegisterStoicTagModal.tsx`'s own
    // `handleExecute` uses, minus `paymentKey`/`extraSigners` —
    // `C_RecordArweaveUpload` carries no coin transfer, only the codex's
    // own guard signs.
    //
    // Verify-without-sending: open the batch BEFORE this execute() call —
    // the call itself is COMPLETELY UNCHANGED, the same real build/guards.
    // `openedBatch` tracks whether THIS call's own openBatch() succeeded:
    // `abandonBatch()` in `finally` below is gated on it, not on
    // `verifyOnly`, so a verify that throws mid-build can never leave a
    // batch open for a later real call to be silently captured instead of
    // sent — but a verify whose OWN openBatch() threw (because a DIFFERENT,
    // still in-flight verify elsewhere already owns the module-singleton
    // batch — e.g. a concurrent ZBOM modal's own "Verify without sending")
    // must not abandon that other call's batch. Mirrors the identical fix
    // in RegisterStoicTagModal.tsx's handleExecute.
    let openedBatch = false;
    if (verifyOnly) {
      openBatch();
      openedBatch = true;
    }
    try {
      await execute({
        build: ({
          gasLimit,
          capsKeyPub,
          guardPubs,
          gasPrice,
          creationTime,
        }: {
          gasLimit: number;
          capsKeyPub: string;
          guardPubs: string[];
          gasPrice: number;
          creationTime: number;
        }) => {
          let builder = Pact.builder
            .execution(pactCode)
            .setMeta({
              senderAccount: STOA_AUTONOMIC_OURONETGASSTATION,
              creationTime,
              chainId: STOACHAIN_CHAIN_ID,
              gasLimit,
              gasPrice,
            })
            .setNetworkId(STOACHAIN_NETWORK)
            .addSigner(capsKeyPub, (w: any) => [
              w(`${STOACHAIN_NAMESPACE}.DALOS.GAS_PAYER`, "", { int: 0 }, { decimal: "0.0" }),
            ]);
          for (const gp of guardPubs) builder = (builder as any).addSigner(gp);
          return (builder as any).createTransaction();
        },
        guards: [{ keys: [guardPub], pred: "keys-all" }],
      } as any);

      if (verifyOnly) {
        // Nothing was sent — the signed command was CAPTURED above, not
        // broadcast. Hand it to the real node's own preflight path.
        const captured = closeBatch();
        return await preflightSigned(captured[0].signed);
      }
    } finally {
      if (openedBatch) abandonBatch();
    }
  };
}

/** The mock wiring mode — the default, funds-safe, offline path. */
export const ARWEAVE_WIRING_MODE_MOCK = "mock" as const;

/** The real wiring mode — OPT-IN. Constructs the E1-E3 stack against a gateway. */
export const ARWEAVE_WIRING_MODE_REAL = "real" as const;

/** The set of Arweave wiring modes: the default mock and the opt-in real path. */
export type ArweaveWiringMode =
  | typeof ARWEAVE_WIRING_MODE_MOCK
  | typeof ARWEAVE_WIRING_MODE_REAL;

/**
 * The panel-deps bundle with the Arweave-seed seams the app resolves out of the
 * codex narrowed to the concrete (non-optional) app-side shapes.
 *
 * `ArweavePanelDeps` declares every one of these OPTIONAL — a host that omits
 * one leaves exactly that affordance disabled. The playground fills them ALL,
 * and `ArweavePanel` forwards each straight through to `ArweaveSeedsArea`, so
 * the narrowing here is what documents that no seed affordance is left dark.
 */
export type WiredArweavePanelDeps = ArweavePanelDeps & {
  /** The codex's persisted Arweave seeds, decrypted for this session. The panel
   *  READS its seed list from here instead of owning it, which is what makes a
   *  defined seed survive the chain-rail switch that unmounts the panel.
   *  Not declared on `ArweavePanelDeps` (that file was out of scope for the fix);
   *  `ArweavePanel` reads both seed seams structurally. */
  arweaveSeeds: PanelArweaveSeed[];
  /** Persists a newly defined seed into the codex (ciphertext at rest). */
  onSeedDefined?: (seed: PanelArweaveSeed) => Promise<void>;
  /** The codex's shared watch list, filtered to `type === "arweave"` — a
   *  third-party address the codex does not hold a private key for. Reused
   *  from Chainweb's own `watchList` store slice (D-13); not declared on
   *  `ArweavePanelDeps` for the same reason as the seed seams above. */
  watchedAddresses: WatchListEntry[];
  /** Adds a new watched Arweave address (defaults `type: "arweave"`, generates
   *  the `id`/`createdAt`), or re-labels an existing one by address. A REQUIRED
   *  key (unlike `onSeedDefined?`) whose VALUE may still be `undefined` — left
   *  undefined-able exactly like `revealAccountSecret`, so an unwired caller of
   *  `buildArweaveWiring` never fails to build, and the field is never silently
   *  absent from `panelDeps` either. */
  addWatchedAddress: ((address: string, label?: string) => Promise<void>) | undefined;
  /** Removes a watched Arweave address by its watch-list entry id. Same
   *  required-key/undefined-value contract as {@link addWatchedAddress}. */
  removeWatchedAddress: ((id: string) => Promise<void>) | undefined;
  /** Option 2's candidates: ACTIVATED, `dalos`-curve Ouronet accounts. */
  ouronetAccounts: ArweaveSeedAccountSource[];
  /** Option 3's candidates: the codex's Chainweb seeds (no words — lazy). */
  chainwebSeeds: ArweaveSeedChainwebSource[];
  /** The seeded RSA-4096 batch worker. Its presence is half the gate on the
   *  Seeds area's Generate button (`persistKey` is the other half). */
  workerFactory: () => Worker;
};

/** The assembled wiring the tab + the panel context consume. */
export interface ArweaveWiring {
  /** The injected id list — `registry.list()`, in registration order. */
  foreignChains: string[];
  /** The id → panel-component slot map the generic tab dispatches through. */
  foreignChainPanels: ForeignChainPanels;
  /** The E4 injected-seam bundle fed into the panel context provider. */
  panelDeps: WiredArweavePanelDeps;
}

export interface BuildArweaveWiringOptions {
  /** The wiring mode. Mock is the funds-safe default; real is opt-in. */
  mode: ArweaveWiringMode;
  /** The codex address book, already mapped to the panel seam shape (see
   *  {@link toPanelAddressBook}). Feeds the Send recipient picker. */
  addressBook?: PanelAddressBookEntry[];
  /** The user-configured gateway URL fed to `createGatewayPool` in real mode.
   *  Defaults to the testnet/local `DEFAULT_GATEWAY_URL` (never mainnet). */
  gatewayUrl?: string;
  /** An injected gateway pool for real mode — automated tests pass a FAKE pool
   *  so the "real" path is exercised with ZERO live network. */
  pool?: GatewayPool;
  /** The codex's REAL foreign-key slice (ciphertext-only). Arweave → Accounts
   *  lists these grouped by the seed that produced them, so an empty Codex
   *  shows the empty state and never a demo entry. */
  foreignKeys?: ForeignKeyEntry[];
  /** The codex's Arweave seeds, already decrypted by
   *  {@link toPanelArweaveSeeds}. Empty means the Codex has no seed yet — the
   *  Seeds area then shows the undefined Prime Arweave Seed row. */
  arweaveSeeds?: PanelArweaveSeed[];
  /** The define-seed persist seam ({@link createArweaveSeedPersistence}). */
  onSeedDefined?: (seed: PanelArweaveSeed) => Promise<void>;
  /** The codex's watch list, already filtered to `type === "arweave"`. Empty
   *  (the default) means the Codex has no watched Arweave address yet. */
  watchedAddresses?: WatchListEntry[];
  /** Adds/relabels a watched Arweave address ({@link WiredArweavePanelDeps}'s
   *  own field — see its JSDoc). Left `undefined` disables the add affordance. */
  addWatchedAddress?: (address: string, label?: string) => Promise<void>;
  /** Removes a watched Arweave address by id. Left `undefined` disables the
   *  remove affordance. */
  removeWatchedAddress?: (id: string) => Promise<void>;
  /** Option 2's candidates, already filtered by {@link toArweaveSeedAccounts}. */
  ouronetAccounts?: ArweaveSeedAccountSource[];
  /** Option 2's unlock-gated reveal seam ({@link createRevealAccountSecret}). */
  revealAccountSecret?: (accountId: string) => Promise<string | null>;
  /** Option 3's candidates ({@link toArweaveSeedChainwebSources}). */
  chainwebSeeds?: ArweaveSeedChainwebSource[];
  /** Option 3's LAZY mnemonic reveal seam ({@link createRevealSeedWords}). */
  revealSeedWords?: (seedId: string) => Promise<readonly string[] | null>;
  /** `codex-seed-restore-activation` T3: the Prime Arweave seed's ON-DEMAND
   *  plaintext-bits reveal seam ({@link createRevealArweaveSeedSecret}).
   *  Threaded into `buildRealPanelDeps` (real mode only) alongside the
   *  `primeOuronetAccountId`/`primeArweaveSeedId` this function derives
   *  from `ouronetAccounts`/`arweaveSeeds` below, so `backupCodex` can
   *  reveal the seed's own bits for the recovery-tag cipher without a
   *  second decrypt path. */
  revealArweaveSeedSecret?: (seedId: string) => Promise<string | null>;
  /** `codex-backup-envelope-encryption`: the Codex Identity's Standard
   *  half's ON-DEMAND plaintext-bitstring reveal seam
   *  ({@link createRevealStandardApolloBitstring}) — threaded into
   *  `buildRealPanelDeps` (real mode only) alongside
   *  `revealArweaveSeedSecret` above, so `backupCodex` can supply the
   *  envelope's second default wrap source without a second decrypt path. */
  revealStandardApolloBitstring?: () => Promise<string | null>;
  /** The seed → keys delete cascade ({@link createSeedKeyDeleter}). */
  onDeleteSeed?: (request: ArweaveSeedDeletionRequest) => Promise<void>;
  /** The seeded-keygen worker factory. Defaults to the app's real bundler-built
   *  worker; tests inject a fake (jsdom has no `Worker`). */
  workerFactory?: () => Worker;
  /** The codex password reader (`useCodexAuth().getCurrentPassword`). Supplying
   *  it ARMS the encrypt-at-rest persist path in BOTH modes. */
  getPassword?: () => string;
  /** The codex store's `addForeignKey` action — where a generated key lands. */
  addForeignKey?: (entry: ForeignKeyEntry) => Promise<void>;
  /** The codex store's `deleteForeignKey` action — where a deleted key leaves. */
  deleteForeignKey?: (id: string) => Promise<void>;
  /** Resolves the codex's CURRENT export payload (`useCodexBackup()
   *  .exportForCloud`), threaded through to `CodexBackupArea` via
   *  `ArweavePanelDeps.getExportJson`. LAZY on purpose — called fresh at
   *  confirm-time, never at mount/render time, so a backup always captures
   *  whatever's true at the moment of the click. Without it, both modes'
   *  `backupCodex` fall back to their own unarmed/placeholder behavior. */
  /** `codex-backup-preflight-and-progress` T7 — whether the codex is locked,
   *  and the validated unlock the backup wizard's pre-flight step calls.
   *  Supplied by the hook below (which owns `useCodexAuth` + the store);
   *  this builder is not a hook and cannot read them itself. */
  isLocked?: boolean;
  unlockCodex?: (password: string) => Promise<boolean>;
  /** READ-ONLY scan surfaced on the backup screen, BEFORE the irreversible
   *  operation — the discovery path. */
  scanStaleSecrets?: (
    onProgress?: (done: number, total: number, stage: string) => void,
  ) => Promise<{ stale: Array<{ slice: string; id?: string; field: string }>; checked: number }>;
  /** Repairs secrets sealed under a previous password — forwarded to the
   *  backup wizard's failure screen, which is where the owner finds out. */
  resealStaleSecrets?: (
    previousPassword: string,
    onProgress?: (done: number, total: number, stage: string) => void,
  ) => Promise<{
    repaired: Array<{ slice: string; id?: string; field: string }>;
    stillStale: Array<{ slice: string; id?: string; field: string }>;
    alreadyCurrent: number;
  }>;
  getExportJson?: () => Promise<string>;
  /** Called after a codex-backup upload resolves — the caller's own
   *  `clearDirty()` store action belongs here. Threaded through to both
   *  `buildRealPanelDeps` and `buildMockPanelDeps`. */
  onBackupSuccess?: () => void;
  /** `arweave-non-removable-account` T5: forwarded verbatim to
   *  `ArweavePanelDeps.onAccountUsedForEncryption` in BOTH wiring modes —
   *  mirrors `getExportJson`/`onBackupSuccess`'s own threading discipline
   *  exactly. The `ForeignChainsWiring` component below wires this to the
   *  mounted codex-ouronet store's own `markOuroAccountEncryptedArweaveUpload`
   *  action (the SAME `actions` selector `addForeignKey`/`deleteForeignKey`
   *  already read from), closing the dead-letter gap design.md calls out:
   *  "the trigger exists and fires [in library/flow.ts], but nothing in the
   *  real app is wired to it yet." */
  onAccountUsedForEncryption?: (accountId: string) => void;
  /**
   * `codex-identity-onchain-tracking` T4: the self-service Arweave-upload
   * recording seam, forwarded VERBATIM to `buildRealPanelDeps`'s own
   * identically-named option (real mode only — mock mode has no on-chain
   * tracker to record into, same scope boundary `libraryStore`'s own doc
   * comment below draws for its real-mode-only seam). `ForeignChainsWiring`'s
   * own component below builds this via {@link createRecordArweaveUpload},
   * closing over the mounted store's `getCodexIdentity`/`getCodexGuardPublic`
   * actions (read FRESH at call time, never at render time), the SAME
   * `ouronetAccounts` Option 2 of the define-seed flow already derives, and
   * `useSignTransaction().execute`.
   */
  recordArweaveUpload?: (params: {
    arweaveTxId: string;
    uploadedBytes: number;
  }) => Promise<void>;
  /**
   * `arweave-auto-rebuild-on-unlock`: an injected, STABLE Library persistence
   * seam for REAL mode (forwarded verbatim to `buildRealPanelDeps`'s own
   * identically-named, already-supported parameter — mock mode's
   * `buildMockPanelDeps` has no such override, and does not need one: its
   * `rebuildLibrary` is a true no-op, so there is nothing for an unstable
   * store identity to lose there).
   *
   * Omitting this leaves `buildRealPanelDeps` to default-construct its own
   * fresh `MemoryLibraryStore()` — fine for a caller that only ever builds
   * the wiring ONCE. `ForeignChainsWiring`'s own component below does NOT
   * omit it: `buildArweaveWiring` is `useMemo`'d there, but even a memoized
   * call can still legitimately recompute more than once across a component's
   * lifetime (e.g. its own `arweaveSeeds` memo settling identity once,
   * shortly after mount, as its seed-bits/-words reveal effects resolve) —
   * and the background `rebuildLibraryForAllOwners` run must keep writing
   * into the SAME store instance `ArweavePanel`'s mounted `LibraryArea`
   * reads from, across any such recompute, or its reconciled entries become
   * invisible (written into a store nothing downstream still points at).
   */
  libraryStore?: LibraryStore;
}

/**
 * Build the mode's Arweave wiring: a fresh registry with the mode's adapter
 * registered, the `foreignChains` id list, the `foreignChainPanels` slot map,
 * and the panel-context deps. Mode-swappable — `mode === "real"` swaps the mock
 * adapter + fake seams for the real E1-E3 stack against the configured gateway.
 *
 * FUNDS-SAFETY: the real adapter/pool is constructed ONLY in the `mode === "real"`
 * branch. The default mock path never reaches `createRealArweaveAdapter`, so
 * building the default wiring opens no network connection.
 */
export function buildArweaveWiring({
  mode,
  gatewayUrl = DEFAULT_GATEWAY_URL,
  pool,
  libraryStore,
  addressBook = [],
  foreignKeys = [],
  arweaveSeeds = [],
  onSeedDefined,
  watchedAddresses = [],
  addWatchedAddress,
  removeWatchedAddress,
  ouronetAccounts = [],
  revealAccountSecret,
  chainwebSeeds = [],
  revealSeedWords,
  revealArweaveSeedSecret,
  revealStandardApolloBitstring,
  onDeleteSeed,
  workerFactory = createKeygenWorker,
  getPassword,
  addForeignKey,
  deleteForeignKey,
  isLocked,
  unlockCodex,
  resealStaleSecrets,
  scanStaleSecrets,
  getExportJson,
  onBackupSuccess,
  onAccountUsedForEncryption,
  recordArweaveUpload,
}: BuildArweaveWiringOptions): ArweaveWiring {
  const registry = createForeignChainRegistry();

  // The encrypt-at-rest persist path behind `ArweavePanel.persistKey`. ARMED
  // whenever the caller wired the codex password; unarmed it is left to the
  // mode's own (refusing / inert) keyring seams.
  const persistence =
    getPassword === undefined
      ? null
      : createArweaveKeyPersistence({
          getPassword,
          addForeignKey: addForeignKey ?? (async () => {}),
          deleteForeignKey,
        });

  let adapter: ForeignChainAdapter;
  let baseDeps: ArweavePanelDeps;

  if (mode === ARWEAVE_WIRING_MODE_REAL) {
    // OPT-IN real path — constructs the E1 adapter + E3 seams against the
    // configured gateway (or the injected fake pool in tests). Reached ONLY here.
    adapter = createRealArweaveAdapter({ gatewayUrl, pool });
    // The panel's single DEFAULT "selected Arweave address" (realArweaveAdapter.ts's
    // `ownerAddress`) — codex-backup's own default signing identity (it never
    // carries an explicit per-call account selection the way
    // `uploadAndTrack`/`uploadFilesAndTrack` do, both of which resolve their
    // REAL signing key from the Upload Wizard's own per-call `accountId` via
    // `findEntryForAddress`, never from this). There is no "active Arweave
    // account" concept tracked anywhere yet (unlike `activeOuroAccountId`/
    // `activeStoaChainWalletId` for other entity kinds), so the codex's
    // FIRST Arweave-chain foreign key is this one default identity. Filtered
    // to `ARWEAVE_CHAIN_ID` — `foreignKeys` is the chain-agnostic store slice
    // — so this picks the SAME `#0` entry `ArweavePanel`'s own `arweaveKeys`
    // (and therefore `UploadWizard`'s `accounts[0]`) would. `id` is the
    // fallback (never `address`, which is optional) because `id` IS the
    // canonical address for every entry this app ever writes
    // (`createArweaveKeyPersistence`'s `persistJwk` sets both to the same
    // value) and `findEntryForAddress` itself accepts either. Omitted
    // entirely before this fix, `ownerAddress` was unconditionally `""` in
    // every real-mode build, so every real upload/backup/send threw "No
    // Arweave key found for the selected address \"\"" regardless of how
    // many keys the codex held — the reported bug this fixes.
    //
    // `arweave-library-multi-key`: a codex holding MORE than one configured
    // key is a real case (the Upload Wizard's Account step can select any of
    // them), and the Library area does NOT scope to this single default —
    // `ArweavePanel.tsx`'s own `libraryOwners` derives the FULL address list
    // from `panelDeps.foreignKeys` instead, so an upload made under a
    // non-default key still shows up and is still rebuildable.
    const ownerAddress = foreignKeys.find((k) => k.chainId === ARWEAVE_CHAIN_ID);
    baseDeps = buildRealPanelDeps({
      gatewayUrl,
      pool,
      libraryStore,
      adapter,
      address: ownerAddress?.address ?? ownerAddress?.id,
      addressBook,
      foreignKeys,
      workerFactory,
      getPassword,
      addForeignKey,
      deleteForeignKey,
      getExportJson,
      onBackupSuccess,
      onAccountUsedForEncryption,
      // `codex-seed-restore-activation` T3: the Prime identity, derived from
      // the SAME filtered lists already passed to the panel (Option 2's
      // `isDefault` carve-out for the Prime Ouronet account; the codex's
      // `isPrime` Arweave seed) — never a second "find the prime" query.
      primeOuronetAccountId: ouronetAccounts.find((a) => a.isDefault === true)?.id,
      // `docs/work/codex-backup-bitstring-reveal-bug/`: the ACCOUNT itself,
      // not just its id — `revealAccountSecret` resolves the account's stored
      // `secret` representation, which only becomes a bitstring once run
      // through `bitStringOf(account, plaintext)` (it needs the account's
      // `originMode`/`originCurve`). From the SAME `isDefault` entry the id
      // above comes from, so the two can never disagree.
      primeOuronetAccount: ouronetAccounts.find((a) => a.isDefault === true)?.account,
      revealAccountSecret,
      primeArweaveSeedId: arweaveSeeds.find((s) => s.isPrime === true)?.id,
      revealArweaveSeedSecret,
      revealStandardApolloBitstring,
      // `codex-identity-onchain-tracking` T4: forwarded verbatim — real mode
      // only, same as `BuildArweaveWiringOptions.recordArweaveUpload`'s own
      // doc comment says (mock mode has no on-chain tracker to record into).
      recordArweaveUpload,
    });
  } else {
    // The mock path (the default, funds-safe, offline). No network, no real keys.
    // The keyring LIST is still the codex's own slice — it is codex-local data,
    // not a network seam, and faking it hides the user's keys from Accounts.
    //
    // The PERSIST path is real here too, and deliberately so: a seeded key is
    // produced by the REAL RSA-4096 worker out of the user's own 1600-bit seed —
    // local cryptography with no network and no funds — so "mock mode" has no
    // fake version of it to offer. Left inert (mock's no-op `addForeignKey`) a
    // generated key would be dropped after ~6.7 s of CPU EACH, and the Seeds
    // area's Generate button would stay disabled, since it is gated on the
    // persist seam. Mock's NETWORK seams (send/upload/gateway) stay fakes.
    adapter = createMockArweaveAdapter();
    baseDeps = {
      ...buildMockPanelDeps({
        addressBook,
        foreignKeys,
        getExportJson,
        onBackupSuccess,
        onAccountUsedForEncryption,
      }),
      ...(persistence ?? {}),
      // Pure Keys' "Create Random Key" rides `deps.keygenRunner` straight into
      // the now-REAL `generateArweaveKey` above (armed whenever `persistence`
      // is). Left as the mock's scripted `FakeKeygenRunner` (an all-empty-field
      // placeholder JWK), the real `generateArweaveKey` -> `addressOf` throws
      // (`n` decodes to 0 bytes, not the 512-byte RSA-4096 modulus) — surfacing
      // as "Key generation failed" for every pure-key random generation. The
      // REAL worker-driven runner is the same one `buildRealPanelDeps` uses.
      ...(persistence !== null
        ? { keygenRunner: createWorkerKeygenRunner({ workerFactory }) }
        : {}),
    };
  }

  // The seed seams ride alongside the E1-E3 seams in both modes: they are
  // codex-local reads (no network, no funds), so the mode does not change them.
  const panelDeps: WiredArweavePanelDeps = {
    ...baseDeps,
    isLocked,
    unlockCodex,
    resealStaleSecrets,
    scanStaleSecrets,
    arweaveSeeds,
    onSeedDefined,
    watchedAddresses,
    addWatchedAddress,
    removeWatchedAddress,
    ouronetAccounts,
    revealAccountSecret,
    chainwebSeeds,
    revealSeedWords,
    workerFactory,
    onDeleteSeed,
  };

  registry.register(adapter);

  // The app (never codex-ui) maps the concrete panels into the id slots. This is
  // the Class 2 rail: Arweave (the registry adapter this module owns) plus
  // Chainweb (panel-only — `ChainwebPanel` re-parents the Seed Words / Pure Key
  // Pairs / Stoa Accounts surfaces under its own category strip).
  const foreignChainPanels: ForeignChainPanels = {
    [ARWEAVE_CHAIN_ID]: ArweavePanel,
    [CHAINWEB_RAIL_ID]: ChainwebPanel,
  };

  // Chainweb leads the rail (owner directive, the "Blockchain Accounts"
  // cleanup round: "Chainweb is here the default selection when landing on
  // the page") — `ForeignChainsTab`'s own default-selection rule is simply
  // "whichever id is first" (id-blind, no chain-specific branch there), so
  // list order is the ONLY lever this wiring has to control it. Previously
  // registry ids (Arweave) led instead, landing on Arweave by default.
  return {
    foreignChains: [CHAINWEB_RAIL_ID, ...registry.list()],
    foreignChainPanels,
    panelDeps,
  };
}

export interface ForeignChainsWiringProps {
  /** The wiring mode; defaults to mock+offline (funds-safety). */
  mode?: ArweaveWiringMode;
  /** The gateway URL fed to the real wiring (ignored in mock mode). */
  gatewayUrl?: string;
  /** An injected gateway pool for real mode (tests pass a fake — no live network). */
  pool?: GatewayPool;
  /** Forwarded to `CodexTabs` (the shell keeps its own layout hook). */
  className?: string;
  /** Forwarded to `CodexTabs`; defaults to its own landing Class tab. */
  defaultTab?: CodexTabKey;
  /** Forwarded to `CodexTabs` — see that prop's own doc comment. */
  addressBookRiserTarget?: Element | null;
  /** Forwarded to `CodexTabs` — see that prop's own doc comment. */
  paginationRiserTarget?: Element | null;
  /** Forwarded to `CodexTabs` — see that prop's own doc comment. */
  swipeIndicatorRiserTarget?: Element | null;
  /** Forwarded to `CodexTabs` — see that prop's own doc comment. */
  edgeRailAnchorTarget?: Element | null;
  /** Forwarded to `CodexTabs` — see that prop's own doc comment. */
  zone3AnchorTarget?: Element | null;
  /** Forwarded to `CodexTabs` — see that prop's own doc comment. */
  fullScreenPortalTarget?: Element | null;
  /** Resolves the codex's CURRENT export payload (`useCodexBackup()
   *  .exportForCloud`), forwarded to `buildArweaveWiring` → `CodexBackupArea`.
   *  LAZY on purpose — called fresh at confirm-time, never at mount/render
   *  time. Without it, `CodexBackupArea`'s "Back up codex to Arweave" action
   *  falls back to its mode's own unarmed/placeholder behavior. */
  getExportJson?: () => Promise<string>;
  /** Called after a codex-backup upload resolves — typically the caller's
   *  own `useCodexBackup().clearDirty`. Forwarded to `buildArweaveWiring`. */
  onBackupSuccess?: () => void;
  /**
   * `"tabs"` (default): the normal `CodexTabs` shell. `"codex-id"`: renders
   * ONLY `CodexIdPage`, fed the SAME `providerDeps` this component already
   * assembles for `CodexTabs` — no parallel wiring path, no second deps
   * assembly. This is what the top-level "Codex ID" nav entry (`App.tsx`'s
   * `.cxpg-viewtabs` third button / `OuronetShellMock`'s tier-2 menu item)
   * mounts, so that direct entry point gets the SAME live eligibility/
   * backup data the deep-link path (Blockchain Accounts → Arweave →
   * Codex ID tab) already has, instead of a degraded `deps={null}` page.
   */
  view?: "tabs" | "codex-id";
}

/**
 * The wired Codex tab shell: `CodexTabs` fed the injected `foreignChains` id
 * list + `foreignChainPanels` slot map, wrapped in the `ArweavePanelProvider` so
 * the mounted `ArweavePanel` + its 5 areas read their (fake, in mock mode) E1-E3
 * seams.
 *
 * The SHELL lives here rather than in `App.tsx` because this module already owns
 * everything Class 2 needs — the registry, the id → panel map, `CHAINWEB_RAIL_ID`
 * and the address-book mapping. Rendering a bare `<CodexTabs />` in the app and
 * the rail beside it produced TWO disconnected surfaces: the Blockchain Accounts
 * Class tab showed "No foreign chains." while the working rail sat below it.
 * There is exactly one wired surface now, and Class 2 is the rail's only home.
 *
 * Must be mounted INSIDE `<CodexProvider>`: every codex-local seam it feeds the
 * panel — the address book behind the Send recipient picker, the `foreignKeys`
 * slice behind Arweave → Accounts, and the Ouronet accounts behind the Arweave
 * seed flow's Option 2 — is read out of the mounted store, never faked.
 */
export function ForeignChainsWiring({
  mode = ARWEAVE_WIRING_MODE_MOCK,
  gatewayUrl,
  pool,
  className,
  defaultTab,
  addressBookRiserTarget,
  paginationRiserTarget,
  swipeIndicatorRiserTarget,
  edgeRailAnchorTarget,
  zone3AnchorTarget,
  fullScreenPortalTarget,
  getExportJson,
  onBackupSuccess,
  view = "tabs",
}: ForeignChainsWiringProps = {}): ReactElement {
  // The REAL codex address book (never a fake): mapped into the panel seam so a
  // saved Arweave address is selectable as a Send recipient.
  const { entries } = useAddressBook();
  const addressBook = useMemo(() => toPanelAddressBook(entries), [entries]);

  // The REAL foreign-key slice behind Arweave → Accounts. Read through the store
  // selector (there is no exported `useForeignKeys` on the public hooks barrel),
  // so the list re-renders as keys are added. The slice is chain-agnostic — the
  // Arweave panel does the `chainId` filtering, exactly as the Chainweb rail
  // would do for its own entries.
  const store = useCodexStore();
  const foreignKeys = store((s) => s.foreignKeys);

  const actions = store((s) => s.actions);

  // The codex password, read at CALL time by the seams below. `getCurrentPassword`
  // THROWS on a locked codex — the reveal seams convert that into their `null`
  // refusal, while the persist path lets it through so a key is never silently
  // "stored" nowhere.
  const { getCurrentPassword, isLocked, authenticate } = useCodexAuth();

  // `codex-backup-preflight-and-progress` T7: the backup wizard's pre-flight
  // unlock. Owner-reported 2026-12-06 — the wizard ran an entire backup
  // against a LOCKED codex and only failed at the very end, with a message
  // that could not even separate "locked" from "a reveal broke". Validation
  // lives HERE because this layer owns the keyring, so a typo is refused at
  // the prompt instead of resurfacing ~20 s later as a crypto error.
  // `authenticate` runs only once the password has been PROVEN to open this
  // codex — never on the user's say-so, which is the flaw that cost a whole
  // debugging session.
  const unlockCodexForBackup = useCallback(
    async (password: string): Promise<boolean> => {
      const verdict = await verifyCodexPassword(
        store.getState() as unknown as CodexSnapshot,
        password,
      );
      // Only a DEFINITIVE "wrong" refuses. "indeterminate" (nothing in this
      // codex to check against) must still unlock — see `verifyCodexPassword`'s
      // own doc comment for why that asymmetry is deliberate.
      if (verdict === "wrong") return false;
      authenticate(password, 30);
      return true;
    },
    [store, authenticate],
  );

  // Option 2 of the define-seed flow: the codex's ACTIVATED dalos-curve accounts,
  // plus the unlock-gated reveal of the picked account's key material.
  const { accounts } = useOuroAccounts();
  const ouronetAccounts = useMemo(() => toArweaveSeedAccounts(accounts), [accounts]);
  const revealAccountSecret = useMemo(
    () => createRevealAccountSecret({ accounts, getPassword: getCurrentPassword }),
    [accounts, getCurrentPassword],
  );

  // `codex-identity-onchain-tracking` T4: the self-service Arweave-upload
  // recording seam's own hook-bearing CFM strategy wrapper — the SAME
  // `useSignTransaction()` `RegisterStoicTagModal.tsx`'s own `handleExecute`
  // drives. `recordArweaveUpload` closes over `store` (stable across
  // renders) rather than the `actions` selector above, so its
  // `getCodexIdentity`/`getCodexGuardPublic` reads are always FRESH at the
  // moment `backupCodex` actually fires it — see
  // {@link createRecordArweaveUpload}'s own doc comment.
  const { execute } = useSignTransaction();
  const recordArweaveUpload = useMemo(() => {
    const record = createRecordArweaveUpload({
      getCodexIdentity: () => store.getState().actions.getCodexIdentity(),
      getCodexGuardPublic: () => store.getState().actions.getCodexGuardPublic(),
      ouronetAccounts,
      execute,
    });
    // `docs/work/zbom-verify-without-sending/` Pass 1: `record` can also
    // resolve a `PreflightOutcome` when called with `verifyOnly: true`, but
    // this prop plumbing (`buildRealPanelDeps`'s own `recordArweaveUpload`
    // option) is `backupCodex`'s real, non-blocking recording call and has
    // no UI trigger for `verifyOnly` in this pass — it never requests it, so
    // this always resolves `void`, matching the downstream contract.
    return async (params: { arweaveTxId: string; uploadedBytes: number }): Promise<void> => {
      await record(params);
    };
  }, [store, ouronetAccounts, execute]);

  // Option 3: the codex's Chainweb seeds. Only id/label are mapped — the
  // mnemonic is decrypted LAZILY, for the one seed the user picks.
  const { seeds: storedChainwebSeeds } = useStoaChainSeeds();
  const chainwebSeeds = useMemo(
    () => toArweaveSeedChainwebSources(storedChainwebSeeds),
    [storedChainwebSeeds],
  );
  const revealSeedWords = useMemo(
    () =>
      createRevealSeedWords({
        seeds: storedChainwebSeeds,
        getPassword: getCurrentPassword,
      }),
    [storedChainwebSeeds, getCurrentPassword],
  );

  // The codex's shared watch list (Chainweb's `watchList` store slice, reused
  // rather than duplicated — see design.md), filtered to the Arweave-typed
  // entries. `addWatchedAddress` defaults `type: "arweave"` and generates the
  // `id`/`createdAt` the same way Chainweb's own `handleAddWatch` does — for a
  // genuinely NEW address. `ArweaveAccountsArea`'s `WatchedRow` reuses this
  // SAME function for relabeling an EXISTING watched address (its own
  // `onRelabel` prop is just `onAddWatched(entry.address, newLabel)`, per its
  // module doc's stated "upsert-by-id semantics" intent) — so this must
  // actually upsert by address, reusing an existing entry's `id`/`createdAt`
  // when one already exists, exactly like Chainweb's own `onRelabel={(label)
  // => addEntry({...w, label})}` does by spreading the whole existing entry.
  // Always minting a fresh id here (the prior bug) meant `addWatchListEntry`'s
  // upsert-by-id store action could never find a match, so every relabel
  // silently appended a SECOND entry for the same address instead of updating
  // the first.
  const { entries: watchListEntries, addEntry: addWatchListEntry, deleteEntry: deleteWatchListEntry } = useWatchList();
  const watchedAddresses = useMemo(
    () => watchListEntries.filter((w) => w.type === "arweave"),
    [watchListEntries],
  );
  const addWatchedAddress = useCallback(
    (address: string, label?: string) => {
      const existing = watchedAddresses.find((w) => w.address === address);
      return addWatchListEntry({
        id: existing?.id ?? globalThis.crypto.randomUUID(),
        label: label ?? "",
        address,
        type: "arweave",
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      });
    },
    [addWatchListEntry, watchedAddresses],
  );
  const removeWatchedAddress = useCallback(
    (id: string) => deleteWatchListEntry(id),
    [deleteWatchListEntry],
  );

  // The REAL Arweave-seed slice. Read from the store (not panel state) so a
  // defined seed survives the Class-2 chain switch that unmounts the panel —
  // the reported bug. Stored seeds are ciphertext, so the bitstrings the Seeds
  // area needs are unsealed in an effect under the codex password.
  const storedArweaveSeeds = store((s) => s.arweaveSeeds);
  const [seedBits, setSeedBits] = useState<Record<string, string>>({});
  // Round 25 — the words counterpart of `seedBits`, same unseal-in-an-effect
  // shape. See `revealArweaveSeedWords`'s own doc comment.
  const [seedWords, setSeedWords] = useState<Record<string, readonly string[]>>({});
  useEffect(() => {
    let cancelled = false;
    void revealArweaveSeedBits(storedArweaveSeeds, getCurrentPassword).then(
      (bits) => {
        if (!cancelled) setSeedBits(bits);
      },
    );
    void revealArweaveSeedWords(storedArweaveSeeds, getCurrentPassword).then(
      (words) => {
        if (!cancelled) setSeedWords(words);
      },
    );
    // Dropping the decrypted bitstrings (and words) on unmount keeps them in
    // memory no longer than the surface that needs them.
    return () => {
      cancelled = true;
    };
    // `isLocked` is a REAL dependency, not noise: unlocking the codex changes
    // nothing about the seed list itself, but it is what makes the bitstrings
    // readable — without it a seed listed while locked would stay `bits: ""`
    // for the rest of the session.
  }, [storedArweaveSeeds, getCurrentPassword, isLocked]);
  // The LIST is synchronous (rows appear immediately); only the material waits.
  const arweaveSeeds = useMemo(
    () => toPanelArweaveSeeds(storedArweaveSeeds, seedBits, seedWords),
    [storedArweaveSeeds, seedBits, seedWords],
  );

  // `codex-seed-restore-activation` T3: the Prime Arweave seed's ON-DEMAND
  // reveal seam — the counterpart of `revealAccountSecret` above, for
  // `checkArweaveRestoreEligibility`/`backupCodex`'s own one-off need
  // (never the eager `revealArweaveSeedBits` effect's shape).
  const revealArweaveSeedSecret = useMemo(
    () =>
      createRevealArweaveSeedSecret({
        seeds: storedArweaveSeeds,
        getPassword: getCurrentPassword,
      }),
    [storedArweaveSeeds, getCurrentPassword],
  );

  // `codex-backup-envelope-encryption`: the envelope's second default wrap
  // source — the Codex Identity's Standard half's own plaintext bitstring,
  // revealed ON DEMAND (never eagerly) for `backupCodex`'s own one-off need,
  // the SAME shape/failure-contract discipline as `revealArweaveSeedSecret`
  // just above.
  const { identity: codexIdentity } = useCodexIdentity();
  const revealStandardApolloBitstring = useMemo(
    () =>
      createRevealStandardApolloBitstring({
        identity: codexIdentity,
        getPassword: getCurrentPassword,
      }),
    [codexIdentity, getCurrentPassword],
  );

  const onSeedDefined = useMemo(
    () =>
      createArweaveSeedPersistence({
        getPassword: getCurrentPassword,
        addArweaveSeed: actions.addArweaveSeed,
      }),
    [actions, getCurrentPassword],
  );

  // Deleting a seed takes its RSA keys AND the seed itself — otherwise the keys
  // orphan in Arweave → Accounts with no seed able to regenerate them, or the
  // seed reappears on the next mount because only the row was cleared.
  const onDeleteSeed = useMemo(
    () =>
      createSeedKeyDeleter({
        deleteForeignKey: actions.deleteForeignKey,
        deleteArweaveSeed: actions.deleteArweaveSeed,
      }),
    [actions],
  );

  // STABLE, lazily-constructed real-mode Library store + gateway pool —
  // `arweave-auto-rebuild-on-unlock` (below) runs a BACKGROUND rebuild that
  // writes into `panelDeps.libraryStore` over some real time; that write
  // must land in the SAME store instance `ArweavePanel`'s mounted
  // `LibraryArea` later reads from, or it becomes invisible. `useMemo`
  // below guards `buildArweaveWiring` against recomputing on an UNRELATED
  // render, but a memoized call can still legitimately recompute more than
  // once across this component's real lifetime (e.g. `arweaveSeeds`'s own
  // identity settling once, shortly after mount, as its seed-bits/-words
  // reveal effects resolve — unrelated to anything added here) — each
  // recompute previously minted a BRAND-NEW `MemoryLibraryStore`/gateway
  // pool (real mode's `buildRealPanelDeps` defaults both when not injected),
  // orphaning whatever the in-flight background rebuild had already written.
  // Constructing both ONCE, in a ref, and injecting them into EVERY
  // `buildArweaveWiring` call closes that gap — a real fix (every recompute
  // of `panelDeps` now carries the identical store/pool), not merely a
  // workaround for the auto-rebuild's own timing.
  const stableLibraryStoreRef = useRef<LibraryStore | null>(null);
  if (stableLibraryStoreRef.current === null) {
    stableLibraryStoreRef.current = new MemoryLibraryStore();
  }
  // FUNDS-SAFETY: a real `GatewayPool` is constructed ONLY in the real-mode
  // branch, exactly like `buildArweaveWiring`'s own identical invariant (see
  // that function's own module doc) — the default mock path must never reach
  // `createGatewayPool`, so building the default wiring still opens no
  // network connection.
  const stablePoolRef = useRef<GatewayPool | null>(null);
  if (mode === ARWEAVE_WIRING_MODE_REAL && stablePoolRef.current === null) {
    // An explicitly injected `pool` prop (automated tests — zero live
    // network) is used verbatim; absent, ONE real pool is minted here rather
    // than leaving `buildRealPanelDeps`'s own `resolveRealPool` to default a
    // fresh one on every recompute.
    stablePoolRef.current = pool ?? createGatewayPool({ endpoints: [gatewayUrl ?? DEFAULT_GATEWAY_URL] });
  }
  const resolvedPool = pool ?? stablePoolRef.current ?? undefined;

  // MEMOIZED: `buildArweaveWiring` only recomputes when one of its REAL
  // inputs actually changes identity — see the stable-store/-pool doc
  // comment just above for why a recompute must still carry the SAME
  // store/pool across it.
  const { foreignChains, foreignChainPanels, panelDeps } = useMemo(
    () =>
      buildArweaveWiring({
        mode,
        gatewayUrl,
        pool: resolvedPool,
        libraryStore: stableLibraryStoreRef.current!,
        addressBook,
        foreignKeys,
        arweaveSeeds,
        onSeedDefined,
        watchedAddresses,
        addWatchedAddress,
        removeWatchedAddress,
        ouronetAccounts,
        revealAccountSecret,
        chainwebSeeds,
        revealSeedWords,
        revealArweaveSeedSecret,
        revealStandardApolloBitstring,
        onDeleteSeed,
        // The persist path: encrypt-at-rest under the codex password, then into
        // the REAL foreign-key slice — which is what makes a generated key
        // survive and show up in Arweave → Accounts.
        getPassword: getCurrentPassword,
        addForeignKey: actions.addForeignKey,
        deleteForeignKey: actions.deleteForeignKey,
        getExportJson,
        onBackupSuccess,
        // `codex-backup-preflight-and-progress` T7: lock state + the
        // VALIDATED unlock, so the backup wizard gates on an unlocked codex
        // up front instead of discovering it at the end.
        isLocked,
        unlockCodex: unlockCodexForBackup,
        resealStaleSecrets: actions.resealStaleCodexSecrets,
        scanStaleSecrets: actions.scanStaleCodexSecrets,
        // `arweave-non-removable-account` T5: the dead-letter gap closed — the
        // REAL codex-ouronet store action, reached the SAME way `addForeignKey`/
        // `deleteForeignKey` above already are (the `actions` selector off the
        // mounted store). A successful Encrypted upload now actually flips
        // `IOuroAccount.hasEncryptedArweaveUpload` on the encrypting account,
        // rather than firing into the void.
        onAccountUsedForEncryption: actions.markOuroAccountEncryptedArweaveUpload,
        // `codex-identity-onchain-tracking` T4: the self-service recording
        // seam built above — see {@link createRecordArweaveUpload}.
        recordArweaveUpload,
      }),
    [
      isLocked,
      unlockCodexForBackup,
      mode,
      gatewayUrl,
      resolvedPool,
      addressBook,
      foreignKeys,
      arweaveSeeds,
      onSeedDefined,
      watchedAddresses,
      addWatchedAddress,
      removeWatchedAddress,
      ouronetAccounts,
      revealAccountSecret,
      chainwebSeeds,
      revealSeedWords,
      revealArweaveSeedSecret,
      revealStandardApolloBitstring,
      onDeleteSeed,
      getCurrentPassword,
      actions,
      getExportJson,
      onBackupSuccess,
      recordArweaveUpload,
    ],
  );

  // `arweave-auto-rebuild-on-unlock`: EVERY address this chain currently
  // holds a configured key for — the SAME derivation `ArweavePanel.tsx`'s own
  // `libraryOwners` memo performs (duplicated rather than imported: that
  // component does not export the helper, and this file independently needs
  // the identical "don't just rebuild the default identity, rebuild every
  // configured key" set, for the same reason — see that memo's own doc
  // comment). `panelDeps.address` is folded in as a FLOOR, never a
  // narrowing, matching `libraryOwners`'s own contract exactly.
  const arweaveLibraryOwners = useMemo<string[]>(() => {
    const owners = new Set<string>();
    for (const key of foreignKeys) {
      if (key.chainId === ARWEAVE_CHAIN_ID) owners.add(key.address ?? key.id);
    }
    if (panelDeps.address) owners.add(panelDeps.address);
    return [...owners];
  }, [foreignKeys, panelDeps.address]);

  // The codex's own readiness — `CodexProvider`'s adapter-wiring init effect
  // has not necessarily committed yet on this component's OWN first render
  // (same race `App.tsx`'s `EncryptedSession`/`NewCodexSession` already gate
  // on via this exact `isReady` flag), so `foreignKeys`/`arweaveLibraryOwners`
  // read off the store may still be the pre-init empty default at that
  // instant. Gating on `isReady` (re-evaluated whenever it flips, per the
  // effect's own dependency array below) is what lets the auto-rebuild below
  // capture the REAL, settled owner list instead of firing once, early, and
  // forever after on an empty one.
  const { isReady } = useCodex();

  // The one-shot "auto-rebuild already started" guard — the SAME
  // `useRef`-boolean idiom `App.tsx`'s own `EncryptedSession`
  // (`restoreStarted`) already uses for "run this exactly once per mount
  // (= once per unlock, since this component unmounts on lock and remounts
  // fresh on the next unlock), never again on a later re-render."
  const autoRebuildStartedRef = useRef(false);
  const [autoRebuildProgress, setAutoRebuildProgress] =
    useState<MultiOwnerRebuildProgress | null>(null);

  useEffect(() => {
    if (!isReady || autoRebuildStartedRef.current) return;
    autoRebuildStartedRef.current = true;
    // Runs across EVERY configured address, continuing past any single
    // owner's failure (see `rebuildLibraryForAllOwners`'s own doc comment) —
    // a bad/unreachable address must never hide every other address's
    // uploads. `onOwnerError` is deliberately omitted: a swallowed failure
    // here degrades to "that one address didn't index this time," the same
    // silent-degrade discipline this file's other optional seams already
    // follow, rather than surfacing a toast/alert no design for one exists
    // for yet.
    void rebuildLibraryForAllOwners(arweaveLibraryOwners, {
      store: panelDeps.libraryStore,
      pool: panelDeps.pool,
      onProgress: setAutoRebuildProgress,
    }).finally(() => setAutoRebuildProgress(null));
  }, [isReady, arweaveLibraryOwners, panelDeps]);

  // The progress state above rides ALONGSIDE the memoized `panelDeps` rather
  // than inside it — composed fresh here so updating it never has to rebuild
  // `panelDeps` itself (which would defeat the memoization fix above).
  const providerDeps: WiredArweavePanelDeps = useMemo(
    () => ({ ...panelDeps, libraryAutoRebuildProgress: autoRebuildProgress }),
    [panelDeps, autoRebuildProgress],
  );

  // `view === "codex-id"`: the top-level "Codex ID" nav entry. Reuses the
  // SAME `providerDeps` just assembled above — no second wiring path, no
  // duplicated hook chain. `CodexIdPage` takes `deps` as a plain prop (not
  // context), so it's rendered directly, without the `ArweavePanelProvider`/
  // `CodexTabs` shell the `"tabs"` view below needs.
  if (view === "codex-id") {
    return <CodexIdPage deps={providerDeps} />;
  }

  return (
    <ArweavePanelProvider deps={providerDeps}>
      <CodexTabs
        className={className}
        defaultTab={defaultTab}
        foreignChains={foreignChains}
        foreignChainPanels={foreignChainPanels}
        chainLabels={CHAIN_RAIL_LABELS}
        addressBookRiserTarget={addressBookRiserTarget}
        paginationRiserTarget={paginationRiserTarget}
        swipeIndicatorRiserTarget={swipeIndicatorRiserTarget}
        edgeRailAnchorTarget={edgeRailAnchorTarget}
        zone3AnchorTarget={zone3AnchorTarget}
        fullScreenPortalTarget={fullScreenPortalTarget}
      />
    </ArweavePanelProvider>
  );
}

export default ForeignChainsWiring;
