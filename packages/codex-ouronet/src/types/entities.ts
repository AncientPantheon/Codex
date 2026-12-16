/**
 * Codex entity types — single source of truth for the package.
 *
 * Ported verbatim from OuronetUI's `src/ouro.d.ts` so OuronetUI can migrate
 * to importing from here without changing semantics. Field shapes match
 * what's already persisted in every existing user's localStorage; no
 * runtime migration needed when OuronetUI swaps the import paths in
 * Phase 9.
 *
 * Future evolution policy:
 *   - Additive fields only at minor bumps (consumer can ignore unknown fields).
 *   - Breaking shape changes only at major bumps with explicit codex migration.
 *   - The v1.2 codex file format (defined in @ouronet/ouronet-core/codex)
 *     is the wire-level contract; these types are the in-memory contract
 *     that hydrates from it. They share the same shape but evolve
 *     independently from the wire format (which is frozen at 1.2).
 */

/** Wallet-software origin of a kadena HD seed. Determines which signing path
 *  the universal-sign pipeline routes to (koala/foreign/stoic → nacl,
 *  chainweaver/eckowallet → WASM).
 *
 *  `"chainweaver"` and `"eckowallet"` are byte-for-byte the same wallet at
 *  the crypto level — the "Add Seed" picker offers ONE unified option for
 *  that family (always emitting `"chainweaver"` for anything newly created),
 *  but `"eckowallet"` stays a valid value forever so seeds already persisted
 *  under it keep working — see `keySource.ts` / `SeedWordsTab.tsx` for the
 *  display-side lookups that still recognize both.
 *
 *  `"stoic"` (user-facing label "Stoa Dalos") reuses the codex's own existing
 *  Ouronet (DALOS) seed material, or brand-new DALOS seed words, rather than
 *  a fresh BIP39/Chainweaver mnemonic — its `secret` is an encrypted 1600-bit
 *  DALOS bitstring, not a mnemonic. See `CreateStoaChainSeedModal.tsx` and
 *  `wallet/stoaDalosKeygen.ts`. */
export type SeedType = "koala" | "chainweaver" | "eckowallet" | "stoic";

/** DALOS-family cryptographic curve that produced an ouro account's keys.
 *  Stamped at spawn time; legacy accounts without this field fall back to
 *  address-prefix sniffing (Ѻ./Σ. → dalos, ₱./Π. → apollo). */
export type OuronetOriginCurve = "dalos" | "apollo";

/** DALOS key-generation mode that produced an ouro account. Determines how
 *  the reveal modal re-derives the account and which representation tabs
 *  are shown. */
export type OuroOriginMode =
  | "seedWords"
  | "bitmap"
  | "bitString"
  | "integerBase10"
  | "integerBase49";

/** For seedWords-origin accounts, the sub-tab the user picked at creation
 *  (cosmetic — colors the reveal-modal word grid to match creation style). */
export type OuroOriginSeedTab = "12-words" | "write-seed" | "24-words";

export interface IKeyset {
  pred: "keys-all" | "keys-any" | "keys-2";
  keys: string[];
  /** Present when guard is a keyset-ref-guard (e.g. `"ouronet-ns.dh_sc_dpdc-keyset"`). */
  keysetRef?: string;
}

/** A single account derived from a kadena HD seed. */
/** Master-key locks are defined in codex-core (the allowed core <- ui <-
 *  ouronet direction) because the generic storage substrate is what
 *  enforces them. Re-exported here so Ouronet-side code can reach them
 *  alongside the entities they lock, without a second definition drifting
 *  from the first. NOTE: the lock names a `(seedId, position)` pair — it
 *  deliberately does NOT live on {@link WalletAccount} below, because
 *  `updateStoaChainSeed` replaces that object wholesale and would clobber
 *  it. See `codex-core/src/codex/masterKeyLocks.ts`. */
export type { MasterKeyLock, MasterKeyLockReason } from "@ancientpantheon/codex-core";

export interface WalletAccount {
  index: number;
  publicKey: string;
  derivationPath: string;
  guard?: string[];
}

/** A kadena HD seed (one mnemonic) with all derived accounts. The `secret`
 *  is the encrypted mnemonic (encrypted at the codex password). */
