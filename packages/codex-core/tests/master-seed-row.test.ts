/**
 * The Codex Master Seed row — the codex's record of which three entities are
 * the three faces of its one seed.
 */

import { describe, it, expect } from "vitest";
import {
  describeCodexMasterSeed,
  recordFormerMasterIds,
  isFormerMasterAccount,
  isFormerMasterArweaveSeed,
  isFormerMasterChainwebSeed,
  isLegacyPrimeAccount,
} from "../src/codex/masterSeed.js";
import type { CodexMasterSeed } from "../src/codex/masterSeed.js";
import type { MigrationProgress } from "../src/codex/migrationProgress.js";
import { serializeCodex, deserializeCodex } from "../src/codex/codec.js";
import type { PlaintextCodex } from "../src/codex/types.js";

// `Required` deliberately: adding a field to `CodexMasterSeed` without adding
// it here stops compiling, which is what keeps the "linkage ONLY" key-set
// guard below exhaustive instead of frozen at the shape of the day it was
// written.
const full: Required<CodexMasterSeed> = {
  ouroAccountId: "ouro-1",
  chainwebSeedId: "seed-1",
  arweaveSeedId: "arw-1",
  establishedAt: "2026-10-28T10:00:00.000Z",
  formerOuroAccountIds: ["ouro-0"],
  formerChainwebSeedIds: ["seed-0"],
  formerArweaveSeedIds: ["arw-0"],
  legacyPrimeOuroAccountId: "ouro-0",
};

describe("describeCodexMasterSeed", () => {
  it("reports all three faces established on a complete row", () => {
    expect(describeCodexMasterSeed(full)).toEqual({
      ouronet: true, chainweb: true, arweave: true, complete: true,
    });
  });

  it("reports the ArWeave face absent WITHOUT calling the row incomplete nonsense", () => {
    // The ArWeave derivation is RSA-4096 and happens separately, so a codex
    // with two faces settled is a normal intermediate state, not corruption.
    const { arweaveSeedId, ...twoFaces } = full;
    void arweaveSeedId;
    expect(describeCodexMasterSeed(twoFaces)).toEqual({
      ouronet: true, chainweb: true, arweave: false, complete: false,
    });
  });

  it("reports every face absent for a codex that has no row at all", () => {
    // A never-migrated codex is a normal state, not an error.
    expect(describeCodexMasterSeed(undefined)).toEqual({
      ouronet: false, chainweb: false, arweave: false, complete: false,
    });
  });

  it("treats an empty id as absent rather than established", () => {
    expect(describeCodexMasterSeed({ ...full, arweaveSeedId: "" }).arweave).toBe(false);
  });
});

describe("the row carries linkage ONLY", () => {
  it("has no field that could hold words, a bitstring or a secret", () => {
    // A second at-rest copy of key material would drift from the first and
    // would have to be re-keyed in lockstep on every password change.
    const keys = Object.keys(full);
    expect(keys.sort()).toEqual(
      [
        "arweaveSeedId",
        "chainwebSeedId",
        "establishedAt",
        "formerArweaveSeedIds",
        "formerChainwebSeedIds",
        "formerOuroAccountIds",
        "legacyPrimeOuroAccountId",
        "ouroAccountId",
      ],
    );
    for (const k of keys) {
      expect(k).not.toMatch(/secret|words|bitstring|private|mnemonic/i);
    }
  });
});

// --------------------------------------------------------------------
// The former-master history. Nothing in the codex used to record WHO the
// master was before it moved: `setCodexMasterSeed` overwrote the id in place,
// so "Former Codex Ouronet Master" / "Former Master ArWeave Seed" could not be
// derived from anything that existed. These ids are that record, following
// `IPureKeypair.wasCodexGuard`'s "stored forever" discipline.
// --------------------------------------------------------------------

const settled: CodexMasterSeed = {
  ouroAccountId: "ouro-1",
  chainwebSeedId: "seed-1",
  arweaveSeedId: "arw-1",
  establishedAt: "2026-10-28T10:00:00.000Z",
};

