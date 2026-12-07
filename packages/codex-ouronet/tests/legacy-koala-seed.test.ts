/**
 * "Restore Legacy" — detecting koala seed words, and installing the legacy
 * koala seed alongside a brand-new codex.
 *
 * WHY THIS EXISTS (owner request, 2026-12-06): users who originally created
 * their codex with KOALA words have an on-chain Ouronet account whose keys
 * come from the OLD koala derivation. Creating a NEW codex with those same
 * words uses the CURRENT derivation, so the new codex does not hold the keys
 * their account actually uses — and today they must add the koala seed by
 * hand afterwards. Restore Legacy does it for them, from the words they
 * already typed.
 *
 * Koala IS BIP39/SLIP-10 (`store.ts`'s own comment: "koala → BIP39/SLIP-10"),
 * so "is this koala dictionary" is exactly a BIP39 validation — CHECKSUM
 * included, which is what makes it safe to act on automatically.
 */
import { describe, it, expect } from "vitest";
import { isKoalaMnemonic } from "@ancientpantheon/codex-ouronet/codex-identity";

// A real BIP39 English mnemonic (the canonical all-zero-entropy vector).
// A throwaway test vector, published in BIP39 itself — backs nothing.
const KOALA_WORDS =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

// DALOS words — the charset a NEW codex is seeded with. Not BIP39.
const DALOS_WORDS = "orbit lantern meadow cobalt granite ember";

describe("isKoalaMnemonic", () => {
  it("recognises a real koala (BIP39) phrase", async () => {
    expect(await isKoalaMnemonic(KOALA_WORDS)).toBe(true);
  });

  it("rejects DALOS words — the default for a NEW codex", async () => {
    // The whole feature hinges on this not false-positiving: offering to
    // install a "legacy seed" derived from words that were never koala would
    // put keys in the codex that correspond to nothing the user owns.
    expect(await isKoalaMnemonic(DALOS_WORDS)).toBe(false);
  });

  it("rejects a NEAR MISS — every word in the wordlist, but the checksum fails", async () => {
    // One word swapped for another REAL BIP39 word. This is the case the
    // handoff warns OuronetUI about: a legacy phrase with a single typo
    // reads as "not koala", so the toggle would silently never appear.
    const nearMiss = KOALA_WORDS.replace(/about$/, "zoo");
    expect(await isKoalaMnemonic(nearMiss)).toBe(false);
  });

  it("rejects empty and whitespace-only input without throwing", async () => {
    expect(await isKoalaMnemonic("")).toBe(false);
    expect(await isKoalaMnemonic("   ")).toBe(false);
  });

  it("tolerates surrounding and repeated whitespace in an otherwise valid phrase", async () => {
    // Users paste. A phrase that is koala must not be judged non-koala
    // because of how it was pasted.
    expect(await isKoalaMnemonic(`  ${KOALA_WORDS.replace(/ /g, "  ")}  `)).toBe(true);
  });

  it("never throws on arbitrary junk — it answers false", async () => {
    for (const junk of ["!!!", "123 456", "a".repeat(500), "abandon"]) {
      expect(await isKoalaMnemonic(junk)).toBe(false);
    }
  });
});

// ─── The engine seam: installing the legacy koala seed at kickstart ────────

import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { KadenaWalletBuilder as StoaChainWalletBuilder } from "@stoachain/stoa-core/wallet";
import { smartDecrypt } from "@stoachain/stoa-core/crypto";
import { FORMER_CODEX_PRIME_SEED } from "@ancientpantheon/codex-core";

const PW = "a-throwaway-dev-password";
const T = { timeout: 300_000 };

async function freshStore() {
  const store = createCodexStore();
  await store.getState().actions.init(new MemoryCodexAdapter("dev"), "dev");
  await store.getState().actions.authenticate(PW);
  return store;
}