export interface IStoaChainSeed {
  id: string;
  name?: string;
  seedType: SeedType;
  version: string;
  index: number;
  secret: string;
  main: string;
  createdAt: string;
  accounts: WalletAccount[];
  /** Prime Codex Seed marker (spec §B1 — see docs/v0.2.0-design.md).
   *  True for the seed that kickstarted the codex; false (or absent) for
   *  additional seeds added later. The package's `deleteStoaChainSeed`
   *  throws `CodexPrimeSeedProtectedError` on `isPrime: true` seeds.
   *  There is exactly one prime seed per codex, set atomically by
   *  `kickstartCodex`. Added v0.2.0. */
  isPrime?: boolean;
  /**
   * OPTIONAL, encrypted separately from `secret` (own AES pass, same
   * `encryptStringV2`/password) — the seed's real DALOS typed word list,
   * space-joined, when it was actually known at creation time. Added to
   * close a real gap the owner reported repeatedly: for a `"stoic"` seed,
   * `secret` is ALWAYS the derived bitstring (`seedWordsToBitString` is a
   * ONE-WAY hash — there is no way back from a bitstring to its words), so
   * without this field the typed words a user entered (or an existing
   * Ouronet account's own decrypted mnemonic, for the "use an existing
   * account" sub-mode) were thrown away the instant the bitstring was
   * derived — genuinely unrecoverable, not merely hidden. Populated by
   * `CreateStoaChainSeedModal.tsx`'s `finalizeStoicSeed` whenever real words
   * are in hand; absent for a seed with no words behind it at all (Direct/
   * bitstring-origin), or for any seed persisted before this field existed.
   * `SeedWordsTab.tsx`'s "View Seed Words" decrypts it alongside `secret`
   * and, when present, feeds `DalosSecretReveal` `originMode="seedWords"`
   * instead of `"bitString"` — the same shape `IOuroAccount.secret`+
   * `backup` already establishes for storing two independently-encrypted
   * representations of one account's material. Non-`"stoic"` seed types
   * never set this (their `secret` already IS the real mnemonic). */
  wordsSecret?: string;
}

/** A single derived kadena account flattened with its seed linkage + live
 *  chain state. Cloned verbatim from OuronetUI `ouro.d.ts` — the ZBOM modals
 *  take `stoaChainAccounts: IStoaChainWallet[]` as a prop (payment-key / guard
 *  signing material lookup). */
export interface IStoaChainWallet extends WalletAccount {
  address: string;
  secret: string;
  seedId: string;
  balance?: string;
  paired?: string[];
  seedType?: SeedType;
}

/** An Arweave seed: the 1600-bit DALOS bitstring every RSA-4096 Arweave key of
 *  the codex is deterministically derived from (docs/work/arweave-seeds/design.md).
 *
 *  FUNDS/RECOVERY-CRITICAL. The seed is the ONLY thing that can reproduce its
 *  keys, so it is a first-class codex entity — never component state. It lives
 *  in the `arweaveSeeds` snapshot shard and survives an unmount of whatever UI
 *  defined it (the Class-2 chain rail unmounts the Arweave panel on every chain
 *  switch; before this slice existed that switch destroyed the seed and orphaned
 *  its keys).
 *
 *  `secret` is CIPHERTEXT, exactly like `IStoaChainSeed.secret`: the caller
 *  encrypts the bitstring at the codex password (`encryptStringV2`) BEFORE it
 *  reaches the store, and `addArweaveSeed` refuses a raw bitstring. Plaintext
 *  key material never enters the slice, the snapshot, or localStorage. */
export interface IArweaveSeed {
  id: string;
  /** Display label. The Prime Arweave Seed is conventionally "Prime Arweave
   *  Seed"; naming is the consumer's, not the store's. */
  name?: string;
  /** `encryptStringV2(bitString, codexPassword)` — CIPHERTEXT, never the
   *  1600-bit plaintext. */
  secret: string;
  /** ISO timestamp. */
  createdAt: string;
  /** Prime Arweave Seed marker — the FIRST seed ever added to the codex.
   *  Exactly one per codex: `addArweaveSeed` auto-flags the first seed and
   *  throws `CodexKickstartError("id-conflict")` on a second explicit prime.
   *  Unlike `IStoaChainSeed.isPrime`, it does NOT block deletion: design.md
   *  keeps the Prime Arweave Seed deletable in development builds (the block
   *  lands before release). */
  isPrime?: boolean;
  /**
   * OPTIONAL, encrypted separately from `secret` (own AES pass, same
   * `encryptStringV2`/password) — the seed's real word list, space-joined,
   * when it was actually known at creation time. Mirrors
   * `IStoaChainSeed.wordsSecret` exactly (see that field's own doc comment
   * for the full "why a second field" reasoning) — an Arweave seed's
   * `secret` is the derived 1600-bit bitstring for EVERY "Seed-Based"
   * source (typed words, an existing Ouronet account, or a Chainweb seed),
   * never the words themselves, so without this field the real words a
   * user typed (or an existing account's/seed's own decrypted mnemonic)
   * were thrown away the instant the bitstring was derived. Populated by
   * `apps/codex-playground/src/ForeignChainsWiring.tsx`'s
   * `createArweaveSeedPersistence` whenever real words are in hand;
   * absent for a Direct-mode (bitstring/bitmap/scalar-origin) seed, which
   * never has words at all, or for any seed persisted before this field
   * existed. `ArweaveSeedsArea.tsx`'s own "View Seed" reveal already
   * branches on `seed.words` (the DECRYPTED in-memory form this
   * round-trips to/from) to show the real Seed (words) tab instead of a
   * bitstring-only dump.
   */
  wordsSecret?: string;
}

