/**
 * `classifyCodexInventory` — the shared pure classifier behind the Codex
 * Info display's Barebone/Enriched breakdown
 * (docs/work/codex-info-barebone-enriched/design.md).
 *
 * Pins the exact arithmetic spelled out in the plan's T2 entry: every
 * barebone/enriched/watched/addressBook/appData field is driven by real
 * fixture data, never a hardcoded count, and the classification flips to
 * "enriched" the instant ANY enriched.* field is non-zero — including the
 * two cases that are easy to get backwards:
 *   - structural pure keys (isCodexGuard/isDuoPurePrime) count as BAREBONE,
 *     not enriched, even though they're pure keypairs like any other.
 *   - observational/observed Ouronet accounts get their OWN row
 *     (enriched.ouronetAccountsObservational) and must never be folded into
 *     either the barebone prime count or the owned-extra count — this is the
 *     exact "both files blend observational accounts" bug design.md exists
 *     to close.
 *   - an Arweave "account" is a ForeignKeyEntry with OPTIONAL seedId
 *     provenance, not an entry nested under IArweaveSeed — so an unlinked
 *     (legacy, no-provenance) foreignKeys entry must count as enriched-extra,
 *     never silently dropped or silently counted as barebone.
 */

import { describe, it, expect } from "vitest";
import { classifyCodexInventory } from "../src/codex/classifyCodexInventory.js";
import type {
  IStoaChainSeed,
  IArweaveSeed,
  IOuroAccount,
  IPureKeypair,
  AddressBookEntry,
  WatchListEntry,
  IConsumerSettings,
} from "../src/types/entities.js";
import type { ForeignKeyEntry } from "@ancientpantheon/codex-core";

const now = "2026-12-16T00:00:00.000Z";

function primeSeed(accountCount: number): IStoaChainSeed {
  return {
    id: "seed-prime",
    seedType: "koala",
    version: "1",
    index: 0,
    secret: "ciphertext",
    main: "k:prime",
    createdAt: now,
    isPrime: true,
    accounts: Array.from({ length: accountCount }, (_, i) => ({
      index: i,
      publicKey: `pub-${i}`,
      derivationPath: `m/44'/626'/0'/0/${i}`,
    })),
  };
}

function primeArweaveSeed(id = "arweave-seed-prime"): IArweaveSeed {
  return {
    id,
    secret: "ciphertext",
    createdAt: now,
    isPrime: true,
  };
}

function primeOuroAccount(): IOuroAccount {
  return {
    id: "ouro-prime",
    version: "1",
    isSmart: false,
    address: "k:prime",
    guard: null,
    stoaChainLedger: "k:prime",
    publicKey: "pub-prime",
    secret: "ciphertext",
    backup: "ciphertext",
    isPrime: true,
  };
}

function foreignKey(
  overrides: Partial<ForeignKeyEntry> & { id: string }
): ForeignKeyEntry {
  return {
    chainId: "arweave:mainnet",
    encryptedKeyfile: "ciphertext",
    ...overrides,
  };
}

/** Minimal fresh-kickstart-shaped fixture: 1 prime seed / 3 accounts, 1 prime
 *  ouro account, 1 prime arweave seed, zero pure keys, zero of everything
 *  else — the baseline every "flip to enriched" test starts from and mutates
 *  exactly one field away from. */
function baseState() {
  return {
    kadenaSeeds: [primeSeed(3)],
    arweaveSeeds: [primeArweaveSeed()],
    foreignKeys: [] as ForeignKeyEntry[],
    pureKeypairs: [] as IPureKeypair[],
    ouroAccounts: [primeOuroAccount()],
    addressBook: [] as AddressBookEntry[],
    watchList: [] as WatchListEntry[],
    consumerSettings: {} as Record<string, IConsumerSettings>,
  };
}

