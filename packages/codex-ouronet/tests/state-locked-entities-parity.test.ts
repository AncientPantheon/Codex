/**
 * LOCKED-ENTITY PARITY — the predicates and the store, pinned to each other.
 *
 * `codex-core`'s `lockedEntities` predicates exist to answer one question for
 * the UI: *would the store refuse to delete this?* The medallion is rendered
 * from that answer and the delete control is withheld from it
 * (locked-entities-and-former-prime/design.md §B4). So the predicates are only
 * worth anything while they agree with the store — and nothing in either file
 * forces that. Protection used to be enforced in four places and communicated
 * in five different ways precisely because no test held the two together.
 *
 * This file is that test. For every entity type it drives BOTH sides off the
 * SAME live store:
 *
 *   - the predicate is called with the entity read out of `store.getState()`,
 *     never with a hand-built literal that could drift from what was stored;
 *   - the refusal is the REAL store action, awaited and caught.
 *
 * The invariant asserted is stronger than "both say no": when the predicate
 * reports a store-enforced reason, the store must refuse with the error class
 * that reason NAMES ({@link STORE_ERROR_FOR_REASON}). A medallion reporting
 * `master-payment-key` while the store throws `CodexPrimeSeedProtectedError`
 * would send the owner to the wrong remedy, and that is as much a drift as a
 * missing refusal.
 *
 * ## The two deliberate one-way widenings
 *
 * The predicates are a SUPERSET of the store, never a subset — design.md §B6:
 * *"The medallion may claim protection, never un-protection."* What is left
 * with no store counterpart, and mapped to `null` in the table below, is
 * `codex-id-half` (UI-level: the store has no CodexID knowledge) and
 * `prime-chainweb-seed` at key POSITION 0, today's cosmetic seeds-UI rule
 * that `updateStoaChainSeed` does not enforce. They are asserted here as
 * widenings rather than left untested, so that closing one of them later is a
 * deliberate edit to this table and not a silent surprise.
 *
 * `settled-master-account` WAS the third. It is closed: `deleteOuroAccount`
 * reads the settled `codexMasterSeed.ouroAccountId` now, for the same reason
 * `deleteStoaChainSeed` reads `chainwebSeedId` — `isPrime` is provenance, and
 * on an already-aligned codex it never reaches the row the wizard settled.
 */

import { describe, it, expect } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import {
  MemoryCodexAdapter,
  emptySnapshot,
} from "@ancientpantheon/codex-ouronet/adapters";
import type {
  CodexAdapter,
  CodexSnapshot,
} from "@ancientpantheon/codex-ouronet/adapters";
import {
  CodexError,
  CodexMasterKeyLockedError,
} from "@ancientpantheon/codex-ouronet/errors";
import type {
  IOuroAccount,
  IPureKeypair,
  IStoaChainSeed,
} from "@ancientpantheon/codex-ouronet/types";
import {
  arweaveSeedLock,
  chainwebKeyPositionLock,
  chainwebSeedLock,
  ouronetAccountLock,
  pureKeypairLock,
} from "@ancientpantheon/codex-core";
import type {
  EntityLock,
  EntityLockReason,
  MasterKeyLock,
} from "@ancientpantheon/codex-core";

// ---------------------------------------------------------------------------
// The table: every lock reason, and the store error it must produce
// ---------------------------------------------------------------------------

/**
 * `null` = a UI-level widening, i.e. the predicate locks and the store
 * accepts. `satisfies` makes the exhaustiveness a COMPILE error: a new
 * `EntityLockReason` added to codex-core without a decision recorded here
 * fails `npm run typecheck`, which is the earliest moment the question
 * "does the store enforce this one?" can be forced.
 */