/** A raw Pact -g keypair stored directly in the codex (not derived from a
 *  seed). The `encryptedPrivateKey` is encrypted at the codex password,
 *  same envelope as seed secrets. Signed via the `seedType: "foreign"`
 *  path in universal-sign.
 *
 *  v0.3.0+ adds four optional marker flags (`isCodexGuard`, `wasCodexGuard`,
 *  `isDuoPurePrime`, `duoPurePrimeRole`) — these identify special-role pure
 *  keys that have lifecycle protections enforced by Phase 6+ rename/delete
 *  guards. */
export interface IPureKeypair {
  id: string;
  label?: string;
  /** 64-char hex */
  publicKey: string;
  /** `encryptString(privateKey, codexPassword)` */
  encryptedPrivateKey: string;
  createdAt: string;

  /** Active CodexGuard marker.
   *  Exactly ONE pure key in the codex carries isCodexGuard: true at any time.
   *  That key's properties:
   *    - is the FIRST pure key created when the codex was kickstarted
   *    - has its label LOCKED to "CodexGuard" (codex rejects rename attempts)
   *    - is NEVER deletable (codex rejects delete attempts)
   *    - UI renders with the dark-cherry designation color (consumer-side hint
   *      to display this distinctively)
   *    - is the key whose public half is registered as the codex-guard field
   *      on the ouronet-ns.CODEX chain entry
   *  Set by kickstartCodex on creation; transferred by rotateCodexGuard. */
  isCodexGuard?: boolean;

  /** Historical CodexGuard marker.
   *  When the user rotates the CodexGuard (replaces with a new pure key):
   *    - the NEW pure key gets isCodexGuard: true (and isCodexGuard is
   *      cleared from the prior one)
   *    - the OLD pure key gets wasCodexGuard: true
   *    - the OLD pure key's delete-protection STAYS (it remains stored
   *      forever as a "former CodexGuard")
   *    - the OLD pure key's label remains "CodexGuard" but with a numeric
   *      suffix indicating retirement order: "CodexGuard (retired #1)"
   *      (rename guards relax to allow this controlled suffix; consumer UI
   *      makes the historical nature clear)
   *  This preserves the historical chain of CodexGuards forever — anyone
   *  inspecting the codex can see every key that ever held this role. */
  wasCodexGuard?: boolean;

  /** Duo Pure Prime marker (autopilot CodexPrime backing).
   *  When the user chooses "auto-pure-keys" mode at kickstart instead of
   *  providing a StoaChain seed, the package generates two pure keys to back
   *  the CodexPrime Ouronet Account (one as Payment Key, one as the
   *  Ouronet account's keyset key). Both keys get isDuoPurePrime: true
   *  and are protected from deletion (same mechanism as CodexGuard).
   *  Their labels are locked to "Duo Pure Prime (Payment)" and
   *  "Duo Pure Prime (Guard)" respectively. */
  isDuoPurePrime?: boolean;

  /** Role within the Duo Pure Prime pair (only meaningful when
   *  isDuoPurePrime: true). */
  duoPurePrimeRole?: "payment" | "guard";
}

/** An ouro (Ѻ./Σ.) account on chain. Persisted in the codex with its
 *  encrypted secret + last-known chain state. */