describe("recordFormerMasterIds", () => {
  it("records NO former ids for a first-ever settlement", () => {
    // A codex settling its master for the first time displaced nobody. An
    // empty array here would make every fresh codex claim a history it does
    // not have, and would defeat `setCodexMasterSeed`'s no-change
    // short-circuit by writing a row that differs only by two empty arrays.
    const recorded = recordFormerMasterIds(undefined, settled);
    expect(recorded.formerOuroAccountIds).toBeUndefined();
    expect(recorded.formerArweaveSeedIds).toBeUndefined();
    expect("formerOuroAccountIds" in recorded).toBe(false);
    expect("formerArweaveSeedIds" in recorded).toBe(false);
  });

  it("appends exactly the OUTGOING account id, never the incoming one", () => {
    const moved = recordFormerMasterIds(settled, { ...settled, ouroAccountId: "ouro-2" });
    expect(moved.formerOuroAccountIds).toEqual(["ouro-1"]);
    expect(moved.ouroAccountId).toBe("ouro-2");
  });

  it("appends the outgoing ArWeave seed id on an ArWeave handover", () => {
    const moved = recordFormerMasterIds(settled, { ...settled, arweaveSeedId: "arw-2" });
    expect(moved.formerArweaveSeedIds).toEqual(["arw-1"]);
  });

  it("keeps the two faces' histories separate", () => {
    // The Ouronet account and the ArWeave seed move at different moments
    // (the ArWeave derivation is a separate RSA-4096 step). An account
    // handover that touched the seed history would make a seed that never
    // moved read as "Former Master ArWeave Seed".
    const accountMoved = recordFormerMasterIds(settled, { ...settled, ouroAccountId: "ouro-2" });
    expect(accountMoved.formerArweaveSeedIds).toBeUndefined();
    const seedMoved = recordFormerMasterIds(settled, { ...settled, arweaveSeedId: "arw-2" });
    expect(seedMoved.formerOuroAccountIds).toBeUndefined();
  });

  it("accumulates both displaced holders across two moves, most recent LAST", () => {
    const first = recordFormerMasterIds(settled, { ...settled, ouroAccountId: "ouro-2" });
    const second = recordFormerMasterIds(first, { ...first, ouroAccountId: "ouro-3" });
    expect(second.formerOuroAccountIds).toEqual(["ouro-1", "ouro-2"]);
  });

  it("records nothing when the row is re-set to the SAME ids", () => {
    // Re-finalizing an unsealed codex re-writes the row with the same faces;
    // that is not a handover and must not grow the history.
    const resaved = recordFormerMasterIds(settled, { ...settled });
    expect(resaved.formerOuroAccountIds).toBeUndefined();
    expect(resaved.formerArweaveSeedIds).toBeUndefined();
  });

  it("does not duplicate an id that is already in the history", () => {
    // Handing the role BACK and forth (A -> B -> A -> B) must not grow the
    // list without bound, and must not list A twice.
    const toB = recordFormerMasterIds(settled, { ...settled, ouroAccountId: "ouro-2" });
    const backToA = recordFormerMasterIds(toB, { ...toB, ouroAccountId: "ouro-1" });
    expect(backToA.formerOuroAccountIds).toEqual(["ouro-1", "ouro-2"]);
    const toBAgain = recordFormerMasterIds(backToA, { ...backToA, ouroAccountId: "ouro-2" });
    expect(toBAgain.formerOuroAccountIds).toEqual(["ouro-1", "ouro-2"]);
  });

  it("records the displaced seed when the ArWeave face is CLEARED, not replaced", () => {
    const cleared = recordFormerMasterIds(settled, {
      ouroAccountId: settled.ouroAccountId,
      chainwebSeedId: settled.chainwebSeedId,
      establishedAt: settled.establishedAt,
    });
    expect(cleared.formerArweaveSeedIds).toEqual(["arw-1"]);
  });

  it("returns the next row UNCHANGED (same object) when there is nothing to record", () => {
    // `setCodexMasterSeed` compares the merged row against the stored one to
    // decide whether to write at all; a fresh object that merely looks the
    // same is fine for that comparison, but handing back the identical row
    // keeps the no-op path provably allocation-free and side-effect-free.
    const next = { ...settled };
    expect(recordFormerMasterIds(settled, next)).toBe(next);
  });

  it("appends the outgoing Chainweb seed id on a seed handover", () => {
    // The Chainweb face was the ONE face with no former-holder history, so a
    // displaced master seed could not read "Former Master Chainweb Seed" even
    // in principle - nothing recorded that it had ever held the role.
    const handover = recordFormerMasterIds(settled, { ...settled, chainwebSeedId: "seed-2" });
    expect(handover.formerChainwebSeedIds).toEqual(["seed-1"]);
    expect(handover.chainwebSeedId).toBe("seed-2");
  });

  it("never records the seed that is CURRENTLY the master as a former one", () => {
    // Only the OUTGOING id is a former holder. A first-ever settlement and a
    // re-save of the same row both displaced nobody; recording the incoming
    // id would make the live master read as its own predecessor.
    expect(recordFormerMasterIds(undefined, settled).formerChainwebSeedIds).toBeUndefined();
    expect("formerChainwebSeedIds" in recordFormerMasterIds(undefined, settled)).toBe(false);
    const resaved = recordFormerMasterIds(settled, { ...settled });
    expect(resaved.formerChainwebSeedIds).toBeUndefined();
    const handover = recordFormerMasterIds(settled, { ...settled, chainwebSeedId: "seed-2" });
    expect(handover.formerChainwebSeedIds).not.toContain("seed-2");
  });

  it("does not duplicate a Chainweb seed id already in the history", () => {
    // Same append-and-dedupe rule as the other two faces, because it is the
    // same `appendDisplaced` - handing the role back and forth must not grow
    // the list without bound.
    const toB = recordFormerMasterIds(settled, { ...settled, chainwebSeedId: "seed-2" });
    const backToA = recordFormerMasterIds(toB, { ...toB, chainwebSeedId: "seed-1" });
    expect(backToA.formerChainwebSeedIds).toEqual(["seed-1", "seed-2"]);
    const toBAgain = recordFormerMasterIds(backToA, { ...backToA, chainwebSeedId: "seed-2" });
    expect(toBAgain.formerChainwebSeedIds).toEqual(["seed-1", "seed-2"]);
  });

  it("keeps the Chainweb history separate from the other two faces", () => {
    // The three faces move at different moments. An account handover that
    // touched the seed history would make a seed that never moved read as
    // "Former Master Chainweb Seed".
    const accountMoved = recordFormerMasterIds(settled, { ...settled, ouroAccountId: "ouro-2" });
    expect(accountMoved.formerChainwebSeedIds).toBeUndefined();
    const seedMoved = recordFormerMasterIds(settled, { ...settled, chainwebSeedId: "seed-2" });
    expect(seedMoved.formerOuroAccountIds).toBeUndefined();
    expect(seedMoved.formerArweaveSeedIds).toBeUndefined();
  });

  it("carries a Chainweb history the caller already supplied, and appends to it", () => {
    const imported: CodexMasterSeed = { ...settled, formerChainwebSeedIds: ["seed-0"] };
    const moved2 = recordFormerMasterIds(imported, { ...imported, chainwebSeedId: "seed-2" });
    expect(moved2.formerChainwebSeedIds).toEqual(["seed-0", "seed-1"]);
  });

  it("carries a history the caller already supplied, and appends to it", () => {
    // Restore/import paths hand over a row that ALREADY has a history. It is
    // the base to append to, not something to overwrite.
    const imported: CodexMasterSeed = { ...settled, formerOuroAccountIds: ["ouro-0"] };
    const moved = recordFormerMasterIds(imported, { ...imported, ouroAccountId: "ouro-2" });
    expect(moved.formerOuroAccountIds).toEqual(["ouro-0", "ouro-1"]);
  });
});

