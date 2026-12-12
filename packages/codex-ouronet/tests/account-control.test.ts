/**
 * `describeAccountControl` — the ONE capability primitive (design D3).
 *
 * The question it answers is deliberately NOT "where did this account come
 * from" but "what can this codex sign for it", split in two because the chain
 * splits it in two: the account's GUARD keys authorize control (stake, sets,
 * nonces, StoicTag) and its registered PAYMENT key authorizes spending. A
 * codex can hold either, both, or neither, and an account added by address is
 * only unusable when it holds neither — exactly as true of a seed-derived
 * account whose keys were removed.
 *
 * Four traps are pinned here because each one has already been paid for in
 * this repo:
 *
 *  1. `buildCodexPubSet(kadenaSeeds, [], pureKeypairs)` — the THREE-argument
 *     form (`zbom/patron/usePatronAutoSelect.ts:43`). The middle slot is the
 *     flat `stoaChainAccounts` mirror this package does not model; dropping
 *     the THIRD argument silently omits every pure keypair from the pub set,
 *     so a fully controllable account reports as unreachable. Pinned by the
 *     "keys only in pureKeypairs" case below.
 *  2. The payment key is read through `resolveOuroAccountLedger`, never
 *     `account.stoaChainLedger` directly: `dd485a5` renamed the field and
 *     shipped no migration, so every pre-v0.2.0 codex stores the value under
 *     `kadenaLedger` (`tests/legacy-ouro-ledger-alias.test.ts` measures this
 *     on a real export). Pinned by the legacy-only case below.
 *  3. A STOIC seed's payment address is BARE; every other seed type's carries
 *     the `k:` sigil (`state/store.ts:2680`). Both forms must reduce to the
 *     bare pubkey the codex actually stores. Both are covered.
 *  4. `guardKnown === false` (guard `null` — not yet synced) is NOT "no". A
 *     freshly added row reports "still reading from chain" and must not share
 *     the watching-only sentence, or its buttons flicker from unreachable to
 *     usable and read as a bug.
 */

import { describe, it, expect } from "vitest";
import { describeAccountControl } from "../src/accounts/accountControl.js";
import type {
  IOuroAccount,
  IPureKeypair,
  IStoaChainSeed,
} from "../src/types/entities.js";

// ── Key material (public halves only; no ciphertext, nothing derivable) ─────
const GUARD_PUB = "a".repeat(63) + "1";
const PAYMENT_PUB = "b".repeat(63) + "2";
const FOREIGN_GUARD_PUB = "c".repeat(63) + "3";
const FOREIGN_PAYMENT_PUB = "d".repeat(63) + "4";

/** A seed holding the two keys under test at positions 0/1, in the nested
 *  `seeds[].accounts[]` shape `buildCodexPubSet`'s FIRST argument walks. */
const seedWith = (...publicKeys: string[]): IStoaChainSeed => ({
  id: "seed-1",
  seedType: "koala",
  version: "1.0",
  index: 0,
  secret: "ct-seed-secret",
  main: "k:" + publicKeys[0],
  createdAt: "2026-12-01T00:00:00.000Z",
  accounts: publicKeys.map((publicKey, index) => ({
    index,
    publicKey,
    derivationPath: `m/44'/626'/0'/0/${index}`,
  })),
});

const pureKeypairWith = (publicKey: string): IPureKeypair => ({
  id: `pure-${publicKey.slice(0, 4)}`,
  publicKey,
  encryptedPrivateKey: "ct-pure-private",
  createdAt: "2026-12-01T00:00:00.000Z",
});

const account = (over: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: "ouro-1",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.AbCdEf",
  guard: { pred: "keys-all", keys: [GUARD_PUB] },
  stoaChainLedger: "k:" + PAYMENT_PUB,
  publicKey: "9H.ouroPublicKey",
  secret: "",
  backup: "",
  ...over,
});