export interface IOuroAccount {
  id: string;
  name?: string;
  version: string;
  isSmart: boolean;
  address: string;
  guard: IKeyset | null;
  /** The account's REGISTERED PAYMENT KEY — the StoaChain/Kadena address
   *  (`k:`-sigilled for every non-stoic seed, bare for a stoic one) that
   *  funds its on-chain operations. See {@link kadenaLedger} for the legacy
   *  name the same value is stored under on every pre-v0.2.0 codex, and
   *  {@link resolveOuroAccountLedger} for the one rule that reconciles them. */
  stoaChainLedger: string | null;
  /**
   * LEGACY ALIAS of {@link stoaChainLedger}, read-only — present on data,
   * never written by this package.
   *
   * `dd485a5` ("refactor!: rename Kadena → StoaChain across the Codex
   * (v0.2.0, breaking)") renamed this field and shipped NO migration, so
   * every codex written before it stores the account's payment key here and
   * has no `stoaChainLedger` at all. Confirmed on seven real codices
   * (`Miscellaneous/_Codices/Foreign/*.json`, exports spanning 2026-10-11 →
   * 2026-11-26): ALL of them carry `kadenaLedger` and none carries
   * `stoaChainLedger`. It is the ONLY persisted-field rename in that commit,
   * and the only field-name drift in this module's entire history.
   *
   * DECLARED so the value is typed where it is read and, more importantly,
   * so it is visibly NOT droppable: the normalizers below copy it forward
   * into `stoaChainLedger` and leave this field exactly as stored
   * (skip-not-drop, the discipline `rekey`/`structural-migration` already
   * follow). Nothing in this package clears it.
   *
   * @deprecated Read through {@link resolveOuroAccountLedger} instead — new
   * code must write {@link stoaChainLedger}.
   */
  kadenaLedger?: string | null;
  /** Codex-local public key (the value the UI itself produced — source of
   *  truth for what we minted). Compare to `chainPublicKey` for the live
   *  chain-side value. */
  publicKey: string;
  secret: string;
  backup: string;
  isActive?: boolean;
  /** DALOS mode used to derive this account. */
  originMode?: OuroOriginMode;
  /** Seed-words sub-tab used at creation. Only set when `originMode === "seedWords"`. */
  originSeedTab?: OuroOriginSeedTab;
  /** On-chain public key as returned by `URC_0027_AccountSelectorMapper`.
   *  Populated live from the sync cycle. Mismatch with `publicKey`
   *  indicates an admin-level rotation or codex corruption. */
  chainPublicKey?: string;
  /** Smart-account only — the Ѻ. standard account holding sovereignty. */
  sovereign?: string;
  /** Smart-account only — the account's governor guard (any Pact shape). */
  governor?: unknown;
  /** Live payment-key guard from the URC_0027 selector (any Pact shape). */
  paymentKeyGuard?: unknown;
  /** DALOS-family curve that produced this account's keys. */
  originCurve?: OuronetOriginCurve;
  /** Last-known StoicTag bound to this account on chain (no § sigil), as
   *  surfaced by the URC_0027 selector / sync cycle. Chain state mirrored
   *  into the codex for display; absent when the account has no tag. The
   *  CodexUI account row renders the StoicTag pillar + Add/Release from this. */
  stoicTag?: string;
  /** CodexPrime non-deletion flag (spec §B2). True for the auto-created
   *  primary account on every fresh codex; false (or absent) for all
   *  user-added accounts. The package's `useOuroAccounts().deleteAccount`
   *  hook throws `CodexPrimeProtectedError` when called on a `isPrime: true`
   *  account. */
  isPrime?: boolean;
  /** ID of the IStoaChainSeed this account was derived from (v0.2.0+).
   *  Undefined for pure-keypair-derived accounts (which have no parent
   *  seed) and for legacy accounts imported from v0.1.0 backups. Set by
   *  `kickstartCodex` on the CodexPrime account so the prime-account
   *  invariant is causal ("derived from the prime seed") rather than
   *  positional ("first added wins"). See docs/v0.2.0-design.md §4.2. */
  parentSeedId?: string;
  /** Non-removable-account invariant (docs/work/arweave-non-removable-
   *  account/design.md). True once this account has ever encrypted a
   *  confirmed Arweave upload — set by `markOuroAccountEncryptedArweaveUpload`,
   *  which the host app wires to `library/flow.ts`'s
   *  `onAccountUsedForEncryption` callback after a successful encrypted
   *  upload. Deleting the account afterward would orphan permanent
   *  on-chain ciphertext forever, so `deleteOuroAccount` checks this flag
   *  and throws `CodexArweaveEncryptionProtectedError` when true — this is
   *  the LOCAL, offline, synchronous half of the invariant; the chain-query
   *  fallback (`checkAccountEncryptedArweaveUploads` in `codex-arweave`,
   *  for when this flag is absent but may still be true on chain) is a
   *  separate, exported function this package has no knowledge of.
   *  ADDITIVE-OPTIONAL: absent on every account persisted before this field
   *  existed; absence is NOT proof an account never encrypted an upload —
   *  callers that need a definitive answer must also run the chain-query
   *  fallback. Once `true`, nothing in this package ever clears it. */
  hasEncryptedArweaveUpload?: boolean;
  /** "ADDED BY ADDRESS, NO DERIVATION" — this codex holds NO key material for
   *  the account and is merely watching it (docs/work/observational-ouronet-
   *  accounts/design.md D1/D2). Stamped by the add-by-address flow; never by
   *  seed or pure-keypair derivation.
   *  ADDITIVE-OPTIONAL, and deliberately typed `true` rather than `boolean`:
   *  the flag is ABSENT on every seed-derived account (and on every account
   *  persisted before it existed), and this package NEVER writes `false`. So
   *  absence — not falsity — is the stored shape callers branch on, and the
   *  prime/anchor fallbacks read it as "one of the user's own".
   *  Distinct from the informal "observational" wording `ui/internal/
   *  originCurve.ts` uses for APOLLO accounts (an experimental CURVE, which a
   *  seed-derived account can perfectly well have): D6c keeps the two apart,
   *  and this flag means only the keyless-by-address sense.
   *  See {@link isObservationalAccount} — the one predicate that answers the
   *  question, and {@link isObserved} for the legacy name it also accepts. */
  isObservational?: true;
  /**
   * LEGACY ALIAS of {@link isObservational}, read-only — present on data,
   * never written by this package.
   *
   * The consumer app (OuronetUI) shipped its own add-by-address flow under
   * this name before the package had one, so a codex loaded today may ALREADY
   * carry entries flagged this way and no `isObservational` at all.
   *
   * DECLARED for the same two reasons as {@link kadenaLedger}: so the value
   * is typed where it is read, and so it is visibly NOT droppable — the
   * normalizers below copy it forward into `isObservational` and leave this
   * field exactly as stored (skip-not-drop). Nothing in this package clears
   * it, because an older build of the consumer reading the same codex knows
   * only this key, and would read a keyless row as one of the user's own.
   *
   * Typed `boolean` (not `true`) only because this package did not write it
   * and cannot promise the consumer never wrote `false`.
   *
   * @deprecated Read through {@link isObservationalAccount} instead — new
   * code must write {@link isObservational}.
   */
  isObserved?: boolean;
}