// --------------------------------------------------------------------
// `legacyPrimeOuroAccountId` — WRITE-ONCE. The wizard is re-runnable, and
// every run executes Write 2, so the account carrying `isPrime` before a
// RETRY's promotion is the previous CANDIDATE, not the owner's original
// kickstart prime. A capture that re-ran each finalize would therefore record
// the wrong account, and since the promotion destroys the evidence, that
// error would be unrecoverable. Hence the carry-forward below: the first
// recorded id wins over every later one, forever.
// --------------------------------------------------------------------

describe("recordFormerMasterIds carries legacyPrimeOuroAccountId write-once", () => {
  it("records the field on the FIRST write that names one", () => {
    const first = recordFormerMasterIds(undefined, {
      ...settled,
      legacyPrimeOuroAccountId: "ouro-legacy",
    });
    expect(first.legacyPrimeOuroAccountId).toBe("ouro-legacy");
  });

  it("does NOT overwrite it when a second write names a different legacy id", () => {
    // The wizard's Retry path: this run reads the PREVIOUS CANDIDATE as the
    // outgoing prime. The owner's original kickstart account must win.
    const first = recordFormerMasterIds(undefined, {
      ...settled,
      legacyPrimeOuroAccountId: "ouro-legacy",
    });
    const second = recordFormerMasterIds(first, {
      ...settled,
      ouroAccountId: "ouro-3",
      legacyPrimeOuroAccountId: "ouro-candidate-2",
    });
    expect(second.legacyPrimeOuroAccountId).toBe("ouro-legacy");
  });

  it("preserves it across a write that omits it entirely", () => {
    // Every ordinary `setCodexMasterSeed` merge (an ArWeave face arriving
    // later, a re-save) goes through here carrying no legacy id at all.
    const first = recordFormerMasterIds(undefined, {
      ...settled,
      legacyPrimeOuroAccountId: "ouro-legacy",
    });
    const later = recordFormerMasterIds(first, { ...settled, arweaveSeedId: "arw-9" });
    expect(later.legacyPrimeOuroAccountId).toBe("ouro-legacy");
  });

  it("leaves a row that never had one WITHOUT the key", () => {
    // Same discipline as the former-id histories: a key that would be
    // `undefined` stays absent, so `setCodexMasterSeed`'s JSON.stringify
    // no-change short-circuit still sees two identical rows.
    const row = recordFormerMasterIds(settled, { ...settled });
    expect("legacyPrimeOuroAccountId" in row).toBe(false);
  });

  it("returns the next row by IDENTITY when the legacy id is unchanged", () => {
    // The no-change short-circuit depends on this; a carry-forward that
    // always rebuilt the row would defeat it.
    const prev: CodexMasterSeed = { ...settled, legacyPrimeOuroAccountId: "ouro-legacy" };
    const next = { ...settled, legacyPrimeOuroAccountId: "ouro-legacy" };
    expect(recordFormerMasterIds(prev, next)).toBe(next);
  });

  it("treats an empty previous id as NOT set, so a real id can still land", () => {
    // A falsy id is a half-written value, not an identity — the same reading
    // `resolveMasterOuronetAccount` gives a falsy settled id.
    const prev: CodexMasterSeed = { ...settled, legacyPrimeOuroAccountId: "" };
    const next = recordFormerMasterIds(prev, {
      ...settled,
      legacyPrimeOuroAccountId: "ouro-legacy",
    });
    expect(next.legacyPrimeOuroAccountId).toBe("ouro-legacy");
  });

  it("does not disturb the former-id histories it shares the function with", () => {
    const moved = recordFormerMasterIds(
      { ...settled, legacyPrimeOuroAccountId: "ouro-legacy" },
      { ...settled, ouroAccountId: "ouro-2" }
    );
    expect(moved.formerOuroAccountIds).toEqual(["ouro-1"]);
    expect(moved.legacyPrimeOuroAccountId).toBe("ouro-legacy");
  });
});

