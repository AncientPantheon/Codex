/**
 * `recordMigrationSelection` and the SEAL — the one migration writer that
 * un-sealed a sealed codex, on disk.
 *
 * ## What it did
 *
 * It rebuilt `migrationProgress` from scratch (store.ts), carrying forward
 * `startedAt`, `committed` and `execution` — and nothing else:
 *
 *   const next: MigrationProgress = {
 *     stage: "selection",
 *     startedAt: current?.startedAt ?? now,
 *     updatedAt: now,
 *     selection,
 *     ...(current?.committed ? { committed: current.committed } : {}),
 *     ...(current?.execution ? { execution: current.execution } : {}),
 *   };
 *
 * So `appliedAt` — which IS the seal (`isMigrationSealed` is exactly
 * `Boolean(progress?.appliedAt)`) — and `pending` (which carries
 * `finalizedAt`, and whose presence is what offers Apply at all) were
 * dropped, `stage` was forced back to `"selection"`, and the result was
 * PERSISTED. Every other writer of this row (`beginMigrationCommit`,
 * `recordMigrationCommit`, `recordMigrationExecutionStep`, `sealMigration`)
 * spreads `...current`; `recordMigrationPending` rebuilds too but refuses
 * once sealed. This was the sole outlier.
 *
 * Reaching the wizard's review step completes the selection, which fires
 * `recordSelectionIfComplete` → this action — so ORDINARY NAVIGATION erased
 * the seal. Two consequences: every seal-gated designation (the golden
 * master, the "Former …" names, the lock medallions) reverted to the legacy
 * positional arrangement, and Apply became offerable again on a codex that
 * had already applied — a SECOND displacement, which the owner's own
 * invariant forbids (*"displacements can only happen once, because only once
 * we can apply the pending settings"*).
 *
 * ## Why an early RETURN and not `recordMigrationPending`'s throw
 *
 * `recordMigrationPending` throws because it is an explicit user action that
 * REPLACES the plan. This one is incidental, and the evidence is in its only
 * production caller (`LegacyPrimeMigrationWizard.tsx`, not modified here):
 *
 *  - it is fired from the account/payment/guard `onChoose` handlers, i.e.
 *    from ordinary clicking and navigation on a codex that may already be
 *    sealed — the measured case these sibling tests describe;
 *  - the call site is `void actions.recordMigrationSelection(selection)
 *    .catch(() => {})`, with the comment *"A failed record must never block
 *    the user from continuing: the row is a convenience for resuming, not a
 *    precondition for migrating."* A throw is therefore swallowed: it would
 *    communicate nothing to anyone while leaving the action's contract
 *    hostile to a hub consumer that does not wrap it.
 *
 * And there is genuinely nothing to record: a sealed row's selection is the
 * historical record of what WAS applied. The store's own idiom for an
 * incidental writer with nothing to do is the early return
 * (`beginMigrationCommit`, `recordMigrationCommit`, `completeMigration` all
 * do exactly this), so that is what this uses.
 */

import { describe, it, expect, vi } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter, CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import { isMigrationSealed, hasMigrationPending } from "@ancientpantheon/codex-core";
import type { MigrationProgress, MigrationSelection } from "@ancientpantheon/codex-core";

const SELECTION: MigrationSelection = {
  account: { kind: "existing", accountId: "ouro-7" },
  payment: { kind: "stoic-dalos-position-0" },
  guard: { kind: "recommended-single-key" },
  derivationMethod: "stoic-dalos",
};

/** What reaching the review step records: a DIFFERENT selection, which is
 *  what gets past the equality gate. */
const OTHER_SELECTION: MigrationSelection = { ...SELECTION, guard: { kind: "keep" } };

const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-01T11:00:00.000Z",
  selection: SELECTION,
  committed: { seedId: "kseed-master", rowWritten: true },
  pending: {
    finalizedAt: "2026-11-01T10:30:00.000Z",
    accountId: "ouro-master",
    seedId: "kseed-master",
  },
  appliedAt: "2026-11-01T11:00:00.000Z",
};

async function storeWith(progress?: MigrationProgress) {
  const snap: CodexSnapshot = {
    ...emptySnapshot("dev"),
    schemaVersion: 1,
    ...(progress ? { migrationProgress: progress } : {}),
  };
  const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll(snap);
  const s = createCodexStore();
  await s.getState().actions.init(adapter, "dev");
  return { s, adapter };
}