/** The pre-`dd485a5` name of {@link IOuroAccount.stoaChainLedger}. Named as a
 *  constant so the one string literal that identifies the legacy field has a
 *  single definition the normalizers and any future audit can both cite. */
export const LEGACY_OURO_LEDGER_FIELD = "kadenaLedger" as const;

/** The canonical name of {@link IOuroAccount.isObservational}, exported so
 *  consumers (and the UI badge) stop hardcoding the string. */
export const OBSERVATIONAL_FLAG = "isObservational" as const;

/** The consumer's pre-package name for the same property
 *  ({@link IOuroAccount.isObserved}) — accepted on READ, never written. */
export const LEGACY_OBSERVATIONAL_FLAG = "isObserved" as const;

/**
 * THE predicate for "this codex holds no key material for this account, it
 * was added by address" — accepting EITHER flag name, defined exactly once so
 * no reader re-derives it and no reader forgets the legacy key.
 *
 * Only a literal `true` counts under either name: anything else (absent,
 * `undefined`, `false`, or a non-boolean a hand-edited codex might carry)
 * means seed-derived, which is the safe answer — it leaves the account under
 * the ordinary key-presence checks rather than granting it keyless semantics.
 *
 * Tolerant of `null`/`undefined`/partials on purpose: the usual argument is
 * the ACTIVE account, which is `null` until one is selected.
 */
export function isObservationalAccount(
  account:
    | Partial<Pick<IOuroAccount, "isObservational" | "isObserved">>
    | null
    | undefined
): boolean {
  return account?.isObservational === true || account?.isObserved === true;
}

/** A ledger field is "usable" only as a non-empty string. `undefined` (the
 *  shape every pre-rename codex actually has — the field is absent, not
 *  null), `null` ("none on record") and `""` all mean the same thing here:
 *  nothing to read. Mirrors `bareKeyFromAddress`'s own defensiveness in
 *  `ui/internal/LegacyPrimeMigrationWizard.tsx`, where a missing field once
 *  took the whole wizard down on `.startsWith` of `undefined`. */
