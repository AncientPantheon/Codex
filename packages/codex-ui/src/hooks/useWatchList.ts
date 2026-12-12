/**
 * useWatchList — CRUD over the codex watchlist.
 *
 * Watchlist entries are read-only observation targets: address + label
 * + type, no keys. Distinct from address book (which is for transfer
 * recipients). Spec §C5 / §2.5.
 *
 * Note: spec §5.2 doesn't list useWatchList — Phase 5 codified its
 * inclusion (the store actions already exist, parity is the goal,
 * and watchlist management would otherwise be inaccessible through
 * the public hooks surface). See Phase 5 commit notes.
 *
 * Backup format: watchList DOES round-trip via the v1.2 codex backup.
 * This comment used to say the opposite, and that was true when it was
 * written: the reader had no `watchList` allow-list entry, and a watched
 * address silently vanished across an export+reimport. It was allow-listed
 * alongside the other keyrings when that incident was fixed (see the
 * allow-list in `codex-ouronet/src/state/store.ts`), but this note was
 * never updated — and a consumer read it as a reason to store observational
 * accounts elsewhere. Do not reintroduce the claim without re-reading the
 * codec.
 */

import { useCodexStore } from "../provider/index.js";
import type { WatchListEntry } from "@ancientpantheon/codex-ouronet/types";

export interface WatchListView {
  entries: WatchListEntry[];
  addEntry: (entry: WatchListEntry) => Promise<void>;
  deleteEntry: (id: string) => Promise<void>;
}

export function useWatchList(): WatchListView {
  const store = useCodexStore();
  const entries = store((s) => s.watchList);
  const actions = store((s) => s.actions);

  return {
    entries,
    addEntry: actions.addWatchListEntry,
    deleteEntry: actions.deleteWatchListEntry,
  };
}
