import { create } from "zustand";
import type { StoreApi, UseBoundStore } from "zustand";
import type {
  IStoaChainSeed,
  IArweaveSeed,
  IOuroAccount,
  IPureKeypair,
  AddressBookEntry,
  WatchListEntry,
  UiSettings,
  DeviceVariant,
  IConsumerSettings,
  ICodexIdentity,
  SeedType,
  OuronetOriginCurve,
} from "../types/entities.js";
import { DEFAULT_UI_SETTINGS, isObservationalAccount } from "../types/entities.js";
import type { CodexAdapter, CodexSnapshot } from "../adapters/types.js";
import type { MasterKeyLock, CodexMasterSeed, MigrationProgress, MigrationSelection, MigrationCommitRecord, MigrationExecutionStep, MigrationPendingPlan, ForeignKeyEntry, ArweaveSeedEntry, PureKeypairEntry, RestoredCodexSnapshotFields } from "@ancientpantheon/codex-core";
import { arweaveSeedLock, chainwebSeedLock, isMigrationSealed, ouronetAccountLock, recordFormerMasterIds, resolveMasterChainwebSeed, resolveMasterOuronetAccount, deserializeCodex, reencryptBackupSecretFields, buildSnapshotFromRestoredExport, FORMER_CODEX_PRIME_SEED } from "@ancientpantheon/codex-core";
import { computeMasterKeyLockDelta } from "./masterKeyLockDelta.js";
import type { MasterKeyLockDelta } from "./masterKeyLockDelta.js";
import {
  CodexError,
  CodexLockedError,
  CodexPrimeProtectedError,
  CodexObservationalClobberError,
  CodexInvalidAddressError,
  CodexArweaveEncryptionProtectedError,
  CodexMasterKeyLockedError,
  CodexPrimeSeedProtectedError,
  CodexMasterArweaveSeedProtectedError,
  CodexKickstartError,
  CodexIdentityError,
  CodexPasswordError,
  CodexMigrationError,
  CodexConsumerSettingsError,
  CodexGuardError,
  CodexImportError,
} from "../errors/types.js";
import {
  applyMigrations,
  canConsumerWrite,
  CURRENT_SCHEMA_VERSION,
  SCHEMA_MIGRATIONS,
} from "./migrations.js";
import {
  deriveDoubleApollo,
  buildCodexIdentityFromDerivation,
  validateKickstartArgs,
} from "../codex-identity/index.js";
import type {
  KickstartArgsV3,
  KickstartResultV3,
} from "../codex-identity/index.js";
import type { IKeyset } from "../types/entities.js";
// Imported by DIRECT path, never through a barrel: `accounts/ouronetAddress.js`
// is a leaf (its only import is a type), and an index that re-exported the
// account layer would pull `accountControl.ts` — and with it this very module's
// consumers — into the store's import graph.
import { parseObservableOuronetAccountAddress } from "../accounts/ouronetAddress.js";
import { encryptStringV2, smartDecrypt, isEncryptedV2 } from "@stoachain/stoa-core/crypto";
import { iterateCodexSecretRefs, rekeyCodex, resealStaleSecrets, findStaleSecrets, dropOptionalSecretField, describeSecretLocation, type RekeySkip, type RekeyRepair, type ResealReport, type SecretLocation, type StaleScanReport } from "../rekey/index.js";
import {
  runStructuralMigration,
  type StructuralMigrationNeedsInput,
  type StructuralMigrationResult,
} from "../structural-migration/index.js";
import { KadenaWalletBuilder as StoaChainWalletBuilder } from "@stoachain/stoa-core/wallet";
import { isKoalaMnemonic, normaliseKoalaMnemonic } from "../codex-identity/legacyKoala.js";
import { isChainweaverMnemonic } from "../codex-identity/legacyChainweaver.js";
import { deriveStoaDalosKeypairAtIndex } from "../wallet/stoaDalosKeygen.js";
import { Apollo, DalosGenesis } from "@ouronet/dalos-crypto/registry";
import type { FullKey } from "@ouronet/dalos-crypto/registry";
import { ed25519 } from "@noble/curves/ed25519";

/** Fresh UUID for a new codex entity. Mirrors the inline pattern already used
 *  for password-request ids — `crypto.randomUUID` everywhere it exists, with a
 *  timestamp+random fallback for the rare runtime without WebCrypto. */
function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

/** Extract a human-readable message from a thrown value of unknown shape —
 *  the standard "`err.message` when it's an Error, `String(err)` otherwise"
 *  idiom already repeated inline across this codebase (e.g.
 *  `kadenaReads.ts`, `rekey/index.ts`), pulled into a named helper here so
 *  `importRestoredCodex`'s three catch sites don't repeat it a fourth time. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The one spelling of an Ouronet account address the store compares on —
 * trimmed and Unicode NFC-normalized, matching `parseOuronetAccountAddress`'s
 * own canonical form (`accounts/ouronetAddress.ts`).
 *
 * Normalizing is load-bearing, not tidiness: an address pasted out of another
 * app can arrive DECOMPOSED, which is byte-unequal to the stored row while
 * naming the same account. A raw `===` would therefore let the same account in
 * twice, which is exactly the duplicate keyless row hazard H1 exists to
 * prevent (`docs/work/observational-ouronet-accounts/design.md`) — and a
 * duplicate is not inert: `autoSignApolloChallenge` and `ApolloVerifyView`
 * resolve by address and take whichever row sorts first.
 *
 * Defensive about non-strings because it runs over PERSISTED rows, which on a
 * restored or legacy codex are only as well-shaped as the file they came from.
 */
function normalizeOuroAddress(address: string | null | undefined): string {
  return typeof address === "string" ? address.normalize("NFC").trim() : "";
}

/**
 * Every field of an OBSERVATIONAL (added-by-address) account that does not come
 * from the address itself — design D6/D5.
 *
 * SPREAD, not written field-by-field, and typed as the `Omit` of exactly the
 * keys the add-by-address action supplies. That is the point: `kickstartCodex`
 * and `SpawnAccountModal.tsx` both enumerate an `IOuroAccount` literal
 * field-by-field, so a field added to the entity is silently absent from what
 * they build. Here, a new REQUIRED field on `IOuroAccount` breaks this constant
 * at compile time instead.
 *
 * Two deliberate asymmetries, both load-bearing:
 *
 *  - `secret`/`backup`/`publicKey` are EMPTY STRINGS, not absent. The fields
 *    are non-optional on the entity and nearly every reader guards with
 *    `if (!secret)`; widening them to optional would touch every reader for no
 *    gain (design D5).
 *  - `isActive`, `originMode` and `parentSeedId` are ABSENT, not `false`/empty.
 *    The chain is the authority on activation and the account-selector sync is
 *    what fills it in; a stored `false` is a claim about the chain that this
 *    code never made. There is likewise no derivation to describe.
 *
 * `isSmart` is NOT here — it is read off the address prefix (D6b), never
 * defaulted, because `hydrate()` does not set it and a wrong answer on a `Σ.`
 * account routes signing down the wrong authorization branch permanently.
 */
const OBSERVATIONAL_OURO_ACCOUNT_FIELDS: Omit<
  IOuroAccount,
  "id" | "version" | "name" | "address" | "isSmart" | "originCurve"
> = {
  guard: null,
  stoaChainLedger: null,
  publicKey: "",
  secret: "",
  backup: "",
  isObservational: true,
};

/**
 * The `version` a NEWLY created Ouronet account carries, per curve — the same
 * two values `SpawnAccountModal.tsx:296` stamps (`curve === "apollo" ? "1.2" :
 * "2"`), named here so the add-by-address flow cannot drift from the spawn
 * flow's answer for the same curve.
 */
const NEW_OURO_ACCOUNT_VERSION: Record<OuronetOriginCurve, string> = {
  dalos: "2",
  apollo: "1.2",
};

/**
 * The default display name for an account added by address: its own address,
 * head-truncated. An Ouronet account is a 162-glyph string, so the full one is
 * unreadable in every selector that renders a name — `slice(0, 16) + "…"` is
 * the fallback `RevokeDualLinkModal.tsx:217` already uses for an unnamed
 * account, reused verbatim so one unnamed account reads the same everywhere.
 */
function truncatedAddressName(address: string): string {
  return address.length > 16 ? `${address.slice(0, 16)}…` : address;
}

/** Generate a fresh random ED25519 keypair as StoaChain-style 64-char hex strings.
 *  StoaChain's `genKeyPair` (`@kadena/cryptography-utils`) is the canonical source
 *  but isn't resolvable under this package's test transform (its vendored .cjs
 *  `require()`s only resolve post-build). `@noble/curves/ed25519` — already a
 *  stoa-core transitive dep — is the documented fallback and produces identical
 *  32-byte ED25519 keys in hex. */
function freshStoaChainKeypair(): { publicKey: string; secretKey: string } {
  const priv = ed25519.utils.randomPrivateKey();
  const pub = ed25519.getPublicKey(priv);
  return { publicKey: bytesToHex(pub), secretKey: bytesToHex(priv) };
}

/**
 * Internal Zustand store backing the CodexProvider. Consumers DO NOT
 * import from this module directly — they read state via hooks (which
 * subscribe to slices of this store) and mutate via the actions
 * exposed on those hooks.
 *
 * State shape mirrors §6 of the spec:
 *   - ready / locked     hydration + auth state
 *   - codex content      persisted entities (mirrors adapter state)
 *   - runtime            active wallet, password cache, dirty bit, schema
 *   - actions            namespace of mutators (each touches state + adapter)
 *
 * Why a namespaced actions object instead of flat-mutators-on-state:
 *   The state slice is what consumers subscribe to. Keeping actions in
 *   their own object means a subscriber that depends only on `kadenaSeeds`
 *   doesn't re-render when an unrelated action reference changes.
 *   (Zustand's selector-shallow check handles this either way, but the
 *   convention reads more clearly when state and actions are separated.)
 *
 * Why store the adapter on the store rather than as a hook closure:
 *   The provider injects exactly one adapter for the lifetime of the
 *   app. Storing it on the store means actions can call adapter methods
 *   without prop-drilling. The adapter is set once at `init()` time;
 *   re-mounting the provider with a different adapter requires a reset
 *   (intentional — adapter swap is a destructive operation).
 */

/** Tight identifier validation for a consumer-settings `consumerName`. Must
 *  start with an ASCII letter, then ASCII letters/digits/`_`/`-`, 1-64 chars
 *  total. Rejects empty/whitespace (ASCII + unicode), control + zero-width
 *  chars, path-injection (`/`, `\`, `..`, `.`), and length-DoS names. */
const CONSUMER_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** Retirement-suffix pattern for a former CodexGuard's label. Matches a
 *  trailing ` (retired #N)` (space + parens + `#` + digits, anchored to the
 *  end of the string). `renamePureKeypair` allows renames whose new label
 *  matches this pattern even on protected keys — the controlled exception to
 *  the rename lock. Phase 8's `rotateCodexGuard` imports this constant to
 *  construct retirement labels (e.g. `${oldKey.label} (retired #${count})`),
 *  keeping the producer and the guard in sync from one source of truth.
 *
 *  Matches:   "CodexGuard (retired #1)", "Old Guard (retired #42)".
 *  Rejects:   "(retired #1)" (no leading space), "retired #1" (no parens),
 *             "X (retired #1) extra" (trailing text), "X (retired #abc)"
 *             (non-digit). */