/** An account added by address: flagged, keyless, nothing known from chain. */
const observational = (over: Partial<IOuroAccount> = {}): IOuroAccount => ({
  ...account({ guard: null, stoaChainLedger: null, ...over }),
  isObservational: true,
});

const fullCodex = {
  kadenaSeeds: [seedWith(GUARD_PUB, PAYMENT_PUB)],
  pureKeypairs: [] as IPureKeypair[],
};
const emptyCodex = { kadenaSeeds: [] as IStoaChainSeed[], pureKeypairs: [] };

describe("describeAccountControl — the three capability states", () => {
  it("reports an observational account with BOTH keys as fully usable", () => {
    const r = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [GUARD_PUB] },
      stoaChainLedger: "k:" + PAYMENT_PUB,
    }), fullCodex);

    expect(r.observational).toBe(true);
    expect(r.guardKnown).toBe(true);
    expect(r.canControl).toBe(true);
    expect(r.paymentKnown).toBe(true);
    expect(r.canSpend).toBe(true);
    // Design D3 / acceptance 9: no action is disabled on account of provenance.
    expect(r.limitation).toContain("behaves as one of your own");
  });

  it("reports controllable-but-not-spendable when the payment key is not on record", () => {
    const r = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [GUARD_PUB] },
      stoaChainLedger: null,
    }), fullCodex);

    expect(r.canControl).toBe(true);
    expect(r.paymentKnown).toBe(false);
    expect(r.canSpend).toBe(false);
    expect(r.limitation).toContain("cannot spend");
    expect(r.limitation).not.toContain("behaves as one of your own");
  });

  it("reports controllable-but-not-spendable when the payment key on record is someone else's", () => {
    // paymentKnown is TRUE here and canSpend still false — the distinction
    // H3 exists for: being able to sign FOR an account is not permission to
    // spend its money.
    const r = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [GUARD_PUB] },
      stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
    }), fullCodex);

    expect(r.canControl).toBe(true);
    expect(r.paymentKnown).toBe(true);
    expect(r.canSpend).toBe(false);
    expect(r.limitation).toContain("cannot spend");
  });

  it("reports watching-only when the codex holds neither key", () => {
    const r = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [FOREIGN_GUARD_PUB] },
      stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
    }), fullCodex);

    expect(r.guardKnown).toBe(true);
    expect(r.canControl).toBe(false);
    expect(r.canSpend).toBe(false);
    expect(r.limitation).toContain("Watching only");
  });

  it("reports spendable-but-not-controllable without claiming watching-only", () => {
    // Reachable: the codex holds the payment key but none of the guard keys.
    // T6 will offer this account as a patron, so a "you hold neither key"
    // sentence beside a usable fee-payer would be a visible contradiction.
    const r = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [FOREIGN_GUARD_PUB] },
      stoaChainLedger: "k:" + PAYMENT_PUB,
    }), fullCodex);

    expect(r.canControl).toBe(false);
    expect(r.canSpend).toBe(true);
    expect(r.limitation).not.toContain("Watching only");
    expect(r.limitation).toContain("cannot control");
  });
});

describe("describeAccountControl — unknown is not no", () => {
  it("separates an unsynced guard from a foreign one with its own sentence", () => {
    const unsynced = describeAccountControl(observational({ guard: null }), fullCodex);
    const foreign = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [FOREIGN_GUARD_PUB] },
    }), fullCodex);

    expect(unsynced.guardKnown).toBe(false);
    expect(unsynced.canControl).toBe(false);
    // The whole point: a freshly added row must not be told it is unreachable
    // before the first sync has read its guard.
    expect(unsynced.limitation).not.toContain("Watching only");
    expect(unsynced.limitation).not.toBe(foreign.limitation);
    expect(unsynced.limitation).toContain("still reading");
  });
});