const STORE_ERROR_FOR_REASON = {
  "codex-prime-account": "CodexPrimeProtectedError",
  "arweave-encryption-upload": "CodexArweaveEncryptionProtectedError",
  // CLOSED, deliberately — the table's own instruction: *"closing one of
  // them later is a deliberate edit to this table and not a silent
  // surprise"*. `deleteOuroAccount` now reads the settled
  // `codexMasterSeed.ouroAccountId`, because `isPrime` only reaches the
  // master when the migration's promotion runs — and it refuses to run on
  // an already-aligned codex, which left the master account deletable on
  // exactly the codices that ran the wizard late.
  "settled-master-account": "CodexPrimeProtectedError",
  "codex-id-half": null,
  "prime-chainweb-seed": "CodexPrimeSeedProtectedError",
  // The DISPLACED kickstart prime. Store-enforced, and it resolves to the
  // SAME error class as the live master: `deleteStoaChainSeed` has one
  // identity refusal, and the reason is what distinguishes the two
  // sentences the owner reads.
  "former-master-chainweb-seed": "CodexPrimeSeedProtectedError",
  "master-payment-key": "CodexMasterKeyLockedError",
  "master-guard-key": "CodexMasterKeyLockedError",
  "codex-guard-key": "CodexGuardError",
  "retired-codex-guard-key": "CodexGuardError",
  "duo-pure-prime-key": "CodexGuardError",
  "master-arweave-seed": "CodexMasterArweaveSeedProtectedError",
} satisfies Record<EntityLockReason, string | null>;

/** What the store did when asked. */
interface Verdict {
  readonly refused: boolean;
  readonly error?: Error;
}

async function verdictOf(attempt: () => Promise<unknown>): Promise<Verdict> {
  try {
    await attempt();
    return { refused: false };
  } catch (e) {
    return { refused: true, error: e as Error };
  }
}

/**
 * THE parity assertion.
 *
 * `storeErrorOverride` exists for the ONE lock reason that is store-enforced
 * in one scope and cosmetic in another: `prime-chainweb-seed` refuses a whole
 * SEED delete but not a key-POSITION removal.
 */
function expectParity(
  lock: EntityLock | null,
  verdict: Verdict,
  storeErrorOverride?: string | null,
): void {
  if (!lock) {
    expect(verdict.refused).toBe(false);
    return;
  }
  const expectedError =
    storeErrorOverride === undefined
      ? STORE_ERROR_FOR_REASON[lock.reason]
      : storeErrorOverride;

  expect(verdict.refused).toBe(expectedError !== null);
  if (expectedError === null) return;

  expect(verdict.error).toBeInstanceOf(CodexError);
  expect(verdict.error?.name).toBe(expectedError);
  // Every lock carries words for the owner — an unexplained medallion is the
  // same defect as an unexplained refusal.
  expect(lock.label.length).toBeGreaterThan(0);
  if (verdict.error instanceof CodexMasterKeyLockedError) {
    // `EntityLockReason` re-uses `MasterKeyLockReason` VERBATIM; this is what
    // holds the two spellings identical.
    expect(verdict.error.reason).toBe(lock.reason);
  }
}

// ---------------------------------------------------------------------------
// Fixtures + store construction (hydrated from a snapshot so no auto-prime
// rule in `addX` can quietly decide what the test is about)
// ---------------------------------------------------------------------------

const ouro = (id: string, overrides: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id,
  name: "Ouro " + id,
  version: "1.0.0",
  isSmart: false,
  address: "Ѻ." + id,
  guard: null,
  stoaChainLedger: null,
  publicKey: "pk-" + id,
  secret: "secret-" + id,
  backup: "backup-" + id,
  ...overrides,
});

const keyAt = (index: number) => ({
  index,
  publicKey: `${index}`.repeat(64).slice(0, 64),
  derivationPath: `m'/44'/626'/${index}'`,
});

const chainwebSeed = (
  id: string,
  indices: number[],
  overrides: Partial<IStoaChainSeed> = {},
): IStoaChainSeed => ({
  id,
  name: "Seed " + id,
  seedType: "stoic",
  version: "1.0.0",
  index: 0,
  secret: "ciphertext",
  main: "",
  createdAt: "2026-11-01T10:00:00.000Z",
  accounts: indices.map(keyAt),
  ...overrides,
});