export const RETIREMENT_SUFFIX_REGEX = / \(retired #\d+\)$/;

/** Capture-group variant of RETIREMENT_SUFFIX_REGEX, used by `rotateCodexGuard`
 *  to extract the retirement counter (N) when computing the next available
 *  suffix. The anchors and digit semantics MUST mirror RETIREMENT_SUFFIX_REGEX
 *  exactly — both are the canonical retirement-label pattern, differing only in
 *  the capture group around the integer. `m[1]` holds the matched digits. */
export const RETIREMENT_SUFFIX_CAPTURE_REGEX = / \(retired #(\d+)\)$/;

export interface PasswordCacheEntry {
  value: string;
  expiresAt: number; // epoch ms
}

/**
 * A pending request for the user to enter their password — the
 * mechanism by which <PasswordModal> "self-shows" when an operation
 * needs an unlocked codex.
 *
 * Lifecycle:
 *   1. A hook (e.g. useRequestPassword) calls actions.requestPassword().
 *      The store sets `pendingPasswordRequest` to a fresh entry.
 *   2. <PasswordModal> subscribes; when the slice becomes non-null it
 *      renders its form.
 *   3. User submits → actions.submitPasswordRequest(pw):
 *        - calls authenticate(pw, ttl)  (caches password, unlocks codex)
 *        - resolves the request's promise with `pw`
 *        - clears the slice
 *   4. User cancels → actions.cancelPasswordRequest():
 *        - rejects the request's promise with CodexLockedError
 *        - clears the slice
 *
 * Multiple concurrent requestPassword() calls dedup to a single
 * outstanding request (the slice is a single nullable, not a queue).
 * The first call sets the slice; subsequent calls receive a Promise
 * tied to the SAME pending request, so the user only sees one modal
 * regardless of how many places ask for the password simultaneously.
 */
export interface PendingPasswordRequest {
  id: string;
  createdAt: number;
  resolve: (password: string) => void;
  reject: (error: unknown) => void;
}

/** The three ways a logout-confirmation request can settle. See
 *  `PendingLogoutRequest` JSDoc for the full lifecycle. */
export type LogoutConfirmationOutcome =
  | "backed-up"
  | "proceeded-without-backup"
  | "cancelled";

/**
 * A pending request for the user to decide what to do about a
 * backup-divergent (`dirty === true`) codex before logging out — the
 * mechanism by which a future `<LogoutConfirmModal>` "self-shows" when
 * `requestLogoutConfirmation()` is called. Modeled directly on
 * `PendingPasswordRequest`'s own shape (same three-part pattern: state
 * slice, requesting action that returns a Promise, completion actions a
 * modal calls to settle it) — unlike the password prompt, there is no
 * `reject` path here: every outcome (back up, proceed anyway, cancel) is
 * a successful resolution with a tag, never a thrown error.
 *
 * Lifecycle:
 *   1. A hook (`useRequestLogout`, a later task) calls
 *      `actions.requestLogoutConfirmation()` — but ONLY after it has
 *      already fast-pathed `dirty === false` itself (this action never
 *      creates a pending request on a clean codex; see its own JSDoc).
 *      The store sets `pendingLogoutRequest` to a fresh entry.
 *   2. `<LogoutConfirmModal>` (a later task) subscribes; when the slice
 *      becomes non-null it renders its choice.
 *   3. User picks "back up now" or "continue without backing up" →
 *      `actions.completeLogoutRequest(outcome)`:
 *        - resolves the request's promise with `outcome`
 *        - if `outcome === "backed-up"`, also calls `clearDirty()`
 *        - clears the slice
 *   4. User picks "cancel" → `actions.cancelLogoutRequest()`:
 *        - resolves the request's promise with `"cancelled"`
 *        - does NOT touch `dirty`
 *        - clears the slice
 *
 * Multiple concurrent `requestLogoutConfirmation()` calls dedup to a
 * single outstanding request, exactly like `PendingPasswordRequest` —
 * the slice is a single nullable, not a queue.
 */
export interface PendingLogoutRequest {
  id: string;
  createdAt: number;
  resolve: (outcome: LogoutConfirmationOutcome) => void;
  reject: (error: unknown) => void;
}

/**
 * Args for `kickstartCodex` / `recoverCodexFromMnemonic` (v0.2.0+).
 *
 * The package owns the prime invariants but does NOT derive keys — DALOS
 * key-gen lives in @stoachain/stoa-core. Caller supplies pre-derived
 * entities (seed with encrypted mnemonic + Standard Ouronet Account with
 * encrypted private key, both derived from the SAME mnemonic) and the
 * package atomically installs them with `isPrime: true` flags and
 * `parentSeedId` linkage. See docs/v0.2.0-design.md §5.2.
 */
export interface KickstartArgs {
  /** Pre-formed kadena seed. Caller has already derived keypairs from
   *  the mnemonic + encrypted `secret` at the codex password. The package
   *  sets `isPrime: true` on persist. */
  seed: Omit<IStoaChainSeed, "isPrime">;
  /** Pre-formed ouro account. MUST be a Standard Ouronet Account
   *  (`isSmart: false`) derived from the SAME mnemonic as `seed`. The
   *  package sets `isPrime: true` AND `parentSeedId: seed.id` on persist;
   *  throws `CodexKickstartError("smart-account-not-allowed")` if
   *  `isSmart === true`. */
  primeOuroAccount: Omit<IOuroAccount, "isPrime" | "parentSeedId">;
}

export interface KickstartResult {
  /** The installed prime kadena seed, with `isPrime: true`. */
  seed: IStoaChainSeed;
  /** The installed prime ouro account, with `isPrime: true` and
   *  `parentSeedId === seed.id`. */
  primeOuro: IOuroAccount;
}

/**
 * The per-codex eligibility-shape marker (legacy-prime-migration/design.md's
 * "Marking a codex's alignment shape" section). `"legacy"` for any codex that
 * predates this field or hasn't yet completed the migration wizard;
 * `"aligned"` once its Prime Ouronet Account, Prime Chainweb Seed, and Prime
 * Arweave Seed are locked together as the same root. Mirrors
 * `schemaVersion`'s own top-level-state field pattern.
 */
export type PrimeAlignment = "legacy" | "aligned";

export interface CodexStoreState {
  // Hydration
  ready: boolean;
  initError: Error | null;

  // Auth
  locked: boolean;
  passwordCache: PasswordCacheEntry | null;

  // Password prompt — single outstanding request at a time. See
  // PendingPasswordRequest JSDoc for the lifecycle.
  pendingPasswordRequest: PendingPasswordRequest | null;

  // Logout-confirmation prompt — single outstanding request at a time.
  // See PendingLogoutRequest JSDoc for the lifecycle.
  pendingLogoutRequest: PendingLogoutRequest | null;

  // Codex content (mirrors adapter)
  kadenaSeeds: IStoaChainSeed[];
  /** Arweave seeds (docs/work/arweave-seeds/design.md). Each entry's `secret` is
   *  CIPHERTEXT — the slice never holds the 1600-bit plaintext. Persists via the
   *  full-snapshot `saveAll`, like `foreignKeys`: the seed is the ONLY thing that
   *  can reproduce its RSA keys, so it belongs to the codex, never to the panel
   *  that defined it (a chain-rail switch unmounts that panel). */
  arweaveSeeds: IArweaveSeed[];
  pureKeypairs: IPureKeypair[];
  ouroAccounts: IOuroAccount[];
  addressBook: AddressBookEntry[];
  watchList: WatchListEntry[];
  uiSettings: UiSettings;
  consumerSettings: Record<string, IConsumerSettings>;
  /** Seedless foreign-chain keyring (E-02). Each entry carries a PRE-ENCRYPTED
   *  `encryptedKeyfile` (ciphertext at rest, independently encrypted per key —
   *  N-07); the slice never holds plaintext key material. Mirrors the
   *  `pureKeypairs` slice shape but persists via `saveAll` (FIX-5). */
  foreignKeys: ForeignKeyEntry[];
  /** The codex's double-Apollo identity (v0.3.0+). `undefined` for v0.2
   *  codices and fresh codices that haven't run kickstart yet; the public
   *  `getCodexIdentity()` getter coalesces this to `null`. IMMUTABLE once set. */
  codexIdentity?: ICodexIdentity;

  // Runtime
  activeStoaChainWalletId: string | null;
  activeOuroAccountId: string | null;
  dirty: boolean;
  schemaVersion: number;
  /** Per-codex-instance semver shape stamp (docs/work/codex-shape-version-stamp/
   *  design.md) — "what shape is THIS specific codex's data in," DISTINCT from
   *  `schemaVersion` (device-local, does not travel in the export) and from
   *  `CODEX_PACKAGE_VERSION_OUTPUT` (a single global build constant).
   *  `undefined` for a codex that predates this field or hasn't yet been
   *  verified/migrated to the current shape — same value-type-slot resting
   *  state as `codexIdentity` above; `kickstartCodex` stamps `"1.0.0"` on a
   *  fresh codex only, never on an imported one. */
  Codex_Shape_Version: string | undefined;
  /** Master-key locks — which derived key positions the Codex Ouronet
   *  Master depends on and therefore may not be removed. A LIST, not a
   *  flag: a custom guard keyset may lock positions across several seeds,
   *  and each entry records WHY so a re-scan can release precisely the
   *  reasons that lapsed. Always an array (never undefined) in live state;
   *  `[]` is the resting value. See codex-core's `masterKeyLocks.ts`. */
  masterKeyLocks: MasterKeyLock[];
  /** The Codex Master Seed row - which three entities are the three faces of
   *  this codex's one seed. `undefined` until migration settles it; a VALUE
   *  slot (like codexIdentity), not a container, so absence is meaningful. */
  codexMasterSeed: CodexMasterSeed | undefined;
  /** An eligibility migration started and not finished, so the wizard can
   *  resume and show the user what he chose. Never carries seed words. */
  migrationProgress: MigrationProgress | undefined;
  primeAlignment: PrimeAlignment;
  lastUpdatedAt: string | null;
  lastUpdatedDevice: DeviceVariant;

  // Wired at init() time, used by actions for persistence.
  adapter: CodexAdapter | null;
  deviceVariant: DeviceVariant;

  actions: CodexStoreActions;
}

/**
 * Unsigned Pact transaction envelope produced by `buildRegisterCodexIdentityTx`.
 * Confirmed-live-on-mainnet shape — `function` + `args` order target the real
 * deployed `ouronet-ns.CODEX.A_RegisterCodexIdentity` signature (confirmed by
 * direct mainnet probe, not docs). The Mnemosyne backend signs this with the
 * CodexGuard and submits it.
 */
export interface UnsignedPactTx {
  module: string;
  function: string;
  args: unknown[];
}

/**
 * Arguments to {@link CodexStoreActions.addObservationalOuroAccount} — the
 * add-by-address flow (design D6). Deliberately the ONLY two things the user
 * supplies: everything else about the row is either read off the address
 * (`isSmart`, `originCurve` — D6b) or deliberately blank/absent.
 */
export interface AddObservationalOuroAccountArgs {
  /** The pasted account address. Validated and NFC-normalized by the action;
   *  surrounding whitespace is fine. */
  address: string;
  /** Optional display label. Defaults to the address, head-truncated. */
  name?: string;
}

export interface CodexStoreActions {
  // ----- lifecycle -----
  init(adapter: CodexAdapter, deviceVariant?: DeviceVariant): Promise<void>;
  reset(): void;
  /**
   * DESTRUCTIVE — wipe this codex and leave the store ready to hold a new
   * one. Empties every codex-content slice in memory to its default AND calls
   * `adapter.clearAll()`, which removes all 19 persisted keys (including the
   * `uiSettings_enc` sidecar and `codex_last_downloaded`, which no other
   * action can reach).
   *
   * Why it exists: before it, `clearAll()` had NO production caller in any
   * repo — it was invoked from tests only — so a consumer had no supported
   * way to start fresh on a device that already held a codex. A consumer that
   * then built a "new" codex by hand inherited the previous one's keys and UI
   * settings (incident 2026-12-13). Call this BEFORE `kickstartCodex` on any
   * device that may already hold a codex.
   *
   * Does NOT touch the session: the password cache and `locked` survive, so
   * the `resetCodex() -> authenticate()? -> kickstartCodex()` sequence keeps
   * the captured password that seals the new codex's secrets. Call `lock()`
   * too if the session should go as well.
   *
   * Does NOT clear redux-persist's `persist:root`. That key belongs to the
   * CONSUMER's own store, not to the codex — this package never reads or
   * writes it (the LocalStorage adapter only ever READS
   * `persist:root.wallet.addressBook`, as a one-way legacy fallback for
   * address-book entries written before the canonical `addressBook` key
   * existed). A consumer whose own persisted state mirrors codex data must
   * clear that itself; this action cannot know its shape.
   *
   * Resolves without error (and still empties memory) when no adapter is
   * wired — there is nothing persisted to clear in that case.
   */
  resetCodex(): Promise<void>;

  // ----- auth -----
  authenticate(password: string, ttlMinutes?: number): void;
  lock(): void;
  getPassword(): string;
  /** Rotate the codex password: re-encrypt EVERY secret from `oldPassword` to
   *  `newPassword` via the pure `rekeyCodex`, persist the re-keyed snapshot via
   *  `saveAll`, mirror the re-keyed slices into state, and re-cache the session
   *  under the new password. Throws `WrongPasswordError` (from rekeyCodex's
   *  pre-flight) on a bad old password BEFORE anything is persisted. Returns any
   *  fields that could not be re-keyed (skip-not-dropped, kept verbatim) and any
   *  that `newPassword` itself rescued (`repaired` — see `rekeyCodex`). */
  changeCodexPassword(
    oldPassword: string,
    newPassword: string,
    /** OPTIONAL per-field progress, forwarded verbatim to `rekeyCodex` —
     *  see that parameter's own doc for why a rotation needs one (~2
     *  PBKDF2-SHA512/600k derivations per secret field; on a real codex a
     *  minutes-long motionless wait, reported from the field as a
     *  permanently-stuck "Submitting…"). Additive: every existing two-argument
     *  caller is unaffected. */
    onProgress?: (done: number, total: number, stage: string) => void,
  ): Promise<{ skipped: RekeySkip[]; repaired: RekeyRepair[] }>;
  /** Re-seals any secret sealed under `candidatePassword` so it opens under
   *  the codex's CURRENT password. Healthy fields are left byte-identical;
   *  fields that open under neither password are reported, never touched.
   *  See `resealStaleSecrets` for why this repair exists. */
  resealStaleCodexSecrets(
    candidatePassword: string,
    onProgress?: (done: number, total: number, stage: string) => void,
  ): Promise<ResealReport>;
  /** The candidate-password repair, named for the flow that needs it: the
   *  aftermath of a password change that still reports a skipped secret.
   *
   *  A THIN DELEGATE to `resealStaleCodexSecrets`, deliberately — the repair
   *  itself (`resealStaleSecrets`) already existed and the defect was only
   *  that this flow pointed at "contact support" instead of at it. A second
   *  implementation is how one of the two ends up without the direction
   *  guard that stops a wrong "current" password from re-sealing the whole
   *  codex under a string the owner typed by mistake.
   *
   *  `candidatePassword` is the password the owner thinks the field was
   *  sealed under; the destination is always the codex's live cached
   *  password, never a caller's. A wrong candidate changes nothing. */
  repairSkippedSecretsWithPassword(
    candidatePassword: string,
    onProgress?: (done: number, total: number, stage: string) => void,
  ): Promise<ResealReport>;
  /** Clear ONE optional, non-cryptographic secret that neither the current
   *  password nor any candidate can open — the honest last resort when a
   *  skipped field cannot be recovered and cannot be regenerated
   *  (`arweaveSeeds[].wordsSecret`: words → bitstring is one-way, so nothing
   *  can reproduce them).
   *
   *  NEVER AUTOMATIC and never silent: the caller offers it, the owner picks
   *  it. Refuses, before writing anything, either if
   *  `describeSecretConsequence` does not mark the field droppable (key
   *  material, or anything whose consumers are unestablished), or if the
   *  field actually OPENS under the current password — a readable words
   *  record is not damage, whatever an older skip report still claims. */
  dropSkippedSecretField(where: SecretLocation): Promise<void>;
  /** READ-ONLY scan for secrets that do not open under the codex's current
   *  password. Writes nothing. Run it before something irreversible — see
   *  `findStaleSecrets` for why the discovery path exists at all. */
  scanStaleCodexSecrets(
    onProgress?: (done: number, total: number, stage: string) => void,
  ): Promise<StaleScanReport>;
  /** Import a full "1.3" codex export — PLAINTEXT throughout (this action's
   *  whole input contract; `restoreCodexFromBackupEnvelope` has already
   *  decrypted everything by the time this is called) — into an EMPTY
   *  codex. Refuses with `CodexImportError("shape", ...)` BEFORE touching
   *  the adapter if ANY existing entity is present — every keyring/registry
   *  field the overwrite below would clobber (`kadenaSeeds`, `ouroAccounts`,
   *  `pureKeypairs`, `addressBook`, `watchList`, `foreignKeys`,
   *  `arweaveSeeds`, `masterKeyLocks`, `codexIdentity`, `codexMasterSeed`,
   *  `migrationProgress`), not only the first two — restore is a
   *  from-nothing recovery path, never a merge or overwrite, stricter than
   *  but in the same spirit as `recoverCodexFromMnemonic`'s own
   *  refuse-on-conflict precedent. Also refuses (same error, "a restore is
   *  already in progress") if another call is already in flight — a
   *  closure-scoped mutex closes the TOCTOU window between this
   *  synchronous check and the two awaited steps below. Parses via
   *  `deserializeCodex` (`CodexImportError("parse", ...)` on failure),
   *  re-encrypts the three secret-ciphertext field paths
   *  (`arweaveSeeds[].secret`, `foreignKeys.keys[].encryptedKeyfile`,
   *  `pureKeypairs[].encryptedPrivateKey`) from plaintext to `newPassword`
   *  via `reencryptBackupSecretFields`, then VERIFIES each one actually
   *  decrypts back to its own original plaintext under `newPassword`
   *  before persisting anything (`CodexImportError("decrypt", ...)` on
   *  either failure — `reencryptBackupSecretFields`'s own self-check is
   *  shape-only, never content-correctness, so this verification is this
   *  action's own, not inherited), then transforms the result into a live
   *  snapshot via `buildSnapshotFromRestoredExport` (`CodexImportError("shape",
   *  ...)` on any other shape surprise) and persists + mirrors it exactly
   *  like `changeCodexPassword` does, with `schemaVersion` stamped to
   *  `CURRENT_SCHEMA_VERSION` — the restored export is current-shape by
   *  construction (exported from a live, current codex), so it is stamped
   *  as such, never left at the transform's own device-local "not yet
   *  stamped" sentinel. Ends by calling `authenticate(newPassword)` so the
   *  restored codex is loaded AND unlocked when this resolves — no second
   *  password prompt required.
   *
   *  The `CodexImportError` thrown here is THIS package's own internal
   *  class (`../errors/types.js`, stages `"parse"|"decrypt"|"shape"|"migrate"`)
   *  — NOT the same-named class this package's public `/errors` barrel
   *  re-exports (that one is codex-ui's, for an unrelated throw site, with
   *  only `"parse"|"shape"` stages). See that barrel's own doc comment for
   *  the full explanation; there is currently no public export path for the
   *  class this action actually throws. */
  importRestoredCodex(
    plaintextExportJson: string,
    newPassword: string,
    /** OPTIONAL per-field progress. This action re-seals EVERY secret under
     *  `newPassword` — ~105 PBKDF2-SHA512/600k derivations on a real codex —
     *  so without it a restore is a multi-minute blank screen (owner report,
     *  2026-12-07). */
    onProgress?: (done: number, total: number, stage: string) => void,
  ): Promise<void>;
  /** Run the Structural Migration Engine (`runStructuralMigration`) against
   *  the live, already-unlocked codex and persist the result. Gets the
   *  current password via `getPassword()` — throws `CodexLockedError`
   *  untouched if the codex is actually locked; this action NEVER prompts
   *  for a password itself. Assembles the live snapshot via
   *  `buildForeignKeySnapshot`, persists the fixed snapshot via the
   *  full-snapshot `saveAll` (adapter-guarded + touch), then mirrors the
   *  changed slices (`kadenaSeeds`, `arweaveSeeds`, `Codex_Shape_Version`)
   *  into live state — the same persist-then-mirror-into-state sequence
   *  `changeCodexPassword` already follows. */
  /** Add master-key locks. Idempotent per `(seedId, position, reason)` —
   *  re-adding an identical entry is a no-op, so a re-scan can hand over the
   *  full computed set without growing the registry. */
  addMasterKeyLocks(entries: readonly MasterKeyLock[]): Promise<void>;
  /** Release every lock matching `predicate`. Reason-aware by construction:
   *  a position locked under two reasons survives the release of one of
   *  them, which is what makes a re-scan safe. */
  releaseMasterKeyLocks(predicate: (lock: MasterKeyLock) => boolean): Promise<void>;
  /** The live registry. */
  getMasterKeyLocks(): MasterKeyLock[];

  /**
   * Write the Codex Master Seed row — which three entities are the three
   * faces of this codex's one seed. Pure linkage, no secret material.
   *
   * MERGES, so establishing the ArWeave face later does not require
   * restating the other two (they are settled at different moments: the
   * ArWeave derivation is RSA-4096 and happens separately).
   *
   * Whenever a face id actually CHANGES, the displaced id is appended to the
   * matching former-holder list on the row (codex-core's
   * `recordFormerMasterIds`), which is what makes "Former Codex Ouronet
   * Master" / "Former Master ArWeave Seed" derivable at all. Callers never
   * pass those lists; this action maintains them.
   */
  setCodexMasterSeed(row: Partial<CodexMasterSeed> & { establishedAt?: string }): Promise<void>;

  // ----- unfinished-migration row (docs/work/migration-three-stages) -----
  /**
   * Record stage 1's selection. Called only once the selection is COMPLETE,
   * so abandoning a partial stage 1 writes nothing to the codex.
   *
   * EQUALITY-GATED: re-recording an identical selection is a no-op and does
   * not touch the adapter, so re-rendering or re-picking the same option
   * cannot churn the codex (or bump `lastUpdatedAt` and mark it dirty).
   *
   * A SEALED migration is a no-op too, for the same reason and then some:
   * this action rebuilds the row, so on a sealed codex it used to drop
   * `appliedAt` (the seal itself) and PERSIST that — see the implementation
   * for why it returns rather than throwing like `recordMigrationPending`.
   */
  recordMigrationSelection(selection: MigrationSelection): Promise<void>;
  /** Move the recorded run from stage 1 into stage 2. */
  beginMigrationCommit(): Promise<void>;
  /**
   * Merge one stage-2 write into `committed`, so a resumed commit skips what
   * already landed. MERGES, never replaces: each call records one fact.
   */
  recordMigrationCommit(patch: Partial<MigrationCommitRecord>): Promise<void>;
  /**
   * Record one stage-3 execution step — what the chain engine DID.
   *
   * MERGES BY `step.id`: the entry with that id is replaced IN PLACE, a new
   * id is appended, and order is never disturbed. Same per-fact discipline as
   * {@link CodexActions.recordMigrationCommit} — one call records one fact
   * about one step, and a step is recorded repeatedly as it progresses
   * (`running` -> `running` with a `txHash` -> `confirmed`).
   *
   * **AUTHORITATIVE FOR NOTHING.** `docs/work/migration-execute/design.md`
   * §4: stage 3 resumes by RE-READING ON-CHAIN STATE, because every step is a
   * predicate over chain state rather than a position in a script. A recorded
   * `txHash` is "a HINT, never authority". This list exists for display and
   * support; nothing may read it to decide what to run next. The next reader
   * will assume a persisted step list is a resume cursor — it is not, and the
   * design explicitly rejected a durable cursor because it "fails in
   * precisely the case that matters: a transaction lands and the tab dies
   * before the write", after which replay re-sends money that already moved.
   * That is why this action returns `void` and the store exposes no reader
   * for the list beyond the rendered row: there is deliberately nothing here
   * to build a cursor out of.
   *
   * A no-op when no migration row exists (as `recordMigrationCommit` is): a
   * record of a run nobody started must not conjure a half-row.
   *
   * Does NOT refuse once sealed — deliberately unlike
   * {@link CodexActions.recordMigrationPending}. The seal forbids changing
   * the PLAN; this records what HAPPENED, and the engine may legitimately
   * confirm its last steps after the seal. Do not add the guard by symmetry.
   */
  recordMigrationExecutionStep(step: MigrationExecutionStep): Promise<void>;
  /**
   * Record what a completed FINALIZE decided — the pending state Apply will
   * seal (docs/work/migration-pending-apply/design.md).
   *
   * REPLACES any previous plan wholesale: a new finalize is a new plan,
   * exactly as re-partitioning replaces the previous layout. Never merges —
   * a merge would leave the previous run's keys on a plan the new run did
   * not derive. `selection`/`committed`/`execution` are preserved (they
   * power resume), and the row is created if absent.
   *
   * REFUSES (`CodexError`) once the migration is sealed: Apply makes
   * further modification impossible.
   */
  recordMigrationPending(plan: MigrationPendingPlan): Promise<void>;
  /**
   * APPLY — seal the pending state forever. Stamps `appliedAt` and
   * `stage: "done"`, and performs the alignment seal that used to happen at
   * finalize by going through {@link CodexActions.stampPrimeAlignmentAligned}
   * (one writer of `primeAlignment`, not two).
   *
   * Idempotent: a second call on an already-sealed migration returns
   * without writing. REFUSES (`CodexError`) when there is no `pending`
   * plan — you cannot seal nothing, and the alignment stamp is permanent.
   */
  sealMigration(): Promise<void>;
  /** Finished. CLEARS the row — a completed codex must never offer to
   *  resume a migration that already happened. */
  completeMigration(): Promise<void>;
  /** Abandoned by the user. Clears the row the same way. */
  abandonMigration(): Promise<void>;
  /**
   * Secure Master Account - the user-triggered rescan. Reconciles the lock
   * registry against what the Codex Ouronet Master actually uses right now,
   * applying additions and releases in ONE persisted write, and returning
   * the delta as the report ("never silently").
   *
   * The caller supplies the key material because determining it needs chain
   * reads (see `guards/resolveGuardKeys.ts` for the guard-unfolding half);
   * the store stays network-free. `null` for either input means "could not
   * determine", which SUPPRESSES releases for that reason rather than
   * treating it as "nothing in use" - see `masterKeyLockDelta.ts`.
   */
  secureMasterAccount(input: {
    paymentPublicKey: string | null;
    guardPublicKeys: readonly string[] | null;
  }): Promise<MasterKeyLockDelta>;

  runStructuralUpgrade(options?: {
    requestMissingData?: (
      need: StructuralMigrationNeedsInput
    ) => Promise<string | undefined>;
    onProgress?: (step: string) => void;
  }): Promise<StructuralMigrationResult>;

  // ----- password prompt -----
  /** Request the user enters their password. Returns a Promise that
   *  resolves when the user submits (via submitPasswordRequest) or
   *  rejects when cancelled (via cancelPasswordRequest). If a request
   *  is already outstanding, returns a Promise tied to that same
   *  request — multiple callers see the same modal. */
  requestPassword(): Promise<string>;
  /** Called by <PasswordModal> on submit. Authenticates with `pw`,
   *  resolves the outstanding request's promise with `pw`, clears
   *  the slice. */
  submitPasswordRequest(pw: string, ttlMinutes?: number): void;
  /** Called by <PasswordModal> on cancel (Esc, backdrop click, etc.).
   *  Rejects the outstanding request's promise with CodexLockedError. */
  cancelPasswordRequest(): void;

  // ----- logout confirmation prompt -----
  /** Request the user's decision on what to do about a backup-divergent
   *  codex before logging out. Returns a Promise that resolves with
   *  `"backed-up"` | `"proceeded-without-backup"` | `"cancelled"` once
   *  `completeLogoutRequest`/`cancelLogoutRequest` settles it.
   *
   *  INVARIANT: this action does NOT check `dirty` itself and will
   *  unconditionally create a pending request (or dedup into an
   *  existing one) every time it's called. The "codex is already
   *  clean, resolve instantly, no prompt" fast path is the CALLER's
   *  responsibility — `useRequestLogout()` (a later task) checks
   *  `get().dirty === false` itself before ever calling this action,
   *  exactly the same division of labor `useRequestPassword`'s own
   *  password-cache check has with `requestPassword()` (which likewise
   *  only handles the "needs prompting" path). Calling this action
   *  directly on a clean codex will still surface a prompt.
   *
   *  If a request is already outstanding, returns a Promise tied to
   *  that same request — multiple concurrent callers see the same
   *  modal, same dedup mechanism `requestPassword()` uses. */
  requestLogoutConfirmation(): Promise<LogoutConfirmationOutcome>;
  /** Called by <LogoutConfirmModal> when the user picks "back up now"
   *  or "continue without backing up". Resolves the outstanding
   *  request's promise with `outcome` and clears the slice. On
   *  `"backed-up"`, also calls `clearDirty()` — a modal confirming a
   *  real backup completed never needs its own separate call to clear
   *  the flag. */
  completeLogoutRequest(outcome: "backed-up" | "proceeded-without-backup"): void;
  /** Called by <LogoutConfirmModal> on cancel (Esc, backdrop click,
   *  "stay logged in", etc.). Resolves the outstanding request's
   *  promise with `"cancelled"` and clears the slice. Does NOT touch
   *  `dirty` either way. */
  cancelLogoutRequest(): void;

  // ----- kadena seeds -----
  addStoaChainSeed(seed: IStoaChainSeed): Promise<void>;
  updateStoaChainSeed(seed: IStoaChainSeed): Promise<void>;
  deleteStoaChainSeed(id: string): Promise<void>;

  // ----- arweave seeds -----
  /** Append (or replace-by-id) an Arweave seed. `seed.secret` MUST already be
   *  ciphertext — a raw bitstring is refused, never stored. The FIRST seed of a
   *  codex is auto-flagged `isPrime` (the Prime Arweave Seed); passing
   *  `isPrime: true` when another prime exists throws
   *  `CodexKickstartError("id-conflict")`. */
  addArweaveSeed(seed: IArweaveSeed): Promise<void>;
  /** Replace an Arweave seed by id (rename). Same ciphertext rule as add. */
  updateArweaveSeed(seed: IArweaveSeed): Promise<void>;
  /** Remove an Arweave seed by id. Deliberately NOT prime-protected: design.md
   *  keeps the Prime Arweave Seed deletable in development builds. The cascade
   *  that removes the keys derived from it is the consumer's (the store does not
   *  know which foreign keys a seed produced beyond their `seedId`). */
  deleteArweaveSeed(id: string): Promise<void>;

  // ----- codex lifecycle (kickstart / recover) -----
  /** Atomically install the Prime Codex Seed + CodexPrime ouro account
   *  on an empty codex. Throws `CodexKickstartError` if the codex
   *  already has a prime seed, or if `primeOuroAccount.isSmart === true`.
   *  See docs/v0.2.0-design.md §5.2. */
  kickstartCodex(
    args: KickstartArgs | KickstartArgsV3
  ): Promise<KickstartResult | KickstartResultV3>;
  /** Recovery-flow variant of kickstartCodex. Allows non-empty codex
   *  iff the existing prime seed has the same `id` as `args.seed.id`
   *  (idempotent re-install); throws `CodexKickstartError("id-conflict")`
   *  if the ids differ. Does NOT auto-activate (caller decides). */
  recoverCodexFromMnemonic(args: KickstartArgs): Promise<KickstartResult>;

  // ----- pure keypairs -----
  addPureKeypair(keypair: IPureKeypair): Promise<void>;
  /** Rename a pure keypair. Rejects renames on keys carrying `isCodexGuard`,
   *  `wasCodexGuard`, or `isDuoPurePrime` flags EXCEPT when `newLabel`
   *  matches the retirement-suffix pattern ` (retired #N)` (consumed by
   *  Phase 8 `rotateCodexGuard`). Missing id is a silent no-op. Throws
   *  `CodexGuardError("rename-rejected")` for non-suffix renames on
   *  protected keys. */
  renamePureKeypair(id: string, newLabel: string): Promise<void>;
  deletePureKeypair(id: string): Promise<void>;

  // ----- foreign keys (E-02) -----
  /** Append a PRE-ENCRYPTED foreign-key entry to the keyring. The slice NEVER
   *  encrypts — the `encryptedKeyfile` ciphertext arrives already-encrypted from
   *  the codex-arweave keyring logic. Persists via the complete-snapshot
   *  `saveAll` route (FIX-5), not a per-slice saver. */
  addForeignKey(entry: ForeignKeyEntry): Promise<void>;
  /** Relabel a foreign-key entry (labelless entries are valid). A missing id is
   *  a silent no-op. Persists via `saveAll`. */
  renameForeignKey(id: string, newLabel: string): Promise<void>;
  /** Remove a foreign-key entry. A missing id is a silent no-op. Persists via
   *  `saveAll`. */
  deleteForeignKey(id: string): Promise<void>;

  // ----- codex guard (v0.3.0+) -----
  /** Get the active CodexGuard's public key. Returns `null` for legacy/fresh
   *  codices that have no active CodexGuard (the contract is null, NOT a throw —
   *  callers asserting presence use the `missing-codex-guard` reason themselves).
   *  Read-only: does not mutate state or call the adapter. Throws
   *  `CodexGuardError("integrity-violated")` ONLY when more than one ACTIVE
   *  CodexGuard is detected (a corrupted codex), preferring loud failure to a
   *  silent first-match-wins. */
  getCodexGuardPublic(): string | null;
  /** Get the encrypted private half of the active CodexGuard. Caller decrypts
   *  with the codex CK and signs Pact txs with it. Same null/throw contract as
   *  `getCodexGuardPublic`. */
  getCodexGuardEncryptedPrivate(): string | null;
  /** One-shot CodexGuard generation for v0.2-migrated codices (v0.3.0+).
   *  Generates a fresh random ED25519 keypair, encrypts the private half at CK,
   *  flags `isCodexGuard: true`, label `"CodexGuard"`, prepends to pureKeypairs.
   *  Throws `CodexGuardError("already-exists")` if codex already has an active
   *  CodexGuard. Throws `CodexGuardError("integrity-violated")` if codex has
   *  MULTIPLE active CodexGuards (corrupted state). Auth pre-flight runs first —
   *  propagates `CodexLockedError` on a locked codex. Returns the freshly-built
   *  entry so the caller can surface the new public key to the user. */
  generateCodexGuardForLegacy(): Promise<IPureKeypair>;
  /** Rotate the active CodexGuard (v0.3.0+). Generates a new random ED25519
   *  keypair as the active CodexGuard; demotes the previous active CodexGuard
   *  with `isCodexGuard: false` + `wasCodexGuard: true` and a retirement-suffix
   *  label `"<oldLabel> (retired #N)"` (N = next available counter, scanning all
   *  labels). Throws `CodexGuardError("missing-codex-guard")` if no active guard
   *  exists (call `generateCodexGuardForLegacy()` first). Throws
   *  `CodexGuardError("integrity-violated")` if MULTIPLE active guards exist
   *  (corrupted state). The demoted entry remains undeletable via Phase 6's
   *  `wasCodexGuard` protection. ATOMIC — failure at any step leaves state
   *  unchanged. Returns both entities so the caller can display them. */
  rotateCodexGuard(): Promise<{ newGuard: IPureKeypair; retired: IPureKeypair }>;

  // ----- ouro accounts -----
  addOuroAccount(account: IOuroAccount): Promise<void>;
  /** Add an account BY ADDRESS ALONE — no seed, no key material, no
   *  derivation (design D6). The codex merely watches it.
   *
   *  Validates through `parseObservableOuronetAccountAddress` and throws
   *  `CodexInvalidAddressError` (carrying that validator's own user-facing
   *  sentence, verbatim) on anything that is not an OBSERVABLE Ouronet
   *  address, writing nothing. That includes an APOLLO (`₱.`/`Π.`) address,
   *  which parses but cannot be observed: the account-selector read is
   *  filtered to DALOS prefixes, so an observed APOLLO row could never
   *  resolve its guard or payment key and would report "still reading from
   *  chain" forever. On success it persists THROUGH `addOuroAccount`, so the
   *  address guard and the auto-prime/auto-activate suppression both apply —
   *  in particular an observational add over a SEED-DERIVED address
   *  propagates `CodexObservationalClobberError`, and re-adding an address
   *  already observed refreshes that row in place under its existing id.
   *
   *  `isSmart` and `originCurve` are read off the address PREFIX (D6b);
   *  `isActive` is left ABSENT for the account-selector sync to fill in. */
  addObservationalOuroAccount(
    args: AddObservationalOuroAccountArgs
  ): Promise<void>;
  updateOuroAccount(account: IOuroAccount): Promise<void>;
  deleteOuroAccount(id: string): Promise<void>;
  /** Promote an ALREADY-correctly-derived seed+account pair to Prime
   *  (docs/work/stoachain-prime-promotion/design.md). `accountId`'s own
   *  `parentSeedId` must already equal `seedId` — this action does NOT
   *  establish the derivation relationship itself, only re-points which
   *  existing pair carries `isPrime: true`. Validates first (zero
   *  mutation on any failure): `seedId` must reference an existing
   *  `IStoaChainSeed`, `accountId` must reference an existing
   *  `IOuroAccount`, and that account's `parentSeedId` must equal
   *  `seedId`. On success, ONE atomic `set()` call flips the target seed
   *  (and demotes every other seed in `kadenaSeeds`) and the target
   *  account (and demotes every other account in `ouroAccounts`) — never
   *  two sequential updates that could leave an inconsistent
   *  intermediate state observable. Promoting the current Prime pair
   *  again is a no-op (succeeds, leaves both collections unchanged). */
  promoteSeedAndAccountToPrime(
    seedId: string,
    accountId: string
  ): Promise<void>;
  /** Page 7 ("Finalize") of `legacy-prime-migration-wizard` — ensures the
   *  Step-2-chosen account has a PAIRED Chainweb seed (creating + linking
   *  one via `addStoaChainSeed`/`updateOuroAccount` when none exists yet,
   *  reusing an already-valid `parentSeedId` otherwise), determines
   *  whether a fund-moving sweep is needed, and promotes the pair to
   *  Prime via the EXISTING `promoteSeedAndAccountToPrime` ONLY when it
   *  isn't. Never performs any fund-moving sweep itself.
   *
   *  `derivation.bitString` is the 1600-bit DALOS bitstring backing
   *  whichever words the chosen account's keys derive from (never
   *  re-prompted here — see `legacy-prime-migration-wizard/design.md`'s
   *  "Page 3" section); `derivation.words`, when known, are persisted
   *  alongside it as a NEW seed's `wordsSecret` (mirrors
   *  `CreateStoaChainSeedModal.tsx`'s `finalizeStoicSeed` convention).
   *  `derivation.method` picks the derivation family: `"stoic-dalos"`
   *  (`deriveStoaDalosKeypairAtIndex` at positions 0/1 — payment + guard)
   *  or `"advanced-native"` (the mnemonic-based `chainweaver`/`koala`
   *  pipeline, chosen by the target account's own `originSeedTab`).
   *
   *  Algorithm (design.md "Page 7 — Finalize", plan.md T7):
   *   1. Refuses with the SAME lock-in `CodexError` as
   *      `promoteSeedAndAccountToPrime` when `primeAlignment ===
   *      "aligned"` — checked FIRST, zero mutation.
   *   2. Throws `CodexError` if `accountId` doesn't reference a real
   *      `IOuroAccount`.
   *   3. Reuses `accountId`'s own `parentSeedId` as the seed if it
   *      already points at a real `IStoaChainSeed`; otherwise creates one
   *      from `derivation` and links it via `updateOuroAccount`.
   *   4. Derives the payment (#0) + guard (#1) public keys `derivation`
   *      would produce.
   *   5. `guardRotationNeeded` is `false` only when the account's CURRENT
   *      `guard` is a non-null `keys-all` keyset whose `keys` (as a set)
   *      exactly equal those two derived public keys (as a set) — `true`
   *      otherwise. It describes the CHAIN, not this codex.
   *   6. ALWAYS calls `promoteSeedAndAccountToPrime(seedId, accountId)`.
   *      Promotion is structural and codex-local; it does not wait on an
   *      on-chain rotation. (It used to, and that made eligibility
   *      unreachable for every codex that actually needed migrating — see
   *      the implementation's own note.)
   *   7. Returns `{ guardRotationNeeded, seedId }` — the flag is
   *      INFORMATION for the caller, never a gate.
   *
   *  `derivation`'s shape mirrors whatever
   *  `LegacyPrimeMigrationKeysChoice` (`LegacyPrimeMigrationWizard.tsx`,
   *  T6 — a parallel task in the same wave) resolves to; this action's
   *  own file scope doesn't depend on that type, only on this literal
   *  shape. */
  ensurePrimeSeedAccountPairingAndPromote(
    accountId: string,
    derivation: {
      bitString: string;
      words?: readonly string[];
      method: "stoic-dalos" | "advanced-native";
    }
  ): Promise<{ guardRotationNeeded: boolean; seedId: string }>;
  /** Non-removable-account invariant (docs/work/arweave-non-removable-
   *  account/design.md). Sets `hasEncryptedArweaveUpload: true` on the
   *  matching account and persists it. The host app wires this to
   *  `library/flow.ts`'s `onAccountUsedForEncryption` callback after a
   *  successful encrypted Arweave upload. A missing id is a silent
   *  no-op, matching `deleteOuroAccount`'s own existing convention. */
  markOuroAccountEncryptedArweaveUpload(id: string): Promise<void>;

  // ----- address book -----
  addAddressBookEntry(entry: AddressBookEntry): Promise<void>;
  updateAddressBookEntry(
    id: string,
    updates: Partial<Omit<AddressBookEntry, "id" | "createdAt">>
  ): Promise<void>;
  deleteAddressBookEntry(id: string): Promise<void>;

  // ----- watch list -----
  addWatchListEntry(entry: WatchListEntry): Promise<void>;
  deleteWatchListEntry(id: string): Promise<void>;

  // ----- UI settings -----
  updateUiSettings(patch: Partial<UiSettings>): Promise<void>;

  // ----- consumer settings registry -----
  /** Read a consumer's namespaced settings entry. Returns the entry, or
   *  `null` for an unknown consumer (the contract is null, NOT a throw —
   *  callers asserting presence use the `missing-entry` reason themselves). */
  getConsumerSettings(name: string): IConsumerSettings | null;
  /** Write (insert or overwrite) a consumer's settings entry. Validates the
   *  `consumerName` against a tight identifier regex, rejects a strict schema
   *  downgrade, server-stamps `lastUpdatedAt`, preserves all other consumers'
   *  entries verbatim, and persists via the per-slice
   *  `adapter.saveConsumerSettings`. Throws `CodexConsumerSettingsError`. */
  updateConsumerSettings(entry: IConsumerSettings): Promise<void>;

  // ----- codex identity (v0.3.0+) -----
  /** Read the codex's double-Apollo identity. Returns the identity, or `null`
   *  for legacy/fresh codices that have none yet (the contract is null, NOT a
   *  throw — callers asserting presence use the `missing-codex-identity` reason
   *  themselves). Read-only: does not mutate state, call the adapter, or throw.
   *  Phase 3 exposes NO setter — the immutability invariant is preserved by
   *  there being no public API path to mutate an existing identity (Phase 7's
   *  kickstart writes it once via an internal `set`). */
  getCodexIdentity(): ICodexIdentity | null;

  /** Build the unsigned Pact tx that registers this codex's identity on chain
   *  (`ouronet-ns.CODEX.A_RegisterCodexIdentity`, confirmed live on mainnet by
   *  direct probe). Pure read + builder — no state mutation, no adapter call,
   *  no network. Throws `CodexIdentityError("missing-codex-identity")` if the
   *  codex has no identity, `CodexGuardError("missing-codex-guard")` if there
   *  is no active CodexGuard.
   *  7-arg confirmed-live shape: `patron`, `executor`, `codex-id` (the
   *  composite `identity.formatted`), Standard pubkey, Smart pubkey, CodexGuard
   *  keyset, `registered-by` — a real Pact call has no optional trailing
   *  argument, so `registeredBy` is always included, never conditionally
   *  omitted. `patron`/`executor` must be Mnemosyne's own accounts (the
   *  `CODEX|ADMIN` keyset authority) and so are caller-supplied, not invented
   *  here. Still unresolved, carried forward as an owner call: whether
   *  `standardPublicKey`/`smartPublicKey` (the 160-glyph DALOS encodings) are
   *  the exact "Canonical Standard/Smart Apollo pubkey material" encoding the
   *  contract wants. */
  buildRegisterCodexIdentityTx(opts: {
    patron: string;
    executor: string;
    registeredBy: string;
  }): UnsignedPactTx;

  /** Compute-and-cache the Master Codex Seed's dictionary-compatibility
   *  badges (docs/work/codex-info-barebone-enriched) — whether its words are
   *  ALSO valid Koala and/or Chainweaver mnemonics. Computed once, lazily:
   *  at kickstart time, or on first unlock thereafter for a codex that
   *  predates this field.
   *
   *  No identity yet (legacy v0.2 or pre-kickstart) → `null`, no decrypt.
   *  Already computed (`masterSeedDictionaries !== undefined`) → returns the
   *  cached value verbatim, no re-decrypt. Locked (no cached password) →
   *  `null`, never throws, never mutates `codexIdentity` — the caller retries
   *  after unlock. Otherwise decrypts `encryptedSeedWords` once, classifies,
   *  persists the result onto `codexIdentity`, and returns it. */
  ensureMasterSeedDictionaryBadge(): Promise<{ koala: boolean; chainweaver: boolean } | null>;

  // ----- active selection -----
  setActiveStoaChainWallet(id: string | null): void;
  setActiveOuroAccount(id: string | null): void;

  // ----- meta -----
  markDirty(): void;
  clearDirty(): void;
  setSchemaVersion(v: number): Promise<void>;
  /** Run the schema-migration chain against the current in-memory snapshot
   *  up to CURRENT_SCHEMA_VERSION. If a migration runs, applies the migrated
   *  slices + schemaVersion to state and best-effort persists via
   *  `adapter.saveAll`. No-op when already current. */
  migrateToCurrent(): Promise<void>;
  /** Stamp this codex's `primeAlignment` as `"aligned"`
   *  (legacy-prime-migration/design.md's "Marking a codex's alignment
   *  shape" section). Persists via the full-snapshot `saveAll`, same as
   *  every other `buildForeignKeySnapshot`-backed write. Idempotent:
   *  a no-op (resolves without error, zero state/persistence change)
   *  when already `"aligned"`. */
  stampPrimeAlignmentAligned(): Promise<void>;
}

/**
 * `CodexSnapshot`, widened with the `primeAlignment` field.
 *
 * `primeAlignment` is NOT YET a declared field on the shared `CodexSnapshot`
 * type (`../adapters/types.ts`) — adding it there is out of this task's file
 * scope. This local intersection lets the snapshot builders below carry the
 * field on the object they return/persist (adapters round-trip it verbatim —
 * `structuredClone`/JSON persistence doesn't care about the static type) while
 * every call site that only knows about plain `CodexSnapshot` (e.g.
 * `adapter.saveAll`) stays assignable, since extra properties are fine for
 * structural subtyping outside a literal context.
 */
type CodexSnapshotWithPrimeAlignment = CodexSnapshot & {
  primeAlignment: PrimeAlignment;
};

/**
 * Read `primeAlignment` off a `CodexSnapshot` loaded from an adapter. The
 * field is absent on the static type (see {@link CodexSnapshotWithPrimeAlignment}
 * for why) but may be present at runtime on a snapshot a previous
 * `saveAll` wrote it onto. Coalesces a missing value — any codex that
 * predates this field — to `"legacy"`, the same safe-default discipline
 * `consumerSettings`/`foreignKeys`/`arweaveSeeds` already follow on read.
 */
function readPrimeAlignment(snapshot: CodexSnapshot): PrimeAlignment {
  return (
    (snapshot as Partial<CodexSnapshotWithPrimeAlignment>).primeAlignment ??
    "legacy"
  );
}

/**
 * Build a COMPLETE `CodexSnapshot` from live store state, carrying every slice
 * the Ouronet sharding adapter persists PLUS the updated `foreignKeys`.
 *
 * FUNDS-CRITICAL: the foreign-key slice persists via the full-snapshot `saveAll`
 * (FIX-5), which is a FULL overwrite re-sharding EVERY field. Omitting a slice
 * here would overwrite its on-disk shard with `undefined`/stale values — a
 * foreign-key mutation could WIPE the StoaChain seeds, the double-Apollo
 * `codexIdentity`, or the `consumerSettings`. Every field on `CodexSnapshot`
 * MUST be included (cascade rule — mirrors `migrateToCurrent`'s inline builder).
 */
/**
 * A complete `CodexSnapshot` from live state with NO slice overridden —
 * what a whole-snapshot write (e.g. a master-key-lock change) must persist.
 *
 * Deliberately delegates to {@link buildForeignKeySnapshot} rather than
 * enumerating the fields again: that builder carries the cascade rule
 * ("every field on CodexSnapshot MUST be included"), and a second inline
 * builder is exactly how a slice gets silently dropped on write.
 */
function buildFullSnapshot(state: CodexStoreState): CodexSnapshotWithPrimeAlignment {
  return buildForeignKeySnapshot(state, state.foreignKeys ?? []);
}

function buildForeignKeySnapshot(
  state: CodexStoreState,
  foreignKeys: ForeignKeyEntry[]
): CodexSnapshotWithPrimeAlignment {
  return {
    kadenaSeeds: state.kadenaSeeds,
    ouroAccounts: state.ouroAccounts,
    pureKeypairs: state.pureKeypairs,
    addressBook: state.addressBook,
    watchList: state.watchList,
    uiSettings: state.uiSettings,
    consumerSettings: state.consumerSettings,
    // Threaded from live state so a foreign-key write never overwrites the
    // on-disk identity/settings shards with a stale/undefined value.
    codexIdentity: state.codexIdentity,
    // Same rule for the Arweave seeds: omitting them here would let a
    // foreign-key write overwrite the seed shard — and a lost seed can never be
    // recovered, unlike a key it can regenerate.
    arweaveSeeds: state.arweaveSeeds,
    foreignKeys,
    schemaVersion: state.schemaVersion,
    // Per-codex-instance shape stamp, threaded from live state so a
    // foreign-key write never overwrites the on-disk Codex_Shape_Version with
    // a stale/undefined value — same cascade rule as codexIdentity above.
    Codex_Shape_Version: state.Codex_Shape_Version,
    // Master-key locks, threaded from live state for the same reason as the
    // shape stamp above: a per-slice write must never blank the on-disk
    // locks with a stale value and silently unlock the master's payment key.
    masterKeyLocks: state.masterKeyLocks,
    // Threaded from live state for the same reason as the locks above.
    codexMasterSeed: state.codexMasterSeed,
    migrationProgress: state.migrationProgress,
    // Per-codex eligibility-shape marker — same cascade rule as every other
    // field above (see CodexSnapshotWithPrimeAlignment for why this is
    // widened rather than a declared CodexSnapshot field).
    primeAlignment: state.primeAlignment,
    lastUpdatedAt: state.lastUpdatedAt,
    lastUpdatedDevice: state.lastUpdatedDevice,
  };
}

/**
 * The same COMPLETE snapshot, with the Arweave seeds overridden — the builder
 * behind every `arweaveSeeds` write. Delegates to {@link buildForeignKeySnapshot}
 * so there is ONE every-field inventory to keep in sync (the cascade rule).
 */
function buildArweaveSeedSnapshot(
  state: CodexStoreState,
  arweaveSeeds: IArweaveSeed[]
): CodexSnapshotWithPrimeAlignment {
  return { ...buildForeignKeySnapshot(state, state.foreignKeys), arweaveSeeds };
}

/** The shape of a raw DALOS bitstring: the 1600-bit PLAINTEXT an Arweave seed
 *  is derived from. Anything matching this is unencrypted key material. */
const RAW_BITSTRING_RE = /^[01]{64,}$/;

/**
 * Refuse an Arweave seed whose `secret` is still plaintext.
 *
 * The seed reproduces EVERY RSA key under it, so storing it unencrypted would
 * put private key material in the snapshot and in localStorage. Callers encrypt
 * at the codex password (`encryptStringV2`) before the store sees it — the same
 * seam `IStoaChainSeed.secret` uses — and this is the last line of defence when
 * a caller forgets. The thrown message names the SEED, never the secret.
 */
function assertArweaveSeedSecretIsCiphertext(seed: IArweaveSeed): void {
  if (seed.secret.length === 0 || RAW_BITSTRING_RE.test(seed.secret)) {
    throw new CodexError(
      `Arweave seed ${seed.id}: secret must be ciphertext (encrypted at the ` +
        `codex password), never the plaintext bitstring.`
    );
  }
}

const initialState: Omit<CodexStoreState, "actions"> = {
  ready: false,
  initError: null,
  locked: true,
  passwordCache: null,
  pendingPasswordRequest: null,
  pendingLogoutRequest: null,
  kadenaSeeds: [],
  arweaveSeeds: [],
  pureKeypairs: [],
  ouroAccounts: [],
  addressBook: [],
  watchList: [],
  uiSettings: { ...DEFAULT_UI_SETTINGS },
  consumerSettings: {},
  foreignKeys: [],
  // Explicit undefined keeps initialState shape-complete (matches the
  // lastUpdatedAt: null precedent); value-type slot, undefined is its resting
  // state.
  codexIdentity: undefined,
  activeStoaChainWalletId: null,
  activeOuroAccountId: null,
  dirty: false,
  schemaVersion: 0,
  // Explicit undefined, same resting-state discipline as codexIdentity above:
  // a brand-new store (before kickstart/init runs) has no shape stamp yet.
  Codex_Shape_Version: undefined,
  // Empty, not undefined: a lock registry is a container (like
  // consumerSettings), not a value slot (like codexIdentity) — callers
  // always iterate it, never test it for presence.
  masterKeyLocks: [],
  codexMasterSeed: undefined,
  migrationProgress: undefined,
  primeAlignment: "legacy",
  lastUpdatedAt: null,
  lastUpdatedDevice: "dev",
  adapter: null,
  deviceVariant: "dev",
};

/**
 * The CODEX-CONTENT slices — everything that belongs to the codex ITSELF, as
 * opposed to the session/runtime fields that happen to live in the same store
 * (`adapter`, `deviceVariant`, `ready`, `initError`, `locked`,
 * `passwordCache`, the two pending-prompt slots, `lastUpdatedDevice`).
 *
 * Named ONCE, here, because two separate things must agree on the inventory
 * and a drift between them is a data-inheritance bug:
 *   - {@link freshCodexSlices} — what a CREATED codex starts from. Every slice
 *     a kickstart does not itself write must be reset, or `init()` reloads it
 *     verbatim from whatever codex was on the device before (the 2026-12-13
 *     incident: a brand-new codex came up holding the previous codex's
 *     `BunnyRabit`/`WetWeasel` pure keypairs and its
 *     `uiSettings.observationalCodexId` toggle).
 *   - `actions.resetCodex()` — what a wipe empties.
 *
 * `uiSettings_enc` (the encrypted sidecar) and `codex_last_downloaded` are
 * NOT here because neither has a state slice at all — they exist only in the
 * adapter's key inventory, and only `adapter.clearAll()` can remove them.
 * Both call sites below therefore go through `clearAll()` as well.
 */
const CODEX_CONTENT_SLICE_KEYS = [
  "kadenaSeeds",
  "arweaveSeeds",
  "pureKeypairs",
  "ouroAccounts",
  "addressBook",
  "watchList",
  "uiSettings",
  "consumerSettings",
  "foreignKeys",
  "codexIdentity",
  "masterKeyLocks",
  "codexMasterSeed",
  "migrationProgress",
  "primeAlignment",
  "schemaVersion",
  "Codex_Shape_Version",
  "activeStoaChainWalletId",
  "activeOuroAccountId",
  "lastUpdatedAt",
  "dirty",
] as const;

type CodexContentSlices = Pick<
  CodexStoreState,
  (typeof CODEX_CONTENT_SLICE_KEYS)[number]
>;

/** The other half of the store: SESSION/runtime fields, which a codex wipe
 *  must deliberately leave alone. Enumerated so the completeness check below
 *  has something to subtract. */
type CodexSessionFieldKey =
  | "actions"
  | "adapter"
  | "deviceVariant"
  | "ready"
  | "initError"
  | "locked"
  | "passwordCache"
  | "pendingPasswordRequest"
  | "pendingLogoutRequest"
  // Set by `adapter.touch()` on every persist and sourced from the runtime
  // `deviceVariant`, never from the codex — a wipe has no business resetting
  // which device variant is running.
  | "lastUpdatedDevice";

/**
 * COMPILE-TIME completeness check: every field on `CodexStoreState` is either
 * codex content (reset on create/wipe) or an explicitly-classified session
 * field. Adding a slice without classifying it resolves this to `never` and
 * fails the build HERE, at the inventory, rather than shipping a slice that a
 * created codex silently inherits from the previous one — which is the exact
 * shape of the 2026-12-13 incident, twelve times over.
 */
type UnclassifiedCodexStoreField = Exclude<
  keyof CodexStoreState,
  (typeof CODEX_CONTENT_SLICE_KEYS)[number] | CodexSessionFieldKey
>;
const _CODEX_SLICE_INVENTORY_IS_COMPLETE: UnclassifiedCodexStoreField extends never
  ? true
  : never = true;
void _CODEX_SLICE_INVENTORY_IS_COMPLETE;

/**
 * Every codex-content slice at its EMPTY/DEFAULT resting value — the state a
 * codex that has just come into existence starts from.
 *
 * Derived from {@link initialState} rather than restating the defaults, so
 * "the default value of slice X" has exactly one definition and a new slice
 * cannot acquire a second, divergent one here. Deep-cloned because
 * `initialState`'s own arrays/objects are shared module-level values: handing
 * them straight to `set()` would let a later `addressBook.push` mutate the
 * defaults for every store in the process.
 */
function freshCodexSlices(): CodexContentSlices {
  const fresh: Record<string, unknown> = {};
  for (const key of CODEX_CONTENT_SLICE_KEYS) {
    fresh[key] = structuredClone(initialState[key]);
  }
  return fresh as CodexContentSlices;
}

/** Factory function for the Zustand store. Exported as a factory rather
 *  than a singleton instance so each `<CodexProvider>` mount creates its
 *  own store. Two providers in the same React tree are nonsensical (one
 *  codex per app) but tests benefit from per-test isolation. */
export function createCodexStore(): UseBoundStore<StoreApi<CodexStoreState>> {
  return create<CodexStoreState>((set, get) => {
    // (note: per-action unlock checks are gated at the hook layer via
    // `_internal_requireUnlocked` — kept out of the store internals so the
    // store stays a pure state container. The store's own actions that
    // touch secrets — none today; everything secret-related is in hooks
    // — will gate at their call sites.)

    /** Helper — persist a per-entity slice via the adapter, then update
     *  metadata. Wrapped in try/catch — adapter errors surface as-is
     *  (already CodexAdapterError per the contract). */
    /**
     * Ciphertexts this store has already accepted as opening under the
     * current password. Closure-scoped, per store instance.
     *
     * Why a memo and not "verify everything on every write": verifying all
     * secrets costs ~105 PBKDF2-SHA512/600k derivations (tens of seconds) per
     * save, which would get the guard disabled within a day. Ciphertexts are
     * stable at rest, so a write only has to prove the ones it INTRODUCES —
     * one derivation for a typical edit.
     */
    let acceptedSecrets = new Set<string>();

    /** Marker for a refusal raised by the secret-write guard itself, as
     *  opposed to an adapter/I-O failure. Only the former rolls back
     *  in-memory state: a disk error has DOCUMENTED best-effort semantics
     *  (`kickstartCodex`'s own "saveStoaChainSeeds failure propagates,
     *  leaves disk without identity" contract keeps the in-memory codex),
     *  whereas a guard refusal means the value must not exist anywhere. */
    const GUARD_REFUSAL = Symbol("codex-secret-write-refused");

    /** The last slices that reached disk. Restored when a write is refused —
     *  see `persistAndTouch`. */
    let lastCommitted: {
      kadenaSeeds: IStoaChainSeed[];
      ouroAccounts: IOuroAccount[];
      pureKeypairs: IPureKeypair[];
      arweaveSeeds: CodexStoreState["arweaveSeeds"];
      foreignKeys: CodexStoreState["foreignKeys"];
      codexIdentity: ICodexIdentity | undefined;
    } | null = null;

    /**
     * THE WRITE-TIME INVARIANT: a codex may never acquire a secret sealed
     * under a password other than its current one.
     *
     * Why this exists at all. There is no "codex key" object here — every
     * secret is encrypted independently (own salt, own derivation) and the
     * password reaches each of ~38 `encryptStringV2` call sites as a plain
     * argument. "The codex password" was therefore a CONVENTION, not an
     * enforced fact: nothing asserted that all secrets share one key.
     *
     * That is how the owner's codex (2026-12-06) ended up holding two
     * passwords: an unvalidated `authenticate()` cached a one-character typo,
     * and the structural migration then CREATED a field under it. Validating
     * the unlock closes that one route; this closes the hole, at the single
     * place every write must pass.
     *
     * Refuses the WHOLE write rather than skipping the field — a partially
     * applied write is how you get the mixed state in the first place.
     */
    const guardSecretWrites = async (
      adapter: CodexAdapter,
      sealedUnder?: string,
    ): Promise<CodexAdapter> => {
      // A ROTATION declares the password it is sealing under, because the
      // cache still holds the OLD one at that moment — `changeCodexPassword`
      // re-keys every secret and only re-authenticates afterwards. Without
      // this, the guard would make password changes impossible.
      //
      // Otherwise the cache is read DIRECTLY, never via
      // `actions.getPassword()`. Two reasons, both load-bearing:
      //   - `getPassword()` THROWS on a TTL expiry, so routing the guard
      //     through it would let a cache that lapsed mid-operation abort a
      //     persist that was fully authorised when it began — the exact
      //     failure the "F-007 captured-password" discipline exists to
      //     prevent, and which this codebase already had to fix once.
      //   - It is an authenticated READ and counts as one, which broke
      //     `kickstartCodex`'s own "captures the password once at entry"
      //     guarantee. A guard is an internal invariant check; it has no
      //     business consuming the auth surface.
      // A DECLARED rotation is NOT re-verified. The declaration is the
      // writer stating the key it sealed with, and those ciphertexts were
      // produced by that very writer moments earlier — re-deriving all of
      // them proves nothing new and doubles the slowest operation in the
      // app. Owner-reported 2026-12-07: a restore sat at "Re-sealing 105 of
      // 105" while this guard silently walked the same 105 fields again (a
      // restore mounts an EMPTY codex, so nothing was grandfathered and
      // every field counted as new).
      //
      // The guard's actual purpose is untouched: an UNDECLARED write still
      // verifies everything it introduces, which is where a field sealed
      // under an unintended key comes from.
      if (sealedUnder !== undefined) return adapter;

      const password = get().passwordCache?.value;
      if (password === undefined || password.length === 0) {
        // Locked, or no cache yet (init/restore paths). Nothing to verify
        // against — the guard cannot invent an expectation it does not have.
        return adapter;
      }

      const verify = async (snapshotLike: CodexSnapshot): Promise<void> => {
        for (const ref of iterateCodexSecretRefs(snapshotLike)) {
          const blob = ref.read();
          if (typeof blob !== "string" || blob.length === 0) continue;
          // GRANDFATHERED: anything already on disk when this codex loaded.
          // The guard's job is to stop a codex ACQUIRING a divergent secret,
          // not to refuse to write a codex that already has one — that would
          // make an affected codex completely un-writable, including by the
          // very repair that fixes it.
          if (acceptedSecrets.has(blob)) continue;
          // Only self-identifying V2 envelopes are checkable. A value that is
          // not one is either plaintext-ish consumer data or a legacy V1
          // blob; neither is the failure mode here (a V2 secret sealed under
          // a different password), and attempting to "verify" them would
          // refuse writes this guard has no business refusing.
          if (!isEncryptedV2(blob)) continue;
          try {
            await smartDecrypt(blob, password);
            acceptedSecrets.add(blob);
          } catch {
            const where = `${ref.slice}${ref.id === undefined ? "" : `[${ref.id}]`}.${ref.field}`;
            const refusal = new Error(
              `Refusing to persist: ${where} does not open under this codex's ` +
                `current password. A codex must never hold secrets sealed under ` +
                `two different passwords — that state is undetectable until ` +
                `something tries to read the odd one out. The value itself is ` +
                `not echoed here; it is key material.`,
            );
            (refusal as unknown as Record<symbol, unknown>)[GUARD_REFUSAL] = true;
            throw refusal;
          }
        }
      };

      // Wraps the secret-bearing writers. Every other adapter method passes
      // straight through, so this cannot change persistence behaviour for
      // anything that carries no key material.
      return new Proxy(adapter, {
        get(target, prop, receiver) {
          const original = Reflect.get(target, prop, receiver) as unknown;
          if (typeof original !== "function") return original;
          if (prop === "saveAll") {
            return async (snapshot: CodexSnapshot) => {
              await verify(snapshot);
              return (original as (s: CodexSnapshot) => Promise<void>).call(target, snapshot);
            };
          }
          if (prop === "saveStoaChainSeeds" || prop === "saveOuroAccounts" ||
              prop === "savePureKeypairs" || prop === "saveCodexIdentity") {
            return async (value: unknown) => {
              // Verified through the SAME inventory the rest of the codebase
              // uses, by projecting the slice onto an otherwise-empty
              // snapshot — never a second hand-rolled field list that could
              // drift from `iterateCodexSecretRefs`.
              const slice =
                prop === "saveStoaChainSeeds" ? { kadenaSeeds: value }
                : prop === "saveOuroAccounts" ? { ouroAccounts: value }
                : prop === "savePureKeypairs" ? { pureKeypairs: value }
                : { codexIdentity: value };
              await verify(slice as unknown as CodexSnapshot);
              return (original as (v: unknown) => Promise<void>).call(target, value);
            };
          }
          return (original as (...a: unknown[]) => unknown).bind(target);
        },
      });
    };

    const persistAndTouch = async (
      saver: (a: CodexAdapter) => Promise<void>,
      opts?: { sealedUnder?: string },
    ): Promise<void> => {
      const adapter = get().adapter;
      if (!adapter) {
        throw new Error(
          "Codex store has no adapter wired. Call actions.init(adapter) first."
        );
      }
      // Most actions `set()` their new slices BEFORE persisting, so a refused
      // write would otherwise leave the rejected value live in memory — the
      // very mixed state the guard exists to prevent, merely un-persisted.
      //
      // Rolling back to the state as of THIS call would be useless for
      // exactly that reason: by the time we get here the action has already
      // mutated it. The correct anchor is the last state that actually
      // COMMITTED, captured below after each success. Refusing a write
      // returns the store to its last committed state, which is the only
      // state that is known to be consistent with disk.
      try {
        await saver(await guardSecretWrites(adapter, opts?.sealedUnder));
      } catch (err) {
        // ONLY a guard refusal rolls back. An adapter/I-O failure keeps the
        // in-memory codex by design — see GUARD_REFUSAL's own comment.
        const refused =
          typeof err === "object" &&
          err !== null &&
          (err as Record<symbol, unknown>)[GUARD_REFUSAL] === true;
        if (refused && lastCommitted !== null) set(lastCommitted);
        throw err;
      }
      const meta = await adapter.touch(get().deviceVariant);
      set({
        dirty: true,
        lastUpdatedAt: meta.lastUpdatedAt,
        lastUpdatedDevice: meta.lastUpdatedDevice,
      });
      lastCommitted = {
        kadenaSeeds: get().kadenaSeeds,
        ouroAccounts: get().ouroAccounts,
        pureKeypairs: get().pureKeypairs,
        arweaveSeeds: get().arweaveSeeds,
        foreignKeys: get().foreignKeys,
        codexIdentity: get().codexIdentity,
      };
    };

    // Closure-scoped (not store state — this is a pure concurrency guard,
    // never rendered, never persisted) mutex for `importRestoredCodex`. The
    // emptiness check that action runs is synchronous at entry, but the
    // state mutation that would make a SECOND call observe "not empty" lands
    // only after two awaited async steps — without this flag, two
    // near-simultaneous calls can both pass the emptiness check and race to
    // persist, with whichever `saveAll` lands last winning silently (review
    // finding, permaweb-restore-unlock-and-inject).
    let restoreInFlight = false;

    /**
     * v0.3 atomic kickstart — produces ICodexIdentity + CodexGuard + CodexPrime
     * + exactly one of (Prime Codex Seed | Duo Pure Prime pair), optionally also
     * a fresh-dalos backing seed. See design doc §4.2.
     *
     * Atomicity (F-001): every derivation/encryption/entity-build happens in
     * local vars FIRST; a SINGLE `set({...})` is the atomic in-memory commit.
     * Persistence is best-effort — the post-set `persistAndTouch` saves slices
     * in a fail-recoverable order (`saveCodexIdentity` LAST) so a mid-flight
     * write failure leaves disk WITHOUT an identity, letting the user retry
     * kickstart cleanly (no `already-exists` fires on the next init).
     *
     * Captured-password semantic (F-007): `ck` is read ONCE up front via
     * getPassword() and reused through the slow crypto — a TTL expiry that lands
     * mid-flight does NOT abort the kickstart.
     */
    const _kickstartV3 = async (
      args: KickstartArgsV3
    ): Promise<KickstartResultV3> => {
      // 1. Shape validation (throws CodexKickstartError("invalid-args")).
      validateKickstartArgs(args);
      const { codexIdSeed, codexPrimeSeed, duoPrime, createdByUsername } = args;

      // 2. Auth pre-flight — captured once; reused for every encryption below.
      const ck = actions.getPassword();

      // 3. Empty-codex pre-flight (extended beyond v0.2's kadenaSeeds check).
      //
      // WHAT THIS CHECKS, AND WHY IT IS DELIBERATELY NOT "IS THE CODEX
      // COMPLETELY EMPTY" (decided 2026-12-13, incident write-up):
      //
      // These four — a StoaChain seed, an Ouronet account, an
      // `ICodexIdentity`, a pure keypair flagged `isCodexGuard` — are the
      // EXISTENCE MARKERS of a codex. Nothing else can produce one; a codex
      // that has any of them was created, and creating a second one over it
      // would destroy keys that control funds. So they refuse.
      //
      // Every OTHER slice (`pureKeypairs` without the guard flag,
      // `addressBook`, `watchList`, `uiSettings`, `consumerSettings`,
      // `foreignKeys`, `arweaveSeeds`, `masterKeyLocks`, `codexMasterSeed`,
      // `migrationProgress`, `Codex_Shape_Version`) is RESET by step 11
      // rather than refused on. Chosen option (b) of the incident's two:
      // without a seed, an account, an identity or a guard, no codex was ever
      // created at this storage location — those slices are ORPHANS of a
      // codex whose own identity is already gone, and the user is in front of
      // a "create your codex" screen. Refusing instead would hand every such
      // user an error they have no supported way to clear (that is Gap 3, and
      // `actions.resetCodex()` now exists for exactly this).
      //
      // This is NOT a new loss for the keypair slice: the v3 path has ALWAYS
      // overwritten `pureKeypairs` wholesale (`pureKeypairs: [codexGuard, …]`
      // in step 11), so plain keypairs were already destroyed here — the only
      // thing that changes is that they no longer come BACK on the next
      // `init()`. A consumer that must preserve pre-existing material has to
      // export it before calling kickstart; a consumer that wants an explicit
      // wipe calls `resetCodex()`.
      if (get().kadenaSeeds.length > 0 || get().ouroAccounts.length > 0) {
        throw new CodexKickstartError("already-kickstarted");
      }
      if (get().codexIdentity !== undefined) {
        throw new CodexIdentityError("already-exists");
      }
      if (get().pureKeypairs.some((k) => k.isCodexGuard)) {
        throw new CodexGuardError("already-exists");
      }

      // 4. Cross-validation that needs the tokenised word count (F-006 + F-010).
      let words: string[] = [];
      if (codexIdSeed.mode === "words") {
        words = codexIdSeed.value.trim().split(/\s+/).filter(Boolean);
        if (words.length < 2 || words.length > 512) {
          throw new CodexKickstartError(
            "invalid-args",
            `words mode requires 2..512 words; got ${words.length}`
          );
        }
        if (codexPrimeSeed.source === "reuse-codexid-whole" && words.length > 256) {
          throw new CodexKickstartError(
            "invalid-args",
            `reuse-codexid-whole requires codexIdSeed wordCount <= 256; got ${words.length}`
          );
        }
      }

      // 5. Derive the double-Apollo identity material.
      const derivation = deriveDoubleApollo(
        codexIdSeed.value,
        codexIdSeed.mode,
        codexIdSeed.splitIndex
      );

      // 6. Encrypt into the ICodexIdentity (all 9 secret fields at CK).
      const codexIdentity = await buildCodexIdentityFromDerivation(derivation, ck, {
        codexIdSeed,
        createdByUsername,
      });

      // 7. CodexGuard — fresh random ED25519, first pure key, label locked.
      const guardPair = freshStoaChainKeypair();
      const codexGuard: IPureKeypair = {
        id: newId(),
        label: "CodexGuard",
        publicKey: guardPair.publicKey,
        encryptedPrivateKey: await encryptStringV2(guardPair.secretKey, ck),
        createdAt: new Date().toISOString(),
        isCodexGuard: true,
      };

      // 9. duoPrime FIRST — its pubkeys feed the CodexPrime guard keyset (F-008).
      let primeCodexSeed: IStoaChainSeed | undefined;
      let duoPurePrime: [IPureKeypair, IPureKeypair] | undefined;
      let duoPaymentPubkey: string;
      let duoGuardPubkey: string;

      if (duoPrime.mode === "kadena-seed") {
        // Derive positions #0 (payment) + #1 (guard) from the mnemonic. The
        // seedType discriminator selects the derivation family inside the
        // stoa-core wallet builder (koala → BIP39/SLIP-10, chainweaver/eckowallet
        // → BIP32-Ed25519). secretKey is encrypted-at-mnemonic by the builder;
        // we don't store it — only the encrypted mnemonic goes on the seed.
        const pos0 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
          duoPrime.mnemonic, duoPrime.mnemonic, 0, duoPrime.seedType
        );
        const pos1 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
          duoPrime.mnemonic, duoPrime.mnemonic, 1, duoPrime.seedType
        );
        duoPaymentPubkey = pos0.publicKey;
        duoGuardPubkey = pos1.publicKey;
        primeCodexSeed = {
          id: newId(),
          seedType: duoPrime.seedType,
          version: "2",
          index: 0,
          secret: await encryptStringV2(duoPrime.mnemonic, ck),
          main: `k:${pos0.publicKey}`,
          // Pre-populate positions #0 + #1 so the Prime Codex Seed's "unremovable
          // first two accounts" invariant is materialised at creation (v0.2 left
          // accounts to be added later; the Prime seed needs them present).
          accounts: [
            { index: 0, publicKey: pos0.publicKey, derivationPath: "m/44'/626'/0'/0/0" },
            { index: 1, publicKey: pos1.publicKey, derivationPath: "m/44'/626'/0'/0/1" },
          ],
          createdAt: new Date().toISOString(),
          isPrime: true,
        };
      } else {
        // auto-pure-keys: two fresh pure ED25519 keypairs, both unremovable.
        const paymentPair = freshStoaChainKeypair();
        const guardPair2 = freshStoaChainKeypair();
        const paymentKey: IPureKeypair = {
          id: newId(),
          label: "DuoPurePrime (payment)",
          publicKey: paymentPair.publicKey,
          encryptedPrivateKey: await encryptStringV2(paymentPair.secretKey, ck),
          createdAt: new Date().toISOString(),
          isDuoPurePrime: true,
          duoPurePrimeRole: "payment",
        };
        const guardKey: IPureKeypair = {
          id: newId(),
          label: "DuoPurePrime (guard)",
          publicKey: guardPair2.publicKey,
          encryptedPrivateKey: await encryptStringV2(guardPair2.secretKey, ck),
          createdAt: new Date().toISOString(),
          isDuoPurePrime: true,
          duoPurePrimeRole: "guard",
        };
        duoPurePrime = [paymentKey, guardKey];
        duoPaymentPubkey = paymentPair.publicKey;
        duoGuardPubkey = guardPair2.publicKey;
      }

      // 10. fresh-dalos backing seed (F-012 — always persisted, non-prime).
      let primeOuroAccountSeed: IStoaChainSeed | undefined;
      if (codexPrimeSeed.source === "fresh-dalos") {
        primeOuroAccountSeed = {
          id: newId(),
          seedType: "koala",
          version: "2",
          index: 0,
          secret: await encryptStringV2(codexPrimeSeed.words, ck),
          main: "",
          accounts: [],
          createdAt: new Date().toISOString(),
          isPrime: false,
        };
      }

      // 8a/8b. CodexPrime payment key + address per codexPrimeSeed.source.
      // F-005: standard/smart RE-DERIVE from the respective half-seed; whole uses
      // the full-seed derivation; fresh-dalos uses DALOS Genesis (Ѻ. prefix).
      let primeKey: FullKey;
      let primeCurve: "apollo" | "dalos" = "apollo";
      if (codexPrimeSeed.source === "reuse-codexid-whole") {
        primeKey =
          codexIdSeed.mode === "words"
            ? Apollo.generateFromSeedWords(words)
            : Apollo.generateFromBitString(derivation.standard.formats.bitstring);
      } else if (codexPrimeSeed.source === "reuse-codexid-standard") {
        primeKey =
          codexIdSeed.mode === "words"
            ? Apollo.generateFromSeedWords(words.slice(0, derivation.splitIndex))
            : Apollo.generateFromBitString(derivation.standard.formats.bitstring);
      } else if (codexPrimeSeed.source === "reuse-codexid-smart") {
        primeKey =
          codexIdSeed.mode === "words"
            ? Apollo.generateFromSeedWords(words.slice(derivation.splitIndex))
            : Apollo.generateFromBitString(derivation.smart.formats.bitstring);
      } else {
        // fresh-dalos → DALOS Genesis default primitive (Ѻ. standard prefix).
        primeKey = DalosGenesis.generateFromSeedWords(
          codexPrimeSeed.words.trim().split(/\s+/).filter(Boolean)
        );
        primeCurve = "dalos";
      }

      // 8c. Guard keyset is ALWAYS the duo pubkeys (F-008) — never the codex
      // identity Apollo keys and never the CodexGuard. This makes CodexPrime
      // spendable via the Duo pair regardless of the chosen primeSeed source.
      const primeGuard: IKeyset = {
        pred: "keys-all",
        keys: [duoPaymentPubkey, duoGuardPubkey],
      };

      // 8d. Build the CodexPrime Standard Ouronet account.
      //
      // `docs/work/codex-backup-bitstring-reveal-bug/`: `IOuroAccount.secret`
      // holds the representation the account's OWN `originMode` names (see
      // `OuroOriginMode`'s doc: "Determines how the reveal modal re-derives
      // the account", and `SpawnAccountModal.tsx`'s canonical
      // `secret = the original input` / `backup = keyPair.priv` split) —
      // every consumer re-derives through it (`bitStringOf`/`rebuildFullKey`,
      // `signApolloOwnership`, `ArweaveSeedsArea`'s Option 2, `LibraryArea`,
      // `CreateStoaChainSeedModal`). For `fresh-dalos` this records
      // `originMode: "seedWords"` just below, so `secret` must be the WORDS —
      // writing `keyPair.priv` there instead (a base-49 scalar) made every one
      // of those consumers silently re-derive a DIFFERENT key, and crashed the
      // codex-backup eligibility check outright ("seed bitstring must be
      // exactly 1024 (APOLLO) or 1600 (DALOS Genesis) characters"). Nothing is
      // lost: `keyPair.priv` is fully re-derivable from the words through the
      // same `rebuildFullKey` path, and the account's spending material is the
      // Duo pure keypairs (F-008), never this field.
      //
      // The other three sources keep their existing plaintext — none of them
      // can reach the Arweave-seed path at all (an Arweave seed is always a
      // 1600-bit DALOS bitstring, so `kickstartAndInstallPrimeArweaveSeed`
      // refuses every source but `fresh-dalos`), and their own
      // `secret`/`originMode` relationship is a separate, untouched question.
      const primeSecretPlaintext =
        codexPrimeSeed.source === "fresh-dalos"
          ? codexPrimeSeed.words
          : primeKey.keyPair.priv;
      const codexPrime: IOuroAccount = {
        id: newId(),
        version: "2",
        name: "CodexPrime",
        isSmart: false,
        address: primeKey.standardAddress,
        publicKey: primeKey.keyPair.publ,
        secret: await encryptStringV2(primeSecretPlaintext, ck),
        guard: primeGuard,
        stoaChainLedger: null,
        originMode:
          codexPrimeSeed.source === "fresh-dalos" ? "seedWords" : "bitString",
        originCurve: primeCurve,
        backup: "",
        isPrime: true,
        parentSeedId:
          duoPrime.mode === "kadena-seed" ? primeCodexSeed!.id : undefined,
      };

      // 10b. "Restore Legacy" (owner request, 2026-12-06) — optionally install
      // the LEGACY koala seed derived from the very words this codex was
      // seeded with.
      //
      // Who needs it: a user whose ORIGINAL codex was created with koala
      // words has an on-chain Ouronet account keyed from that OLD derivation.
      // This new codex derives its chainweb keys the CURRENT way, so it does
      // not hold the keys that account actually uses — without this they must
      // add the koala seed by hand afterwards.
      //
      // Deliberate properties:
      //   - NOT prime. The new codex's own prime comes from the current
      //     derivation; this is an inheritance from a DIFFERENT codex, not a
      //     displacement inside this one.
      //   - NO locks written. The existing rule governs undeletability — "a
      //     SEED is undeletable iff it holds at least one MasterKeyLock
      //     entry" (`masterKeyLocks.ts`) — and the layer that knows which
      //     keys the Ouronet master actually uses is the consumer, not this
      //     action. Special-casing it here would lock a seed on a premise
      //     this action cannot verify.
      //   - Silently skipped when the words are not koala: the consumer
      //     decides whether to OFFER the option, so a flag arriving for
      //     non-koala words means the user never saw a meaningful choice.
      //     Fabricating a seed from non-koala words would put keys in the
      //     codex corresponding to nothing the user owns.
      let legacyKoalaSeed: IStoaChainSeed | undefined;
      if (args.restoreLegacyKoalaSeed === true && codexIdSeed.mode === "words") {
        const words = normaliseKoalaMnemonic(codexIdSeed.value);
        if (await isKoalaMnemonic(words)) {
          // The SAME derivation the prime kadena-seed path uses above — one
          // code path, not a second one that could drift from it.
          const legacy0 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
            words, words, 0, "koala"
          );
          const legacy1 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
            words, words, 1, "koala"
          );
          legacyKoalaSeed = {
            id: newId(),
            name: FORMER_CODEX_PRIME_SEED,
            seedType: "koala",
            version: "2",
            index: 0,
            // Sealed from the NORMALISED string — the exact value detection
            // approved. A mnemonic stored with stray whitespace would derive
            // different keys than the one validated, a mismatch that only
            // surfaces when someone tries to sign with it.
            secret: await encryptStringV2(words, ck),
            main: `k:${legacy0.publicKey}`,
            accounts: [
              { index: 0, publicKey: legacy0.publicKey, name: `${FORMER_CODEX_PRIME_SEED} #0` },
              { index: 1, publicKey: legacy1.publicKey, name: `${FORMER_CODEX_PRIME_SEED} #1` },
            ],
          } as unknown as IStoaChainSeed;
        }
      }

      // 11. Assemble the next slices and commit atomically in one set().
      const nextStoaChainSeeds: IStoaChainSeed[] = [];
      if (primeCodexSeed) nextStoaChainSeeds.push(primeCodexSeed);
      if (primeOuroAccountSeed) nextStoaChainSeeds.push(primeOuroAccountSeed);
      // Appended LAST so it never precedes this codex's own seeds.
      if (legacyKoalaSeed) nextStoaChainSeeds.push(legacyKoalaSeed);

      // The active wallet is chosen from THIS codex's own seeds, explicitly
      // excluding the legacy one.
      //
      // Appending last is not sufficient on its own: with
      // `duoPrime: auto-pure-keys` + `codexPrimeSeed: reuse-codexid-*`,
      // NEITHER prime seed exists, so the legacy seed would be
      // `nextStoaChainSeeds[0]` and a brand-new codex would open on the
      // user's OLD seed. A legacy inheritance must never become the active
      // wallet of the codex that inherited it; with no other seed the codex
      // simply has no active wallet until the user picks one, which is the
      // honest state. (Caught by this feature's own
      // "does NOT displace the codex's own prime seed or account" case.)
      const ownSeeds = nextStoaChainSeeds.filter((seed) => seed.id !== legacyKoalaSeed?.id);
      const nextPureKeypairs: IPureKeypair[] = [codexGuard];
      if (duoPurePrime) nextPureKeypairs.push(duoPurePrime[0], duoPurePrime[1]);
      const nextOuroAccounts: IOuroAccount[] = [codexPrime];

      set({
        // EVERY codex-content slice to its empty/default value FIRST, with the
        // new codex's own entities overriding below. Without this the twelve
        // slices kickstart does not itself write stayed at whatever the
        // PREVIOUS codex on this device had put there, and `init()` reloaded
        // them verbatim — see `CODEX_CONTENT_SLICE_KEYS` for the incident. The
        // spread is INSIDE the single atomic `set` (F-001): the reset and the
        // install are one commit, never two observable states.
        ...freshCodexSlices(),
        codexIdentity,
        pureKeypairs: nextPureKeypairs,
        kadenaSeeds: nextStoaChainSeeds,
        ouroAccounts: nextOuroAccounts,
        activeStoaChainWalletId: ownSeeds[0]?.id ?? null,
        activeOuroAccountId: codexPrime.id,
        // 2026-09-27: a freshly-kickstarted codex's data shape already matches
        // CURRENT_SCHEMA_VERSION today -- there is no 0->1 migration to run --
        // but nothing previously stamped the counter to say so. The migration
        // runner's cursor advance is strict `fromVersion === current` (see
        // state-migrations.test.ts's own lock-in test), and there is no 0->1
        // step, so a fresh codex sat at the pre-versioning sentinel 0 forever
        // (the "Schema Version: 0" the Codex Info card showed for every wallet
        // ever created on current code). Stamping it here, at creation, is the
        // safe fix: CURRENT_SCHEMA_VERSION is exactly the terminal state every
        // migrated legacy codex already converges to, so this introduces no
        // state that init()'s own gating (`canConsumerWrite`) doesn't already
        // accept.
        schemaVersion: CURRENT_SCHEMA_VERSION,
        // docs/work/codex-shape-version-stamp/design.md: a freshly-kickstarted
        // codex IS already in the current data shape -- stamp it immediately,
        // not deferred to any future migration step. Unlike schemaVersion
        // above, this is a hardcoded literal (not CURRENT_SCHEMA_VERSION):
        // Codex_Shape_Version tracks the migration engine's own shape
        // counter (Topic 2, out of this task's scope), which happens to
        // start at "1.0.0" too but is a DISTINCT counter.
        Codex_Shape_Version: "1.0.0",
      });

      // 12. Best-effort persistence — saveCodexIdentity LAST (F-001 ordering).
      await persistAndTouch(async (a) => {
        // (a) WIPE FIRST. `clearAll()` is the only thing that can remove the
        //     two persisted keys with no state slice and no per-slice writer:
        //     the `uiSettings_enc` sidecar (which, left behind, hands the new
        //     codex the previous one's settings the moment the consumer loads
        //     it under the same password — the observationalCodexId symptom)
        //     and `codex_last_downloaded`. It also clears `codexMasterSeed`,
        //     which `saveAll` CANNOT: that shard is written only when the
        //     field is present, by design, so a snapshot carrying
        //     `undefined` leaves the previous codex's row on disk.
        //     Safe to wipe unconditionally: the pre-flight above has already
        //     established there is no codex here (see its own comment).
        await a.clearAll();
        // (b) The complete fresh snapshot — every slice either this codex's
        //     own data or its reset default, so nothing survives by having
        //     been merely absent from the write. `codexIdentity` is held back
        //     to `undefined` deliberately: F-001's fail-recoverable ordering
        //     requires that a mid-flight write failure leave disk WITHOUT an
        //     identity, so the user can retry kickstart cleanly. Step (d)
        //     installs it last.
        await a.saveAll({ ...buildFullSnapshot(get()), codexIdentity: undefined });
        // (c) The entity slices again, through their per-slice writers, in
        //     the documented fail-recoverable order (F-001/F-009).
        await a.saveStoaChainSeeds(nextStoaChainSeeds);
        await a.savePureKeypairs(nextPureKeypairs);
        await a.saveOuroAccounts(nextOuroAccounts);
        // (d) LAST — see (b).
        await a.saveCodexIdentity(codexIdentity);
        // Persist the schemaVersion stamp too -- see the `set({...})` comment
        // above. Without this, a reload would re-load the adapter's own
        // still-0 on-disk value and silently regress the in-memory fix.
        // (`Codex_Shape_Version` had the identical bug and rode the same
        // in-memory-only path until 2026-12-13; it persists via the
        // whole-snapshot write in (b), which carries it off live state.)
        await a.setSchemaVersion(CURRENT_SCHEMA_VERSION);
      });

      // 13. Return the full v0.3 result.
      return {
        codexIdentity,
        codexGuard,
        codexPrime,
        primeCodexSeed,
        duoPurePrime,
        primeOuroAccountSeed,
      };
    };

    /**
     * v0.2 legacy kickstart — PURE-PASSTHROUGH (F-004 LOCKED). Installs ONLY the
     * pre-formed seed + Standard ouro account; `codexIdentity` stays undefined and
     * NO CodexGuard is auto-created. v0.3 features reach a legacy codex later via
     * Phase 8's interactive `generateCodexGuardForLegacy`.
     *
     * PAT-003: a genuine v0.2 caller CANNOT have produced a v0.3 codexIdentity or
     * CodexGuard (the v0.3 path is the only writer). Encountering one here means
     * tampered/imported/partial state, so the legacy path refuses to install v0.2
     * entities on top — that would yield a hybrid codex downstream consumers can't
     * reason about. These checks fire BEFORE any state mutation.
     */
    const _kickstartV2Legacy = async (
      args: KickstartArgs
    ): Promise<KickstartResult> => {
      if (get().kadenaSeeds.length > 0) {
        throw new CodexKickstartError("already-kickstarted");
      }
      if (get().codexIdentity !== undefined) {
        throw new CodexIdentityError(
          "already-exists",
          "v0.2 legacy kickstart called on a codex that already has a v0.3 " +
            "codexIdentity; this is tampered/imported state — manual review required."
        );
      }
      if (get().pureKeypairs.some((k) => k.isCodexGuard === true)) {
        throw new CodexGuardError("already-exists");
      }
      if (args.primeOuroAccount.isSmart === true) {
        throw new CodexKickstartError("smart-account-not-allowed");
      }

      const seed: IStoaChainSeed = { ...args.seed, isPrime: true };
      const primeOuro: IOuroAccount = {
        ...args.primeOuroAccount,
        isPrime: true,
        parentSeedId: seed.id,
      };

      const nextSeeds = [seed];
      const nextOuros = [primeOuro];
      set({
        // Same complete-reset rule as the v0.3 path — and this path needed it
        // MORE: its `set` wrote only two slices and never touched
        // `pureKeypairs` at all, so a legacy kickstart left the previous
        // codex's pure keypairs live in memory AND on disk. `pureKeypairs: []`
        // is the correct reset here rather than an omission: a v0.2 codex has
        // no pure keypairs by construction (F-004 pure-passthrough installs
        // the seed and the ouro account, nothing else).
        //
        // `Codex_Shape_Version` resets to `undefined` — "unstamped" — which is
        // the only truthful value for a deliberately LEGACY-shaped codex: the
        // structural migration genuinely still has work to do here. Inheriting
        // the previous codex's stamp would mark this codex's unmigrated data
        // as migrated and make the structural upgrade skip exactly the codex
        // that needs it (the same reasoning the LocalStorage adapter's
        // `codex_shape_version` shard already documents).
        ...freshCodexSlices(),
        kadenaSeeds: nextSeeds,
        ouroAccounts: nextOuros,
        activeStoaChainWalletId: seed.id,
        activeOuroAccountId: primeOuro.id,
      });
      await persistAndTouch(async (a) => {
        // Wipe-then-write, for the reasons spelled out in `_kickstartV3`'s
        // persist block: `clearAll()` is the only reach the store has on the
        // `uiSettings_enc` sidecar, `codex_last_downloaded`, and the
        // `codexMasterSeed` shard (which `saveAll` leaves alone when the
        // field is absent). No `codexIdentity` hold-back here — this path
        // never writes one (F-004), so there is nothing to order around.
        await a.clearAll();
        await a.saveAll(buildFullSnapshot(get()));
        await a.saveStoaChainSeeds(nextSeeds);
        await a.saveOuroAccounts(nextOuros);
      });

      return { seed, primeOuro };
    };

    const actions: CodexStoreActions = {
      // ----- lifecycle -----

      async init(adapter: CodexAdapter, deviceVariant: DeviceVariant = "dev") {
        set({ adapter, deviceVariant, initError: null });
        try {
          const snap = await adapter.loadAll();

          // v0.3.0 boundary check (runs FIRST, before any adapter mutation):
          // if the loaded codex is at a NEWER schema than this package writes,
          // we cannot safely read/write it. Throw before the legacy migration
          // so it never mutates a future-version codex.
          if (!canConsumerWrite(snap.schemaVersion)) {
            throw new CodexMigrationError(
              "unknown-schema-version",
              `loaded=${snap.schemaVersion}, max=${CURRENT_SCHEMA_VERSION}`
            );
          }

          // v0.2.0 legacy migration (eager half): if the loaded codex has
          // at least one kadena seed but NO seed is flagged isPrime, this
          // is a pre-v0.2.0 codex. Flag seeds[0] as the Prime Codex Seed.
          // The ouro half of the migration is deferred to authenticate()
          // because matching an ouro to a seed requires decrypting the
          // ouro's secret with the codex password (not known at init).
          // See docs/v0.2.0-design.md §8.
          let migratedStoaChainSeeds = snap.kadenaSeeds;
          const needsSeedMigration =
            snap.kadenaSeeds.length > 0 &&
            !snap.kadenaSeeds.some((s) => s.isPrime);
          if (needsSeedMigration) {
            migratedStoaChainSeeds = snap.kadenaSeeds.map((s, idx) =>
              idx === 0 ? { ...s, isPrime: true } : s
            );
            // Persist the flag eagerly so the protection takes effect
            // immediately (without waiting for any next mutation).
            try {
              await adapter.saveStoaChainSeeds(migratedStoaChainSeeds);
            } catch {
              // Best-effort: if persistence fails (e.g. quota), the flag
              // still applies in-memory for this session. Next successful
              // save will pick it up.
            }
          }

          // v0.3.0 schema migration: build a snapshot from the post-legacy
          // values and run the migration chain to CURRENT_SCHEMA_VERSION. Every
          // field on CodexSnapshot MUST be included here; future phases adding
          // a snapshot field must extend this builder (see migrateToCurrent).
          const preMigration: CodexSnapshotWithPrimeAlignment = {
            kadenaSeeds: migratedStoaChainSeeds,
            ouroAccounts: snap.ouroAccounts,
            pureKeypairs: snap.pureKeypairs,
            addressBook: snap.addressBook,
            watchList: snap.watchList,
            uiSettings: snap.uiSettings,
            // v0.2 codices have no consumerSettings; Phase 10's migration
            // initializes it. Coalesce to {} either way.
            consumerSettings: snap.consumerSettings ?? {},
            // v0.2 codices have no codexIdentity field; the v0.2->v0.3 migration
            // leaves it undefined (Phase 8's interactive flow populates it
            // later). No `?? {}` — this is a value-type slot, undefined is valid.
            codexIdentity: snap.codexIdentity,
            // Seedless foreign-key keyring (Arweave et al.). Absent on codices
            // written before the keyring shipped; coalesce to []. Threading it
            // through the migration builder keeps a foreign-key mutation/restore
            // from silently dropping the key on the next load (funds-critical).
            foreignKeys: snap.foreignKeys ?? [],
            // Arweave seeds. Absent on codices written before the slice existed;
            // coalesce to []. Threading it through the migration builder is what
            // keeps a migrating load from persisting a snapshot with no seeds.
            arweaveSeeds: snap.arweaveSeeds ?? [],
            schemaVersion: snap.schemaVersion,
            // Per-codex-instance shape stamp (docs/work/codex-shape-version-stamp/
            // design.md). A REAL declared field on CodexSnapshot (unlike
            // primeAlignment below), so this reads directly off the raw
            // loaded snapshot -- same value-type-slot discipline as
            // codexIdentity above: absent on every codex that predates it,
            // and `undefined` is a valid (not coalesced-away) resting state.
            Codex_Shape_Version: snap.Codex_Shape_Version,
            // Coalesced to [] for a codex that predates locks — absent means
            // "no locks recorded", which is the correct resting state here
            // (unlike the shape stamp, where absence is itself the datum).
            masterKeyLocks: snap.masterKeyLocks ?? [],
            // Value slot: `undefined` is a valid resting state (a codex that
            // has never been migrated), so it is NOT coalesced away.
            codexMasterSeed: snap.codexMasterSeed,
            // `null` on the wire means REMOVED (the sharding adapter's marker,
            // which a whole-snapshot adapter stores verbatim). Live state is
            // declared `| undefined`, so normalize rather than leak a null.
            migrationProgress: snap.migrationProgress ?? undefined,
            // Per-codex eligibility-shape marker. Not yet a declared field on
            // CodexSnapshot (see CodexSnapshotWithPrimeAlignment); coalesced
            // from the raw loaded snapshot the same way foreignKeys/
            // arweaveSeeds are above — absent on every codex that predates it.
            primeAlignment: readPrimeAlignment(snap),
            lastUpdatedAt: snap.lastUpdatedAt,
            lastUpdatedDevice: snap.lastUpdatedDevice,
          };
          const migrated = applyMigrations(
            preMigration,
            SCHEMA_MIGRATIONS,
            CURRENT_SCHEMA_VERSION
          );
          if (migrated.schemaVersion !== preMigration.schemaVersion) {
            // Persist eagerly so the upgrade sticks. Best-effort per design:
            // if persistence fails the migration still applies in-memory.
            try {
              await adapter.saveAll(migrated);
            } catch {
              // swallow — next successful save picks up the migrated shape.
            }
          }

          set({
            // Use the MIGRATED values for all entity slices + schemaVersion so a
            // migration that synthesizes/transforms a field is reflected in
            // state (reading raw `snap.X` would silently discard it).
            kadenaSeeds: migrated.kadenaSeeds,
            pureKeypairs: migrated.pureKeypairs,
            ouroAccounts: migrated.ouroAccounts,
            addressBook: migrated.addressBook,
            watchList: migrated.watchList,
            uiSettings: migrated.uiSettings,
            // Read from the post-migration snapshot, NOT raw loaded: a Phase 10
            // migration that synthesizes consumerSettings would otherwise be
            // silently discarded. v0.2 codices coalesce to {}.
            consumerSettings: migrated.consumerSettings ?? {},
            // Read from migrated (not loaded); future migrations (Phase 8's
            // interactive flow) may synthesize this field — reading loaded would
            // silently discard the migration's output. No `?? null` here: the
            // state slot stays undefined-typed; the getter does the null
            // coalesce at the public boundary.
            codexIdentity: migrated.codexIdentity,
            // Hydrate the master-key locks into live state. Without this the
            // locks ride the adapter correctly but live state stays at its
            // initial [], so the very next `exportForCloud` emits an empty
            // registry and the guarantee is lost on the next round trip —
            // the same class of silent drop this builder's own header warns
            // about ("Every field on CodexSnapshot MUST be included here").
            masterKeyLocks: migrated.masterKeyLocks ?? [],
            codexMasterSeed: migrated.codexMasterSeed,
            migrationProgress: migrated.migrationProgress ?? undefined,
            // Hydrate the foreign-key keyring into live state so a restored (or
            // adapter-persisted) Arweave key is in memory after init — without
            // this the key rides the backup and the adapter but never reappears
            // in the store, silently lost on the next export (funds-critical).
            foreignKeys: migrated.foreignKeys ?? [],
            // Hydrate the Arweave seeds so a seed defined in an earlier session
            // is present after init — this is what makes a seed survive the
            // chain-rail switch that unmounts the Arweave panel.
            arweaveSeeds: migrated.arweaveSeeds ?? [],
            schemaVersion: migrated.schemaVersion,
            // Read from migrated (not loaded), same reason as codexIdentity
            // above: a future Topic 2 migration may synthesize/transform this
            // field, and reading `snap` here would silently discard that
            // output. No current migration touches it, so this is a no-op
            // pass-through today.
            Codex_Shape_Version: migrated.Codex_Shape_Version,
            // Read from the ORIGINALLY loaded `snap`, not `migrated`: no
            // registered schema migration transforms primeAlignment (it's
            // independent of the schemaVersion chain), and `applyMigrations`'
            // declared return type doesn't know about this field at all —
            // sourcing it from the raw load is what's actually correct here,
            // not merely convenient.
            primeAlignment: readPrimeAlignment(snap),
            lastUpdatedAt: migrated.lastUpdatedAt,
            lastUpdatedDevice: migrated.lastUpdatedDevice,
            ready: true,
            dirty: false,
            // The codex opens on its SETTLED MASTER IDENTITY, with array
            // position only as the last-resort fallback. Reading
            // `ouroAccounts[0]`/`kadenaSeeds[0]` opened a settled (migrated,
            // permaweb-eligible) codex on the DISPLACED legacy prime —
            // "Initial Seed" — instead of the Codex Ouronet Master, on every
            // single load; and because this is the STORE rather than a view,
            // it mis-selected for every surface that reads the active ids at
            // once, not one tab.
            //
            // Both ids resolve against `migrated.codexMasterSeed` — the same
            // post-migration snapshot the two lists themselves come from
            // (above), so the identity and the list it indexes can never be
            // read from different loads. Note this differs from
            // `primeAlignment`, which is sourced from the raw `snap` because
            // no migration transforms it and `applyMigrations`' declared
            // return type does not know the field; `codexMasterSeed` IS a
            // declared field and is already hydrated from `migrated` above.
            //
            // Deliberately NOT seal-gated: see both resolvers' headers —
            // "which account/seed is the master" must answer on an unsealed
            // codex too, and a gate here would pin both ids right back to
            // position 0 for every codex that has not sealed. Consumers can
            // still override via setActiveOuroAccount() after init.
            activeOuroAccountId:
              resolveMasterOuronetAccount(
                migrated.ouroAccounts,
                migrated.codexMasterSeed?.ouroAccountId
              )?.id ?? null,
            activeStoaChainWalletId:
              resolveMasterChainwebSeed(
                migrated.kadenaSeeds,
                migrated.codexMasterSeed?.chainwebSeedId
              )?.id ?? null,
          });

          // Seed the rollback anchor from what was just LOADED — this is a
          // committed state by definition. Without it the very first write
          // of a session has nothing to roll back to, so a refused write
          // would leave its rejected value live in memory.
          // Grandfather every ciphertext that was already on disk. A codex
          // that ALREADY contains a divergent secret must stay writable —
          // otherwise the repair could never persist.
          for (const ref of iterateCodexSecretRefs(
            get() as unknown as CodexSnapshot,
          )) {
            const blob = ref.read();
            if (typeof blob === "string" && blob.length > 0) acceptedSecrets.add(blob);
          }

          lastCommitted = {
            kadenaSeeds: get().kadenaSeeds,
            ouroAccounts: get().ouroAccounts,
            pureKeypairs: get().pureKeypairs,
            arweaveSeeds: get().arweaveSeeds,
            foreignKeys: get().foreignKeys,
            codexIdentity: get().codexIdentity,
          };
        } catch (e) {
          set({
            ready: false,
            initError: e instanceof Error ? e : new Error(String(e)),
          });
          throw e;
        }
      },

      reset() {
        set({ ...initialState });
      },

      async resetCodex() {
        const adapter = get().adapter;
        // Storage FIRST, memory second. The reverse order would, on a
        // `clearAll` failure, leave an empty UI over a full disk — and the
        // very next whole-snapshot write (`buildForeignKeySnapshot` ->
        // `saveAll`) would then persist the emptiness as fact. This way a
        // failed clear throws with state and disk still agreeing.
        if (adapter) await adapter.clearAll();
        set({ ...freshCodexSlices() });
        // The write guard's grandfather list described the codex that just
        // ceased to exist; keeping it would let a secret sealed under the OLD
        // password be written into the NEXT codex unverified.
        acceptedSecrets = new Set<string>();
        // Nothing has committed for the new (empty) codex yet, so there is no
        // state to roll a refused write back to — same resting value as a
        // store that has never persisted.
        lastCommitted = null;
      },

      // ----- auth -----

      authenticate(password: string, ttlMinutes?: number) {
        const ttl = ttlMinutes ?? get().uiSettings.passwordCacheMinutes;
        const expiresAt = Date.now() + ttl * 60_000;
        set({
          passwordCache: { value: password, expiresAt },
          locked: false,
        });
      },

      lock() {
        set({ passwordCache: null, locked: true });
      },

      async changeCodexPassword(
        oldPassword: string,
        newPassword: string,
        onProgress?: (done: number, total: number, stage: string) => void,
      ) {
        // Assemble the COMPLETE current snapshot (all slices) from live state,
        // then re-key it purely. rekeyCodex verifies oldPassword pre-flight and
        // throws WrongPasswordError BEFORE we touch the adapter, so a wrong
        // password never persists a partial state.
        const current = buildForeignKeySnapshot(get(), get().foreignKeys);
        const { snapshot: rekeyed, skipped, repaired } = await rekeyCodex(
          current,
          oldPassword,
          newPassword,
          onProgress,
        );
        // Persist the fully re-keyed snapshot (adapter-guarded + touch), then
        // mirror the re-keyed secret slices into state and re-cache the session
        // under the new password so signing / seed-reveal keep working.
        await persistAndTouch((a) => a.saveAll(rekeyed), { sealedUnder: newPassword });
        set({
          kadenaSeeds: rekeyed.kadenaSeeds,
          ouroAccounts: rekeyed.ouroAccounts,
          pureKeypairs: rekeyed.pureKeypairs,
          foreignKeys: rekeyed.foreignKeys ?? [],
          // `arweaveSeeds` was MISSING here (found 2026-12-06): rekey
          // re-encrypts them and `saveAll` persists them, but in-memory state
          // kept the OLD ciphertext, so every Arweave-seed read for the rest
          // of the session decrypted under a password that no longer matched
          // — until a reload silently "fixed" it.
          arweaveSeeds: rekeyed.arweaveSeeds ?? [],
          codexIdentity: rekeyed.codexIdentity,
        });
        get().actions.authenticate(newPassword);
        // `repaired` is additive — fields that did not open under the old
        // password but DID open under the new one, and are now sealed under
        // it with everything else (see `rekeyCodex`'s own note on the
        // 2026-12-14 report). Callers reading only `skipped` are unaffected.
        return { skipped, repaired };
      },

      async scanStaleCodexSecrets(
        onProgress?: (done: number, total: number, stage: string) => void,
      ) {
        // Read-only by construction — `findStaleSecrets` never writes, and
        // this action deliberately performs no persist and no `set`, so a
        // scan can never mutate or dirty the codex.
        return findStaleSecrets(
          buildForeignKeySnapshot(get(), get().foreignKeys),
          get().actions.getPassword(),
          onProgress,
        );
      },

      async resealStaleCodexSecrets(
        candidatePassword: string,
        onProgress?: (done: number, total: number, stage: string) => void,
      ) {
        // Repairs secrets sealed under a DIFFERENT password than this
        // codex's current one — the 2026-12-06 incident, where an
        // unvalidated unlock let a one-character typo be cached and the
        // structural migration then CREATED `arweaveSeeds[].wordsSecret`
        // under it. Exactly one field of 105 ended up on the wrong key, and
        // nothing surfaced it until a backup touched that field.
        //
        // The current password comes from the live cache, never from the
        // caller: this is a repair, not a rotation, and the destination key
        // must be the one the codex is actually using.
        const currentPassword = get().actions.getPassword();
        const current = buildForeignKeySnapshot(get(), get().foreignKeys);
        const { snapshot: repaired, report } = await resealStaleSecrets(
          current,
          currentPassword,
          candidatePassword,
          onProgress,
        );

        // Nothing changed ⇒ touch nothing. A no-op repair must not rewrite
        // the codex or bump its `lastUpdatedAt`.
        if (report.repaired.length === 0) return report;

        await persistAndTouch((a) => a.saveAll(repaired));
        set({
          kadenaSeeds: repaired.kadenaSeeds,
          ouroAccounts: repaired.ouroAccounts,
          pureKeypairs: repaired.pureKeypairs,
          foreignKeys: repaired.foreignKeys ?? [],
          arweaveSeeds: repaired.arweaveSeeds ?? [],
          codexIdentity: repaired.codexIdentity,
        });
        return report;
      },

      async repairSkippedSecretsWithPassword(
        candidatePassword: string,
        onProgress?: (done: number, total: number, stage: string) => void,
      ) {
        // Deliberately a one-line delegate: `resealStaleCodexSecrets` (and
        // the pure `resealStaleSecrets` beneath it) IS this repair, including
        // its direction guard and its byte-identical treatment of healthy
        // fields. What was missing was never the repair — it was a way to
        // reach it from the password-change aftermath, which instead told the
        // owner to contact support. See this action's declaration for why a
        // parallel implementation would be a hazard rather than a
        // convenience.
        return get().actions.resealStaleCodexSecrets(candidatePassword, onProgress);
      },

      async dropSkippedSecretField(where: SecretLocation) {
        const label = describeSecretLocation(where);
        const current = buildForeignKeySnapshot(get(), get().foreignKeys);

        // GUARD 1 (free): materiality. `dropOptionalSecretField` refuses key
        // material and anything whose consumers are unestablished, with the
        // per-field consequence in the message — that classifier is the one
        // source of truth for "what does losing this cost", so the refusal is
        // not restated here.
        const { snapshot: next, dropped } = dropOptionalSecretField(current, where);
        // Nothing to clear (wrong id, or the field is already absent). Not an
        // error, and emphatically not a write.
        if (!dropped) return;

        // GUARD 2 (one derivation): a field that OPENS under the current
        // password is a working words record, not damage — whatever a skip
        // report from an earlier run still says about it. One
        // PBKDF2-SHA512/600k derivation is the difference between clearing
        // damage and destroying data.
        const password = get().actions.getPassword();
        let blob: string | undefined;
        for (const ref of iterateCodexSecretRefs(current)) {
          if (ref.slice === where.slice && ref.id === where.id && ref.field === where.field) {
            blob = ref.read();
            break;
          }
        }
        let opensUnderCurrent = false;
        if (typeof blob === "string" && blob.length > 0) {
          try {
            await smartDecrypt(blob, password);
            opensUnderCurrent = true;
          } catch {
            // Unreadable under the codex's own password — the state this
            // action exists for.
          }
        }
        if (opensUnderCurrent) {
          throw new Error(
            `dropSkippedSecretField: refusing to clear ${label} — it opens ` +
              `under this codex's current password, so it is a working record, ` +
              `not damage. Nothing was changed.`,
          );
        }

        await persistAndTouch((a) => a.saveAll(next));
        set({
          kadenaSeeds: next.kadenaSeeds,
          ouroAccounts: next.ouroAccounts,
          pureKeypairs: next.pureKeypairs,
          foreignKeys: next.foreignKeys ?? [],
          arweaveSeeds: next.arweaveSeeds ?? [],
          codexIdentity: next.codexIdentity,
        });
      },

      async importRestoredCodex(
        plaintextExportJson: string,
        newPassword: string,
        onProgress?: (done: number, total: number, stage: string) => void,
      ) {
        // Restore is a from-nothing recovery path, never a merge — refuse
        // BEFORE any parse/decrypt/persist work, mirroring
        // recoverCodexFromMnemonic's own refuse-on-conflict directness
        // (just stricter: ANY existing entity refuses, not only a
        // conflicting id). Checked against EVERY field the overwrite below
        // actually clobbers, not just kadenaSeeds/ouroAccounts — a codex
        // holding only, say, Arweave seeds and pure keypairs (reachable:
        // addArweaveSeed/addPureKeypair/addAddressBookEntry/addWatchListEntry
        // have no precondition on kadenaSeeds/ouroAccounts being non-empty)
        // previously passed this guard and had that data silently destroyed
        // (review finding, permaweb-restore-unlock-and-inject — CRITICAL).
        // Also closes the TOCTOU race a bare state check leaves open: the
        // mutation that would make a second call see "not empty" only lands
        // after two awaited async steps below, so a concurrency guard is
        // checked-and-set in the SAME synchronous tick as the emptiness
        // check, before any await.
        if (restoreInFlight) {
          throw new CodexImportError(
            "shape",
            "a restore is already in progress in this browser — wait for it to finish before starting another"
          );
        }
        const hasExistingData =
          get().kadenaSeeds.length > 0 ||
          get().ouroAccounts.length > 0 ||
          get().pureKeypairs.length > 0 ||
          get().addressBook.length > 0 ||
          get().watchList.length > 0 ||
          get().foreignKeys.length > 0 ||
          get().arweaveSeeds.length > 0 ||
          get().masterKeyLocks.length > 0 ||
          get().codexIdentity !== undefined ||
          get().codexMasterSeed !== undefined ||
          get().migrationProgress !== undefined;
        if (hasExistingData) {
          throw new CodexImportError(
            "shape",
            "a codex is already loaded in this browser — restore only works into an empty codex"
          );
        }
        restoreInFlight = true;

        try {
          // Parse — shape-gates the plaintext export before anything else
          // touches it, and CAPTURES the original plaintext secret values
          // so the round-trip check below has something real to compare
          // against (review finding — the only prior check was shape-only,
          // never content-correctness).
          let originalParsed: ReturnType<
            typeof deserializeCodex<IStoaChainSeed, IOuroAccount, AddressBookEntry, UiSettings>
          >;
          try {
            originalParsed = deserializeCodex<IStoaChainSeed, IOuroAccount, AddressBookEntry, UiSettings>(
              plaintextExportJson
            );
          } catch (cause) {
            throw new CodexImportError("parse", messageOf(cause), cause);
          }

          // Re-encrypt the three secret-ciphertext field paths from
          // plaintext to the new password — the one remaining way
          // reencryptBackupSecretFields is designed for: plaintext in,
          // password-ciphertext out.
          let reencryptedJson: string;
          try {
            reencryptedJson = await reencryptBackupSecretFields(plaintextExportJson, {
              decryptField: async (p) => p,
              // LEGACY-ENVELOPE GUARD (2026-12-06). This action's contract is
              // "plaintext in", and for envelopes built after the
              // full-coverage fix that holds for every secret path. Envelopes
              // built BEFORE it only decrypted three paths, so a legacy
              // envelope still carries V2 CIPHERTEXT in
              // `kadenaWallets`/`ouronetWallets` — which this (now wider)
              // walk would otherwise encrypt a SECOND time, leaving a
              // ciphertext-of-ciphertext that no single password can open.
              // Passing an already-sealed envelope through unchanged
              // preserves exactly the pre-fix behaviour for those backups
              // (they still need their original codex password) instead of
              // corrupting them further. A real plaintext secret — a
              // mnemonic, a JWK, a hex key — is never a valid V2 envelope,
              // so this cannot mis-fire on the intended input.
              encryptField: async (p) =>
                isEncryptedV2(p) ? p : encryptStringV2(p, newPassword),
              onProgress: (done, total, field) =>
                onProgress?.(done, total, `Re-sealing ${field}`),
            });
          } catch (cause) {
            throw new CodexImportError("decrypt", messageOf(cause), cause);
          }

          // Re-parse the re-encrypted JSON and transform it into a live
          // snapshot's fields.
          let fields: RestoredCodexSnapshotFields<IStoaChainSeed, IOuroAccount, AddressBookEntry, UiSettings>;
          try {
            const reparsed = deserializeCodex<IStoaChainSeed, IOuroAccount, AddressBookEntry, UiSettings>(
              reencryptedJson
            );
            fields = buildSnapshotFromRestoredExport(reparsed, {
              lastUpdatedDevice: get().deviceVariant,
            });
          } catch (cause) {
            throw new CodexImportError("shape", messageOf(cause), cause);
          }

          // Content round-trip check — the self-check inside
          // reencryptBackupSecretFields only proves the output is still
          // SHAPE-valid, never that each field actually decrypts back to
          // its own original plaintext under newPassword. Decrypt every
          // re-encrypted secret back out and compare before persisting
          // ANYTHING, so a corrupted re-encryption fails loudly at import
          // time, never silently at first-use time (review finding).
          try {
            // `originalParsed` is the deserializeCodex union — "1.2" carries
            // none of these three fields at all (they predate that shape),
            // so there is nothing to verify against on that branch; "1.3" is
            // the only branch `buildSnapshotFromRestoredExport` itself
            // accepts anyway (it already threw above for "1.2").
            const originalArweaveSeeds: readonly ArweaveSeedEntry[] =
              originalParsed.version === "1.3" ? originalParsed.arweaveSeeds ?? [] : [];
            const originalForeignKeys: readonly ForeignKeyEntry[] =
              originalParsed.version === "1.3" ? originalParsed.foreignKeys?.keys ?? [] : [];
            const originalPureKeypairs: readonly PureKeypairEntry[] =
              originalParsed.version === "1.3" ? originalParsed.pureKeypairs ?? [] : [];
            await Promise.all([
              ...originalArweaveSeeds.map(async (original: ArweaveSeedEntry, i: number) => {
                const decrypted = await smartDecrypt(fields.arweaveSeeds[i]!.secret, newPassword);
                if (decrypted !== original.secret) {
                  throw new Error(`arweaveSeeds[${i}].secret did not round-trip under the new password`);
                }
              }),
              ...originalForeignKeys.map(async (original: ForeignKeyEntry, i: number) => {
                const decrypted = await smartDecrypt(fields.foreignKeys[i]!.encryptedKeyfile, newPassword);
                if (decrypted !== original.encryptedKeyfile) {
                  throw new Error(`foreignKeys[${i}].encryptedKeyfile did not round-trip under the new password`);
                }
              }),
              ...originalPureKeypairs.map(async (original: PureKeypairEntry, i: number) => {
                const decrypted = await smartDecrypt(fields.pureKeypairs[i]!.encryptedPrivateKey, newPassword);
                if (decrypted !== original.encryptedPrivateKey) {
                  throw new Error(
                    `pureKeypairs[${i}].encryptedPrivateKey did not round-trip under the new password`
                  );
                }
              }),
            ]);
          } catch (cause) {
            throw new CodexImportError("decrypt", messageOf(cause), cause);
          }

          // Persist and mirror, exactly changeCodexPassword's own sequence —
          // EXCEPT schemaVersion, which is OVERRIDDEN to CURRENT_SCHEMA_VERSION
          // rather than `fields.schemaVersion`'s device-local "not yet
          // stamped" sentinel: codex-core has no authority to know what
          // "current" means, but a restored export is current-shape by
          // construction (it was exported from a live, current codex), so it
          // IS stamped as such here.
          const snapshot: CodexSnapshot = {
            kadenaSeeds: fields.kadenaSeeds,
            ouroAccounts: fields.ouroAccounts,
            pureKeypairs: fields.pureKeypairs,
            addressBook: fields.addressBook,
            watchList: fields.watchList,
            uiSettings: fields.uiSettings,
            foreignKeys: fields.foreignKeys,
            arweaveSeeds: fields.arweaveSeeds,
            consumerSettings: fields.consumerSettings,
            codexIdentity: fields.codexIdentity,
            schemaVersion: CURRENT_SCHEMA_VERSION,
            lastUpdatedAt: fields.lastUpdatedAt,
            lastUpdatedDevice: fields.lastUpdatedDevice,
            Codex_Shape_Version: fields.Codex_Shape_Version,
            masterKeyLocks: fields.masterKeyLocks ? [...fields.masterKeyLocks] : [],
            codexMasterSeed: fields.codexMasterSeed,
            migrationProgress: fields.migrationProgress,
          };
          // A RESTORE is a rotation too: every secret in `snapshot` was just
          // re-sealed under `newPassword`, while the cache (if any) holds
          // something else entirely. Declared, for the same reason
          // `changeCodexPassword` declares it.
          await persistAndTouch((a) => a.saveAll(snapshot), { sealedUnder: newPassword });
          set({
            kadenaSeeds: snapshot.kadenaSeeds,
            ouroAccounts: snapshot.ouroAccounts,
            pureKeypairs: snapshot.pureKeypairs,
            addressBook: snapshot.addressBook,
            watchList: snapshot.watchList,
            uiSettings: snapshot.uiSettings,
            foreignKeys: snapshot.foreignKeys ?? [],
            arweaveSeeds: snapshot.arweaveSeeds ?? [],
            consumerSettings: snapshot.consumerSettings ?? {},
            codexIdentity: snapshot.codexIdentity,
            schemaVersion: snapshot.schemaVersion,
            lastUpdatedAt: snapshot.lastUpdatedAt,
            lastUpdatedDevice: snapshot.lastUpdatedDevice,
            Codex_Shape_Version: snapshot.Codex_Shape_Version,
            masterKeyLocks: snapshot.masterKeyLocks ?? [],
            codexMasterSeed: snapshot.codexMasterSeed,
            migrationProgress: snapshot.migrationProgress,
          });
          get().actions.authenticate(newPassword);
        } finally {
          restoreInFlight = false;
        }
      },

      async runStructuralUpgrade(options) {
        // getPassword() throws CodexLockedError untouched if the codex is
        // actually locked — this action never prompts for a password,
        // it only ever runs against an already-unlocked codex.
        const password = get().actions.getPassword();
        const current = buildForeignKeySnapshot(get(), get().foreignKeys);
        const result = await runStructuralMigration(current, password, options);
        await persistAndTouch((a) => a.saveAll(result.snapshot));
        set({
          kadenaSeeds: result.snapshot.kadenaSeeds,
          arweaveSeeds: result.snapshot.arweaveSeeds,
          Codex_Shape_Version: result.snapshot.Codex_Shape_Version,
        });
        return result;
      },

      getPassword(): string {
        const cache = get().passwordCache;
        const now = Date.now();
        if (!cache || cache.expiresAt <= now) {
          throw new CodexLockedError("getPassword");
        }
        return cache.value;
      },

      // ----- password prompt -----

      requestPassword(): Promise<string> {
        // If a request is already outstanding, return a Promise tied to
        // the SAME pending request. This is the dedup-to-one-modal
        // contract documented in PendingPasswordRequest's JSDoc — without
        // it, two parallel hooks asking for the password would stack up
        // two modals.
        const existing = get().pendingPasswordRequest;
        if (existing) {
          return new Promise<string>((resolve, reject) => {
            // Wrap the existing handlers: when the existing request
            // resolves/rejects, fan out to this Promise too.
            const prevResolve = existing.resolve;
            const prevReject = existing.reject;
            existing.resolve = (pw) => {
              prevResolve(pw);
              resolve(pw);
            };
            existing.reject = (err) => {
              prevReject(err);
              reject(err);
            };
          });
        }

        return new Promise<string>((resolve, reject) => {
          const req: PendingPasswordRequest = {
            id:
              typeof crypto !== "undefined" && "randomUUID" in crypto
                ? crypto.randomUUID()
                : `pwd-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            createdAt: Date.now(),
            resolve,
            reject,
          };
          set({ pendingPasswordRequest: req });
        });
      },

      submitPasswordRequest(pw: string, ttlMinutes?: number) {
        const req = get().pendingPasswordRequest;
        if (!req) return; // no-op if no request is outstanding
        // Authenticate (caches pw + unlocks codex), then resolve the
        // promise so the awaiting code gets the password it asked for.
        actions.authenticate(pw, ttlMinutes);
        set({ pendingPasswordRequest: null });
        req.resolve(pw);
      },

      cancelPasswordRequest() {
        const req = get().pendingPasswordRequest;
        if (!req) return;
        set({ pendingPasswordRequest: null });
        req.reject(new CodexLockedError("requestPassword"));
      },

      // ----- logout confirmation prompt -----

      requestLogoutConfirmation(): Promise<LogoutConfirmationOutcome> {
        // NOTE: does NOT check `dirty` here — see this action's own
        // JSDoc on CodexStoreActions. The "clean codex, resolve
        // instantly" fast path is the caller's (useRequestLogout's)
        // responsibility, not this action's.
        //
        // Dedup mechanism mirrors requestPassword() exactly: if a
        // request is already outstanding, return a Promise tied to the
        // SAME pending request rather than creating a second one — two
        // concurrent callers only ever see one modal.
        const existing = get().pendingLogoutRequest;
        if (existing) {
          return new Promise<LogoutConfirmationOutcome>((resolve, reject) => {
            const prevResolve = existing.resolve;
            const prevReject = existing.reject;
            existing.resolve = (outcome) => {
              prevResolve(outcome);
              resolve(outcome);
            };
            existing.reject = (err) => {
              prevReject(err);
              reject(err);
            };
          });
        }

        return new Promise<LogoutConfirmationOutcome>((resolve, reject) => {
          const req: PendingLogoutRequest = {
            id:
              typeof crypto !== "undefined" && "randomUUID" in crypto
                ? crypto.randomUUID()
                : `lgt-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            createdAt: Date.now(),
            resolve,
            reject,
          };
          set({ pendingLogoutRequest: req });
        });
      },

      completeLogoutRequest(outcome: "backed-up" | "proceeded-without-backup") {
        const req = get().pendingLogoutRequest;
        if (!req) return; // no-op if no request is outstanding
        set({ pendingLogoutRequest: null });
        req.resolve(outcome);
        // A modal confirming a real backup completed never needs its
        // own separate call to clear the flag.
        if (outcome === "backed-up") {
          actions.clearDirty();
        }
      },

      cancelLogoutRequest() {
        const req = get().pendingLogoutRequest;
        if (!req) return;
        set({ pendingLogoutRequest: null });
        req.resolve("cancelled");
      },

      // ----- kadena seeds -----

      async addStoaChainSeed(seed: IStoaChainSeed) {
        const existing = get().kadenaSeeds;
        const existingPrime = existing.find((s) => s.isPrime);

        // v0.2.0 §6.1: auto-prime on the very first seed. If the codex
        // is empty AND caller didn't explicitly set isPrime, flag this
        // seed as the Prime Codex Seed. If caller passed isPrime: true
        // when a prime already exists, throw id-conflict.
        let enriched = seed;
        if (seed.isPrime === true && existingPrime && existingPrime.id !== seed.id) {
          throw new CodexKickstartError(
            "id-conflict",
            `A prime seed (${existingPrime.id}) already exists.`
          );
        }
        if (seed.isPrime === undefined && existing.length === 0) {
          enriched = { ...seed, isPrime: true };
        }

        const next = [...existing.filter((s) => s.id !== enriched.id), enriched];
        set({ kadenaSeeds: next });
        // Auto-activate first seed if none is selected.
        if (get().activeStoaChainWalletId === null) {
          set({ activeStoaChainWalletId: enriched.id });
        }
        await persistAndTouch((a) => a.saveStoaChainSeeds(next));
      },

      async updateStoaChainSeed(seed: IStoaChainSeed) {
        // THE position-removal guard. This action is a whole-object replace
        // and is the ONLY route by which a derived key position disappears
        // (there is no deleteDerivedKey action) — so this is the one place
        // the invariant can actually be enforced. The seeds UI's disabled
        // delete button is cosmetic; this is the real thing.
        const keptIndices = new Set((seed.accounts ?? []).map((a) => a.index));
        const violated = get().masterKeyLocks.find(
          (l) => l.seedId === seed.id && !keptIndices.has(l.position)
        );
        if (violated) {
          throw new CodexMasterKeyLockedError(
            violated.seedId,
            violated.position,
            violated.reason
          );
        }
        const next = get().kadenaSeeds.map((s) => (s.id === seed.id ? seed : s));
        set({ kadenaSeeds: next });
        await persistAndTouch((a) => a.saveStoaChainSeeds(next));
      },

      async addMasterKeyLocks(entries: readonly MasterKeyLock[]) {
        const current = get().masterKeyLocks;
        const key = (l: MasterKeyLock) => `${l.seedId}\u0000${l.position}\u0000${l.reason}`;
        const seen = new Set(current.map(key));
        const added = entries.filter((e) => !seen.has(key(e)));
        if (added.length === 0) return; // idempotent: nothing to write
        const next = [...current, ...added];
        set({ masterKeyLocks: next });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async releaseMasterKeyLocks(predicate: (lock: MasterKeyLock) => boolean) {
        const current = get().masterKeyLocks;
        const next = current.filter((l) => !predicate(l));
        if (next.length === current.length) return;
        set({ masterKeyLocks: next });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      getMasterKeyLocks() {
        return get().masterKeyLocks;
      },

      async setCodexMasterSeed(row: Partial<CodexMasterSeed> & { establishedAt?: string }) {
        const current = get().codexMasterSeed;
        const merged = {
          ...(current ?? {}),
          ...row,
          establishedAt: current?.establishedAt ?? row.establishedAt ?? new Date().toISOString(),
        } as CodexMasterSeed;
        if (!merged.ouroAccountId || !merged.chainwebSeedId) {
          // Refuse a row that cannot name its two mandatory faces rather than
          // storing a half-row that the Codex ID page would render as broken.
          throw new CodexError(
            "setCodexMasterSeed: a Codex Master Seed row needs both an Ouronet account and a Chainweb seed.",
          );
        }
        // Remember who the master WAS. Append-only, outgoing id only,
        // de-duplicated — the rule itself is a pure function in codex-core
        // (`recordFormerMasterIds`), unit-tested there. It records nothing on
        // a first-ever settlement and nothing when no face id actually
        // changes, so it cannot disturb the no-change short-circuit below.
        const withHistory = recordFormerMasterIds(current, merged);
        if (JSON.stringify(current) === JSON.stringify(withHistory)) return;
        set({ codexMasterSeed: withHistory });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async recordMigrationSelection(selection: MigrationSelection) {
        const current = get().migrationProgress;
        /**
         * A SEALED row is immutable — and this action is the one writer that
         * did not know it. It REBUILDS the row from scratch (below), carrying
         * `startedAt`, `committed` and `execution` and nothing else, so
         * `appliedAt` — which IS the seal — and `pending` were dropped,
         * `stage` fell back to `"selection"`, and that got PERSISTED. Every
         * other writer here spreads `...current`; `recordMigrationPending`
         * rebuilds too and guards itself. This was the sole outlier.
         *
         * Reaching the wizard's review step completes the selection, which
         * fires `recordSelectionIfComplete` → here, so ORDINARY NAVIGATION
         * un-sealed the codex on disk: every seal-gated designation reverted
         * to the legacy positional arrangement, and Apply became offerable
         * again — a SECOND displacement, which the owner's invariant forbids
         * (*"displacements can only happen once, because only once we can
         * apply the pending settings"*).
         *
         * A RETURN, not `recordMigrationPending`'s throw, on the caller's
         * evidence: that action is an explicit user command that replaces the
         * plan, while this one is fired from the wizard's
         * account/payment/guard `onChoose` handlers as
         * `void actions.recordMigrationSelection(...).catch(() => {})`,
         * explicitly because *"a failed record must never block the user from
         * continuing"*. A throw there is swallowed — it would tell nobody
         * anything while making the action hostile to a hub consumer that
         * does not wrap it. And there is nothing to record: a sealed row's
         * selection is the record of what WAS applied. Returning early is the
         * same idiom `beginMigrationCommit`, `recordMigrationCommit` and
         * `completeMigration` already use for "nothing to do", and it leaves
         * the adapter untouched, so a sealed codex is not even marked dirty.
         */
        if (isMigrationSealed(current)) return;
        // Equality gate — see the declaration's doc comment.
        if (
          current?.stage === "selection" &&
          JSON.stringify(current.selection) === JSON.stringify(selection)
        ) {
          return;
        }
        const now = new Date().toISOString();
        const next: MigrationProgress = {
          stage: "selection",
          startedAt: current?.startedAt ?? now,
          updatedAt: now,
          selection,
          ...(current?.committed ? { committed: current.committed } : {}),
          ...(current?.execution ? { execution: current.execution } : {}),
        };
        set({ migrationProgress: next });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async beginMigrationCommit() {
        const current = get().migrationProgress;
        if (!current) return;
        if (current.stage === "committing") return;
        set({
          migrationProgress: {
            ...current,
            stage: "committing",
            updatedAt: new Date().toISOString(),
          },
        });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async recordMigrationCommit(patch: Partial<MigrationCommitRecord>) {
        const current = get().migrationProgress;
        if (!current) return;
        set({
          migrationProgress: {
            ...current,
            // MERGE: each call records one fact about what landed.
            committed: { ...(current.committed ?? {}), ...patch },
            updatedAt: new Date().toISOString(),
          },
        });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async recordMigrationExecutionStep(step: MigrationExecutionStep) {
        const current = get().migrationProgress;
        // No row, nothing to record onto - see the declaration's doc comment.
        if (!current) return;
        const previous = current.execution?.steps ?? [];
        const at = previous.findIndex((s) => s.id === step.id);
        // MERGE BY ID: replace in place when the id is known, append when it
        // is new. `map` rather than filter-then-append precisely so a late
        // update cannot move its step to the end of the list - the order IS
        // the only thing this record is good for.
        const steps =
          at === -1
            ? [...previous, step]
            : previous.map((s, i) => (i === at ? step : s));
        // NOTE: no seal check here, on purpose. See the declaration.
        set({
          migrationProgress: {
            ...current,
            execution: { steps },
            updatedAt: new Date().toISOString(),
          },
        });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async recordMigrationPending(plan: MigrationPendingPlan) {
        const current = get().migrationProgress;
        if (isMigrationSealed(current)) {
          throw new CodexError(
            "this migration was already applied — recordMigrationPending refuses once sealed"
          );
        }
        const now = new Date().toISOString();
        const next: MigrationProgress = {
          stage: "committing",
          startedAt: current?.startedAt ?? now,
          updatedAt: now,
          ...(current?.selection ? { selection: current.selection } : {}),
          ...(current?.committed ? { committed: current.committed } : {}),
          ...(current?.execution ? { execution: current.execution } : {}),
          // REPLACE, never merge — see the declaration's doc comment.
          pending: plan,
        };
        set({ migrationProgress: next });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async sealMigration() {
        const current = get().migrationProgress;
        // Idempotent no-op: already sealed, nothing to set or persist.
        if (isMigrationSealed(current)) return;
        if (!current?.pending) {
          throw new CodexError(
            "there is no pending migration to apply — sealMigration refuses to seal nothing"
          );
        }
        // The alignment seal, moved here from finalize. Goes through the ONE
        // writer of `primeAlignment` rather than setting it by hand.
        //
        // FIRST, deliberately: if the second write below failed, the row
        // would still read as pending and Apply would still be offered, so
        // a retry completes the seal (the stamp itself is idempotent). The
        // other order would mark the migration applied over a codex that
        // never got aligned, and the idempotent early return above would
        // then make that state permanent.
        await get().actions.stampPrimeAlignmentAligned();
        const now = new Date().toISOString();
        set({
          migrationProgress: {
            ...current,
            stage: "done",
            appliedAt: now,
            updatedAt: now,
          },
        });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
      },

      async completeMigration() {
        if (get().migrationProgress === undefined) return;
        set({ migrationProgress: undefined });
        // `null` is what tells the sharding adapter to REMOVE the row;
        // `undefined` would mean "writer did not know about it" and leave it.
        await persistAndTouch((a) =>
          a.saveAll({
            ...buildFullSnapshot(get()),
            migrationProgress: null,
          } as unknown as CodexSnapshotWithPrimeAlignment)
        );
      },

      async abandonMigration() {
        await get().actions.completeMigration();
      },

      async secureMasterAccount(input: {
        paymentPublicKey: string | null;
        guardPublicKeys: readonly string[] | null;
      }) {
        const current = get().masterKeyLocks;
        const delta = computeMasterKeyLockDelta({
          paymentPublicKey: input.paymentPublicKey,
          guardPublicKeys: input.guardPublicKeys,
          seeds: get().kadenaSeeds,
          currentLocks: current,
        });
        if (delta.add.length === 0 && delta.release.length === 0) {
          // Nothing changed - do not touch the adapter at all, so a routine
          // re-scan does not bump `lastUpdatedAt` and mark the codex dirty.
          return delta;
        }
        // Applied as ONE set + ONE persist rather than add-then-release, so
        // the registry is never briefly in a half-reconciled state on disk.
        const releasing = new Set(
          delta.release.map((l) => l.seedId + " " + String(l.position) + " " + l.reason)
        );
        const next = [
          ...current.filter(
            (l) => !releasing.has(l.seedId + " " + String(l.position) + " " + l.reason)
          ),
          ...delta.add,
        ];
        set({ masterKeyLocks: next });
        await persistAndTouch((a) => a.saveAll(buildFullSnapshot(get())));
        return delta;
      },

      async deleteStoaChainSeed(id: string) {
        const target = get().kadenaSeeds.find((s) => s.id === id);
        /**
         * THE Master Chainweb Seed guard — the Chainweb-face twin of
         * `deleteArweaveSeed` below, and for the same reason: the rule lives
         * in ONE place (`chainwebSeedLock`), which the medallion that
         * withholds the delete control reads too, so the UI cannot promise a
         * deletion this guard refuses (parity:
         * tests/state-locked-entities-parity.test.ts).
         *
         * It replaces two checks that between them did not name the master:
         *
         *  - `target?.isPrime` — v0.2.0 §6.2, kept VERBATIM inside the
         *    predicate. `isPrime` is PROVENANCE, not identity: on a codex
         *    whose `primeAlignment` is already `"aligned"`,
         *    `ensurePrimeSeedAccountPairingAndPromote` refuses to run (the
         *    lock-in rule, :2702), so the flag never moves and the seed the
         *    wizard settled as master never gets it. The protected row and
         *    the master row are then different seeds.
         *  - the `masterKeyLocks` registry — also kept verbatim, also not an
         *    identity: it names only the seeds whose positions
         *    `secureMasterAccount` managed to match the master's payment and
         *    guard public keys back to, and an unresolved key locks nothing.
         *
         * So `deleteStoaChainSeed(settledMasterSeedId)` used to succeed, and
         * it does not stop at the seed: the cascade below removes every
         * derived ouro account that is not `isPrime`, and leaves the master's
         * own account orphaned on a `parentSeedId` that no longer resolves
         * while `codexMasterSeed.chainwebSeedId` still names the deleted row.
         *
         * ## Why the settled id is NOT seal-gated here
         *
         * The DESIGNATION is seal-gated — *"Only when sealing we get to see
         * the new designations"* — and every display surface gates itself
         * accordingly. Protection is not a designation. `codexMasterSeed` is
         * written at the wizard's finalize (Write 2) and from that instant
         * the codex's Chainweb face POINTS at this seed; between finalize and
         * Apply the keys are already load-bearing and the pending migration
         * is resumable against exactly that row. A guard that waited for the
         * seal would leave precisely that window open — and the window is
         * where a half-finished migration is most likely to be poked at.
         *
         * Nothing legitimate is blocked by refusing earlier: a codex that has
         * never finalized carries NO `codexMasterSeed` row at all, so this
         * branch cannot fire on it (the never-migrated behaviour is
         * byte-identical, pinned by
         * tests/state-delete-settled-master-chainweb-seed.test.ts), and after
         * finalize the only seed it protects is the one the codex has just
         * declared its master. `deleteArweaveSeed` reads its own settled id
         * ungated for the same reason.
         *
         * The RAW `codexMasterSeed.chainwebSeedId` is passed, never
         * `resolveMasterChainwebSeed`'s answer: that resolver falls through to
         * `isPrime` and then to POSITION 0, and a refusal may not rest on an
         * insertion-ordered index — adding a seed would move the protection
         * onto a different row. See `arweaveSeedLock`: *"a display may guess;
         * a refusal may not."*
         */
        const seedLock = chainwebSeedLock(
          target,
          get().masterKeyLocks,
          get().codexMasterSeed?.chainwebSeedId
        );
        if (seedLock) {
          // The registry reasons carry their own error, which names the
          // position-level remedy (re-run Secure Master Account). Every
          // identity reason — the prime seed, the settled master, the
          // displaced former master — is a `CodexPrimeSeedProtectedError`,
          // whose message is already phrased in terms of the
          // MASTER_CHAINWEB_SEED rather than the word "prime".
          if (seedLock.reason === "master-payment-key" || seedLock.reason === "master-guard-key") {
            throw new CodexMasterKeyLockedError(id, null, seedLock.reason);
          }
          throw new CodexPrimeSeedProtectedError(id);
        }
        const nextSeeds = get().kadenaSeeds.filter((s) => s.id !== id);

        // Cascade-delete ouro accounts whose parentSeedId === id. This
        // matches the user model (removing a seed removes its derived
        // accounts) and prevents orphaned ouros that can no longer sign.
        // Note: any prime ouro would have parentSeedId === primeSeed.id,
        // and the prime seed is protected above, so we'll never cascade
        // a prime here under normal v0.2.0 semantics. Defensive: if it
        // happens (e.g. legacy data with isPrime: true but no parent),
        // skip that one ouro to honor CodexPrime protection.
        const nextOuros = get().ouroAccounts.filter((a) => {
          if (a.parentSeedId !== id) return true; // unrelated, keep
          if (a.isPrime) return true; // defensive: never cascade-delete a prime
          return false;
        });

        set({
          kadenaSeeds: nextSeeds,
          ouroAccounts: nextOuros,
        });
        if (get().activeStoaChainWalletId === id) {
          set({ activeStoaChainWalletId: nextSeeds[0]?.id ?? null });
        }
        if (get().activeOuroAccountId && !nextOuros.some((a) => a.id === get().activeOuroAccountId)) {
          set({ activeOuroAccountId: nextOuros[0]?.id ?? null });
        }
        await persistAndTouch(async (a) => {
          await a.saveStoaChainSeeds(nextSeeds);
          await a.saveOuroAccounts(nextOuros);
        });
      },

      // ----- arweave seeds -----
      //
      // Mirrors the kadena-seed actions above, with two deliberate divergences:
      //   - persistence goes through the full-snapshot `saveAll` (like
      //     `foreignKeys`), because adding a `saveArweaveSeeds` method would
      //     extend the adapter CONTRACT; `buildArweaveSeedSnapshot` therefore
      //     builds a COMPLETE snapshot so no other shard is wiped.
      //   - deletion is guarded by `arweaveSeedLock`, NOT by `isPrime` alone:
      //     the settled `codexMasterSeed.arweaveSeedId` counts too. (Until
      //     owner decision 3, locked-entities-and-former-prime/design.md §B3,
      //     the prime seed here was deliberately UNPROTECTED — "deletable in
      //     development builds" — which is what left the row dangling.)

      async addArweaveSeed(seed: IArweaveSeed) {
        assertArweaveSeedSecretIsCiphertext(seed);
        const existing = get().arweaveSeeds;
        const existingPrime = existing.find((s) => s.isPrime);

        // Exactly one Prime Arweave Seed per codex — same rule (and same error)
        // as the Prime Codex Seed: the first seed ever defined is the prime, and
        // a second explicit prime is a conflict, not a silent overwrite.
        if (seed.isPrime === true && existingPrime && existingPrime.id !== seed.id) {
          throw new CodexKickstartError(
            "id-conflict",
            `A prime Arweave seed (${existingPrime.id}) already exists.`
          );
        }
        const enriched =
          seed.isPrime === undefined && existing.length === 0
            ? { ...seed, isPrime: true }
            : seed;

        const next = [...existing.filter((s) => s.id !== enriched.id), enriched];
        set({ arweaveSeeds: next });
        await persistAndTouch((a) => a.saveAll(buildArweaveSeedSnapshot(get(), next)));
      },

      async updateArweaveSeed(seed: IArweaveSeed) {
        assertArweaveSeedSecretIsCiphertext(seed);
        const next = get().arweaveSeeds.map((s) => (s.id === seed.id ? seed : s));
        set({ arweaveSeeds: next });
        await persistAndTouch((a) => a.saveAll(buildArweaveSeedSnapshot(get(), next)));
      },

      async deleteArweaveSeed(id: string) {
        // THE Master ArWeave Seed guard (locked-entities-and-former-prime
        // design.md §B3, owner decision 3). This action used to be an
        // unguarded filter, so the codex's own ArWeave face was deletable at
        // every layer: the row kept naming a seed that no longer existed while
        // `describeCodexMasterSeed` still reported that face established.
        //
        // The rule is NOT restated here. `arweaveSeedLock` is the one place it
        // lives — settled `codexMasterSeed.arweaveSeedId` first, the seed's own
        // `isPrime` second — and the medallion that withholds the delete
        // control reads the SAME function, so the UI cannot promise a deletion
        // this guard refuses (parity: tests/state-locked-entities-parity.test.ts).
        const target = get().arweaveSeeds.find((s) => s.id === id);
        if (arweaveSeedLock(target, get().codexMasterSeed?.arweaveSeedId)) {
          throw new CodexMasterArweaveSeedProtectedError(id);
        }
        // Missing id falls through to a no-op filter (mirrors deleteForeignKey).
        const next = get().arweaveSeeds.filter((s) => s.id !== id);
        set({ arweaveSeeds: next });
        await persistAndTouch((a) => a.saveAll(buildArweaveSeedSnapshot(get(), next)));
      },

      // ----- codex lifecycle (kickstart / recover) -----

      async kickstartCodex(
        args: KickstartArgs | KickstartArgsV3
      ): Promise<KickstartResult | KickstartResultV3> {
        // Discriminated dispatch by shape: v0.3 carries `codexIdSeed`; v0.2
        // carries `seed` + `primeOuroAccount`.
        const isObj = typeof args === "object" && args !== null;
        const hasV3Fields = isObj && "codexIdSeed" in args;
        const hasV2Fields =
          isObj && ("seed" in args || "primeOuroAccount" in args);

        // Mixed-shape: a misconfigured caller mixing both shapes gets a clean
        // error instead of silent v3-path-wins behavior (defense-in-depth).
        if (hasV3Fields && hasV2Fields) {
          throw new CodexKickstartError(
            "invalid-args",
            "args contains both v0.2 (seed/primeOuroAccount) and v0.3 " +
              "(codexIdSeed) fields; pick one shape"
          );
        }
        if (hasV3Fields) {
          return _kickstartV3(args as KickstartArgsV3);
        }
        if (hasV2Fields) {
          return _kickstartV2Legacy(args as KickstartArgs);
        }
        throw new CodexKickstartError(
          "invalid-args",
          "args matches neither the v0.2 nor the v0.3 kickstart shape"
        );
      },

      async recoverCodexFromMnemonic(args: KickstartArgs): Promise<KickstartResult> {
        // v0.2.0 §6.3: recovery semantics
        //   - Empty codex → identical to kickstart.
        //   - Non-empty codex with same prime-seed id → idempotent
        //     re-install (overwrites both prime entities).
        //   - Non-empty codex with different prime-seed id → id-conflict.
        if (args.primeOuroAccount.isSmart === true) {
          throw new CodexKickstartError("smart-account-not-allowed");
        }
        const existingPrimeSeed = get().kadenaSeeds.find((s) => s.isPrime);
        if (existingPrimeSeed && existingPrimeSeed.id !== args.seed.id) {
          throw new CodexKickstartError(
            "id-conflict",
            `Existing prime seed has id "${existingPrimeSeed.id}", recovery ` +
              `args provided seed id "${args.seed.id}". Reset the codex first ` +
              `or align the ids.`
          );
        }
        const existingPrimeOuro = get().ouroAccounts.find((a) => a.isPrime);
        if (
          existingPrimeOuro &&
          existingPrimeOuro.id !== args.primeOuroAccount.id
        ) {
          throw new CodexKickstartError(
            "id-conflict",
            `Existing prime ouro has id "${existingPrimeOuro.id}", recovery ` +
              `args provided ouro id "${args.primeOuroAccount.id}". Reset the ` +
              `codex first or align the ids.`
          );
        }

        const seed: IStoaChainSeed = { ...args.seed, isPrime: true };
        const primeOuro: IOuroAccount = {
          ...args.primeOuroAccount,
          isPrime: true,
          parentSeedId: seed.id,
        };

        // Overwrite the prime entities; preserve any non-prime entities
        // already in the codex (recovery should not nuke unrelated data
        // such as additional seeds, pure keypairs, address book, etc.).
        const nextSeeds = [
          seed,
          ...get().kadenaSeeds.filter((s) => s.id !== seed.id && !s.isPrime),
        ];
        const nextOuros = [
          primeOuro,
          ...get().ouroAccounts.filter((a) => a.id !== primeOuro.id && !a.isPrime),
        ];

        // Recovery does NOT auto-activate — caller decides.
        set({
          kadenaSeeds: nextSeeds,
          ouroAccounts: nextOuros,
        });
        await persistAndTouch(async (a) => {
          await a.saveStoaChainSeeds(nextSeeds);
          await a.saveOuroAccounts(nextOuros);
        });

        return { seed, primeOuro };
      },

      // ----- pure keypairs -----

      async addPureKeypair(keypair: IPureKeypair) {
        const next = [
          ...get().pureKeypairs.filter((k) => k.id !== keypair.id),
          keypair,
        ];
        set({ pureKeypairs: next });
        await persistAndTouch((a) => a.savePureKeypairs(next));
      },

      async renamePureKeypair(id: string, newLabel: string) {
        const target = get().pureKeypairs.find((k) => k.id === id);
        if (!target) {
          // Missing id is a silent no-op (mirrors deletePureKeypair).
          return;
        }
        // Same flag-priority cascade as deletePureKeypair so detail strings
        // report consistently across the two protection surfaces.
        const protectingFlag =
          target.isCodexGuard === true
            ? "isCodexGuard"
            : target.wasCodexGuard === true
              ? "wasCodexGuard"
              : target.isDuoPurePrime === true
                ? "isDuoPurePrime"
                : null;
        // Protected keys are rename-locked EXCEPT the controlled retirement
        // suffix, which Phase 8's rotation applies automatically. Label text
        // is otherwise opaque to the store (length/whitespace validation is a
        // UI concern, out of scope here).
        if (protectingFlag !== null && !RETIREMENT_SUFFIX_REGEX.test(newLabel)) {
          throw new CodexGuardError(
            "rename-rejected",
            `id=${target.id}, label=${target.label}, flag=${protectingFlag}, newLabel=${newLabel}`
          );
        }
        const next = get().pureKeypairs.map((k) =>
          k.id === id ? { ...k, label: newLabel } : k
        );
        set({ pureKeypairs: next });
        await persistAndTouch((a) => a.savePureKeypairs(next));
      },

      async deletePureKeypair(id: string) {
        const target = get().pureKeypairs.find((k) => k.id === id);
        if (target) {
          // Structural-integrity protection (v0.3.0+). A pure key carrying
          // any CodexGuard or DuoPurePrime marker is tied to the codex's
          // identity and cannot be deleted. The flag-priority order
          // (isCodexGuard > wasCodexGuard > isDuoPurePrime) is observable in
          // the detail string so downstream UI can explain the rejection.
          const protectingFlag =
            target.isCodexGuard === true
              ? "isCodexGuard"
              : target.wasCodexGuard === true
                ? "wasCodexGuard"
                : target.isDuoPurePrime === true
                  ? "isDuoPurePrime"
                  : null;
          if (protectingFlag !== null) {
            throw new CodexGuardError(
              "delete-rejected",
              `id=${target.id}, label=${target.label}, flag=${protectingFlag}`
            );
          }
        }
        // Missing id falls through to a no-op filter (preserves the prior
        // silent-no-op-on-missing-id semantics).
        const next = get().pureKeypairs.filter((k) => k.id !== id);
        set({ pureKeypairs: next });
        await persistAndTouch((a) => a.savePureKeypairs(next));
      },

      // ----- foreign keys (E-02) -----
      //
      // FIX-5 (deliberate divergence): the foreign-key slice persists via the
      // full-snapshot `saveAll`, NOT a per-slice `saveForeignKeys`. WHY — adding
      // a `saveForeignKeys` method would extend the D5-owned `CodexAdapter`
      // interface (a scope-fence violation), so the slice reuses the existing
      // `saveAll` slot, which the Ouronet sharding adapter routes through the
      // `foreignKeys` shard. The tradeoff (a full-snapshot write per low-frequency
      // keyring change) is accepted.
      //
      // COMPLETE-SNAPSHOT SAFETY (funds-critical): `saveAll` is a FULL overwrite
      // that re-shards EVERY snapshot field, so a partial snapshot would WIPE the
      // other shards (the StoaChain seeds, the double-Apollo `codexIdentity`, the
      // `consumerSettings`) on disk. `buildForeignKeySnapshot` therefore builds a
      // COMPLETE snapshot from live `get()` state carrying ALL slices plus the
      // updated `foreignKeys` — mirroring `migrateToCurrent`'s every-field builder.

      async addForeignKey(entry: ForeignKeyEntry) {
        const next = [
          ...get().foreignKeys.filter((k) => k.id !== entry.id),
          entry,
        ];
        set({ foreignKeys: next });
        await persistAndTouch((a) =>
          a.saveAll(buildForeignKeySnapshot(get(), next))
        );
      },

      async renameForeignKey(id: string, newLabel: string) {
        const target = get().foreignKeys.find((k) => k.id === id);
        if (!target) {
          // Missing id is a silent no-op (mirrors deleteForeignKey).
          return;
        }
        const next = get().foreignKeys.map((k) =>
          k.id === id ? { ...k, label: newLabel } : k
        );
        set({ foreignKeys: next });
        await persistAndTouch((a) =>
          a.saveAll(buildForeignKeySnapshot(get(), next))
        );
      },

      async deleteForeignKey(id: string) {
        // Missing id falls through to a no-op filter (silent-no-op semantics).
        const next = get().foreignKeys.filter((k) => k.id !== id);
        set({ foreignKeys: next });
        await persistAndTouch((a) =>
          a.saveAll(buildForeignKeySnapshot(get(), next))
        );
      },

      // ----- codex guard (v0.3.0+) -----

      getCodexGuardPublic(): string | null {
        const active = get().pureKeypairs.filter(
          // A hybrid entry carrying both flags is a mid-rotation artifact —
          // treat it as retired-not-active so the exactly-one invariant holds.
          (k) => k.isCodexGuard === true && k.wasCodexGuard !== true
        );
        if (active.length > 1) {
          // Defensive integrity check — surfaces a corrupted codex loudly
          // instead of silently picking the first of several active guards.
          throw new CodexGuardError(
            "integrity-violated",
            `Codex has ${active.length} active CodexGuards; exactly 1 expected.`
          );
        }
        return active[0]?.publicKey ?? null;
      },

      getCodexGuardEncryptedPrivate(): string | null {
        const active = get().pureKeypairs.filter(
          (k) => k.isCodexGuard === true && k.wasCodexGuard !== true
        );
        if (active.length > 1) {
          throw new CodexGuardError(
            "integrity-violated",
            `Codex has ${active.length} active CodexGuards; exactly 1 expected.`
          );
        }
        return active[0]?.encryptedPrivateKey ?? null;
      },

      async generateCodexGuardForLegacy(): Promise<IPureKeypair> {
        // 1. Auth pre-flight — throws CodexLockedError BEFORE any generation, so
        //    a locked codex never wastes entropy on a discarded keypair.
        const ck = actions.getPassword();

        // 2. Integrity-aware active-CodexGuard count. Mirrors Phase 5's canonical
        //    active-detection filter (strict `=== true`, wasCodexGuard excluded).
        const active = get().pureKeypairs.filter(
          (k) => k.isCodexGuard === true && k.wasCodexGuard !== true
        );
        if (active.length > 1) {
          throw new CodexGuardError(
            "integrity-violated",
            `Codex has ${active.length} active CodexGuards; exactly 1 expected.`
          );
        }
        if (active.length === 1) {
          throw new CodexGuardError(
            "already-exists",
            "Use rotateCodexGuard() to replace the existing active CodexGuard."
          );
        }

        // 3. Build the CodexGuard — same shape as _kickstartV3's guard block
        //    (freshStoaChainKeypair + encryptStringV2 + label "CodexGuard"), the
        //    single source of truth for "how a CodexGuard is constructed".
        const pair = freshStoaChainKeypair();
        const codexGuard: IPureKeypair = {
          id: newId(),
          label: "CodexGuard",
          publicKey: pair.publicKey,
          encryptedPrivateKey: await encryptStringV2(pair.secretKey, ck),
          createdAt: new Date().toISOString(),
          isCodexGuard: true,
        };

        // 4. Prepend (position 0) — matches kickstart's CodexGuard-first
        //    convention. addPureKeypair is bypassed: it appends (position last)
        //    and this action needs the guard at the head of the slice.
        const next = [codexGuard, ...get().pureKeypairs];

        // 5. Atomic in-memory commit, then per-slice persist.
        set({ pureKeypairs: next });
        await persistAndTouch((a) => a.savePureKeypairs(next));

        return codexGuard;
      },

      async rotateCodexGuard(): Promise<{
        newGuard: IPureKeypair;
        retired: IPureKeypair;
      }> {
        // 1. Auth pre-flight — throws CodexLockedError BEFORE any generation.
        const ck = actions.getPassword();

        // 2. Find the active CodexGuard (canonical filter). length===0 means the
        //    caller must run generateCodexGuardForLegacy first; length>1 is a
        //    corrupted codex (same loud-failure semantic as Phase 5's getters).
        const allKeys = get().pureKeypairs;
        const active = allKeys.filter(
          (k) => k.isCodexGuard === true && k.wasCodexGuard !== true
        );
        if (active.length > 1) {
          throw new CodexGuardError(
            "integrity-violated",
            `Codex has ${active.length} active CodexGuards; exactly 1 expected.`
          );
        }
        if (active.length === 0) {
          throw new CodexGuardError(
            "missing-codex-guard",
            "Call generateCodexGuardForLegacy() to create an initial CodexGuard before rotating."
          );
        }
        const oldGuard = active[0]!;

        // 3. Build the new active CodexGuard — same shape as generateCodexGuard
        //    ForLegacy / _kickstartV3 (single source of truth).
        const pair = freshStoaChainKeypair();
        const newGuard: IPureKeypair = {
          id: newId(),
          label: "CodexGuard",
          publicKey: pair.publicKey,
          encryptedPrivateKey: await encryptStringV2(pair.secretKey, ck),
          createdAt: new Date().toISOString(),
          isCodexGuard: true,
        };

        // 4. Next retirement counter = max(existing N across ALL labels) + 1.
        //    Scanning every label (not just retired guards) defends against a
        //    user-labeled key that happens to match the retirement pattern.
        let maxN = 0;
        for (const k of allKeys) {
          const m = k.label?.match(RETIREMENT_SUFFIX_CAPTURE_REGEX);
          if (m) {
            const n = parseInt(m[1]!, 10);
            if (Number.isFinite(n) && n > maxN) maxN = n;
          }
        }
        const nextN = maxN + 1;
        // Old label PRE-rotation; explicit isCodexGuard: false makes the demotion
        // observable in JSON snapshots and matches Phase 5's strict-equality
        // filter. Nested suffixes (re-rotating an already-retired label) are
        // accepted as-is — simplest semantics, no special-case stripping.
        const retired: IPureKeypair = {
          ...oldGuard,
          isCodexGuard: false,
          wasCodexGuard: true,
          label: `${oldGuard.label} (retired #${nextN})`,
        };

        // 5. Project: prepend the new guard, replace the old one in place. The
        //    label rewrite happens directly here (NOT via renamePureKeypair) —
        //    internal lifecycle actions own their own writes; Phase 6's rename
        //    guard is the EXTERNAL protection surface.
        const next: IPureKeypair[] = [
          newGuard,
          ...allKeys.map((k) => (k.id === oldGuard.id ? retired : k)),
        ];

        // 6. Single atomic in-memory commit + single per-slice persist.
        set({ pureKeypairs: next });
        await persistAndTouch((a) => a.savePureKeypairs(next));

        return { newGuard, retired };
      },

      // ----- ouro accounts -----

      async addOuroAccount(account: IOuroAccount) {
        const existing = get().ouroAccounts;
        const existingPrime = existing.find((a) => a.isPrime);

        // v0.2.0 §6.1: prime invariants
        //   - If caller passes isPrime: true when a prime ouro already
        //     exists with a different id → id-conflict.
        //   - If caller passes parentSeedId that doesn't match any seed,
        //     drop it (defensive — guards against typos; logged as a
        //     warning via console.warn so consumers can detect).
        //   - Auto-prime on first add preserved (backward compat with
        //     v0.1.0); subsequent adds default isPrime: false.
        if (account.isPrime === true && existingPrime && existingPrime.id !== account.id) {
          throw new CodexKickstartError(
            "id-conflict",
            `A prime ouro account (${existingPrime.id}) already exists.`
          );
        }
        let cleanedParentSeedId = account.parentSeedId;
        if (cleanedParentSeedId !== undefined) {
          const matchingSeed = get().kadenaSeeds.find((s) => s.id === cleanedParentSeedId);
          if (!matchingSeed) {
            // eslint-disable-next-line no-console
            console.warn(
              `[ouronet-codex] addOuroAccount: parentSeedId "${cleanedParentSeedId}" ` +
                `does not match any kadena seed in the codex — dropping the field. ` +
                `If this account was derived from a seed not yet added, add the seed first.`
            );
            cleanedParentSeedId = undefined;
          }
        }
        /**
         * Hazard H1 (`docs/work/observational-ouronet-accounts/design.md`):
         * the ADDRESS-level rule, resolved before the id-based filter below.
         *
         * This store dedups on `id` alone, so before this it would happily
         * hold TWO rows for one address — one of them keyless — and the two
         * `find`-by-address call sites (`autoSignApolloChallenge.ts:66`,
         * `ApolloVerifyView.tsx`) resolve to whichever sorts first, so a
         * keyless twin silently breaks a proof that has real key material one
         * row down. The consumer's own implementation had the mirror-image
         * defect: it dedups on address and REPLACES, destroying the only copy
         * of a seed-derived account's key material.
         *
         * One rule, deliberately ONE-DIRECTIONAL:
         *
         *   - observational over seed-derived  → refuse, typed + explained.
         *   - seed-derived over observational  → replace the keyless row (the
         *     user importing the key for something they were watching).
         *   - observational over observational → refresh IN PLACE, under the
         *     existing row's id, so nothing already pointing at it
         *     (`activeOuroAccountId`, `codexMasterSeed.ouroAccountId`) is
         *     orphaned by what the user experiences as a re-add.
         */
        const incomingObservational = isObservationalAccount(account);
        const incomingAddress = normalizeOuroAddress(account.address);
        const sameAddress =
          incomingAddress.length === 0
            ? undefined
            : existing.find(
                (a) =>
                  a.id !== account.id &&
                  normalizeOuroAddress(a.address) === incomingAddress
              );
        const sameAddressObservational =
          sameAddress !== undefined && isObservationalAccount(sameAddress);
        if (sameAddress && incomingObservational && !sameAddressObservational) {
          throw new CodexObservationalClobberError(incomingAddress);
        }
        /** The existing row this add REFRESHES rather than joins. */
        const refreshed =
          sameAddressObservational && incomingObservational ? sameAddress : undefined;
        /**
         * The existing OBSERVATIONAL row this add REPLACES outright — the
         * user importing the key for an account they were watching.
         *
         * Kept as the whole ROW, not just its id, because the row carries
         * identity that must not die with it: the two codex-level pointers
         * that may name it, and an explicit `isPrime`. The replacement is the
         * SAME ACCOUNT (the address guard above is what establishes that), so
         * everything that pointed at the watched row has to arrive at the
         * seed-derived one: its `isPrime` (in `enriched` below) and the two
         * pointers re-bound after the commit.
         */
        const replaced =
          sameAddressObservational && !incomingObservational ? sameAddress : undefined;
        const replacedId = replaced?.id;

        /**
         * Hazard H5: `isFirst` is evaluated against SEED-DERIVED accounts
         * only, and an observational entry is never the first.
         *
         * `isPrime` makes the row the codex master, the patron that pays and
         * signs, AND undeletable — `ouronetAccountLock` refuses
         * `isPrime === true` with no UI path out. So on an empty or freshly
         * restored codex, observing one account used to anchor the whole codex
         * to an account it may hold no key for. An EXPLICIT `isPrime` is still
         * honoured below (hazard H2's rule — that is a deliberate user act),
         * as is the `isPrime` of a row being refreshed in place, which must
         * not be demoted by a plain re-add of its own address.
         */
        const isFirst =
          !incomingObservational && !existing.some((a) => !isObservationalAccount(a));
        const enriched: IOuroAccount = {
          // Spread the refreshed row FIRST so an in-place refresh is
          // skip-not-drop: fields the incoming row does not carry (chain
          // hydration, `hasEncryptedArweaveUpload`) survive it.
          ...refreshed,
          ...account,
          id: refreshed?.id ?? account.id,
          // An explicit `isPrime` wins, then the row being refreshed in place,
          // then the row being REPLACED — all three are the same account, and
          // only `isFirst` (which is positional) may be overruled. Inheriting
          // from `replaced` is not tidiness: the replaced row is the SAME
          // account, `isFirst` is false whenever any seed-derived account
          // exists, and a codex that ends an import with NO `isPrime` row at
          // all relocates its master silently (hazard H2's anchor).
          isPrime:
            account.isPrime ?? refreshed?.isPrime ?? replaced?.isPrime ?? isFirst,
          parentSeedId: cleanedParentSeedId,
          // CHAIN STATE on a refresh: skip-not-drop field by field, not merely
          // by key presence. The spread above already protects fields the
          // incoming row omits — but an OBSERVATIONAL row always carries
          // `guard: null` and `stoaChainLedger: null`
          // (`OBSERVATIONAL_OURO_ACCOUNT_FIELDS`), which are the two fields
          // that decide `canControl` and `canSpend` and have NO other source
          // for an added-by-address account. So re-pasting the same address to
          // relabel it used to reset both to null: the row reverted to "still
          // reading from chain" and dropped out of all three patron pools.
          // A non-null incoming value still wins — that is a fresher fact.
          guard: account.guard ?? refreshed?.guard ?? null,
          stoaChainLedger:
            account.stoaChainLedger ?? refreshed?.stoaChainLedger ?? null,
        };
        const next = [
          ...existing.filter((a) => a.id !== enriched.id && a.id !== replacedId),
          enriched,
        ];
        set({ ouroAccounts: next });
        // Auto-activate first account if none is selected — but NEVER an
        // observational one (hazard H5): making a keyless row the active
        // account for every surface at once is not a selection the user made.
        if (!incomingObservational && get().activeOuroAccountId === null) {
          set({ activeOuroAccountId: enriched.id });
        }
        /**
         * The REPLACE path's guard-rebind, the twin of the one the refresh
         * path gets for free by reusing the existing row's id: a replaced row
         * is DELETED, and the seed-derived row keeps its own new id, so every
         * pointer that named the watched row named a row that no longer
         * exists. `useActiveWallet` then resolved null and the header read
         * "— none —" with the account sitting right there, holding real key
         * material; `describeCodexMasterSeed` reported a face established
         * against a deleted account. The auto-activate above cannot cover it,
         * being gated on `activeOuroAccountId === null` — which is exactly
         * what it is not when it names the row just removed.
         */
        let masterPointerMoved = false;
        if (replacedId !== undefined) {
          if (get().activeOuroAccountId === replacedId) {
            set({ activeOuroAccountId: enriched.id });
          }
          const master = get().codexMasterSeed;
          if (master?.ouroAccountId === replacedId) {
            // Written directly rather than through `setCodexMasterSeed`,
            // which would record the old id in `formerOuroAccountIds` and
            // paint a FORMER-master designation: the master account did not
            // change here, only the row id that carries it.
            set({ codexMasterSeed: { ...master, ouroAccountId: enriched.id } });
            masterPointerMoved = true;
          }
        }
        await persistAndTouch((a) =>
          masterPointerMoved
            ? a.saveAll(buildFullSnapshot(get()))
            : a.saveOuroAccounts(next),
        );
      },

      async addObservationalOuroAccount({ address, name }: AddObservationalOuroAccountArgs) {
        // The OBSERVABLE gate, not the general parser: it adds the one policy
        // rule this flow carries (no APOLLO — see that function's own doc) and
        // passes the general parser's four rejection sentences through
        // verbatim. The add form calls the SAME function, so it can never
        // accept a string this action would refuse.
        const parsed = parseObservableOuronetAccountAddress(address);
        if (!parsed.ok) {
          // The validator's `reason` is already the sentence the form renders;
          // rewording it here would give one rejection two spellings.
          throw new CodexInvalidAddressError(parsed.reason);
        }

        // Spread the parser's whole answer MINUS its discriminant, rather than
        // copying `isSmart`/`originCurve` across by hand: everything the
        // address encodes reaches the row, and anything the table learns to
        // read later arrives here without an edit (or fails to compile).
        const { ok: _ok, ...fromAddress } = parsed;
        const trimmedName = name?.trim();
        const account: IOuroAccount = {
          ...OBSERVATIONAL_OURO_ACCOUNT_FIELDS,
          ...fromAddress,
          id: newId(),
          version: NEW_OURO_ACCOUNT_VERSION[parsed.originCurve],
          name: trimmedName || truncatedAddressName(parsed.address),
          // Through this store's OWN canonical form, even though the parser's
          // output already is it: this is the exact string `addOuroAccount`'s
          // address guard dedups on, so the two spellings cannot drift.
          address: normalizeOuroAddress(parsed.address),
        };

        // THROUGH `addOuroAccount`, never around it: that action owns the
        // one-directional address guard (hazard H1) and the
        // auto-prime/auto-activate suppression (H5). A direct `set()` here
        // would silently drop both.
        await get().actions.addOuroAccount(account);
      },

      async updateOuroAccount(account: IOuroAccount) {
        const next = get().ouroAccounts.map((a) =>
          a.id === account.id ? { ...a, ...account } : a
        );
        set({ ouroAccounts: next });
        await persistAndTouch((a) => a.saveOuroAccounts(next));
      },

      async deleteOuroAccount(id: string) {
        const target = get().ouroAccounts.find((a) => a.id === id);
        /**
         * The account face's delete guard, stated ONCE — `ouronetAccountLock`
         * — in the same move `deleteStoaChainSeed` and `deleteArweaveSeed`
         * already make, so the medallion that hides this control and the
         * refusal cannot drift (parity:
         * tests/state-locked-entities-parity.test.ts).
         *
         * Two rules are unchanged and simply live inside the predicate now,
         * in this exact order:
         *
         *  1. `isPrime` (spec §B2);
         *  2. the non-removable-account invariant
         *     (docs/work/arweave-non-removable-account/design.md) — a
         *     LOCAL-FLAG-ONLY, synchronous check with no network access. A
         *     known-true flag blocks deletion unconditionally and has no
         *     override (the `allowDeletingArweaveEncryptedAccounts` UiSettings
         *     override only ever suppresses the separate chain-query safety
         *     net in codex-arweave, never this local check).
         *
         * THE THIRD is new, and closes the account-face twin of the hole
         * `deleteStoaChainSeed` had: `codexMasterSeed.ouroAccountId`, the
         * codex's settled Codex Ouronet Master. `isPrime` did not cover it —
         * that flag only reaches the master when the migration's Write 1
         * promotes it, and `ensurePrimeSeedAccountPairingAndPromote` REFUSES
         * to run on an already-aligned codex (:2702), so on exactly the
         * codices that ran the wizard late the flag stays with the legacy
         * account and the master carries nothing. Deleting it left
         * `codexMasterSeed` naming an account that no longer exists while
         * `describeCodexMasterSeed` still reported that face established.
         *
         * `state-locked-entities-parity.test.ts` had this listed as a
         * UI-level widening *"so that closing one of them later is a
         * deliberate edit to this table and not a silent surprise"*; this is
         * that edit. Not seal-gated, for the reason spelled out in full on
         * `deleteStoaChainSeed`: a designation follows the seal, a REFUSAL
         * follows the row, and the finalize→Apply window is where a
         * half-finished migration is most likely to be poked at. The
         * `isCodexIdHalf` input is deliberately NOT supplied — the store has
         * no CodexID knowledge, and it stays the UI-level widening it is.
         */
        const accountLock = ouronetAccountLock(target, {
          masterAccountId: get().codexMasterSeed?.ouroAccountId,
        });
        if (accountLock) {
          if (accountLock.reason === "arweave-encryption-upload") {
            throw new CodexArweaveEncryptionProtectedError(id);
          }
          // `codex-prime-account` and `settled-master-account` alike:
          // `CodexPrimeProtectedError`'s own message already says "is the
          // Codex Ouronet Master account and cannot be deleted".
          throw new CodexPrimeProtectedError(id);
        }
        const next = get().ouroAccounts.filter((a) => a.id !== id);
        set({ ouroAccounts: next });
        if (get().activeOuroAccountId === id) {
          // Hazard H2: deleting the active account must not re-activate an
          // OBSERVATIONAL row (added by address, possibly keyless) while a
          // seed-derived one exists. `ignorePrimeFlag` keeps this fallback
          // purely positional, exactly as the raw `next[0]` was — the one
          // behaviour change is the exclusion.
          set({
            activeOuroAccountId:
              resolveMasterOuronetAccount(next, null, { ignorePrimeFlag: true })?.id ??
              null,
          });
        }
        await persistAndTouch((a) => a.saveOuroAccounts(next));
      },

      async markOuroAccountEncryptedArweaveUpload(id: string) {
        const next = get().ouroAccounts.map((a) =>
          a.id === id ? { ...a, hasEncryptedArweaveUpload: true } : a
        );
        set({ ouroAccounts: next });
        await persistAndTouch((a) => a.saveOuroAccounts(next));
      },

      async promoteSeedAndAccountToPrime(seedId: string, accountId: string) {
        // Lock-in rule (legacy-prime-migration/design.md "The lock-in
        // rule") — checked FIRST, before any other validation/mutation.
        // Once a codex is aligned, its Prime Ouronet Account and Prime
        // Chainweb Seed can never change again; re-derived eligibility is
        // never recomputed here, only this recorded, stamped fact is read.
        if (get().primeAlignment === "aligned") {
          throw new CodexError(
            "this codex's Prime trio is already locked — promoteSeedAndAccountToPrime refuses once aligned"
          );
        }
        // Validate first — zero mutation on any failure (mirrors the
        // existingPrime pre-flight style of addStoaChainSeed/addOuroAccount).
        const targetSeed = get().kadenaSeeds.find((s) => s.id === seedId);
        if (!targetSeed) {
          throw new CodexError(
            `promoteSeedAndAccountToPrime: no StoaChain seed with id "${seedId}" exists.`
          );
        }
        const targetAccount = get().ouroAccounts.find((a) => a.id === accountId);
        if (!targetAccount) {
          throw new CodexError(
            `promoteSeedAndAccountToPrime: no ouro account with id "${accountId}" exists.`
          );
        }
        // The causal link must already be true — this action promotes an
        // existing, already-correctly-derived pair; it does not establish
        // the derivation relationship itself.
        if (targetAccount.parentSeedId !== seedId) {
          throw new CodexError(
            `promoteSeedAndAccountToPrime: ouro account "${accountId}" is not ` +
              `derived from seed "${seedId}" (its parentSeedId is ` +
              `"${targetAccount.parentSeedId ?? "undefined"}"). This action only ` +
              `promotes an already-correctly-derived seed+account pair.`
          );
        }

        // Build both next collections in local vars first, then commit both
        // in ONE set() call — mirrors kickstartCodex's atomic in-memory
        // commit discipline (one state transition, one persisted snapshot,
        // never two sequential updates that could leave an inconsistent
        // intermediate state observable).
        const nextSeeds = get().kadenaSeeds.map((s) => {
          if (s.id === seedId) return s.isPrime ? s : { ...s, isPrime: true };
          return s.isPrime ? { ...s, isPrime: false } : s;
        });
        const nextAccounts = get().ouroAccounts.map((a) => {
          if (a.id === accountId) return a.isPrime ? a : { ...a, isPrime: true };
          return a.isPrime ? { ...a, isPrime: false } : a;
        });

        set({ kadenaSeeds: nextSeeds, ouroAccounts: nextAccounts });
        await persistAndTouch(async (a) => {
          await a.saveStoaChainSeeds(nextSeeds);
          await a.saveOuroAccounts(nextAccounts);
        });
      },

      async ensurePrimeSeedAccountPairingAndPromote(
        accountId: string,
        derivation: {
          bitString: string;
          words?: readonly string[];
          method: "stoic-dalos" | "advanced-native";
        }
      ) {
        // Step 1 — the SAME lock-in refusal promoteSeedAndAccountToPrime
        // itself leads with, checked first, zero mutation.
        if (get().primeAlignment === "aligned") {
          throw new CodexError(
            "this codex's Prime trio is already locked — " +
              "ensurePrimeSeedAccountPairingAndPromote refuses once aligned"
          );
        }

        // Step 2 — resolve the target account.
        const targetAccount = get().ouroAccounts.find((a) => a.id === accountId);
        if (!targetAccount) {
          throw new CodexError(
            `ensurePrimeSeedAccountPairingAndPromote: no ouro account with id "${accountId}" exists.`
          );
        }

        // Step 4 (computed ahead of step 3 — needed either way, whether a
        // seed ends up getting created or an existing one is reused).
        // `nativeSeedType` only matters for "advanced-native"; chosen off
        // the target account's own known word origin (mirrors
        // `SeedWordsTab.tsx`'s own `createWalletPairFromMnemonic` seedType
        // selection — "12-words" -> chainweaver, "24-words" -> koala).
        const nativeSeedType: SeedType =
          targetAccount.originSeedTab === "24-words" ? "koala" : "chainweaver";
        let paymentPublicKey: string;
        let guardPublicKey: string;
        if (derivation.method === "stoic-dalos") {
          paymentPublicKey = deriveStoaDalosKeypairAtIndex(derivation.bitString, 0).publicKey;
          guardPublicKey = deriveStoaDalosKeypairAtIndex(derivation.bitString, 1).publicKey;
        } else {
          const mnemonic = (derivation.words ?? []).join(" ");
          const pos0 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
            mnemonic, mnemonic, 0, nativeSeedType
          );
          const pos1 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
            mnemonic, mnemonic, 1, nativeSeedType
          );
          paymentPublicKey = pos0.publicKey;
          guardPublicKey = pos1.publicKey;
        }

        // Step 3 — reuse the account's own parentSeedId if it already
        // points at a real seed; otherwise create + link a new one.
        const pairedSeed = targetAccount.parentSeedId
          ? get().kadenaSeeds.find((s) => s.id === targetAccount.parentSeedId)
          : undefined;
        let seedId: string;
        if (pairedSeed) {
          seedId = pairedSeed.id;
        } else {
          const ck = get().actions.getPassword();
          const seedType: SeedType = derivation.method === "stoic-dalos" ? "stoic" : nativeSeedType;
          const newSeed: IStoaChainSeed = {
            id: newId(),
            version: "1.0",
            index: 0,
            // Same persistence shape `CreateStoaChainSeedModal.tsx`'s
            // `finalizeStoicSeed` already uses: the derived bitstring
            // itself is `secret` (one-way — there's no deriving back from
            // it to words), `wordsSecret` is a SEPARATE encrypted pass,
            // only present when the real words are actually known.
            secret: await encryptStringV2(derivation.bitString, ck),
            wordsSecret:
              derivation.words && derivation.words.length > 0
                ? await encryptStringV2(derivation.words.join(" "), ck)
                : undefined,
            seedType,
            main: seedType === "stoic" ? paymentPublicKey : `k:${paymentPublicKey}`,
            createdAt: new Date().toISOString(),
            accounts: [
              {
                index: 0,
                publicKey: paymentPublicKey,
                derivationPath:
                  seedType === "stoic" ? "m'/44'/626'/0'" : "m/44'/626'/0'/0/0",
              },
              {
                index: 1,
                publicKey: guardPublicKey,
                derivationPath:
                  seedType === "stoic" ? "m'/44'/626'/1'" : "m/44'/626'/0'/0/1",
              },
            ],
          };
          await get().actions.addStoaChainSeed(newSeed);
          await get().actions.updateOuroAccount({
            ...targetAccount,
            parentSeedId: newSeed.id,
          });
          seedId = newSeed.id;
        }

        // Step 5 — sweepNeeded is false only when the account's CURRENT
        // guard already is exactly this keys-all pair.
        const derivedKeys = new Set([paymentPublicKey, guardPublicKey]);
        const guard = targetAccount.guard;
        const guardMatches =
          guard !== null &&
          guard.pred === "keys-all" &&
          guard.keys.length === derivedKeys.size &&
          guard.keys.every((k) => derivedKeys.has(k));
        const guardRotationNeeded = !guardMatches;

        // Step 6 — ALWAYS promote.
        //
        // CORRECTED (owner, 2026-10-30). This used to promote only when the
        // guard already matched, and the consequence was severe: a legacy
        // codex's on-chain guard does not match until a rotation happens,
        // which is the very thing migrating is for — so the account was
        // never promoted, and since eligibility reads the PRIME account's
        // bitstring and the PRIME ArWeave address, eligibility could never
        // be reached on exactly the codices that needed it.
        //
        // Promotion is STRUCTURAL and codex-local. Rotating the on-chain
        // guard is a separate, optional act (stage 3A), and asset movement
        // is another (stage 3B). Neither determines eligibility:
        // `checkArweaveRestoreEligibility` compares a derived ArWeave
        // address against the stored prime one and reads nothing from chain.
        await get().actions.promoteSeedAndAccountToPrime(seedId, accountId);

        // Step 7. `guardRotationNeeded` is now INFORMATION for the caller —
        // "your chosen keys are not yet the ones on chain" — not a gate.
        return { guardRotationNeeded, seedId };
      },

      // ----- address book -----

      async addAddressBookEntry(entry: AddressBookEntry) {
        const next = [
          ...get().addressBook.filter((e) => e.id !== entry.id),
          entry,
        ];
        set({ addressBook: next });
        await persistAndTouch((a) => a.saveAddressBook(next));
      },

      async updateAddressBookEntry(
        id: string,
        updates: Partial<Omit<AddressBookEntry, "id" | "createdAt">>
      ) {
        const now = new Date().toISOString();
        const next = get().addressBook.map((e) =>
          e.id === id ? { ...e, ...updates, updatedAt: now } : e
        );
        set({ addressBook: next });
        await persistAndTouch((a) => a.saveAddressBook(next));
      },

      async deleteAddressBookEntry(id: string) {
        const next = get().addressBook.filter((e) => e.id !== id);
        set({ addressBook: next });
        await persistAndTouch((a) => a.saveAddressBook(next));
      },

      // ----- watch list -----

      async addWatchListEntry(entry: WatchListEntry) {
        const next = [
          ...get().watchList.filter((e) => e.id !== entry.id),
          entry,
        ];
        set({ watchList: next });
        await persistAndTouch((a) => a.saveWatchList(next));
      },

      async deleteWatchListEntry(id: string) {
        const next = get().watchList.filter((e) => e.id !== id);
        set({ watchList: next });
        await persistAndTouch((a) => a.saveWatchList(next));
      },

      // ----- UI settings -----

      async updateUiSettings(patch: Partial<UiSettings>) {
        const next: UiSettings = { ...get().uiSettings, ...patch };
        set({ uiSettings: next });
        await persistAndTouch((a) => a.saveUiSettings(next));
      },

      // ----- consumer settings registry -----

      getConsumerSettings(name: string): IConsumerSettings | null {
        return get().consumerSettings[name] ?? null;
      },

      async updateConsumerSettings(entry: IConsumerSettings) {
        // Validation (cheap-first): name shape, then schema-downgrade.
        if (!CONSUMER_NAME_RE.test(entry.consumerName)) {
          throw new CodexConsumerSettingsError(
            "invalid-consumer-name",
            `consumerName=${JSON.stringify(entry.consumerName)}`
          );
        }
        const existing = get().consumerSettings[entry.consumerName];
        if (existing && entry.schemaVersion < existing.schemaVersion) {
          throw new CodexConsumerSettingsError(
            "schema-downgrade",
            `existing=${existing.schemaVersion}, attempted=${entry.schemaVersion}`
          );
        }

        // Server-stamp lastUpdatedAt so it is a trustworthy last-write marker;
        // the caller-supplied value is intentionally overridden.
        const stamped: IConsumerSettings = {
          ...entry,
          lastUpdatedAt: new Date().toISOString(),
        };
        // Object spread preserves every other consumer's entry verbatim.
        const next = {
          ...get().consumerSettings,
          [stamped.consumerName]: stamped,
        };
        set({ consumerSettings: next });
        await persistAndTouch((a) => a.saveConsumerSettings(next));
      },

      // ----- codex identity (v0.3.0+) -----

      getCodexIdentity(): ICodexIdentity | null {
        // `?? null` coalesce at the read boundary: state slot is undefined for
        // legacy/fresh codices, the public contract is null. Non-cloning —
        // short-circuits to the underlying immutable slot.
        return get().codexIdentity ?? null;
      },

      buildRegisterCodexIdentityTx(opts: {
        patron: string;
        executor: string;
        registeredBy: string;
      }): UnsignedPactTx {
        const identity = get().codexIdentity;
        if (!identity) {
          throw new CodexIdentityError("missing-codex-identity");
        }
        // Reuses the exactly-one-active-guard integrity defense.
        const guardPub = get().actions.getCodexGuardPublic();
        if (!guardPub) {
          throw new CodexGuardError("missing-codex-guard");
        }
        // Confirmed-live mainnet signature (design.md's "Fixed, unambiguously"
        // section): 7 positional args, composite codex-id via
        // `identity.formatted` (the contract's own `"₱.STANDARD-payload:Π.
        // SMART-payload"` composite shape) as arg 3, guard keyset as arg 6.
        // registeredBy is unconditional — a real Pact call has no optional
        // trailing argument.
        const args: unknown[] = [
          opts.patron,
          opts.executor,
          identity.formatted,
          identity.standardPublicKey,
          identity.smartPublicKey,
          { keys: [guardPub], pred: "keys-all" },
          opts.registeredBy,
        ];
        return {
          module: "ouronet-ns.CODEX",
          function: "A_RegisterCodexIdentity",
          args,
        };
      },

      async ensureMasterSeedDictionaryBadge() {
        const identity = get().codexIdentity;
        // No identity yet — legacy v0.2 or pre-kickstart. Nothing to compute.
        if (identity === undefined) return null;

        // Already computed — return the cached value verbatim, no re-decrypt.
        if (identity.masterSeedDictionaries !== undefined) {
          return identity.masterSeedDictionaries;
        }

        const cache = get().passwordCache;
        const now = Date.now();
        if (!cache || cache.expiresAt <= now) {
          // Locked — absent, or TTL-expired (same expiry check as
          // getPassword() above; a stale cache must not be treated as a
          // live one). The caller retries after unlock; never throws,
          // never mutates — same "can't invent an expectation it does not
          // have" discipline as the rekey guard's password-cache read above.
          return null;
        }
        const password = cache.value;

        try {
          const plain = await smartDecrypt(identity.encryptedSeedWords, password);

          // seedWordsPayload (encryption.ts) wraps non-"words" modes as
          // `JSON.stringify({mode, value})`; the "words" mode leaves the raw
          // space-separated string untouched, which is never valid JSON (a
          // bare string containing spaces fails JSON.parse). So: parses to an
          // object carrying `mode` → wrapped non-word payload; anything else
          // (JSON.parse throws, or parses to something else entirely) → the
          // raw words string.
          let isWrappedNonWords = false;
          try {
            const parsed: unknown = JSON.parse(plain);
            isWrappedNonWords =
              typeof parsed === "object" && parsed !== null && "mode" in (parsed as Record<string, unknown>);
          } catch {
            isWrappedNonWords = false;
          }

          const computed: { koala: boolean; chainweaver: boolean } | null = isWrappedNonWords
            ? null
            : { koala: await isKoalaMnemonic(plain), chainweaver: await isChainweaverMnemonic(plain) };

          // TOCTOU guard: the two awaits above (smartDecrypt, then the
          // mnemonic checks) give a concurrent resetCodex() a window to
          // clear codexIdentity out from under this call. Re-check against
          // the SAME identity captured at entry — by its stable
          // encryptedSeedWords field, since resetCodex() replaces the whole
          // slot rather than mutating it in place — before persisting. If
          // it changed or vanished, discard the computed result instead of
          // resurrecting a stale/malformed codexIdentity.
          const liveIdentity = get().codexIdentity;
          if (liveIdentity === undefined || liveIdentity.encryptedSeedWords !== identity.encryptedSeedWords) {
            return null;
          }

          set({ codexIdentity: { ...liveIdentity, masterSeedDictionaries: computed } });
          await persistAndTouch((a) => a.saveCodexIdentity(get().codexIdentity));
          return computed;
        } catch {
          // Documented "never throws" contract (useCodexIdentity.ts's own
          // doc comment on this action) — any decrypt/classify failure
          // resolves null instead of rejecting.
          return null;
        }
      },

      // ----- active selection (no persistence — runtime only) -----

      setActiveStoaChainWallet(id: string | null) {
        set({ activeStoaChainWalletId: id });
      },

      setActiveOuroAccount(id: string | null) {
        set({ activeOuroAccountId: id });
      },

      // ----- meta -----

      markDirty() {
        set({ dirty: true });
      },

      clearDirty() {
        set({ dirty: false });
      },

      async setSchemaVersion(v: number) {
        const adapter = get().adapter;
        if (!adapter) {
          throw new Error("Codex store has no adapter wired.");
        }
        await adapter.setSchemaVersion(v);
        set({ schemaVersion: v });
      },

      async migrateToCurrent() {
        const state = get();
        const adapter = state.adapter;
        if (!adapter) {
          throw new Error("Codex store has no adapter wired.");
        }

        // Build a CodexSnapshot from the current in-memory state. Every field
        // on CodexSnapshot MUST be included; future phases adding a snapshot
        // field must extend this builder (cascade rule — see init's builder).
        const current: CodexSnapshotWithPrimeAlignment = {
          kadenaSeeds: state.kadenaSeeds,
          ouroAccounts: state.ouroAccounts,
          pureKeypairs: state.pureKeypairs,
          addressBook: state.addressBook,
          watchList: state.watchList,
          uiSettings: state.uiSettings,
          consumerSettings: state.consumerSettings,
          // Source from live store state so a migration that touches
          // codexIdentity (e.g. Phase 8's flow) sees the real identity, not
          // undefined. Without this the runner would receive stale input and
          // the subsequent saveAll could overwrite the on-disk identity.
          codexIdentity: state.codexIdentity,
          // Live seeds, same reason as codexIdentity: the saveAll below writes
          // whatever this builder produced.
          arweaveSeeds: state.arweaveSeeds,
          // Live foreign-chain keyring, same reason as arweaveSeeds: omitting
          // it here would make the saveAll below wipe the on-disk foreignKeys
          // shard (LocalStorageCodexAdapter.saveAll writes
          // `snapshot.foreignKeys ?? []` unconditionally).
          foreignKeys: state.foreignKeys,
          schemaVersion: state.schemaVersion,
          // Source from live store state, same reason as codexIdentity above:
          // a future Topic 2 migration that touches Codex_Shape_Version
          // should see the real live value, not a stale one.
          Codex_Shape_Version: state.Codex_Shape_Version,
          // Per-codex eligibility-shape marker — same cascade rule as every
          // other field above (see CodexSnapshotWithPrimeAlignment).
          primeAlignment: state.primeAlignment,
          lastUpdatedAt: state.lastUpdatedAt,
          lastUpdatedDevice: state.lastUpdatedDevice,
        };

        const migrated = applyMigrations(
          current,
          SCHEMA_MIGRATIONS,
          CURRENT_SCHEMA_VERSION
        );

        if (migrated.schemaVersion === current.schemaVersion) {
          // No migration applied — nothing to set, nothing to persist.
          return;
        }

        set({
          kadenaSeeds: migrated.kadenaSeeds,
          ouroAccounts: migrated.ouroAccounts,
          pureKeypairs: migrated.pureKeypairs,
          addressBook: migrated.addressBook,
          watchList: migrated.watchList,
          uiSettings: migrated.uiSettings,
          // Reflect a migration that synthesizes/transforms the registry; v0.2
          // codices coalesce to {}.
          consumerSettings: migrated.consumerSettings ?? {},
          // Reflect a migration that synthesizes/transforms codexIdentity;
          // value-type slot stays undefined-typed (getter coalesces to null).
          codexIdentity: migrated.codexIdentity,
          arweaveSeeds: migrated.arweaveSeeds ?? [],
          foreignKeys: migrated.foreignKeys ?? [],
          schemaVersion: migrated.schemaVersion,
          // Reflect a migration that synthesizes/transforms it; same
          // read-from-migrated reasoning as codexIdentity above.
          Codex_Shape_Version: migrated.Codex_Shape_Version,
          lastUpdatedAt: migrated.lastUpdatedAt,
          lastUpdatedDevice: migrated.lastUpdatedDevice,
        });

        // Best-effort persist per design — swallow failures.
        try {
          await adapter.saveAll(migrated);
        } catch {
          // swallow — next successful save picks up the migrated shape.
        }
      },

      async stampPrimeAlignmentAligned() {
        // Idempotent no-op: already aligned, nothing to set or persist.
        if (get().primeAlignment === "aligned") return;
        set({ primeAlignment: "aligned" });
        await persistAndTouch((a) =>
          a.saveAll(buildForeignKeySnapshot(get(), get().foreignKeys))
        );
      },
    };

    return {
      ...initialState,
      actions,
    };
  });
}

/** Quiet the lint about unused requireUnlocked — kept available for the
 *  Phase 5 hooks (useSignTransaction, useGetKeypair) which need to gate
 *  on unlock state. Will be referenced from src/hooks/* once Phase 5
 *  lands; exporting from the store makes that wiring clean. */
export function _internal_requireUnlocked(
  store: UseBoundStore<StoreApi<CodexStoreState>>,
  operation: string
): string {
  const cache = store.getState().passwordCache;
  const now = Date.now();
  if (!cache || cache.expiresAt <= now) {
    throw new CodexLockedError(operation);
  }
  return cache.value;
}

/** Helper exported for hooks that need to detect a wrong password — e.g.
 *  useCodexAuth.authenticate may want to attempt decryption of a known
 *  encrypted secret to validate the password before caching it. The store
 *  itself doesn't enforce password correctness (that's a crypto operation
 *  the hooks own); this export ties the error class to the store layer
 *  for consistent imports. */
export { CodexPasswordError };