describe("describeAccountControl — reading the payment key", () => {
  it("matches a BARE (stoic-seed) payment address, which carries no k: sigil", () => {
    const r = describeAccountControl(observational({
      stoaChainLedger: PAYMENT_PUB,
    }), fullCodex);

    expect(r.paymentKnown).toBe(true);
    expect(r.canSpend).toBe(true);
  });

  it("does not strip a k: that is not a prefix", () => {
    // `slice(2)` applied unconditionally would turn a bare address into a
    // 62-char stub that matches nothing.
    const r = describeAccountControl(observational({
      stoaChainLedger: FOREIGN_PAYMENT_PUB,
    }), fullCodex);

    expect(r.canSpend).toBe(false);
  });

  it("resolves canSpend on a legacy account carrying ONLY kadenaLedger", () => {
    // Proves the read goes through `resolveOuroAccountLedger`:
    // `DALOS.UR_AccountKadena` was renamed away and is dead on chain, but
    // every pre-v0.2.0 codex stores the live payment key under this name.
    const legacy = observational({ stoaChainLedger: null });
    delete (legacy as { stoaChainLedger?: unknown }).stoaChainLedger;
    (legacy as { kadenaLedger?: string }).kadenaLedger = "k:" + PAYMENT_PUB;

    const r = describeAccountControl(legacy, fullCodex);

    expect(r.paymentKnown).toBe(true);
    expect(r.canSpend).toBe(true);
  });

  it("treats an empty-string payment key as not on record", () => {
    const r = describeAccountControl(observational({ stoaChainLedger: "" }), fullCodex);

    expect(r.paymentKnown).toBe(false);
    expect(r.canSpend).toBe(false);
  });
});

describe("describeAccountControl — the pub set", () => {
  it("finds keys held ONLY as pure keypairs (the three-argument buildCodexPubSet)", () => {
    // Omitting buildCodexPubSet's THIRD argument makes both answers false
    // here and reports a fully controllable account as unreachable.
    const r = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [GUARD_PUB] },
      stoaChainLedger: "k:" + PAYMENT_PUB,
    }), {
      kadenaSeeds: [],
      pureKeypairs: [pureKeypairWith(GUARD_PUB), pureKeypairWith(PAYMENT_PUB)],
    });

    expect(r.canControl).toBe(true);
    expect(r.canSpend).toBe(true);
  });

  it("honours a multi-key guard's predicate rather than any single match", () => {
    // keys-all over two keys with only one held: satisfied must be false, so
    // the answer comes from `analyzeGuard` and not from set membership.
    const r = describeAccountControl(observational({
      guard: { pred: "keys-all", keys: [GUARD_PUB, FOREIGN_GUARD_PUB] },
    }), fullCodex);

    expect(r.canControl).toBe(false);

    const any = describeAccountControl(observational({
      guard: { pred: "keys-any", keys: [GUARD_PUB, FOREIGN_GUARD_PUB] },
    }), fullCodex);

    expect(any.canControl).toBe(true);
  });
});

describe("describeAccountControl — provenance", () => {
  it("returns limitation null for a seed-derived account, capabilities intact", () => {
    const r = describeAccountControl(account(), fullCodex);

    expect(r.observational).toBe(false);
    expect(r.canControl).toBe(true);
    expect(r.canSpend).toBe(true);
    expect(r.limitation).toBeNull();
  });

  it("returns limitation null for a seed-derived account the codex cannot sign for", () => {
    // Provenance-gated, never capability-gated in reverse: a keyless
    // seed-derived account is not given an observational sentence.
    const r = describeAccountControl(account(), emptyCodex);

    expect(r.observational).toBe(false);
    expect(r.canControl).toBe(false);
    expect(r.canSpend).toBe(false);
    expect(r.limitation).toBeNull();
  });

  it("reads the legacy `isObserved` flag as observational (design D2)", () => {
    const legacy: IOuroAccount = {
      ...account({ guard: null, stoaChainLedger: null }),
      isObserved: true,
    };

    const r = describeAccountControl(legacy, fullCodex);

    expect(r.observational).toBe(true);
    expect(r.limitation).not.toBeNull();
  });

  it("answers for a null account without throwing", () => {
    // `usePatronAutoSelect`'s prime branch holds `IOuroAccount | null` and
    // T6 calls through on it; a throw there takes the patron selector down.
    const r = describeAccountControl(null, fullCodex);

    expect(r.observational).toBe(false);
    expect(r.guardKnown).toBe(false);
    expect(r.canControl).toBe(false);
    expect(r.paymentKnown).toBe(false);
    expect(r.canSpend).toBe(false);
  });
});

