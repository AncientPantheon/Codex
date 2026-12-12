/**
 * observational-upsert-guard.test.ts — hazards H1 and H5 of
 * `docs/work/observational-ouronet-accounts/design.md`, both enforced inside
 * `addOuroAccount` so no consumer has to reimplement them.
 *
 * ## H1 — the clobber, made one-directional and ADDRESS-level
 *
 * The store dedups on `id`, so two rows for ONE address were reachable: one of
 * them keyless. That is not a cosmetic duplicate — `autoSignApolloChallenge`
 * and `ApolloVerifyView` both resolve their account with
 * `accounts.find(a => a.address === …)`, so a keyless twin at a lower index
 * silently breaks a proof that has real key material one row down, and guard
 * analysis/patron selection pick whichever sorts first. The consumer's
 * implementation had the mirror-image defect — it dedups on address and
 * REPLACES, destroying the only copy of a seed-derived account's key material.
 * One address-level rule fixes both:
 *
 *   * observational over seed-derived  → refuse, typed + explained;
 *   * seed-derived over observational  → replace (the user importing the key
 *     for something they were watching; refusing would strand them);
 *   * observational over observational → refresh in place, no duplicate.
 *
 * ## H5 — add-first auto-primes AND auto-activates AND locks
 *
 * `isPrime: account.isPrime ?? isFirst` plus the auto-activate meant the FIRST
 * account added to an empty or freshly-restored codex won all three. Observe
 * one account on a fresh codex and it became the codex master, the active
 * account for every surface, and UNDELETABLE — `ouronetAccountLock` refuses
 * `isPrime === true`, with no UI path out. These cases pin the suppression,
 * and pin that an EXPLICIT `isPrime: true` is still honoured, because that is
 * a deliberate user act (hazard H2's rule).
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import {
  CodexError,
  CodexObservationalClobberError,
} from "@ancientpantheon/codex-ouronet/errors";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

const THE_ADDRESS = "Ѻ.shared";

/** A seed-derived account: real key material, no observational flag at all. */
const derived = (
  id: string,
  overrides: Partial<IOuroAccount> = {},
): IOuroAccount => ({
  id,
  name: "Derived",
  version: "1.0.0",
  isSmart: false,
  address: THE_ADDRESS,
  guard: null,
  stoaChainLedger: null,
  publicKey: "pk-" + id,
  secret: "ciphertext-" + id,
  backup: "backup-" + id,
  ...overrides,
});

/** An add-by-address account: the D5 shape — empty strings, never absent. */
const observational = (
  id: string,
  overrides: Partial<IOuroAccount> = {},
): IOuroAccount => ({
  id,
  name: "Watched",
  version: "1.0.0",
  isSmart: false,
  address: THE_ADDRESS,
  guard: null,
  stoaChainLedger: null,
  publicKey: "",
  secret: "",
  backup: "",
  isObservational: true,
  ...overrides,
});