const pure = (id: string, overrides: Partial<IPureKeypair> = {}): IPureKeypair => ({
  id,
  label: "Pure " + id,
  publicKey: "f".repeat(64),
  encryptedPrivateKey: "enc-pk",
  createdAt: "2026-11-01T10:00:00.000Z",
  ...overrides,
});

type ArweaveSeed = NonNullable<CodexSnapshot["arweaveSeeds"]>[number];

const arweaveSeed = (id: string, overrides: Partial<ArweaveSeed> = {}): ArweaveSeed => ({
  id,
  name: "ArWeave " + id,
  secret: "ENC(v2:bitstring-ciphertext)",
  createdAt: "2026-11-01T10:00:00.000Z",
  ...overrides,
});

async function storeWith(overrides: Partial<CodexSnapshot>) {
  const snap: CodexSnapshot = {
    ...emptySnapshot("dev"),
    schemaVersion: 1,
    ...overrides,
  };
  const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll(snap);
  const store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
  return store;
}

const MASTER_SEED_ROW = {
  ouroAccountId: "settled-master",
  chainwebSeedId: "kseed-1",
  establishedAt: "2026-11-01T09:00:00.000Z",
} as const;

// ---------------------------------------------------------------------------
// Ouronet accounts — deleteOuroAccount
// ---------------------------------------------------------------------------

