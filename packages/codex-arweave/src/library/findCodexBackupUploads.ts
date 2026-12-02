/**
 * `findCodexBackupUploads` — the Codex-specific findability function layered
 * over `queryOwnerUploads` (`permaweb-restore-findability` T3).
 *
 * Calls `queryOwnerUploads` (the owner-filter-mandatory, anti-tag-forgery-
 * audited primitive) UNMODIFIED with its default `opts`, then filters its
 * already-fully-tagged results to `Codex-Category: codex-backup` CLIENT-SIDE
 * — this function changes no security-sensitive query behavior, it only
 * narrows what's already returned.
 *
 * Sorts newest-confirmed-first by `timestamp` DESC, DEFENSIVELY — even
 * though T1 already asks the gateway for `sort: HEIGHT_DESC`, this function
 * never trusts that a gateway honored it. `timestamp: null` (an unconfirmed
 * transaction) sorts LAST, never first: an unconfirmed upload is not "the
 * newest confirmed backup".
 */

import { queryOwnerUploads, type GatewayPool } from "@ancientpantheon/arweave-core";

// Local constants — the SAME convention already used identically in
// `LibraryArea.tsx` (`CODEX_BACKUP_CATEGORY`) and `CodexBackupHistoryArea.tsx`
// (`TAG_CODEX_CATEGORY`/`CODEX_BACKUP_CATEGORY`). Not a new shared export.
const TAG_CODEX_CATEGORY = "Codex-Category";
const CODEX_BACKUP_CATEGORY = "codex-backup";

export interface CodexBackupUploadMatch {
  id: string;
  tags: ReadonlyArray<{ name: string; value: string }>;
  /** Unix seconds, or `null` for an unconfirmed transaction (sorts last,
   *  never first — an unconfirmed upload is not "the newest confirmed
   *  backup"). */
  timestamp: number | null;
}

/**
 * Every `Codex-Category: codex-backup` upload for `ownerAddress`, newest-
 * confirmed first.
 */
export async function findCodexBackupUploads(
  pool: GatewayPool,
  ownerAddress: string,
): Promise<CodexBackupUploadMatch[]> {
  const records = await queryOwnerUploads(pool, ownerAddress);
  const matches: CodexBackupUploadMatch[] = records
    .filter((record) =>
      record.tags.some(
        (tag) => tag.name === TAG_CODEX_CATEGORY && tag.value === CODEX_BACKUP_CATEGORY,
      ),
    )
    .map((record) => ({
      id: record.id,
      tags: record.tags,
      timestamp: record.timestamp,
    }));
  // Sort by PRESENCE first, never by coalescing `null` to a numeric
  // sentinel — `parsePage` only type-checks `timestamp` (never range-checks
  // it), so a misbehaving gateway could report a confirmed record with a
  // timestamp at or below any chosen sentinel, which would tie with or
  // outrank a genuinely unconfirmed (`null`) record under a `?? sentinel`
  // comparator (review finding, permaweb-restore-findability).
  return matches.sort((a, b) => {
    if (a.timestamp === null && b.timestamp === null) return 0;
    if (a.timestamp === null) return 1;
    if (b.timestamp === null) return -1;
    return b.timestamp - a.timestamp;
  });
}