describe("addOuroAccount — the address guard (H1)", () => {
  let adapter: MemoryCodexAdapter;
  let store: ReturnType<typeof createCodexStore>;

  beforeEach(async () => {
    adapter = new MemoryCodexAdapter("dev");
    store = createCodexStore();
    await store.getState().actions.init(adapter, "dev");
  });

  it("refuses an observational add over a seed-derived address and loses NO key material", async () => {
    await store.getState().actions.addOuroAccount(derived("mine"));

    await expect(
      store.getState().actions.addOuroAccount(observational("watched")),
    ).rejects.toBeInstanceOf(CodexObservationalClobberError);

    const accounts = store.getState().ouroAccounts;
    expect(accounts).toHaveLength(1);
    // The POINT of the refusal: the exact ciphertext is still there. A
    // presence check would pass against a re-encrypted or truncated blob,
    // which is the loss this guard exists to prevent.
    expect(accounts[0]?.secret).toBe("ciphertext-mine");
    expect(accounts[0]?.backup).toBe("backup-mine");
    expect(accounts[0]?.id).toBe("mine");
    // Persisted state is untouched too, not just the in-memory row.
    const snap = await adapter.loadAll();
    expect(snap.ouroAccounts).toHaveLength(1);
    expect(snap.ouroAccounts[0]?.secret).toBe("ciphertext-mine");
  });

  it("refuses with a CodexError carrying the explanatory sentence and the address", async () => {
    await store.getState().actions.addOuroAccount(derived("mine"));

    // The sentence is rendered verbatim in the add form, so it is part of the
    // contract, not a log string.
    await expect(
      store.getState().actions.addOuroAccount(observational("watched")),
    ).rejects.toThrow(/there is nothing to observe/);

    const error = await store
      .getState()
      .actions.addOuroAccount(observational("watched"))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CodexError);
    expect((error as CodexObservationalClobberError).address).toBe(THE_ADDRESS);
  });

  it("compares addresses NFC-normalized, so a decomposed paste cannot slip past the refusal", async () => {
    // A paste out of another app can arrive decomposed: byte-unequal to the
    // stored row while naming the SAME account. Comparing raw would create
    // exactly the second keyless row this guard exists to prevent.
    const composed = "Ѻ.jos\u00e9"; // precomposed é
    const decomposed = "Ѻ.jose\u0301"; // e + combining acute
    expect(composed).not.toBe(decomposed);

    await store
      .getState()
      .actions.addOuroAccount(derived("mine", { address: composed }));

    await expect(
      store
        .getState()
        .actions.addOuroAccount(
          observational("watched", { address: decomposed }),
        ),
    ).rejects.toBeInstanceOf(CodexObservationalClobberError);
    expect(store.getState().ouroAccounts).toHaveLength(1);
  });

  it("REPLACES an observational row when the seed-derived account arrives", async () => {
    await store.getState().actions.addOuroAccount(observational("watched"));
    await store.getState().actions.addOuroAccount(derived("mine"));

    const accounts = store.getState().ouroAccounts;
    expect(accounts.filter((a) => a.address === THE_ADDRESS)).toHaveLength(1);
    const row = accounts[0]!;
    expect(row.id).toBe("mine");
    expect(row.secret).toBe("ciphertext-mine");
    // The flag must be GONE, not `false`: every reader asks
    // `isObservationalAccount`, and a stale `true` would keep refusing the
    // ownership proofs this account can now actually produce.
    expect(row.isObservational).toBeUndefined();
    expect(await adapter.loadAll()).toMatchObject({
      ouroAccounts: [expect.objectContaining({ id: "mine" })],
    });
  });

  it("refreshes an observational row in place rather than duplicating it", async () => {
    await store.getState().actions.addOuroAccount(observational("watched"));
    await store
      .getState()
      .actions.addOuroAccount(
        observational("second-id", { name: "Renamed", isSmart: true }),
      );

    const accounts = store.getState().ouroAccounts;
    expect(accounts).toHaveLength(1);
    // The EXISTING row's id survives — anything already referencing it
    // (`activeOuroAccountId`, `codexMasterSeed.ouroAccountId`) must not be
    // orphaned by a refresh.
    expect(accounts[0]?.id).toBe("watched");
    expect(accounts[0]?.name).toBe("Renamed");
    expect(accounts[0]?.isSmart).toBe(true);
    expect(accounts[0]?.isObservational).toBe(true);
  });

  it("keeps an explicitly-primed observational row prime across a refresh", async () => {
    // Demoting it would silently re-anchor the codex on a plain re-add of the
    // same address — the user pinned this row deliberately.
    await store
      .getState()
      .actions.addOuroAccount(observational("watched", { isPrime: true }));
    await store
      .getState()
      .actions.addOuroAccount(observational("second-id", { name: "Renamed" }));

    expect(store.getState().ouroAccounts[0]?.isPrime).toBe(true);
  });

  it("leaves accounts at OTHER addresses alone", async () => {
    await store
      .getState()
      .actions.addOuroAccount(derived("other", { address: "Ѻ.elsewhere" }));
    await store.getState().actions.addOuroAccount(observational("watched"));

    expect(store.getState().ouroAccounts).toHaveLength(2);
  });
});

