/**
 * Master-seed dictionary-compatibility badges (docs/work/
 * codex-info-barebone-enriched, T1).
 *
 * WHY THIS EXISTS: nothing today shows whether the Master Codex Seed's words
 * also happen to be valid under the legacy Koala or Chainweaver word-list/
 * checksum schemes, which matters for anyone migrating from or restoring
 * into those schemes. `ensureMasterSeedDictionaryBadge()` computes that once,
 * lazily (it needs the plaintext words, so it can only run while unlocked),
 * and caches the result on `ICodexIdentity.masterSeedDictionaries` so a
 * render never re-decrypts the seed just to show a badge.
 */
import { describe, it, expect, vi } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { KadenaWalletBuilder as StoaChainWalletBuilder } from "@stoachain/stoa-core/wallet";
// Namespace import so `vi.spyOn(stoaCrypto, "smartDecrypt")` below can spy
// the real decrypt path without replacing it — same pattern already used in
// tests/ui-seed-words-tab.test.tsx.
import * as stoaCrypto from "@stoachain/stoa-core/crypto";
import { isChainweaverMnemonic } from "@ancientpantheon/codex-ouronet/codex-identity";
import type { KickstartArgsV3 } from "@ancientpantheon/codex-ouronet/codex-identity";

const PW = "a-throwaway-dev-password";
const T = { timeout: 300_000 };

async function freshStore() {
  const store = createCodexStore();
  await store.getState().actions.init(new MemoryCodexAdapter("dev"), "dev");
  await store.getState().actions.authenticate(PW);
  return store;
}

/** A minimal v0.3 kickstart, varying only `codexIdSeed`. */
function kickstartArgs(codexIdSeed: KickstartArgsV3["codexIdSeed"]): KickstartArgsV3 {
  return {
    codexIdSeed,
    codexPrimeSeed: { source: "reuse-codexid-whole" },
    duoPrime: { mode: "auto-pure-keys" },
  };
}

