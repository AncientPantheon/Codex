/**
 * Export → live-snapshot transform — the exact REVERSE of `buildBackupPayload`'s
 * snapshot→export field mapping (`packages/codex-ui/src/hooks/useCodexBackup.ts:104-127`,
 * mirrored by `buildSnapshotFromState` at :183-214). Nothing in this codebase
 * turns a parsed export back into a live-codex-shaped snapshot today — this
 * is the first.
 *
 * Field mapping (reverse of `buildBackupPayload`):
 *   - `kadenaWallets` → `kadenaSeeds`
 *   - `ouronetWallets` → `ouroAccounts`
 *   - `foreignKeys` (the `{ schemaVersion, keys }` BLOCK) → unwrapped back to
 *     the bare `keys` array a live codex's `foreignKeys` slice actually is
 *     (`buildBackupPayload` reads `snapshot.foreignKeys` as a bare array and
 *     the writer, `buildCodexExport`, is what wraps it into a block on the
 *     way out — this undoes exactly that wrap).
 *   - `pureKeypairs` / `arweaveSeeds` / `watchList` — bare arrays on both
 *     sides already; the only change on restore is defaulting an OMITTED
 *     export field to `[]`. A live codex always carries these four fields
 *     (`foreignKeys` included) as arrays, never `undefined` — propagating
 *     `undefined` into any of them would hand the store a snapshot shape it
 *     has never otherwise seen.
 *   - `addressBook` / `uiSettings` — pass through unchanged.
 *   - `Codex_Shape_Version` / `masterKeyLocks` / `codexMasterSeed` /
 *     `migrationProgress` — pass through unchanged, staying genuinely
 *     OPTIONAL (an export that never had one of these must not fabricate
 *     one on restore).
 *   - `consumerSettings` / `codexIdentity` — NEVER present in an export (a
 *     deliberate privacy decision — see `codec.ts`'s own `codexIdentity`
 *     allow-list comment and `buildSnapshotFromState`'s doc comment). Always
 *     `{}` / `undefined` here, never fabricated from anything else the
 *     export carries.
 *   - `schemaVersion` — the AT-REST ENCRYPTION schema of the secret blobs is
 *     device-local and, by design, never travels in the export (see
 *     `PlaintextCodex.schemaVersion`'s own doc comment) — there is nothing
 *     to restore it FROM. Defaults to `0`, mirroring this package's own
 *     "freshly-arrived, not yet device-stamped" sentinel
 *     (`adapters/types.ts`'s `emptySnapshotBase`), not a fabricated "current"
 *     value this module has no authority to name.
 *   - `lastUpdatedAt` — stamped fresh (`new Date().toISOString()`) at call
 *     time, i.e. the moment of import. NEVER carried over from the export's
 *     own `exportedAt` (which records when the ORIGINAL backup was made, not
 *     when this restore happened).
 *   - `lastUpdatedDevice` — the caller's own `opts.lastUpdatedDevice` (the
 *     device performing the restore, not whatever the export recorded —
 *     the export doesn't carry this field at all, it is device-local).
 *
 * Accepts ONLY a `"1.3"` export. The two-DEK backup envelope this transform
 * serves only ever wraps an export built from a live, current-shape codex —
 * a `"1.2"` input is a shape this function never had fields for and must
 * never guess at; it throws rather than silently defaulting.
 */

import { CodexError } from "./errors.js";
import type {
  ArweaveSeedEntry,
  CodexExportV1_2,
  CodexExportV1_3,
  WatchListEntry,
} from "./types.js";
import type { ForeignKeyEntry } from "./foreignKeys.js";
import type { PureKeypairEntry } from "./pureKeypairs.js";
import type { MasterKeyLock } from "./masterKeyLocks.js";

export interface RestoredCodexSnapshotFields<
  KS, OA, AB, UI,
  PK = PureKeypairEntry, AS = ArweaveSeedEntry, WL = WatchListEntry,
> {
  kadenaSeeds: KS[];
  ouroAccounts: OA[];
  pureKeypairs: PK[];
  addressBook: AB[];
  watchList: WL[];
  uiSettings: UI;
  foreignKeys: ForeignKeyEntry[];
  arweaveSeeds: AS[];
  /** Never present in an export (a deliberate privacy decision — codec.ts's
   *  own codexIdentity allow-list comment) — always {} here, never
   *  fabricated from anything else in the export. */
  consumerSettings: Record<string, never>;
  /** Same reason, always undefined. */
  codexIdentity: undefined;
  schemaVersion: number;
  lastUpdatedAt: string | null;
  lastUpdatedDevice: "dev" | "main";
  Codex_Shape_Version?: string;
  masterKeyLocks?: readonly MasterKeyLock[];
  codexMasterSeed?: CodexExportV1_3<KS, OA, AB, UI>["codexMasterSeed"];
  migrationProgress?: CodexExportV1_3<KS, OA, AB, UI>["migrationProgress"];
}

/**
 * The exact reverse of `buildBackupPayload`'s snapshot→export field mapping:
 * `kadenaWallets`→`kadenaSeeds`, `ouronetWallets`→`ouroAccounts`, the
 * `foreignKeys` block unwrapped back to its bare `keys` array, every
 * optional export field defaulted to `[]` (arrays) when absent — never
 * `undefined` propagated into a snapshot field a live codex always has as
 * an array. Accepts ONLY a `"1.3"` export (the two-DEK backup envelope only
 * ever wraps an export built from a live, current-shape codex — a `"1.2"`
 * input throws rather than guessing at fields that export shape never had).
 */
export function buildSnapshotFromRestoredExport<KS, OA, AB, UI>(
  parsed: CodexExportV1_2<KS, OA, AB, UI> | CodexExportV1_3<KS, OA, AB, UI>,
  opts: { lastUpdatedDevice: "dev" | "main" },
): RestoredCodexSnapshotFields<KS, OA, AB, UI> {
  if (parsed.version !== "1.3") {
    throw new CodexError(
      `buildSnapshotFromRestoredExport: unsupported version "${String(parsed.version)}" — ` +
        `restore requires a "1.3" export`,
    );
  }

  return {
    kadenaSeeds: parsed.kadenaWallets,
    ouroAccounts: parsed.ouronetWallets,
    pureKeypairs: parsed.pureKeypairs ?? [],
    addressBook: parsed.addressBook,
    watchList: parsed.watchList ?? [],
    uiSettings: parsed.uiSettings,
    foreignKeys: parsed.foreignKeys?.keys ?? [],
    arweaveSeeds: parsed.arweaveSeeds ?? [],
    consumerSettings: {},
    codexIdentity: undefined,
    schemaVersion: 0,
    lastUpdatedAt: new Date().toISOString(),
    lastUpdatedDevice: opts.lastUpdatedDevice,
    Codex_Shape_Version: parsed.Codex_Shape_Version,
    masterKeyLocks: parsed.masterKeyLocks,
    codexMasterSeed: parsed.codexMasterSeed,
    migrationProgress: parsed.migrationProgress,
  };
}