// --------------------------------------------------------------------
// The derived "Former ..." predicates. Design: "the designation follows the
// SEAL, not the finalize" — `codexMasterSeed` is written at finalize and is
// re-writable while unsealed, whereas `migrationProgress.appliedAt` is
// monotone and permanent.
// --------------------------------------------------------------------

const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: "2026-11-18T09:00:00.000Z",
  updatedAt: "2026-11-18T10:00:00.000Z",
  appliedAt: "2026-11-18T11:00:00.000Z",
};

const UNSEALED: MigrationProgress = {
  stage: "committing",
  startedAt: "2026-11-18T09:00:00.000Z",
  updatedAt: "2026-11-18T10:00:00.000Z",
};

const moved: CodexMasterSeed = {
  ...settled,
  ouroAccountId: "ouro-2",
  chainwebSeedId: "seed-2",
  arweaveSeedId: "arw-2",
  formerOuroAccountIds: ["ouro-1"],
  formerChainwebSeedIds: ["seed-1"],
  formerArweaveSeedIds: ["arw-1"],
  legacyPrimeOuroAccountId: "ouro-legacy",
};

describe("isFormerMasterAccount", () => {
  it("is true for the displaced account on a SEALED codex", () => {
    expect(isFormerMasterAccount("ouro-1", moved, SEALED)).toBe(true);
  });

  it("is false for the CURRENT master, even when its id is in the history", () => {
    // The role can come back (A -> B -> A). The history is append-only, so
    // without this the current master would render both "Codex Ouronet
    // Master" and "Former Codex Ouronet Master" at once.
    const returned: CodexMasterSeed = {
      ...moved,
      ouroAccountId: "ouro-1",
      formerOuroAccountIds: ["ouro-1", "ouro-2"],
    };
    expect(isFormerMasterAccount("ouro-1", returned, SEALED)).toBe(false);
    expect(isFormerMasterAccount("ouro-2", returned, SEALED)).toBe(true);
  });

  it("is false for an account that never held the role", () => {
    expect(isFormerMasterAccount("ouro-9", moved, SEALED)).toBe(false);
  });

  it("is false on a finalized-but-UNAPPLIED codex", () => {
    // The row exists the moment finalize writes it, but Apply is the lock-in.
    expect(isFormerMasterAccount("ouro-1", moved, UNSEALED)).toBe(false);
    expect(isFormerMasterAccount("ouro-1", moved, undefined)).toBe(false);
    expect(isFormerMasterAccount("ouro-1", moved, null)).toBe(false);
  });

  it("is false on a codex with no master row at all", () => {
    expect(isFormerMasterAccount("ouro-1", undefined, SEALED)).toBe(false);
    expect(isFormerMasterAccount("ouro-1", null, SEALED)).toBe(false);
  });

  it("is false for an absent or empty id rather than matching an empty history entry", () => {
    const withBlank = { ...moved, formerOuroAccountIds: [""] };
    expect(isFormerMasterAccount("", withBlank, SEALED)).toBe(false);
    expect(isFormerMasterAccount(undefined, withBlank, SEALED)).toBe(false);
  });

  it("does not read the ArWeave history", () => {
    expect(isFormerMasterAccount("arw-1", moved, SEALED)).toBe(false);
  });
});

