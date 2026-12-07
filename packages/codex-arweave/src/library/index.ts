/**
 * Library SUBPATH barrel for @ancientpantheon/codex-arweave.
 *
 * The SEPARATE (N-07) Library persistence layer: the `LibraryStore` seam, its
 * two reference impls (Memory for node/tests, IndexedDB for the browser — the
 * node SQLite impl is deferred), and the shared constants. EXPLICIT NAMED
 * exports only (never `export *`) so the public surface is auditable.
 *
 * The composition flows (`uploadAndTrack`/`pollStatus`/`openUrl`) and the
 * rebuild-from-chain self-heal (`rebuildLibrary`) are added to this barrel by a
 * later task; this barrel is the import site for the store seam + impls today.
 * The root `src/index.ts` aggregation is owned by that later task.
 */

export { MemoryLibraryStore } from "./memoryStore.js";
export {
  IndexedDBLibraryStore,
  type OpenIndexedDBLibraryStoreOptions,
} from "./indexedDbStore.js";
export {
  SqliteLibraryStore,
  type OpenSqliteLibraryStoreOptions,
} from "./sqliteStore.js";
export {
  MANIFEST_CONTENT_TYPE,
  UPLOAD_PERMANENCE_WARNING,
} from "./constants.js";
export type {
  LibraryStore,
  LibraryEntry,
  LibraryStatus,
} from "./types.js";

// ----- composition flows + rebuild-from-chain (E-07 / E-08) -----

export { uploadAndTrack, backupCodexToLibrary, pollStatus, openUrl } from "./flow.js";
// The pre-post round-trip self-check's own refusal error: a caller (the
// backup button's catch -> error UI) can distinguish "this envelope would not
// have restored, so nothing was posted" from an ordinary upload/network
// failure, which are genuinely different situations for a user to act on.
export { BackupEnvelopeSelfCheckError } from "./flow.js";
export type { BackupFeeCapQuote } from "./flow.js";

// ----- RESTORE. Built and unit-tested since the dual-key envelope landed,
// but exported from nothing and called by nothing, which made it
// unreachable: no restore flow could be written against it without reaching
// into `library/flow.js` directly. Exporting it is what makes the second
// unlock path (the Codex Stoic Identity's Standard-Apollo half) buildable at
// all. NOTE this unlocks a backup you have ALREADY LOCATED — locating one
// still requires the Master Seed; see docs/work/arweave-identity-restore.
export {
  restoreCodexFromBackupEnvelope,
  determineBackupSourceRouting,
  BackupPinRequiredError,
  BackupSourceNotUsedError,
} from "./flow.js";
export type {
  RestoreCodexFromBackupEnvelopeOptions,
  BackupUnlockSource,
  BackupSourceRouting,
} from "./flow.js";
export type {
  UploadAndTrackOptions,
  BackupCodexToLibraryOptions,
  PollStatusOptions,
  OpenUrlOptions,
} from "./flow.js";
export { rebuildLibrary, rebuildLibraryForAllOwners } from "./rebuild.js";
export type {
  RebuildLibraryOptions,
  RebuildLibraryForAllOwnersOptions,
  OwnerRebuildProgress,
  MultiOwnerRebuildProgress,
} from "./rebuild.js";

// ----- chain-query safety net (`arweave-non-removable-account` T3) -----

export { checkAccountEncryptedArweaveUploads } from "./checkEncryptionSafety.js";
export type { CheckAccountEncryptedArweaveUploadsOptions } from "./checkEncryptionSafety.js";

// The permaweb's own record of an owner's codex backups — reused by both
// `RestoreCodexWizard` and the permaweb upload-history view, so the two can
// never disagree about what exists on the network.
export { findCodexBackupUploads, type CodexBackupUploadMatch } from "./findCodexBackupUploads.js";
