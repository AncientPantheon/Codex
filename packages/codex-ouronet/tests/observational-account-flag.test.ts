/**
 * `IOuroAccount.isObservational` — the flag that says "added by address, no
 * derivation" (design D1/D2), with the consumer's shipped legacy name
 * `isObserved` accepted on READ.
 *
 * Why each of these is pinned rather than trusted:
 *
 *   - The flag is the ONLY thing distinguishing a keyless, watched account
 *     from a seed-derived one the codex can sign for. A reader that misses it
 *     reports a keyless row as "mine" — which is how the add-by-address
 *     clobber hazard (H1) arrives by a second door, and the user's real
 *     secret is the thing on the other side of it.
 *   - `isObservational` is declared `?: true`, ABSENT on seed-derived
 *     accounts and never written as `false`. Absence is the contract every
 *     downstream fallback (prime/anchor selection) branches on, so a writer
 *     that stamps `false` must fail here and not three waves later.
 *   - OuronetUI shipped `isObserved` and may ALREADY have persisted it. The
 *     normalizer therefore copies it forward and — following the
 *     skip-not-drop discipline `kadenaLedger` established in the same file —
 *     leaves it exactly as stored, so an older build of the consumer reading
 *     the same codex still sees its own flag.
 */

import { describe, it, expect } from "vitest";
import type { IOuroAccount } from "../src/types/entities.js";
import {
  OBSERVATIONAL_FLAG,
  LEGACY_OBSERVATIONAL_FLAG,
  isObservationalAccount,
  normalizeLegacyOuroAccount,
  normalizeLegacyOuroAccounts,
} from "../src/types/entities.js";

/** A seed-derived account as `addOuroAccount` actually writes one: real
 *  ciphertext fields, and NO observational key of either name. Public-shaped
 *  placeholders only. */
const seedDerivedAccount: IOuroAccount = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Prime Codex Seed",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.ÇñLŁ€pmœöĐWĂΓБñвíûζαβçŸ¢ETΛĆUтȚΛrFĆØĆξЪп1HěńÚяŹĂ7ζoãЦЩЭЯ₳îÀýJξÙу5юĘȘĂγ9",
  guard: { pred: "keys-any", keys: ["9H.ahG73Fj", "9H.vmpBzD22"] },
  stoaChainLedger:
    "k:e20f267264634c5bc76e15dd5a9df6703fc3c06726e7674aa6217edeb064f231",
  publicKey:
    "9H.ahG73FjM5pHvmpBzD22dFmKKAhnnoh3eeMqlghxmfamGHGaH25ymeczx7Mi5Fqnlx",
  secret: "ct-ouro-secret",
  backup: "ct-ouro-backup",
};

/** An account as the CONSUMER (OuronetUI) persisted it before this package
 *  had a name for the concept: the legacy flag, `guard: null` because nothing
 *  has synced it yet, and empty ciphertext because there is no key material
 *  to encrypt. */
const legacyObservedAccount = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Watched account",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.someoneElsesAccountString",
  guard: null,
  stoaChainLedger: null,
  publicKey: "",
  secret: "",
  backup: "",
  isObserved: true,
} as unknown as IOuroAccount;