describe("recordMigrationSelection on a SEALED codex", () => {
  it("leaves the seal, the stage and the applied plan exactly as they were", async () => {
    const { s } = await storeWith(SEALED);
    expect(isMigrationSealed(s.getState().migrationProgress)).toBe(true);

    await s.getState().actions.recordMigrationSelection(OTHER_SELECTION);

    const row = s.getState().migrationProgress;
    expect(row?.appliedAt).toBe(SEALED.appliedAt);
    expect(isMigrationSealed(row)).toBe(true);
    expect(row?.stage).toBe("done");
    // `pending` carries `finalizedAt` AND is what `hasMigrationPending`
    // reads, so dropping it erased the record of what was applied too.
    expect(row?.pending).toEqual(SEALED.pending);
    // Still sealed, so Apply is still NOT on offer — no second displacement.
    expect(hasMigrationPending(row)).toBe(false);
    // The selection is the historical record of what WAS applied; the new
    // choice must not overwrite it.
    expect(row?.selection).toEqual(SELECTION);
  });

  it("does not persist an un-sealed row — on-disk is where the loss was permanent", async () => {
    // The in-memory check above would pass a fix that forgot the adapter
    // write, and a reload would then resurrect the un-sealed row.
    const { s, adapter } = await storeWith(SEALED);
    const spy = vi.spyOn(adapter, "saveAll");

    await s.getState().actions.recordMigrationSelection(OTHER_SELECTION);

    const persisted = (await adapter.loadAll()).migrationProgress;
    expect(persisted?.appliedAt).toBe(SEALED.appliedAt);
    expect(isMigrationSealed(persisted)).toBe(true);
    expect(persisted?.stage).toBe("done");
    expect(persisted?.pending).toEqual(SEALED.pending);
    expect(persisted?.selection).toEqual(SELECTION);
    // Nothing to record means nothing to write: a sealed row must not even
    // bump `lastUpdatedAt` and mark the codex dirty, the same discipline the
    // equality gate already enforces.
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("does not reject — the caller swallows errors, so a throw would say nothing", async () => {
    const { s } = await storeWith(SEALED);
    await expect(
      s.getState().actions.recordMigrationSelection(OTHER_SELECTION),
    ).resolves.toBeUndefined();
  });
});

describe("recordMigrationSelection on an UNSEALED codex is unchanged", () => {
  it("records a first selection at stage 'selection'", async () => {
    const { s, adapter } = await storeWith();
    await s.getState().actions.recordMigrationSelection(SELECTION);

    const row = s.getState().migrationProgress;
    expect(row?.stage).toBe("selection");
    expect(row?.selection).toEqual(SELECTION);
    expect((await adapter.loadAll()).migrationProgress?.selection).toEqual(SELECTION);
  });

  it("keeps the equality gate — an identical re-record never touches the adapter", async () => {
    const { s, adapter } = await storeWith();
    await s.getState().actions.recordMigrationSelection(SELECTION);
    const spy = vi.spyOn(adapter, "saveAll");
    await s.getState().actions.recordMigrationSelection({ ...SELECTION });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("still rebuilds a FINALIZED-but-unapplied row back to stage 'selection'", async () => {
    // Byte-identical to today, deliberately: the fix is the seal, and
    // widening it to protect an unsealed `pending` would change what a
    // re-run of stage 1 does to a plan the user is in the middle of
    // re-deciding. Recorded here so the next reader sees it is a choice.
    const unsealed: MigrationProgress = {
      stage: "committing",
      startedAt: "2026-11-01T09:00:00.000Z",
      updatedAt: "2026-11-01T10:30:00.000Z",
      selection: SELECTION,
      committed: { seedId: "kseed-master" },
      pending: { finalizedAt: "2026-11-01T10:30:00.000Z", accountId: "ouro-master" },
    };
    const { s } = await storeWith(unsealed);

    await s.getState().actions.recordMigrationSelection(OTHER_SELECTION);

    const row = s.getState().migrationProgress;
    expect(row?.stage).toBe("selection");
    expect(row?.selection).toEqual(OTHER_SELECTION);
    expect(row?.startedAt).toBe(unsealed.startedAt);
    expect(row?.committed).toEqual(unsealed.committed);
    expect(row?.pending).toBeUndefined();
    expect(isMigrationSealed(row)).toBe(false);
  });
});