describe("addOuroAccount — no auto-prime, no auto-activate for observational (H5)", () => {
  let adapter: MemoryCodexAdapter;
  let store: ReturnType<typeof createCodexStore>;

  beforeEach(async () => {
    adapter = new MemoryCodexAdapter("dev");
    store = createCodexStore();
    await store.getState().actions.init(adapter, "dev");
  });

  it("does not prime or activate an observational account added to an EMPTY codex", async () => {
    await store.getState().actions.addOuroAccount(observational("watched"));

    const row = store.getState().ouroAccounts[0]!;
    expect(row.isPrime).toBeFalsy();
    // `ouronetAccountLock` refuses `isPrime === true`, so an auto-primed
    // keyless row is permanently undeletable with no UI path out.
    expect(store.getState().activeOuroAccountId).toBeNull();
  });

  it("primes the first SEED-DERIVED account even when observational rows were added first", async () => {
    await store
      .getState()
      .actions.addOuroAccount(observational("watched", { address: "Ѻ.a" }));
    await store
      .getState()
      .actions.addOuroAccount(observational("watched2", { address: "Ѻ.b" }));
    await store
      .getState()
      .actions.addOuroAccount(derived("mine", { address: "Ѻ.c" }));

    const accounts = store.getState().ouroAccounts;
    expect(accounts.find((a) => a.id === "mine")?.isPrime).toBe(true);
    expect(accounts.find((a) => a.id === "watched")?.isPrime).toBeFalsy();
    expect(store.getState().activeOuroAccountId).toBe("mine");
  });

  it("still honours an EXPLICIT isPrime on an observational add", async () => {
    await store
      .getState()
      .actions.addOuroAccount(observational("pinned", { isPrime: true }));

    expect(store.getState().ouroAccounts[0]?.isPrime).toBe(true);
  });

  it("leaves the seed-derived auto-prime/auto-activate path untouched", async () => {
    await store.getState().actions.addOuroAccount(derived("mine"));

    expect(store.getState().ouroAccounts[0]?.isPrime).toBe(true);
    expect(store.getState().activeOuroAccountId).toBe("mine");
  });
});

describe("the anchor fallbacks exclude observational accounts (H2)", () => {
  it("init() does not open the codex on an observational account", async () => {
    // The boot-time `activeOuroAccountId`: a watch-only row sorting first
    // would become the active account for every surface at once, on every
    // single load.
    const adapter = new MemoryCodexAdapter("dev");
    const store = createCodexStore();
    await store.getState().actions.init(adapter, "dev");
    await adapter.saveAll({
      kadenaSeeds: [],
      ouroAccounts: [
        observational("watched", { address: "Ѻ.a" }),
        derived("mine", { address: "Ѻ.b" }),
      ],
      pureKeypairs: [],
      addressBook: [],
      watchList: [],
      uiSettings: store.getState().uiSettings,
      schemaVersion: 1,
      lastUpdatedAt: "2026-05-24T10:00:00.000Z",
      lastUpdatedDevice: "dev",
    });

    const booted = createCodexStore();
    await booted.getState().actions.init(adapter, "dev");

    expect(booted.getState().activeOuroAccountId).toBe("mine");
  });

  it("deleteOuroAccount re-activates a seed-derived account, not an observational one", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    const store = createCodexStore();
    await store.getState().actions.init(adapter, "dev");
    // "first" auto-primes, so delete the non-prime active row instead.
    // The observational row sits at index 0 — `next[0]` is exactly what the
    // raw fallback would have handed back.
    await store.getState().actions.addOuroAccount(observational("watched", { address: "Ѻ.a" }));
    await store.getState().actions.addOuroAccount(derived("first", { address: "Ѻ.b" }));
    await store.getState().actions.addOuroAccount(derived("third", { address: "Ѻ.c" }));
    await store.getState().actions.setActiveOuroAccount("third");

    await store.getState().actions.deleteOuroAccount("third");

    expect(store.getState().activeOuroAccountId).toBe("first");
  });
});