describe("classifyCodexInventory — barebone baseline", () => {
  it("classifies a fresh-kickstart-shaped fixture as barebone with every enriched.* field 0", () => {
    const result = classifyCodexInventory(baseState());

    expect(result.classification).toBe("barebone");
    expect(result.barebone).toEqual({
      chainwebSeeds: 1,
      chainwebKeys: 3,
      ouronetAccounts: 1,
      arweaveAccounts: 0,
      structuralPureKeys: 0,
    });
    expect(result.enriched).toEqual({
      ouronetAccountsOwnedExtra: 0,
      ouronetAccountsObservational: 0,
      chainwebSeedsExtra: 0,
      arweaveSeedsExtra: 0,
      seedBasedChainwebKeysExtra: 0,
      pureChainwebKeysExtra: 0,
      arweaveAccountsExtra: 0,
    });
  });
});

describe("classifyCodexInventory — pure keypairs", () => {
  it("flips classification to enriched and pureChainwebKeysExtra to 1 when a non-structural pure key is added", () => {
    const state = baseState();
    state.pureKeypairs = [
      {
        id: "pure-1",
        publicKey: "a".repeat(64),
        encryptedPrivateKey: "ciphertext",
        createdAt: now,
      },
    ];

    const result = classifyCodexInventory(state);

    expect(result.classification).toBe("enriched");
    expect(result.enriched.pureChainwebKeysExtra).toBe(1);
    expect(result.barebone.structuralPureKeys).toBe(0);
  });

  it("counts an isCodexGuard pure key under barebone.structuralPureKeys and keeps classification barebone", () => {
    const state = baseState();
    state.pureKeypairs = [
      {
        id: "guard-1",
        publicKey: "b".repeat(64),
        encryptedPrivateKey: "ciphertext",
        createdAt: now,
        isCodexGuard: true,
      },
    ];

    const result = classifyCodexInventory(state);

    expect(result.classification).toBe("barebone");
    expect(result.barebone.structuralPureKeys).toBe(1);
    expect(result.enriched.pureChainwebKeysExtra).toBe(0);
  });
});

describe("classifyCodexInventory — observational Ouronet accounts", () => {
  it("reports an isObservational account under enriched.ouronetAccountsObservational, absent from barebone.ouronetAccounts and enriched.ouronetAccountsOwnedExtra", () => {
    const state = baseState();
    state.ouroAccounts = [
      primeOuroAccount(),
      {
        id: "ouro-observational",
        version: "1",
        isSmart: false,
        address: "k:watched",
        guard: null,
        stoaChainLedger: null,
        publicKey: "pub-watched",
        secret: "",
        backup: "",
        isObservational: true,
      },
    ];

    const result = classifyCodexInventory(state);

    expect(result.enriched.ouronetAccountsObservational).toBe(1);
    expect(result.barebone.ouronetAccounts).toBe(1);
    expect(result.enriched.ouronetAccountsOwnedExtra).toBe(0);
  });
});

describe("classifyCodexInventory — watchList", () => {
  it("splits three mixed-type watchList entries across watched.{ouronet,chainweb,arweave}", () => {
    const state = baseState();
    state.watchList = [
      { id: "w1", label: "a", address: "addr1", type: "ouronet", createdAt: now },
      { id: "w2", label: "b", address: "addr2", type: "stoa", createdAt: now },
      { id: "w3", label: "c", address: "addr3", type: "arweave", createdAt: now },
    ];

    const result = classifyCodexInventory(state);

    expect(result.watched).toEqual({ ouronet: 1, chainweb: 1, arweave: 1 });
  });
});

describe("classifyCodexInventory — addressBook", () => {
  it("splits four all-type addressBook entries across addressBook.{ouronet,stoicTags,chainweb,arweave}", () => {
    const state = baseState();
    state.addressBook = [
      { id: "ab1", name: "a", address: "addr1", type: "ouronet", createdAt: now, updatedAt: now },
      { id: "ab2", name: "b", address: "tag", type: "stoic-tag", createdAt: now, updatedAt: now },
      { id: "ab3", name: "c", address: "addr3", type: "stoa", createdAt: now, updatedAt: now },
      { id: "ab4", name: "d", address: "addr4", type: "arweave", createdAt: now, updatedAt: now },
    ];

    const result = classifyCodexInventory(state);

    expect(result.addressBook).toEqual({
      ouronet: 1,
      stoicTags: 1,
      chainweb: 1,
      arweave: 1,
    });
  });
});