describe("isObservationalAccount", () => {
  it("reads the canonical flag", () => {
    expect(isObservationalAccount({ isObservational: true })).toBe(true);
  });

  it("reads the consumer's legacy `isObserved` flag too", () => {
    // The data-loss case: a codex OuronetUI already wrote. Reading this row
    // as seed-derived makes the package offer to sign with keys that do not
    // exist, and lets a later add-by-address overwrite a real account.
    expect(isObservationalAccount(legacyObservedAccount)).toBe(true);
  });

  it("agrees with the exported flag names", () => {
    // The constants exist so consumers stop hardcoding the strings; if either
    // drifts from the key the predicate actually reads, every consumer that
    // keys off the constant silently stops matching.
    expect(isObservationalAccount({ [OBSERVATIONAL_FLAG]: true })).toBe(true);
    expect(
      isObservationalAccount({ [LEGACY_OBSERVATIONAL_FLAG]: true })
    ).toBe(true);
  });

  it("reports a seed-derived account as not observational, with the flag ABSENT", () => {
    // Absence — not `false` — is the stored contract. `in` is asserted
    // because a `false` would read identically through the predicate while
    // breaking every `"isObservational" in acct` branch downstream.
    expect(isObservationalAccount(seedDerivedAccount)).toBe(false);
    expect(OBSERVATIONAL_FLAG in seedDerivedAccount).toBe(false);
    expect(LEGACY_OBSERVATIONAL_FLAG in seedDerivedAccount).toBe(false);
  });

  it("treats an explicitly false flag of either name as not observational", () => {
    expect(isObservationalAccount({ isObservational: undefined })).toBe(false);
    expect(
      isObservationalAccount({ isObserved: false } as Partial<IOuroAccount>)
    ).toBe(false);
  });

  it("tolerates null, undefined and partial accounts", () => {
    // Call sites read the ACTIVE account, which is `null` until one is
    // selected — the same `.startsWith of undefined` class of crash the
    // ledger resolver is already defensive about.
    expect(isObservationalAccount(null)).toBe(false);
    expect(isObservationalAccount(undefined)).toBe(false);
    expect(isObservationalAccount({})).toBe(false);
  });
});

describe("normalizeLegacyOuroAccount — the observational flag", () => {
  it("copies a legacy `isObserved: true` forward into `isObservational: true`", () => {
    const normalized = normalizeLegacyOuroAccount(legacyObservedAccount);
    expect(normalized.isObservational).toBe(true);
  });

  it("leaves the legacy key exactly as stored (skip-not-drop)", () => {
    // Clearing it would strand an older build of the consumer reading the
    // same codex: it only knows `isObserved`, and would see this keyless row
    // as one of the user's own.
    const normalized = normalizeLegacyOuroAccount(legacyObservedAccount);
    expect(normalized.isObserved).toBe(true);
  });

  it("adopts BOTH legacy names in one pass", () => {
    // Guards the early-return ordering: the ledger branch must not short out
    // the observational adoption (or vice versa) for a row carrying both
    // pre-rename names.
    const bothLegacy = {
      ...legacyObservedAccount,
      stoaChainLedger: null,
      kadenaLedger: "k:deadbeef",
    } as unknown as IOuroAccount;
    const normalized = normalizeLegacyOuroAccount(bothLegacy);
    expect(normalized.stoaChainLedger).toBe("k:deadbeef");
    expect(normalized.isObservational).toBe(true);
    expect(normalized.kadenaLedger).toBe("k:deadbeef");
    expect(normalized.isObserved).toBe(true);
  });

  it("never invents the flag on a seed-derived account", () => {
    const normalized = normalizeLegacyOuroAccount(seedDerivedAccount);
    expect(normalized).toBe(seedDerivedAccount);
    expect(OBSERVATIONAL_FLAG in normalized).toBe(false);
  });

  it("returns an already-canonical observational account BY REFERENCE", () => {
    // The churn-free contract: running the rule on its own output must not
    // report a change, or every load write-backs the codex again.
    const canonical: IOuroAccount = {
      ...seedDerivedAccount,
      isObservational: true,
    };
    expect(normalizeLegacyOuroAccount(canonical)).toBe(canonical);
  });
});

describe("normalizeLegacyOuroAccounts — the observational flag", () => {
  it("reports the adoption as a change and yields both flags", () => {
    const { accounts, changed } = normalizeLegacyOuroAccounts([
      legacyObservedAccount,
    ]);
    expect(changed).toBe(true);
    expect(accounts[0]!.isObservational).toBe(true);
    expect(accounts[0]!.isObserved).toBe(true);
  });

  it("reports no change for a slice that needs no adoption", () => {
    const input = [seedDerivedAccount];
    const { accounts, changed } = normalizeLegacyOuroAccounts(input);
    expect(changed).toBe(false);
    expect(accounts).toBe(input);
  });
});