describe("the REFRESH path is skip-not-drop for CHAIN state, not only for unknown fields", () => {
  let adapter: MemoryCodexAdapter;
  let store: ReturnType<typeof createCodexStore>;

  beforeEach(async () => {
    adapter = new MemoryCodexAdapter("dev");
    store = createCodexStore();
    await store.getState().actions.init(adapter, "dev");
  });

  /** What the account-selector sync lands on a watched row: the guard that
   *  decides `canControl` and the registered payment key that decides
   *  `canSpend`. Neither has any other source for an observational row. */
  const HYDRATED_GUARD = { pred: "keys-all" as const, keys: ["a".repeat(64)] };
  const HYDRATED_LEDGER = `k:${"b".repeat(64)}`;

  /** Adds the watched row and lands the chain answer on it, as the sync does. */
  const hydratedWatchedRow = async (): Promise<IOuroAccount> => {
    await store.getState().actions.addOuroAccount(observational("watched"));
    const row = store.getState().ouroAccounts[0]!;
    await store.getState().actions.updateOuroAccount({
      ...row,
      guard: HYDRATED_GUARD,
      stoaChainLedger: HYDRATED_LEDGER,
      isActive: true,
    });
    return store.getState().ouroAccounts[0]!;
  };

  it("keeps the hydrated guard and payment key when the SAME address is re-pasted", async () => {
    // The scenario: the user observes an address, the sync fills in its guard
    // and payment key (so the row is controllable and patron-eligible), then
    // the user re-pastes the same address to relabel it. The incoming row
    // ALWAYS carries `guard: null` / `stoaChainLedger: null`
    // (`OBSERVATIONAL_OURO_ACCOUNT_FIELDS`), so spreading it over the stored
    // row reset both to null — the row reverted to "still reading from chain"
    // and dropped silently out of all three patron pools.
    await hydratedWatchedRow();

    await store
      .getState()
      .actions.addOuroAccount(observational("second-id", { name: "Renamed" }));

    const row = store.getState().ouroAccounts[0]!;
    expect(row.name).toBe("Renamed");
    expect(row.guard).toEqual(HYDRATED_GUARD);
    expect(row.stoaChainLedger).toBe(HYDRATED_LEDGER);
    // Fields the incoming row does not carry at all were already safe; pinned
    // here so the fix cannot be mistaken for the whole of skip-not-drop.
    expect(row.isActive).toBe(true);
  });

  it("still lets a NON-NULL incoming chain field win over the stored one", async () => {
    // Preserving the stored answer must not mean ignoring a fresher one: a
    // caller that actually carries a guard is stating a newer fact.
    await hydratedWatchedRow();
    const rotated = { pred: "keys-all" as const, keys: ["c".repeat(64)] };

    await store
      .getState()
      .actions.addOuroAccount(
        observational("second-id", { guard: rotated, stoaChainLedger: "k:zz" }),
      );

    const row = store.getState().ouroAccounts[0]!;
    expect(row.guard).toEqual(rotated);
    expect(row.stoaChainLedger).toBe("k:zz");
  });

  it("persists the surviving chain state, not just the in-memory row", async () => {
    await hydratedWatchedRow();
    await store
      .getState()
      .actions.addOuroAccount(observational("second-id", { name: "Renamed" }));

    const snap = await adapter.loadAll();
    expect(snap.ouroAccounts).toHaveLength(1);
    expect(snap.ouroAccounts[0]?.guard).toEqual(HYDRATED_GUARD);
    expect(snap.ouroAccounts[0]?.stoaChainLedger).toBe(HYDRATED_LEDGER);
  });
});