describe("classifyCodexInventory — appData", () => {
  it("reports appData.count as the number of consumerSettings keys", () => {
    const state = baseState();
    state.consumerSettings = {
      OuronetUI: {
        consumerName: "OuronetUI",
        consumerVersion: "1.0.0",
        schemaVersion: 1,
        settings: {},
        lastUpdatedAt: now,
      },
      AncientHoldings: {
        consumerName: "AncientHoldings",
        consumerVersion: "2.0.0",
        schemaVersion: 1,
        settings: {},
        lastUpdatedAt: now,
      },
    };

    const result = classifyCodexInventory(state);

    expect(result.appData.count).toBe(2);
  });
});

describe("classifyCodexInventory — extra chainweb/arweave seeds", () => {
  it("reports chainwebSeedsExtra=1, arweaveSeedsExtra=1, and the correct non-zero seedBasedChainwebKeysExtra for a second, non-prime seed of each kind", () => {
    const state = baseState();
    state.kadenaSeeds = [
      primeSeed(3),
      {
        id: "seed-extra",
        seedType: "koala",
        version: "1",
        index: 1,
        secret: "ciphertext",
        main: "k:extra",
        createdAt: now,
        isPrime: false,
        accounts: [
          { index: 0, publicKey: "pub-extra-0", derivationPath: "m/44'/626'/1'/0/0" },
          { index: 1, publicKey: "pub-extra-1", derivationPath: "m/44'/626'/1'/0/1" },
        ],
      },
    ];
    state.arweaveSeeds = [primeArweaveSeed(), primeArweaveSeed("arweave-seed-extra")];
    state.arweaveSeeds[1].isPrime = false;
    // The extra arweave seed must actually hold material to count as
    // "extra" — a non-prime seed with zero linked foreignKeys is
    // structurally empty, not enrichment (see the dedicated test below).
    state.foreignKeys = [foreignKey({ id: "fk-extra", seedId: "arweave-seed-extra" })];

    const result = classifyCodexInventory(state);

    // Total chainweb keys across both seeds (3 + 2) minus the prime seed's
    // own 3 leaves exactly the 2 accounts that live on the extra seed.
    expect(result.enriched.chainwebSeedsExtra).toBe(1);
    expect(result.enriched.arweaveSeedsExtra).toBe(1);
    expect(result.enriched.seedBasedChainwebKeysExtra).toBe(2);
  });

  it("reports seedBasedChainwebKeysExtra=0 when extra accounts are appended to the PRIME seed itself rather than a new seed existing", () => {
    const state = baseState();
    // Same single prime seed as baseState(), but with 2 more accounts than
    // its original 3 — no second seed anywhere in kadenaSeeds.
    const grownPrimeSeed = primeSeed(3);
    grownPrimeSeed.accounts = [
      ...grownPrimeSeed.accounts,
      { index: 3, publicKey: "pub-3", derivationPath: "m/44'/626'/0'/0/3" },
      { index: 4, publicKey: "pub-4", derivationPath: "m/44'/626'/0'/0/4" },
    ];
    state.kadenaSeeds = [grownPrimeSeed];

    const result = classifyCodexInventory(state);

    // barebone.chainwebKeys is computed LIVE as the sum of accounts.length
    // across prime seeds, so it already reflects all 5 current accounts —
    // the same 5 that "sum across ALL kadenaSeeds" also reports. The
    // subtraction therefore cancels to 0 for growth on the prime seed
    // itself: algebraically, allChainwebKeys - barebone.chainwebKeys always
    // equals the sum over NON-prime seeds only, regardless of how large the
    // prime seed's own account count is. This contradicts the plan's prose
    // ("captures ... extra keys added to the prime seed itself beyond its
    // original set") — there is no field anywhere in this state slice that
    // records what the prime seed's "original" account count was, so no
    // formula built only from current-state inputs can distinguish
    // originally-derived accounts from later-derived ones on the SAME seed.
    // This is flagged in the task report as a real plan/prose-vs-arithmetic
    // discrepancy, not fixed here — fixing it would require a new,
    // out-of-scope field (an original-account-count snapshot) that does not
    // exist in CodexStoreState today.
    expect(result.barebone.chainwebKeys).toBe(5);
    expect(result.enriched.seedBasedChainwebKeysExtra).toBe(0);
  });

  it("does NOT count a non-prime chainweb seed with zero derived accounts as enriched — found via behavioral verification against kickstartCodex's own 'fresh-dalos backing seed' (F-012, store.ts: 'always persisted, non-prime', accounts: [])", () => {
    const state = baseState();
    state.kadenaSeeds = [
      primeSeed(3),
      {
        id: "seed-backing",
        seedType: "koala",
        version: "2",
        index: 0,
        secret: "ciphertext",
        main: "",
        createdAt: now,
        isPrime: false,
        accounts: [], // exactly kickstartCodex's F-012 shape — isPrime:false, main:"", accounts:[]
      },
    ];

    const result = classifyCodexInventory(state);

    expect(result.enriched.chainwebSeedsExtra).toBe(0);
    expect(result.classification).toBe("barebone");
  });

  it("does NOT count a non-prime arweave seed with zero linked foreignKeys as enriched — same reasoning, applied symmetrically", () => {
    const state = baseState();
    state.arweaveSeeds = [primeArweaveSeed(), primeArweaveSeed("arweave-seed-empty")];
    state.arweaveSeeds[1].isPrime = false;
    // No foreignKeys entry anywhere references "arweave-seed-empty".

    const result = classifyCodexInventory(state);

    expect(result.enriched.arweaveSeedsExtra).toBe(0);
    expect(result.classification).toBe("barebone");
  });

  it("STILL counts a non-prime seed of either kind once it actually holds material (contrast case, guards against over-correcting)", () => {
    const state = baseState();
    state.kadenaSeeds = [
      primeSeed(3),
      {
        id: "seed-used",
        seedType: "koala",
        version: "2",
        index: 0,
        secret: "ciphertext",
        main: "k:used",
        createdAt: now,
        isPrime: false,
        accounts: [{ index: 0, publicKey: "pub-used-0", derivationPath: "m/44'/626'/1'/0/0" }],
      },
    ];
    state.arweaveSeeds = [primeArweaveSeed(), primeArweaveSeed("arweave-seed-used")];
    state.arweaveSeeds[1].isPrime = false;
    state.foreignKeys = [
      foreignKey({ id: "fk-used", seedId: "arweave-seed-used" }),
    ];

    const result = classifyCodexInventory(state);

    expect(result.enriched.chainwebSeedsExtra).toBe(1);
    expect(result.enriched.arweaveSeedsExtra).toBe(1);
    expect(result.classification).toBe("enriched");
  });
});