describe("parity: ouronetAccountLock ⇔ deleteOuroAccount", () => {
  async function run(accounts: IOuroAccount[], id: string, masterRow?: CodexSnapshot["codexMasterSeed"]) {
    const store = await storeWith({ ouroAccounts: accounts, codexMasterSeed: masterRow });
    const live = store.getState().ouroAccounts.find((a) => a.id === id);
    const lock = ouronetAccountLock(live, {
      masterAccountId: store.getState().codexMasterSeed?.ouroAccountId,
    });
    const verdict = await verdictOf(() => store.getState().actions.deleteOuroAccount(id));
    const survived = store.getState().ouroAccounts.some((a) => a.id === id);
    // Every id STILL in the codex. Additive: a refusal has to leave the whole
    // slice alone, and a successful delete has to take exactly ONE row — a
    // rule that only became assertable once a codex could hold two KINDS of
    // account (see the observational cases below).
    const remaining = store.getState().ouroAccounts.map((a) => a.id);
    return { lock, verdict, survived, remaining };
  }

  it("CodexPrime: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run([ouro("prime", { isPrime: true })], "prime");
    expect(lock?.reason).toBe("codex-prime-account");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("hasEncryptedArweaveUpload: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [ouro("enc", { hasEncryptedArweaveUpload: true })],
      "enc",
    );
    expect(lock?.reason).toBe("arweave-encryption-upload");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("a plain account: not locked, and the store deletes it", async () => {
    const { lock, verdict, survived } = await run([ouro("plain")], "plain");
    expect(lock).toBeNull();
    expectParity(lock, verdict);
    expect(survived).toBe(false);
  });

  // The REASON, not just the refusal. The predicate's check order mirrors
  // `deleteOuroAccount`'s own, so an account tripping two rules is reported
  // under the one the store will actually throw.
  it("prime AND encryption-protected: reports the reason the store throws (prime first)", async () => {
    const { lock, verdict } = await run(
      [ouro("both", { isPrime: true, hasEncryptedArweaveUpload: true })],
      "both",
    );
    expect(lock?.reason).toBe("codex-prime-account");
    expect(verdict.error?.name).toBe("CodexPrimeProtectedError");
    expectParity(lock, verdict);
  });

  it("encryption-protected AND the settled master: reports the store-enforced reason", async () => {
    const { lock, verdict } = await run(
      [ouro("settled-master", { hasEncryptedArweaveUpload: true })],
      "settled-master",
      MASTER_SEED_ROW,
    );
    // NOT "settled-master-account" — that one the store does not enforce, so
    // reporting it would name a remedy the refusal is not about.
    expect(lock?.reason).toBe("arweave-encryption-upload");
    expectParity(lock, verdict);
  });

  // NO LONGER A WIDENING. This case asserted `survived === false` — the
  // store deleting the account the codex names as its master — as the
  // recorded consequence of `deleteOuroAccount` reading only `isPrime`. The
  // store enforces the settled id now, so the assertion is inverted
  // deliberately: see `tests/state-delete-settled-master-ouro-account.test.ts`
  // for why `isPrime` never covered this row.
  it("the settled master with no other flag: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [ouro("settled-master")],
      "settled-master",
      MASTER_SEED_ROW,
    );
    expect(lock?.reason).toBe("settled-master-account");
    expect(STORE_ERROR_FOR_REASON["settled-master-account"]).toBe("CodexPrimeProtectedError");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  // ── the new KIND: an account added by address ────────────────────────────
  //
  // `docs/work/observational-ouronet-accounts/design.md` D1 put observational
  // accounts in `ouroAccounts` as a FLAG, so every predicate and every store
  // refusal in this file now sees keyless rows. The design's first rule is
  // that nothing is gated on PROVENANCE — only on capability — so the three
  // cases below say exactly which of them the lock layer may notice.
  //
  // The one that must stay OPEN is the plain row: a user who observes an
  // account must be able to stop observing it. H5 is on record for the
  // opposite failure (an observational first-add auto-primed itself and
  // became undeletable "with no UI path out"), and the fix for H5 lives in
  // `addOuroAccount`, not here — so a later "protect keyless rows" instinct
  // applied to `ouronetAccountLock` would re-create exactly the trap H5
  // closed, on both sides at once and with both sides agreeing.

  it("an observational account: not locked, and the store deletes it", async () => {
    const { lock, verdict, survived, remaining } = await run(
      [ouro("watched", { isObservational: true }), ouro("mine")],
      "watched",
    );
    expect(lock).toBeNull();
    expectParity(lock, verdict);
    expect(survived).toBe(false);
    // And ONLY that row: the seed-derived sibling stays, so a delete keyed
    // off the flag (or off the address the two kinds share a column in)
    // cannot take key material with it.
    expect(remaining).toEqual(["mine"]);
  });

  // The STATE H5 PREVENTS BY ACCIDENT, reached DELIBERATELY. `isPrime` is a
  // user act and outranks the observational exclusion everywhere (H2's
  // carve-out), so it is still reachable — and when it is reached, the
  // refusal and the medallion must agree exactly as they do for a
  // seed-derived prime. Nothing about this row's keylessness may soften it:
  // the codex names it as its CodexPrime.
  it("an observational account carrying an explicit isPrime: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [ouro("watched-prime", { isObservational: true, isPrime: true })],
      "watched-prime",
    );
    expect(lock?.reason).toBe("codex-prime-account");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  // The same row as the SETTLED master — the identity refusal `isPrime` does
  // not cover (see `state-delete-settled-master-ouro-account.test.ts`). A
  // codex whose `codexMasterSeed.ouroAccountId` names an observational
  // account is a codex anchored to it; deleting it would leave the settled
  // row dangling, which is as bad keyless as keyed.
  it("an observational account that is the SETTLED master: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [ouro("settled-master", { isObservational: true }), ouro("mine")],
      "settled-master",
      MASTER_SEED_ROW,
    );
    expect(lock?.reason).toBe("settled-master-account");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("a legacy `isObserved` row is treated identically — not locked, and deleted", async () => {
    // D2: the consumer shipped the other key name and may already have
    // persisted it. A lock layer that learned only the canonical spelling
    // would diverge on exactly the codices already at risk.
    const { lock, verdict, survived } = await run(
      [ouro("watched-legacy", { isObserved: true }), ouro("mine")],
      "watched-legacy",
    );
    expect(lock).toBeNull();
    expectParity(lock, verdict);
    expect(survived).toBe(false);
  });

  it("a CodexID half: locked for the UI, accepted by the store", async () => {
    const store = await storeWith({ ouroAccounts: [ouro("half")] });
    const live = store.getState().ouroAccounts.find((a) => a.id === "half");
    const lock = ouronetAccountLock(live, { isCodexIdHalf: true });
    const verdict = await verdictOf(() => store.getState().actions.deleteOuroAccount("half"));

    expect(lock?.reason).toBe("codex-id-half");
    expect(STORE_ERROR_FOR_REASON["codex-id-half"]).toBeNull();
    expectParity(lock, verdict);
  });
});

// ---------------------------------------------------------------------------
// Chainweb seeds — deleteStoaChainSeed
// ---------------------------------------------------------------------------

describe("parity: chainwebSeedLock ⇔ deleteStoaChainSeed", () => {
  // A codex whose seeds carry NO prime flag is a pre-v0.2 codex, and `init`
  // back-fills `kadenaSeeds[0].isPrime` on hydrate. So every non-prime case
  // ships this sentinel first — otherwise the seed under test silently
  // becomes the prime and the case stops being about what it says.
  const PRIME_SENTINEL = chainwebSeed("kseed-prime", [0], { isPrime: true });

  async function run(
    seeds: IStoaChainSeed[],
    locks: MasterKeyLock[],
    id: string,
    masterRow?: CodexSnapshot["codexMasterSeed"],
  ) {
    const store = await storeWith({
      kadenaSeeds: seeds,
      masterKeyLocks: locks,
      codexMasterSeed: masterRow,
    });
    const live = store.getState().kadenaSeeds.find((s) => s.id === id);
    // The settled id is threaded exactly as the ArWeave `run` below threads
    // its own, and exactly as `deleteStoaChainSeed` reads it: RAW, never
    // through `resolveMasterChainwebSeed`, whose positional fall-through a
    // refusal may not rest on. `undefined` on every un-migrated case, so
    // those stay the cases they were.
    const lock = chainwebSeedLock(
      live,
      store.getState().masterKeyLocks,
      store.getState().codexMasterSeed?.chainwebSeedId,
    );
    const verdict = await verdictOf(() => store.getState().actions.deleteStoaChainSeed(id));
    const survived = store.getState().kadenaSeeds.some((s) => s.id === id);
    return { lock, verdict, survived };
  }

  it("the Prime Codex Seed: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [chainwebSeed("kseed-1", [0], { isPrime: true })],
      [],
      "kseed-1",
    );
    expect(lock?.reason).toBe("prime-chainweb-seed");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  // The owner's own case: a NON-prime seed holding a master-key lock. The
  // seeds menu gated delete on `isPrime` alone, so this one showed a live
  // Delete the store refuses.
  it("a non-prime seed holding a master-key lock: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [PRIME_SENTINEL, chainwebSeed("kseed-2", [0, 1])],
      [{ seedId: "kseed-2", position: 1, reason: "master-guard-key" }],
      "kseed-2",
    );
    expect(lock?.reason).toBe("master-guard-key");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  // The settled Master Chainweb Seed: neither `isPrime` (that flag stayed
  // with the displaced legacy seed on an already-aligned codex) nor
  // registry-held. Before the settled id reached both sides, the predicate
  // answered `null` and the store DELETED it — cascading its derived
  // accounts. The twin of the ArWeave case below.
  it("the SETTLED Master Chainweb Seed: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [PRIME_SENTINEL, chainwebSeed("kseed-master", [0, 1])],
      [],
      "kseed-master",
      {
        ouroAccountId: "ouro-master",
        chainwebSeedId: "kseed-master",
        establishedAt: "2026-11-01T09:00:00.000Z",
      },
    );
    expect(lock?.reason).toBe("prime-chainweb-seed");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  // The DISPLACED holder: still refused (a UNION, never a swap — it holds
  // every key ever derived from it), but under its own reason, because the
  // row it renders on is titled FORMER_MASTER_CHAINWEB_SEED.
  it("the DISPLACED kickstart prime: locked under its own reason, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [chainwebSeed("kseed-legacy", [0], { isPrime: true }), chainwebSeed("kseed-master", [0])],
      [],
      "kseed-legacy",
      {
        ouroAccountId: "ouro-master",
        chainwebSeedId: "kseed-master",
        establishedAt: "2026-11-01T09:00:00.000Z",
        formerChainwebSeedIds: ["kseed-legacy"],
      },
    );
    expect(lock?.reason).toBe("former-master-chainweb-seed");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("an unheld non-prime seed: not locked, and the store deletes it", async () => {
    const { lock, verdict, survived } = await run(
      [PRIME_SENTINEL, chainwebSeed("kseed-3", [0])],
      [{ seedId: "kseed-2", position: 1, reason: "master-guard-key" }],
      "kseed-3",
    );
    expect(lock).toBeNull();
    expectParity(lock, verdict);
    expect(survived).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Chainweb key positions — updateStoaChainSeed (the only route a position
// can disappear by)
// ---------------------------------------------------------------------------

describe("parity: chainwebKeyPositionLock ⇔ updateStoaChainSeed", () => {
  async function run(seed: IStoaChainSeed, locks: MasterKeyLock[], dropped: number) {
    // Same pre-v0.2 back-fill guard as the describe above.
    const seeds = seed.isPrime === true
      ? [seed]
      : [chainwebSeed("kseed-prime", [0], { isPrime: true }), seed];
    const store = await storeWith({ kadenaSeeds: seeds, masterKeyLocks: locks });
    const live = store.getState().kadenaSeeds.find((s) => s.id === seed.id)!;
    const lock = chainwebKeyPositionLock(live.id, dropped, store.getState().masterKeyLocks, {
      seedIsPrime: live.isPrime,
    });
    const verdict = await verdictOf(() =>
      store
        .getState()
        .actions.updateStoaChainSeed({
          ...live,
          accounts: live.accounts.filter((a) => a.index !== dropped),
        }),
    );
    const survived = store
      .getState()
      .kadenaSeeds.find((s) => s.id === seed.id)!
      .accounts.some((a) => a.index === dropped);
    return { lock, verdict, survived };
  }

  it("dropping a LOCKED position: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      chainwebSeed("kseed-1", [0, 1, 2]),
      [{ seedId: "kseed-1", position: 1, reason: "master-payment-key" }],
      1,
    );
    expect(lock?.reason).toBe("master-payment-key");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("dropping an UNLOCKED position of the same seed: not locked, and the store accepts", async () => {
    const { lock, verdict, survived } = await run(
      chainwebSeed("kseed-1", [0, 1, 2]),
      [{ seedId: "kseed-1", position: 1, reason: "master-payment-key" }],
      2,
    );
    expect(lock).toBeNull();
    expectParity(lock, verdict);
    expect(survived).toBe(false);
  });

  // WIDENING: the seeds UI's cosmetic "first key of the Prime seed" rule,
  // which `updateStoaChainSeed` has never enforced. Stated once here instead
  // of being re-derived per key row.
  it("dropping key 0 of the Prime seed with no registry lock: locked for the UI, accepted by the store", async () => {
    const { lock, verdict, survived } = await run(
      chainwebSeed("kseed-1", [0, 1], { isPrime: true }),
      [],
      0,
    );
    expect(lock?.reason).toBe("prime-chainweb-seed");
    expectParity(lock, verdict, null);
    expect(survived).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Pure keypairs — deletePureKeypair
// ---------------------------------------------------------------------------

describe("parity: pureKeypairLock ⇔ deletePureKeypair", () => {
  async function run(keypairs: IPureKeypair[], id: string) {
    const store = await storeWith({ pureKeypairs: keypairs });
    const live = store.getState().pureKeypairs.find((k) => k.id === id);
    const lock = pureKeypairLock(live);
    const verdict = await verdictOf(() => store.getState().actions.deletePureKeypair(id));
    const survived = store.getState().pureKeypairs.some((k) => k.id === id);
    return { lock, verdict, survived };
  }

  it("the serving CodexGuard: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run([pure("kg", { isCodexGuard: true })], "kg");
    expect(lock?.reason).toBe("codex-guard-key");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("a retired guard: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run([pure("old", { wasCodexGuard: true })], "old");
    expect(lock?.reason).toBe("retired-codex-guard-key");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("a DuoPurePrime key: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [pure("dpp", { isDuoPurePrime: true, duoPurePrimeRole: "payment" })],
      "dpp",
    );
    expect(lock?.reason).toBe("duo-pure-prime-key");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("a plain pure keypair: not locked, and the store deletes it", async () => {
    const { lock, verdict, survived } = await run([pure("plain")], "plain");
    expect(lock).toBeNull();
    expectParity(lock, verdict);
    expect(survived).toBe(false);
  });

  // The store puts the offending FLAG in its detail string, in its own
  // priority order. A key serving today must read as serving, not as retired,
  // on both sides.
  it("serving AND retired: both sides name the serving role", async () => {
    const { lock, verdict } = await run(
      [pure("both", { isCodexGuard: true, wasCodexGuard: true })],
      "both",
    );
    expect(lock?.reason).toBe("codex-guard-key");
    expect(verdict.error?.message).toContain("flag=isCodexGuard");
    expectParity(lock, verdict);
  });
});

// ---------------------------------------------------------------------------
// ArWeave seeds — deleteArweaveSeed (the face that had no guard at any layer)
// ---------------------------------------------------------------------------

describe("parity: arweaveSeedLock ⇔ deleteArweaveSeed", () => {
  async function run(
    seeds: ArweaveSeed[],
    id: string,
    masterRow?: CodexSnapshot["codexMasterSeed"],
  ) {
    const store = await storeWith({ arweaveSeeds: seeds, codexMasterSeed: masterRow });
    const live = store.getState().arweaveSeeds.find((s) => s.id === id);
    const lock = arweaveSeedLock(live, store.getState().codexMasterSeed?.arweaveSeedId);
    const verdict = await verdictOf(() => store.getState().actions.deleteArweaveSeed(id));
    const survived = store.getState().arweaveSeeds.some((s) => s.id === id);
    return { lock, verdict, survived };
  }

  it("the SETTLED Master ArWeave Seed: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [arweaveSeed("aws-settled", { isPrime: false })],
      "aws-settled",
      { ...MASTER_SEED_ROW, arweaveSeedId: "aws-settled" },
    );
    expect(lock?.reason).toBe("master-arweave-seed");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("the prime seed on a codex with no settled row: locked, and the store refuses", async () => {
    const { lock, verdict, survived } = await run(
      [arweaveSeed("aws-prime", { isPrime: true })],
      "aws-prime",
    );
    expect(lock?.reason).toBe("master-arweave-seed");
    expectParity(lock, verdict);
    expect(survived).toBe(true);
  });

  it("a non-prime seed the row does not name: not locked, and the store deletes it", async () => {
    const { lock, verdict, survived } = await run(
      [arweaveSeed("aws-prime", { isPrime: true }), arweaveSeed("aws-2", { isPrime: false })],
      "aws-2",
      { ...MASTER_SEED_ROW, arweaveSeedId: "aws-prime" },
    );
    expect(lock).toBeNull();
    expectParity(lock, verdict);
    expect(survived).toBe(false);
  });
});