describe("ensureMasterSeedDictionaryBadge", () => {
  it("(a) a codex created with 24 valid BIP39/Koala words computes the badge once and caches it — a second call does not re-decrypt", async () => {
    const words = await StoaChainWalletBuilder.generateMnemonic(24);
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs({ mode: "words", value: words }));

    const decryptSpy = vi.spyOn(stoaCrypto, "smartDecrypt");
    decryptSpy.mockClear();

    const first = await store.getState().actions.ensureMasterSeedDictionaryBadge();
    // Both true, not {koala:true, chainweaver:false} — logged to
    // docs/work/backlog.md ("@stoachain/stoa-core@4.4.0's isValidMnemonic
    // does not actually differentiate by seedType..."). The installed
    // `isValidMnemonic(words, "chainweaver")` routes to `kadenaCheckMnemonic`,
    // whose vendored implementation is literally `bip39.validateMnemonic(mnem)`
    // — the SAME checksum, SAME English wordlist, with NO word-count
    // restriction tied to the "chainweaver" seedType, despite its own `.d.ts`
    // claiming otherwise. Verified directly against the installed package:
    // every syntactically-valid 12/24-word BIP39 mnemonic validates true
    // under BOTH seedTypes, and every invalid one (garbage, near-miss
    // checksum) validates false under both. This wrapper is implemented
    // exactly per legacyKoala.ts's pattern and the design's explicit
    // instruction (no word-count logic of its own) — the two badges cannot
    // disagree until the upstream dependency is fixed, so this test asserts
    // the real (coincident) behavior rather than the dependency's unmet claim.
    expect(first).toEqual({ koala: true, chainweaver: true });
    expect(decryptSpy).toHaveBeenCalledTimes(1);

    const second = await store.getState().actions.ensureMasterSeedDictionaryBadge();
    expect(second).toEqual(first);
    // Still 1 — the second call read the cached field, it did not decrypt again.
    expect(decryptSpy).toHaveBeenCalledTimes(1);
    expect(store.getState().actions.getCodexIdentity()?.masterSeedDictionaries).toEqual(first);

    decryptSpy.mockRestore();
  }, T.timeout);

  it("(b) a non-words codexIdSeed mode resolves null and persists null — the dictionary question does not apply", async () => {
    const store = await freshStore();
    // codexIdSeed.mode !== "words": seedWordsPayload JSON-wraps the value,
    // so the stored payload is not a words string at all.
    await store.getState().actions.kickstartCodex(
      kickstartArgs({ mode: "bitstring", value: "01".repeat(1024) }),
    );

    const result = await store.getState().actions.ensureMasterSeedDictionaryBadge();
    expect(result).toBeNull();
    expect(store.getState().actions.getCodexIdentity()?.masterSeedDictionaries).toBeNull();
  }, T.timeout);

  it("(c) calling it while locked resolves null, does not throw, and does not mutate codexIdentity", async () => {
    const words = await StoaChainWalletBuilder.generateMnemonic(24);
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs({ mode: "words", value: words }));

    const identityBeforeLock = store.getState().actions.getCodexIdentity();
    store.getState().actions.lock();
    expect(store.getState().locked).toBe(true);

    await expect(store.getState().actions.ensureMasterSeedDictionaryBadge()).resolves.toBeNull();

    // Unmutated: same identity object, masterSeedDictionaries still unset.
    expect(store.getState().actions.getCodexIdentity()).toBe(identityBeforeLock);
    expect(store.getState().actions.getCodexIdentity()?.masterSeedDictionaries).toBeUndefined();
  }, T.timeout);

  it("(e) an expired passwordCache entry resolves null without calling smartDecrypt — TTL expiry must act like locked, not like unlocked", async () => {
    const words = await StoaChainWalletBuilder.generateMnemonic(24);
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs({ mode: "words", value: words }));

    // `authenticate()` in `freshStore()` left a live (non-expired)
    // passwordCache entry — overwrite it with one whose `expiresAt` is
    // already in the past, simulating a session that outlived its TTL
    // without an explicit `lock()` call ever having fired. Before this
    // fix, the action read `passwordCache?.value` with no expiry check at
    // all, so a stale-but-present cache would be treated as a live one.
    store.setState({ passwordCache: { value: PW, expiresAt: Date.now() - 1000 } });

    const decryptSpy = vi.spyOn(stoaCrypto, "smartDecrypt");
    decryptSpy.mockClear();

    await expect(store.getState().actions.ensureMasterSeedDictionaryBadge()).resolves.toBeNull();
    expect(decryptSpy).not.toHaveBeenCalled();
    expect(store.getState().actions.getCodexIdentity()?.masterSeedDictionaries).toBeUndefined();

    decryptSpy.mockRestore();
  }, T.timeout);

  it("(f) smartDecrypt rejecting resolves null instead of rejecting — the action's documented 'never throws' contract", async () => {
    const words = await StoaChainWalletBuilder.generateMnemonic(24);
    const store = await freshStore();
    await store.getState().actions.kickstartCodex(kickstartArgs({ mode: "words", value: words }));

    const decryptSpy = vi.spyOn(stoaCrypto, "smartDecrypt").mockRejectedValue(new Error("corrupt ciphertext"));

    await expect(store.getState().actions.ensureMasterSeedDictionaryBadge()).resolves.toBeNull();
    // Unmutated — a failed decrypt must not persist a badge, computed or not.
    expect(store.getState().actions.getCodexIdentity()?.masterSeedDictionaries).toBeUndefined();

    decryptSpy.mockRestore();
  }, T.timeout);
});

describe("isChainweaverMnemonic", () => {
  it("(d) recognises a real 12-word Chainweaver-valid phrase", async () => {
    // Generated via StoaChainWalletBuilder's own mnemonic generator for a
    // 12-word (Chainweaver-family) phrase — same technique legacyKoala.ts's
    // own test suite uses for Koala.
    const mnemonic = await StoaChainWalletBuilder.generateMnemonic(12);
    expect(await isChainweaverMnemonic(mnemonic)).toBe(true);
    // isKoalaMnemonic on this SAME phrase is deliberately not asserted
    // either way here — out of scope per design.md (a pre-existing,
    // separately-logged ambiguity in isKoalaMnemonic's own fallback, not
    // fixed in this topic).
  });
});