describe("classifyCodexInventory — Arweave accounts (foreignKeys provenance)", () => {
  it("counts two seed-provenanced foreignKeys entries as barebone.arweaveAccounts, with zero arweaveAccountsExtra", () => {
    const state = baseState();
    state.foreignKeys = [
      foreignKey({ id: "fk1", seedId: "arweave-seed-prime", index: 0 }),
      foreignKey({ id: "fk2", seedId: "arweave-seed-prime", index: 1 }),
    ];

    const result = classifyCodexInventory(state);

    expect(result.barebone.arweaveAccounts).toBe(2);
    expect(result.enriched.arweaveAccountsExtra).toBe(0);
  });

  it("keeps barebone.arweaveAccounts at 2 and reports a third, no-provenance foreignKeys entry under enriched.arweaveAccountsExtra", () => {
    const state = baseState();
    state.foreignKeys = [
      foreignKey({ id: "fk1", seedId: "arweave-seed-prime", index: 0 }),
      foreignKey({ id: "fk2", seedId: "arweave-seed-prime", index: 1 }),
      // Legacy, no-provenance shape: no seedId at all.
      foreignKey({ id: "fk3" }),
    ];

    const result = classifyCodexInventory(state);

    expect(result.classification).toBe("enriched");
    expect(result.barebone.arweaveAccounts).toBe(2);
    expect(result.enriched.arweaveAccountsExtra).toBe(1);
  });
});