describe("isFormerMasterArweaveSeed", () => {
  it("is true for the displaced seed on a SEALED codex", () => {
    expect(isFormerMasterArweaveSeed("arw-1", moved, SEALED)).toBe(true);
  });

  it("is false for the CURRENT master seed, even when its id is in the history", () => {
    const returned: CodexMasterSeed = {
      ...moved,
      arweaveSeedId: "arw-1",
      formerArweaveSeedIds: ["arw-1", "arw-2"],
    };
    expect(isFormerMasterArweaveSeed("arw-1", returned, SEALED)).toBe(false);
    expect(isFormerMasterArweaveSeed("arw-2", returned, SEALED)).toBe(true);
  });

  it("is false for a seed that never held the role", () => {
    expect(isFormerMasterArweaveSeed("arw-9", moved, SEALED)).toBe(false);
  });

  it("is false on a finalized-but-UNAPPLIED codex", () => {
    expect(isFormerMasterArweaveSeed("arw-1", moved, UNSEALED)).toBe(false);
    expect(isFormerMasterArweaveSeed("arw-1", moved, undefined)).toBe(false);
  });

  it("is false on a codex with no master row at all", () => {
    expect(isFormerMasterArweaveSeed("arw-1", undefined, SEALED)).toBe(false);
  });

  it("does not read the account history", () => {
    expect(isFormerMasterArweaveSeed("ouro-1", moved, SEALED)).toBe(false);
  });
});