/**
 * A GUARD WHOSE KEYS CANNOT BE EVALUATED IS NOT A SATISFIED GUARD.
 *
 * `analyzeGuard` derives its threshold from `guard.keys`, so a guard with no
 * key list gets threshold 0 — and holding 0 keys satisfies a threshold of 0.
 * Probed against the real stoa-core, with an EMPTY codex pub set:
 *
 *   analyzeGuard({ pred: "keys-all", keys: [] }, pubs).satisfied   -> true
 *   analyzeGuard({ keysetref: { ns, ksn } }, pubs).satisfied       -> true
 *   analyzeGuard({}, pubs).satisfied                               -> true
 *
 * That shape is REACHABLE, not hypothetical. `OuronetAccountsTab.hydrate`
 * writes the RAW chain guard into `account.guard`, and an account guarded by
 * a keyset-REFERENCE arrives as `{ keysetref: { ns, ksn } }` carrying no
 * `keys` at all — which is the entire reason `guards/resolveGuardKeys.ts` has
 * a keyset-ref branch and the ZBOM modals re-resolve the guard with a
 * separate read before signing.
 *
 * Reporting `canControl: true` there would light every action button on an
 * account the codex provably cannot sign for, and the refusal would arrive at
 * submit as `Keyset failure` — the exact "looked available, died at the end"
 * failure this primitive exists to pre-empt. So an unevaluable guard is
 * reported as NOT KNOWN, never as satisfied, and `guardUnresolvedRef` names
 * the outstanding reference so the UI can say which read is missing instead
 * of claiming to be mid-sync forever.
 */
describe("describeAccountControl — a guard whose keys cannot be evaluated", () => {
  it("refuses canControl for an UNRESOLVED keyset-ref guard", () => {
    const result = describeAccountControl(
      observational({ guard: { keysetref: { ns: "ouronet-ns", ksn: "dh_sc-keyset" } } as never }),
      fullCodex,
    );
    expect(result.canControl).toBe(false);
    expect(result.guardKnown).toBe(false);
    expect(result.guardUnresolvedRef).toBe("ouronet-ns.dh_sc-keyset");
    expect(result.limitation).toContain("ouronet-ns.dh_sc-keyset");
  });

  it("refuses canControl for an EMPTY key list", () => {
    const result = describeAccountControl(
      observational({ guard: { pred: "keys-all", keys: [] } }),
      emptyCodex,
    );
    expect(result.canControl).toBe(false);
    expect(result.guardKnown).toBe(false);
    expect(result.guardUnresolvedRef).toBeNull();
  });

  it("still reports canControl for a real guard the codex satisfies", () => {
    const result = describeAccountControl(
      observational({ guard: { pred: "keys-any", keys: [GUARD_PUB] } }),
      fullCodex,
    );
    expect(result.guardKnown).toBe(true);
    expect(result.canControl).toBe(true);
    expect(result.guardUnresolvedRef).toBeNull();
  });

  it("applies the same rule to a SEED-DERIVED account — the hole is not provenance-specific", () => {
    const result = describeAccountControl(
      account({ guard: { keysetref: { ns: "ouronet-ns", ksn: "x-keyset" } } as never }),
      emptyCodex,
    );
    expect(result.canControl).toBe(false);
    expect(result.guardKnown).toBe(false);
    expect(result.limitation).toBeNull();
  });
});