/** A v0.3 kickstart seeded from KOALA words, with Restore Legacy on or off. */
function kickstartArgs(restoreLegacyKoalaSeed: boolean, words = KOALA_WORDS) {
  return {
    codexIdSeed: { mode: "words" as const, value: words },
    codexPrimeSeed: { source: "reuse-codexid-whole" as const },
    duoPrime: { mode: "auto-pure-keys" as const },
    restoreLegacyKoalaSeed,
  };
}

describe("kickstartCodex — restoreLegacyKoalaSeed", () => {
  it("installs NOTHING extra when the flag is off", async () => {
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs(false) as never);
    const koala = store.getState().kadenaSeeds.filter((s) => s.seedType === "koala");
    expect(koala).toHaveLength(0);
  }, T.timeout);

  it("installs NOTHING when the flag is on but the words are not koala", async () => {
    // Must not throw, and must not fabricate a seed from non-koala words —
    // that would put keys in the codex corresponding to nothing the user owns.
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs(true, DALOS_WORDS) as never);
    const koala = store.getState().kadenaSeeds.filter((s) => s.seedType === "koala");
    expect(koala).toHaveLength(0);
  }, T.timeout);

  it("installs the legacy seed when the flag is on and the words ARE koala", async () => {
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs(true) as never);
    const koala = store.getState().kadenaSeeds.filter((s) => s.seedType === "koala");
    expect(koala).toHaveLength(1);
  }, T.timeout);

  it("the installed seed is NOT prime and is named Former Codex Prime Seed", async () => {
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs(true) as never);
    const seed = store.getState().kadenaSeeds.find((s) => s.seedType === "koala")!;
    // The owner's spec, exactly: not prime.
    expect(seed.isPrime).not.toBe(true);
    expect(seed.name).toBe(FORMER_CODEX_PRIME_SEED);
  }, T.timeout);

  it("its positions #0 and #1 are the REAL legacy koala keys", async () => {
    // The whole point: these must match what the user's on-chain Ouronet
    // account already uses. Derived independently here and compared.
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs(true) as never);
    const seed = store.getState().kadenaSeeds.find((s) => s.seedType === "koala")!;

    const pos0 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
      KOALA_WORDS, KOALA_WORDS, 0, "koala",
    );
    const pos1 = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
      KOALA_WORDS, KOALA_WORDS, 1, "koala",
    );
    const accounts = (seed as unknown as { accounts?: Array<{ publicKey?: string }> }).accounts ?? [];
    expect(accounts.map((a) => a.publicKey)).toEqual([pos0.publicKey, pos1.publicKey]);
    expect(seed.main).toBe(`k:${pos0.publicKey}`);
  }, T.timeout);

  it("seals the mnemonic under the codex password, recoverable verbatim", async () => {
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs(true) as never);
    const seed = store.getState().kadenaSeeds.find((s) => s.seedType === "koala")!;
    expect(await smartDecrypt(seed.secret, PW)).toBe(KOALA_WORDS);
  }, T.timeout);

  it("does NOT displace the codex's own prime seed or account", async () => {
    // Restore Legacy adds a seed; it must not alter what the new codex is.
    const store = await freshStore();
    const before = await freshStore();
    await before.getState().actions.kickstartCodex(kickstartArgs(false) as never);
    await store.getState().actions.kickstartCodex(kickstartArgs(true) as never);

    expect(store.getState().ouroAccounts).toHaveLength(before.getState().ouroAccounts.length);
    expect(store.getState().ouroAccounts[0]!.isPrime).toBe(true);
    // activeStoaChainWalletId must still point at the codex's own first seed,
    // never at the legacy one.
    const active = store.getState().activeStoaChainWalletId;
    const legacy = store.getState().kadenaSeeds.find((s) => s.seedType === "koala")!;
    expect(active).not.toBe(legacy.id);
  }, T.timeout);

  it("writes NO master key locks — the existing rule governs undeletability", async () => {
    // Owner's ruling: "the lock applies as per the rule — when a key of a
    // seed is used by the Ouronet account, then that key and that seed
    // cannot be deleted." This feature must not special-case that.
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs(true) as never);
    expect(store.getState().masterKeyLocks ?? []).toEqual([]);
  }, T.timeout);
});