describe("isFormerMasterChainwebSeed", () => {
  it("is true for the displaced seed on a SEALED codex", () => {
    expect(isFormerMasterChainwebSeed("seed-1", moved, SEALED)).toBe(true);
  });

  it("is false for the CURRENT master seed, even when its id is in the history", () => {
    // The role can come back. The history is append-only, so without this
    // the master seed would read as both the master and its own predecessor.
    const returned: CodexMasterSeed = {
      ...moved,
      chainwebSeedId: "seed-1",
      formerChainwebSeedIds: ["seed-1", "seed-2"],
    };
    expect(isFormerMasterChainwebSeed("seed-1", returned, SEALED)).toBe(false);
    expect(isFormerMasterChainwebSeed("seed-2", returned, SEALED)).toBe(true);
  });

  it("is false for a seed that never held the role", () => {
    expect(isFormerMasterChainwebSeed("seed-9", moved, SEALED)).toBe(false);
  });

  it("is false on a finalized-but-UNAPPLIED codex", () => {
    // The row exists the moment finalize writes it, and finalize is
    // re-writable while unsealed; Apply is the lock-in.
    expect(isFormerMasterChainwebSeed("seed-1", moved, UNSEALED)).toBe(false);
    expect(isFormerMasterChainwebSeed("seed-1", moved, undefined)).toBe(false);
    expect(isFormerMasterChainwebSeed("seed-1", moved, null)).toBe(false);
  });

  it("is false on a codex with no master row at all", () => {
    expect(isFormerMasterChainwebSeed("seed-1", undefined, SEALED)).toBe(false);
    expect(isFormerMasterChainwebSeed("seed-1", null, SEALED)).toBe(false);
  });

  it("is false for an absent or empty id rather than matching an empty history entry", () => {
    const withBlank = { ...moved, formerChainwebSeedIds: [""] };
    expect(isFormerMasterChainwebSeed("", withBlank, SEALED)).toBe(false);
    expect(isFormerMasterChainwebSeed(undefined, withBlank, SEALED)).toBe(false);
    expect(isFormerMasterChainwebSeed(null, withBlank, SEALED)).toBe(false);
  });

  it("does not read the account or ArWeave histories", () => {
    // Three ids, three faces, one row: a predicate that read the wrong list
    // would hand a seed designation to an account and vice versa.
    expect(isFormerMasterChainwebSeed("ouro-1", moved, SEALED)).toBe(false);
    expect(isFormerMasterChainwebSeed("arw-1", moved, SEALED)).toBe(false);
    expect(isFormerMasterAccount("seed-1", moved, SEALED)).toBe(false);
    expect(isFormerMasterArweaveSeed("seed-1", moved, SEALED)).toBe(false);
  });
});

