/**
 * master-ouronet-account-observational.test.ts — hazard H2 of
 * `docs/work/observational-ouronet-accounts/design.md`: the prime/master
 * ANCHOR must never land on an observational account (one added by address,
 * with no derivation and so possibly no key material) while a seed-derived
 * account exists.
 *
 * This is the canonical resolver that feeds the nine activation modals,
 * `usePatronAutoSelect`, `DualApiPanel` and `PendingKeyChangesSection`'s
 * migration executor — and in a consumer the row it returns also becomes the
 * default FEE PAYER. An observational row sorting first would therefore make
 * a watch-only account sign and pay for the whole codex.
 *
 * Each case guards a distinct regression:
 *   (fallback skips observational) the hazard itself.
 *   (explicit `isPrime` honoured) the design's deliberate carve-out: the flag
 *       is a user act and outranks the exclusion, so a codex that pinned an
 *       observational account stays pinned to it.
 *   (all-observational) a watch-only codex must still resolve an ANCHOR;
 *       returning `undefined` would strip every surface of its master row.
 *   (legacy `isObserved`) design D2 — the consumer shipped that key name and
 *       may already have persisted it, so reading only `isObservational`
 *       would silently re-anchor exactly the codexes at risk. codex-core must
 *       not import codex-ouronet, so the flag is read STRUCTURALLY here and
 *       this case is what pins both key names.
 *   (settled id wins) identity still outranks everything, observational or
 *       not — the precedence chain is extended, not reordered.
 *   (`ignorePrimeFlag`) the three deliberately POSITIONAL fallbacks
 *       (`OuronetAccountsTab`'s unsealed branch, `CodexIdPage`'s
 *       `currentPrimeAccount`, `deleteOuroAccount`'s next-active pick) reach
 *       the same exclusion through this one helper rather than each carrying
 *       a copy of the predicate.
 */

import { describe, it, expect } from "vitest";

import {
  resolveMasterOuronetAccount,
  type MasterOuronetAccountCandidate,
} from "../src/codex/masterOuronetAccount.js";

const observational = (id: string): MasterOuronetAccountCandidate => ({
  id,
  isObservational: true,
});

/** The shape the consumer's shipped implementation persisted (design D2). */
const legacyObserved = (id: string): MasterOuronetAccountCandidate => ({
  id,
  isObserved: true,
});

const seedDerived = (id: string): MasterOuronetAccountCandidate => ({ id });

describe("resolveMasterOuronetAccount — observational exclusion (H2)", () => {
  it("skips an observational account sorted FIRST while a seed-derived one exists", () => {
    const accounts = [observational("watched"), seedDerived("mine")];

    expect(resolveMasterOuronetAccount(accounts)?.id).toBe("mine");
  });

  it("skips a LEGACY `isObserved` row identically", () => {
    const accounts = [legacyObserved("watched"), seedDerived("mine")];

    expect(resolveMasterOuronetAccount(accounts)?.id).toBe("mine");
  });

  it("honours an EXPLICIT `isPrime: true` on an observational account", () => {
    const accounts = [
      seedDerived("mine"),
      { ...observational("pinned"), isPrime: true },
    ];

    expect(resolveMasterOuronetAccount(accounts)?.id).toBe("pinned");
  });

  it("resolves the first account of an ALL-observational codex rather than nothing", () => {
    const accounts = [observational("first"), legacyObserved("second")];

    expect(resolveMasterOuronetAccount(accounts)?.id).toBe("first");
  });

  it("still lets a settled master id outrank the exclusion", () => {
    const accounts = [seedDerived("mine"), observational("settled")];

    expect(resolveMasterOuronetAccount(accounts, "settled")?.id).toBe("settled");
  });
});

describe("resolveMasterOuronetAccount — `ignorePrimeFlag` (the positional sites)", () => {
  it("skips observational rows without letting an `isPrime` stamp participate", () => {
    // The real shape at `CodexIdPage`/`OuronetAccountsTab`: a stray `isPrime`
    // stamp sits on an account the codex's own display does NOT treat as
    // prime, which is exactly why those two sites are positional. The
    // exclusion must not smuggle the flag back in.
    const accounts = [
      observational("watched"),
      seedDerived("positional"),
      { ...seedDerived("stray-stamp"), isPrime: true },
    ];

    expect(
      resolveMasterOuronetAccount(accounts, null, { ignorePrimeFlag: true })?.id,
    ).toBe("positional");
  });

  it("falls back to the first row when every account is observational", () => {
    const accounts = [observational("first"), observational("second")];

    expect(
      resolveMasterOuronetAccount(accounts, null, { ignorePrimeFlag: true })?.id,
    ).toBe("first");
  });

  it("resolves an ordinary codex to position 0, exactly as the raw `accounts[0]` did", () => {
    const accounts = [seedDerived("a"), seedDerived("b")];

    expect(
      resolveMasterOuronetAccount(accounts, null, { ignorePrimeFlag: true })?.id,
    ).toBe("a");
    expect(
      resolveMasterOuronetAccount([], null, { ignorePrimeFlag: true }),
    ).toBeUndefined();
  });
});