describe("the REPLACE path carries the observational row's identity forward", () => {
  let adapter: MemoryCodexAdapter;
  let store: ReturnType<typeof createCodexStore>;

  beforeEach(async () => {
    adapter = new MemoryCodexAdapter("dev");
    store = createCodexStore();
    await store.getState().actions.init(adapter, "dev");
  });

  it("re-points activeOuroAccountId when the replaced row was the active account", async () => {
    // Observe an address, select it, then import the key for it. The
    // observational row is deleted and the seed-derived one keeps its own new
    // id, so `activeOuroAccountId` named a row that no longer exists:
    // `useActiveWallet` resolved null, the header read "— none —" and every
    // active-account surface went blank — with the account right there,
    // holding real key material.
    await store
      .getState()
      .actions.addOuroAccount(derived("other", { address: "Ѻ.elsewhere" }));
    await store.getState().actions.addOuroAccount(observational("watched"));
    await store.getState().actions.setActiveOuroAccount("watched");

    await store.getState().actions.addOuroAccount(derived("mine"));

    const accounts = store.getState().ouroAccounts;
    const activeId = store.getState().activeOuroAccountId;
    expect(accounts.some((a) => a.id === activeId)).toBe(true);
    expect(activeId).toBe("mine");
  });

  it("leaves an active account that was NOT the replaced row alone", async () => {
    await store
      .getState()
      .actions.addOuroAccount(derived("other", { address: "Ѻ.elsewhere" }));
    await store.getState().actions.addOuroAccount(observational("watched"));
    await store.getState().actions.setActiveOuroAccount("other");

    await store.getState().actions.addOuroAccount(derived("mine"));

    expect(store.getState().activeOuroAccountId).toBe("other");
  });

  it("re-points codexMasterSeed.ouroAccountId when it named the replaced row", async () => {
    // The settled Codex Ouronet Master. An explicit `isPrime` can still put a
    // watched row here deliberately (design H2), and a dangling id leaves
    // `describeCodexMasterSeed` reporting a face established against an
    // account that is gone.
    await store.getState().actions.addOuroAccount(observational("watched"));
    await store.getState().actions.setCodexMasterSeed({
      ouroAccountId: "watched",
      chainwebSeedId: "seed-1",
    });

    await store.getState().actions.addOuroAccount(derived("mine"));

    expect(store.getState().codexMasterSeed?.ouroAccountId).toBe("mine");
    const snap = await adapter.loadAll();
    expect(snap.codexMasterSeed?.ouroAccountId).toBe("mine");
  });

  it("inherits an explicit isPrime from the replaced row, so the codex keeps an anchor", async () => {
    // The replaced row is the SAME ACCOUNT, so dropping its `isPrime` leaves a
    // codex with no prime row at all and relocates the master silently. Built
    // the only way this state is reachable: the prime flag is moved onto the
    // watched row deliberately (H2 honours it), while a non-prime seed-derived
    // account exists — which is what makes `isFirst` false on the replace.
    await store
      .getState()
      .actions.addOuroAccount(derived("other", { address: "Ѻ.elsewhere" }));
    await store.getState().actions.addOuroAccount(observational("watched"));
    const other = store.getState().ouroAccounts.find((a) => a.id === "other")!;
    const watched = store.getState().ouroAccounts.find((a) => a.id === "watched")!;
    await store.getState().actions.updateOuroAccount({ ...other, isPrime: false });
    await store.getState().actions.updateOuroAccount({ ...watched, isPrime: true });

    await store.getState().actions.addOuroAccount(derived("mine"));

    const accounts = store.getState().ouroAccounts;
    const primes = accounts.filter((a) => a.isPrime === true);
    expect(primes.map((a) => a.id)).toEqual(["mine"]);
  });

  it("does not invent an isPrime when the replaced row had none", async () => {
    await store
      .getState()
      .actions.addOuroAccount(derived("other", { address: "Ѻ.elsewhere" }));
    await store.getState().actions.addOuroAccount(observational("watched"));

    await store.getState().actions.addOuroAccount(derived("mine"));

    const accounts = store.getState().ouroAccounts;
    expect(accounts.find((a) => a.id === "mine")?.isPrime).toBeFalsy();
    expect(accounts.find((a) => a.id === "other")?.isPrime).toBe(true);
  });
});