describe("isLegacyPrimeAccount", () => {
  it("is true for the recorded legacy prime on a SEALED codex", () => {
    expect(isLegacyPrimeAccount("ouro-legacy", moved, SEALED)).toBe(true);
  });

  it("is false on a finalized-but-UNAPPLIED codex", () => {
    // Owner: "Only when sealing we get to see the new designations." The row
    // is written at finalize and is re-writable while unsealed; only
    // `appliedAt` is monotone and permanent.
    expect(isLegacyPrimeAccount("ouro-legacy", moved, UNSEALED)).toBe(false);
  });

  it("fails CLOSED on absent or null progress", () => {
    expect(isLegacyPrimeAccount("ouro-legacy", moved, undefined)).toBe(false);
    expect(isLegacyPrimeAccount("ouro-legacy", moved, null)).toBe(false);
  });

  it("is false for the account that currently HOLDS the master role", () => {
    // A finalize that re-confirmed the sitting master displaced nobody; were
    // the two ever to coincide, the row would otherwise render as both the
    // master and its own predecessor at once.
    const selfConfirmed: CodexMasterSeed = {
      ...settled,
      legacyPrimeOuroAccountId: settled.ouroAccountId,
    };
    expect(isLegacyPrimeAccount(settled.ouroAccountId, selfConfirmed, SEALED)).toBe(false);
  });

  it("is false for any other account, and for a row that recorded none", () => {
    expect(isLegacyPrimeAccount("ouro-9", moved, SEALED)).toBe(false);
    expect(isLegacyPrimeAccount("ouro-1", settled, SEALED)).toBe(false);
    expect(isLegacyPrimeAccount("ouro-1", undefined, SEALED)).toBe(false);
    expect(isLegacyPrimeAccount("ouro-1", null, SEALED)).toBe(false);
  });

  it("is false for an absent or empty id rather than matching an empty record", () => {
    // An unidentifiable account must not inherit someone else's designation.
    const blank: CodexMasterSeed = { ...moved, legacyPrimeOuroAccountId: "" };
    expect(isLegacyPrimeAccount("", blank, SEALED)).toBe(false);
    expect(isLegacyPrimeAccount(undefined, blank, SEALED)).toBe(false);
    expect(isLegacyPrimeAccount(null, moved, SEALED)).toBe(false);
  });

  it("does not read the append-only former-id history", () => {
    // That list accumulates wizard CANDIDATES; only this field is the one
    // real displacement. "ouro-1" sits in `moved.formerOuroAccountIds`.
    expect(isFormerMasterAccount("ouro-1", moved, SEALED)).toBe(true);
    expect(isLegacyPrimeAccount("ouro-1", moved, SEALED)).toBe(false);
  });
});

describe("the history travels in the codex EXPORT", () => {
  it("survives a serialize -> deserialize round trip intact", () => {
    // Same omission class as the dropped `foreignKeys`, `arweaveSeeds` and
    // `watchList` shards: a writer that enumerated the row's fields instead
    // of passing the object through would silently drop the history, and the
    // former designations would vanish on re-import with nothing to catch it.
    const codex: PlaintextCodex = {
      kadenaWallets: [],
      ouronetWallets: [],
      addressBook: [],
      pureKeypairs: [],
      uiSettings: {},
      schemaVersion: 1,
      lastUpdatedAt: null,
      lastUpdatedDevice: "dev",
      codexMasterSeed: moved,
    };
    const parsed = deserializeCodex(serializeCodex(codex)) as {
      codexMasterSeed?: CodexMasterSeed;
    };
    expect(parsed.codexMasterSeed).toEqual(moved);
    expect(parsed.codexMasterSeed?.formerOuroAccountIds).toEqual(["ouro-1"]);
    expect(parsed.codexMasterSeed?.formerArweaveSeedIds).toEqual(["arw-1"]);
    expect(parsed.codexMasterSeed?.formerChainwebSeedIds).toEqual(["seed-1"]);
    // The write-once legacy prime id rides the same passthrough. It is the
    // ONLY record of which account was the codex's CodexPrime — the
    // promotion destroyed every other trace — so losing it on export would
    // lose the designation permanently, with nothing left to rebuild it from.
    expect(parsed.codexMasterSeed?.legacyPrimeOuroAccountId).toBe("ouro-legacy");
  });
});