function usableLedger(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * THE mapping rule for {@link IOuroAccount.kadenaLedger} →
 * {@link IOuroAccount.stoaChainLedger}, defined exactly once. Both layers of
 * the fix call this (the `applyMigrations` shape-normalization pass in
 * `state/migrations.ts`, and `LocalStorageCodexAdapter`'s parse of
 * `"ouronetWallets"`); no reader should re-derive it.
 *
 * TIE-BREAK, when both names are present and DISAGREE: `stoaChainLedger`
 * wins. It is the only one of the two that current code can write — the
 * live-chain hydration in `ui/tabs/OuronetAccountsTab.tsx:115` and every
 * payment-key rotation land there, while `kadenaLedger` can only have been
 * written by code older than `dd485a5`. The newer writer is therefore the
 * one that reflects the chain, and the older value is kept (never deleted)
 * so the decision stays inspectable and reversible.
 *
 * Returns `null` when neither name holds a usable value — the resting value
 * `stoaChainLedger` is typed for, and the "no payment key on record" the
 * eligibility wizard already renders honestly.
 */
export function resolveOuroAccountLedger(
  account:
    | Pick<IOuroAccount, "stoaChainLedger" | "kadenaLedger">
    | null
    | undefined
): string | null {
  return (
    usableLedger(account?.stoaChainLedger) ?? usableLedger(account?.kadenaLedger)
  );
}

/**
 * Applies {@link resolveOuroAccountLedger} to one account, and adopts the
 * legacy {@link IOuroAccount.isObserved} flag as
 * {@link IOuroAccount.isObservational} under the same discipline.
 *
 * Returns the account BY REFERENCE whenever there is nothing to adopt, which
 * is what makes this idempotent and churn-free: running it on its own output
 * takes the "already has a usable `stoaChainLedger`" branch and returns the
 * same object, so no caller can be tricked into a redundant persist.
 *
 * Deliberately does NOT synthesize `stoaChainLedger: null` for an account
 * that has neither name: the stored shape is then already truthful ("no
 * payment key"), every reader is documented as defensive about its absence,
 * and rewriting such an account would churn storage for zero information.
 *
 * Deliberately does NOT synthesize `isObservational: false` either, for the
 * stronger reason: absence IS the seed-derived answer (see the field's own
 * doc), so writing `false` would invent a key this package promises never to
 * emit.
 */
export function normalizeLegacyOuroAccount<T extends IOuroAccount>(account: T): T {
  const adoptedLedger =
    usableLedger(account.stoaChainLedger) !== null
      ? null
      : usableLedger(account.kadenaLedger);
  // Both legacy names are adopted in ONE pass: an account carrying both must
  // not have one adoption short out the other.
  const adoptsObservational =
    account.isObservational !== true && account.isObserved === true;
  if (adoptedLedger === null && !adoptsObservational) return account;
  // Spread keeps `kadenaLedger`/`isObserved` verbatim — skip-not-drop.
  const next = { ...account };
  if (adoptedLedger !== null) next.stoaChainLedger = adoptedLedger;
  if (adoptsObservational) next.isObservational = true;
  return next;
}

/**
 * {@link normalizeLegacyOuroAccount} over a slice, reporting whether anything
 * was adopted so callers can persist the correction exactly once (the
 * `migratedAny` pattern `LocalStorageCodexAdapter`'s
 * `loadStoaChainSeedsWithMigration` already uses for the seed-type
 * migration). Returns the input array by reference when `changed` is false.
 */
export function normalizeLegacyOuroAccounts<T extends IOuroAccount>(
  accounts: T[]
): { accounts: T[]; changed: boolean } {
  let changed = false;
  const next = accounts.map((account) => {
    const normalized = normalizeLegacyOuroAccount(account);
    if (normalized !== account) changed = true;
    return normalized;
  });
  return changed ? { accounts: next, changed: true } : { accounts, changed: false };
}

/** Address-book entry — a labeled recipient address for the address picker.
 *  `stoic-tag` entries store the BARE tag name (no `§` sigil) in `address`;
 *  the sigil is added for display/copy and the name is resolved on-chain.
 *  `arweave` entries store a canonical 43-char base64url Arweave address. */
export interface AddressBookEntry {
  id: string;
  name: string;
  address: string;
  notes?: string;
  type: "ouronet" | "stoa" | "stoic-tag" | "arweave";
  /** Chain this recipient lives on (D-10). OPTIONAL and additive: an entry
   *  persisted before the field existed has no `chainId` and reads as the
   *  StoaChain default (`entry.chainId ?? STOACHAIN_CHAIN_ID`) — the stored entry is
   *  never rewritten. Shares the string namespace with codex-core's
   *  `ForeignKeyEntry.chainId` / `ForeignChainAdapter.id`, so a foreign entry
   *  (e.g. `"arweave:mainnet"`) uses that same vocabulary. */
  chainId?: string;
  /** ISO timestamp */
  createdAt: string;
  /** ISO timestamp */
  updatedAt: string;
}

/** The address-KIND of an {@link AddressBookEntry} — ORTHOGONAL to `chainId`
 *  (which is the CHAIN). The per-chain validator dispatches on this to pick the
 *  right per-kind check. */
export type AddressKind = AddressBookEntry["type"];

/** Patron-picker default mode. Matches OuronetUI's persisted vocabulary
 *  (`wallet.uiSettings.patronSelectionMode`) for 1:1 ZBOM parity:
 *    - `wealthiest` — auto-pick the codex account with the most IGNIS whose
 *                     guard the codex can satisfy.
 *    - `prime`      — prefer the CodexPrime account as patron.
 *    - `resident`   — prefer the currently-active ("resident") account. */
export type PatronSelectionMode = "wealthiest" | "prime" | "resident";

/** ZBOM popup profile — preset bundle of which zones open by default.
 *  `custom` means the individual `zbomZone0..3` flags are authoritative. */
export type ZbomProfile = "simple" | "basic" | "advanced" | "custom";

/** Codex-level UI preferences. Subset of OuronetUI's existing
 *  `walletsSlice.uiSettings` that's codex-scoped. As of v0.5.0 the ZBOM
 *  operation settings (`zbomProfile`, `zbomZone0..3`, `zbomExecutePosition`)
 *  are first-class here so the package's ported ZBOM modals are configurable
 *  1:1 with My Codex. */
export interface UiSettings {
  /** How long to cache the unlocked password in memory after authenticate(). */
  passwordCacheMinutes: number;
  /** Default behavior for the ZBOM patron-picker (v0.5.0 vocabulary). */
  patronSelectionMode: PatronSelectionMode;
  /** Active node preset. */
  selectedNode: "node1" | "node2" | "custom";
  customNodeUrl: string;
  customNodeGasLimit: number;
  /** Pre-v0.30.x koala signing path. Legacy users may still need this on. */
  legacyKoalaSigning: boolean;
  /** Experimental APOLLO curve opt-in. */
  experimentalCurvesEnabled: boolean;
  /** ZBOM popup zone-default profile (v0.5.0+). */
  zbomProfile: ZbomProfile;
  /** ZONE 0 (INFO) open-by-default. */
  zbomZone0: boolean;
  /** ZONE 1 (PATRON) open-by-default. */
  zbomZone1: boolean;
  /** ZONE 2 (INPUTS) open-by-default. */
  zbomZone2: boolean;
  /** ZONE 3 (SIGNING) open-by-default. */
  zbomZone3: boolean;
  /** Execute button position in the ZBOM popup. */
  zbomExecutePosition: "top" | "bottom";
  /** Allow deleting Ouronet accounts without the Arweave safety check — NOT
   *  RECOMMENDED. Defaults to `false` (fail-safe). This override ONLY ever
   *  suppresses the SEPARATE chain-query safety net
   *  (`checkAccountEncryptedArweaveUploads` in `codex-arweave`) that a
   *  delete-account UI runs when the local `IOuroAccount.hasEncryptedArweaveUpload`
   *  flag is absent and the chain can't be reached/isn't worth querying — it
   *  can NEVER suppress `deleteOuroAccount`'s own local-flag check: a
   *  known-true `hasEncryptedArweaveUpload` blocks deletion unconditionally,
   *  no override possible, because deleting such an account would orphan
   *  permanent on-chain ciphertext forever. See
   *  docs/work/arweave-non-removable-account/design.md. */
  allowDeletingArweaveEncryptedAccounts: boolean;
  /** Allow consumer-specific keys without forcing a typed extension here.
   *  OuronetUI stashes its DEX-specific UI settings under the same
   *  `uiSettings` umbrella historically; this escape hatch keeps that
   *  working without bloating the package's canonical type. */
  [extra: string]: unknown;
}

/** Sensible UiSettings defaults — used by adapters on first boot when
 *  nothing has been persisted yet. ZBOM defaults mirror OuronetUI's
 *  `walletsSlice.ts` (profile `basic`, only INFO open, execute on top). */
export const DEFAULT_UI_SETTINGS: UiSettings = {
  passwordCacheMinutes: 1,
  patronSelectionMode: "wealthiest",
  selectedNode: "node2",
  customNodeUrl: "",
  customNodeGasLimit: 1_600_000,
  legacyKoalaSigning: false,
  experimentalCurvesEnabled: false,
  zbomProfile: "basic",
  zbomZone0: true,
  zbomZone1: false,
  zbomZone2: false,
  zbomZone3: false,
  zbomExecutePosition: "top",
  allowDeletingArweaveEncryptedAccounts: false,
};

/** Device-variant marker — Vite consumers usually read this from
 *  `import.meta.env.VITE_APP_VARIANT`. Adapters that don't have a Vite
 *  context (Next.js, Node tests) accept it as a constructor parameter. */
export type DeviceVariant = "dev" | "main";

/** Watchlist entry — read-only observation of a chain account whose keys
 *  live elsewhere. Persisted at the codex level (round-trips with backups)
 *  but distinct from the address book (which is for transfer recipients). */
export interface WatchListEntry {
  id: string;
  label: string;
  address: string;
  type: "ouronet" | "stoa" | "arweave";
  createdAt: string;
}

/** A single consumer's namespaced settings registry entry (v0.3.0+).
 *
 *  The codex stores a `Record<string, IConsumerSettings>` keyed by
 *  `consumerName`, letting multiple consumer apps (OuronetUI,
 *  AncientHoldings, Mnemosyne, ...) each stash their own settings under
 *  the same codex without colliding. The `settings` payload is the escape
 *  hatch (mirrors `UiSettings[extra]`): consumer-defined keys that the
 *  package treats as opaque, keeping the canonical type unbloated. The
 *  registry container itself is the structured part; each entry's own
 *  schema evolves under the consumer's `schemaVersion`. */
export interface IConsumerSettings {
  /** Canonical consumer identifier (e.g. "OuronetUI", "AncientHoldings",
   *  "Mnemosyne"). Used as the registry key. The store action validates
   *  this against a tight ASCII identifier regex on write. */
  consumerName: string;
  /** The consumer app's own semver at the time of the write. */
  consumerVersion: string;
  /** The consumer's own settings-schema version. The store action rejects
   *  a write whose schemaVersion is strictly less than the stored entry's
   *  (downgrade protection); equal is allowed (same-version re-save). */
  schemaVersion: number;
  /** Consumer-defined opaque payload. The package never inspects these
   *  keys — they round-trip verbatim. */
  settings: Record<string, unknown>;
  /** ISO timestamp of the last write. Server-stamped by the store action
   *  (caller-supplied value is overridden) so it is a trustworthy
   *  last-write marker. */
  lastUpdatedAt: string;
}

/** The codex's double-Apollo identity (v0.3.0+).
 *
 *  Every codex created or upgraded under v0.3.0 has exactly one Codex
 *  Identity. It is **IMMUTABLE post-creation**. Mutation attempts throw
 *  `CodexIdentityError('immutable-field')`. The on-chain `ouronet-ns.CODEX`
 *  registration depends on this immutability — once the identity is on chain,
 *  the codex's locally-cached copy must match it byte-for-byte forever.
 *
 *  All encrypted-at-CK derivation caches below are derivable from
 *  `encryptedSeedWords` alone; the other representations are cached to avoid
 *  re-running HKDF/PBKDF derivation on every sign, and to let the user export
 *  the seed in whichever format they want without re-deriving in the SPA. */
export interface ICodexIdentity {
  /** Display-only formatted address.
   *  Format: ₱.STANDARD-payload:Π.SMART-payload
   *  Where each payload is 160 glyphs from the Dalos character set encoding
   *  the corresponding Apollo public key. The ':' between halves matches the
   *  styling of the prefix dots so the whole identifier reads cohesively. */
  formatted: string;

  /** Apollo Standard public key (160-glyph Dalos encoding of 1024 bits). */
  standardPublicKey: string;

  /** Apollo Smart public key (160-glyph Dalos encoding of 1024 bits). */
  smartPublicKey: string;

  // ─── Encrypted-at-CK private material ─────────────────────────────────
  // ALL of these are derivable from `encryptedSeedWords` alone; the other
  // representations are cached for two reasons:
  //   1. Avoid re-running HKDF/PBKDF derivation on every sign
  //   2. Let the user export the seed in whichever format they want without
  //      re-running derivation in the SPA

  /** Full seed word sequence (1-512 words, 1-256 glyphs/word from the Dalos
   *  character set). UTF-8 string, space-separated. */
  encryptedSeedWords: string;

  /** 1024-bit Standard half as a binary string. */
  encryptedStandardBitstring: string;

  /** 1024-bit Smart half as a binary string. */
  encryptedSmartBitstring: string;

  /** Standard half as a base-10 scalar (up to ~309 decimal digits). */
  encryptedStandardBase10: string;

  /** Smart half as a base-10 scalar. */
  encryptedSmartBase10: string;

  /** Standard half as a base-49 scalar (Apollo's natural base). */
  encryptedStandardBase49: string;

  /** Smart half as a base-49 scalar. */
  encryptedSmartBase49: string;

  /** Optional cached Apollo private keys (re-derivable from bitstrings).
   *  Populated to avoid Apollo-curve derivation on every sign operation. */
  encryptedStandardPrivateKey?: string;
  encryptedSmartPrivateKey?: string;

  // ─── Plaintext metadata ───────────────────────────────────────────────

  /** Total seed-word count, 1 to 512.
   *  Combined with splitIndex this reconstructs the half boundaries. */
  totalWordCount: number;

  /** The index where the Smart half starts.
   *  Rule (deterministic, no user override at v0.3.0):
   *    splitIndex = Math.floor(totalWordCount / 2)
   *  So:
   *    totalWordCount=6  → splitIndex=3 → Standard=3 words, Smart=3 words
   *    totalWordCount=7  → splitIndex=3 → Standard=3 words, Smart=4 words (Smart bigger)
   *    totalWordCount=11 → splitIndex=5 → Standard=5 words, Smart=6 words (Smart bigger)
   *  Smart half ALWAYS gets the larger share when word count is odd. */
  splitIndex: number;

  createdAt: string;

  /** Mnemosyne account username that triggered this Codex's creation.
   *  Empty string for codices created outside Mnemosyne (e.g. via OuronetUI
   *  directly). Stored for audit; not used for authorization. */
  createdBy?: string;

  /** Whether the Master Codex Seed's words are ALSO valid under the legacy
   *  Koala and/or Chainweaver word-list/checksum schemes (docs/work/
   *  codex-info-barebone-enriched). DALOS is not tracked here — every master
   *  seed is DALOS-type today, by construction.
   *
   *  Computed once, cached: `undefined` until `ensureMasterSeedDictionaryBadge()`
   *  has run — at kickstart time, or lazily on first unlock thereafter for a
   *  codex created before this field existed. `null` when `codexIdSeed.mode
   *  !== "words"`: the stored `encryptedSeedWords` payload is then a
   *  JSON-wrapped non-word value (see `codex-identity/encryption.ts`'s
   *  `seedWordsPayload`), and the dictionary question does not apply.
   *
   *  This is metadata ABOUT the identity (derived from its plaintext, never
   *  itself cryptographic material), so populating it on an existing identity
   *  does not violate the "IMMUTABLE once set" note on
   *  `CodexStoreState.codexIdentity` above — the encrypted/derived fields
   *  never change, only this descriptive badge is added. */
  masterSeedDictionaries?: { koala: boolean; chainweaver: boolean } | null;
}

/**
 * The `arweaveSeeds` snapshot shard, declared by INTERFACE AUGMENTATION rather
 * than inline in `adapters/types.ts`.
 *
 * WHY here: `CodexSnapshot` is owned by the adapter-contract module, which this
 * task's scope fence excludes. Augmenting it from the entity module that already
 * defines the slice's element type keeps the field fully typed everywhere (the
 * store builders, the LocalStorage shard, the tests) with no edit to the
 * contract file and no `as` casts on the persistence path. Fold it into
 * `adapters/types.ts` proper (and drop this block) when that file is next open —
 * the shape is identical either way.
 *
 * ADDITIVE-OPTIONAL, like `foreignKeys`: a codex written before the slice
 * existed has no such field and loads cleanly. Readers coalesce to `[]`; writers
 * that OMIT it must leave the stored shard untouched (see the adapter's
 * `saveAll` — an absent slice must never wipe seed material).
 */
declare module "../adapters/types.js" {
  interface CodexSnapshot {
    /** Arweave seeds — ciphertext `secret`s only (see {@link IArweaveSeed}). */
    arweaveSeeds?: IArweaveSeed[];
  }
}
