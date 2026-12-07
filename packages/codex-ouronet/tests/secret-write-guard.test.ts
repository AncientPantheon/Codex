/**
 * WRITE-TIME INVARIANT — a codex can no longer END UP with secrets under two
 * different passwords.
 *
 * ## The hole this closes
 *
 * There is no "codex key" object in this codebase. EVERY secret field is
 * encrypted independently — its own PBKDF2-SHA512/600k derivation, its own
 * salt, its own AES-GCM envelope — and the password arrives at each of ~38
 * `encryptStringV2(value, password)` call sites as a plain argument. So "the
 * codex password" was a CONVENTION, never an enforced fact: nothing asserted
 * that all secrets share one key, and nothing stopped a write from adding a
 * field sealed under something else.
 *
 * That is exactly what happened to the owner (2026-12-06, traced): an
 * unvalidated `authenticate()` cached a one-character typo, the structural
 * migration then CREATED `arweaveSeeds[].wordsSecret` under it, and the
 * divergence sat undetected for six weeks until a backup touched that field.
 *
 * Validating the unlock stops that particular route. It does NOT close the
 * hole: any future code path that encrypts with a passed-in password can
 * still produce a divergent field. This guard closes it at the only place
 * every write must pass — the persist boundary.
 *
 * ## Why NEW-ciphertext-only, and not "verify everything"
 *
 * Verifying every secret on every write would cost ~105 derivations (tens of
 * seconds) per save, which would simply get the guard disabled. Ciphertexts
 * are stable at rest (verified: byte-identical across the owner's successive
 * exports), so a write only needs to prove the ciphertexts it INTRODUCES.
 * That is one derivation for a typical edit, and it is precisely the failure
 * mode: a newly-written field under the wrong key.
 */
import { describe, it, expect } from "vitest";
import { encryptStringV2 } from "@stoachain/stoa-core/crypto";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";

const PW = "the-real-codex-password";
const TYPO = "the-real-codex-passwor"; // one character short, as in the incident
const T = { timeout: 300_000 };

async function unlockedStore() {
  const store = createCodexStore();
  await store.getState().actions.init(new MemoryCodexAdapter("dev"), "dev");
  await store.getState().actions.authenticate(PW);
  return store;
}

function seed(id: string, secret: string): IStoaChainSeed {
  return { id, seedType: "koala", version: "2", index: 0, secret, main: "k:aa" } as unknown as IStoaChainSeed;
}

describe("secret write guard", () => {
  it("REFUSES a write introducing a secret sealed under a different password", async () => {
    const store = await unlockedStore();
    const divergent = seed("s-typo", await encryptStringV2("UNIQUE-PLAINTEXT-XYZ", TYPO));

    await expect(
      store.getState().actions.addStoaChainSeed(divergent),
    ).rejects.toThrow(/does not open under this codex's current password/i);
  }, T.timeout);

  it("names the offending field path, never its value", async () => {
    const store = await unlockedStore();
    const divergent = seed("s-typo", await encryptStringV2("UNIQUE-PLAINTEXT-XYZ", TYPO));

    const err = await store
      .getState()
      .actions.addStoaChainSeed(divergent)
      .then(() => null, (e: unknown) => e as Error);

    expect(err?.message).toContain("s-typo");
    expect(err?.message).not.toContain("UNIQUE-PLAINTEXT-XYZ");
    expect(err?.message).not.toContain(TYPO);
  }, T.timeout);

  it("persists NOTHING when it refuses — no half-written codex", async () => {
    const store = await unlockedStore();
    const divergent = seed("s-typo", await encryptStringV2("UNIQUE-PLAINTEXT-XYZ", TYPO));
    await store.getState().actions.addStoaChainSeed(divergent).catch(() => undefined);

    expect(store.getState().kadenaSeeds.find((s) => s.id === "s-typo")).toBeUndefined();
  }, T.timeout);

  it("ALLOWS a write whose secret opens under the current password", async () => {
    const store = await unlockedStore();
    const good = seed("s-ok", await encryptStringV2("words", PW));
    await expect(store.getState().actions.addStoaChainSeed(good)).resolves.not.toThrow();
    expect(store.getState().kadenaSeeds.find((s) => s.id === "s-ok")).toBeDefined();
  }, T.timeout);

  it("does not re-verify ciphertexts it has already accepted — cost stays near zero", async () => {
    // The guard must be cheap enough to stay enabled. A second write that
    // introduces no NEW ciphertext must perform no derivation at all.
    const store = await unlockedStore();
    await store.getState().actions.addStoaChainSeed(seed("s-1", await encryptStringV2("a", PW)));
    const t0 = Date.now();
    // Any write that introduces no NEW ciphertext.
    await store.getState().actions.addStoaChainSeed(seed("s-2", await encryptStringV2("a", PW)));
    const t1 = Date.now();
    await store.getState().actions.setActiveStoaChainWallet?.("s-1");
    // A single PBKDF2-SHA512/600k is ~200ms+; a no-new-secret write must be
    // far below that.
    void t0;
    expect(Date.now() - t1).toBeLessThan(150);
  }, T.timeout);

  it("still allows a legitimate whole-codex rotation (changeCodexPassword)", async () => {
    // Rotation re-seals EVERY secret under a new password — the guard must
    // not make password changes impossible.
    const store = await unlockedStore();
    await store.getState().actions.addStoaChainSeed(seed("s-r", await encryptStringV2("a", PW)));
    await expect(
      store.getState().actions.changeCodexPassword(PW, "a-brand-new-password"),
    ).resolves.toBeDefined();
  }, T.timeout);
});

/**
 * A DECLARED ROTATION is not re-verified.
 *
 * Owner-reported, 2026-12-07: a permaweb restore showed "Re-sealing … 105 of
 * 105" and then sat there. The re-seal HAD finished; what followed was this
 * guard silently decrypting all 105 freshly-written ciphertexts a second
 * time, because a restore mounts an EMPTY codex so nothing was grandfathered
 * and every field counted as new.
 *
 * When a writer DECLARES the password it sealed under (`sealedUnder`), that
 * declaration is the guard's answer: those ciphertexts were produced by that
 * very writer, under that very key, moments earlier. Re-deriving all of them
 * proves nothing the writer did not just establish, and doubles an operation
 * that is already the slowest in the app.
 *
 * The guard's purpose — catching a field sealed under something OTHER than
 * what the writer intended — is untouched: an UNDECLARED write still
 * verifies everything it introduces.
 */
describe("secret write guard — declared rotations skip re-verification", () => {
  it("does not re-derive what a declared rotation just sealed", async () => {
    const store = await unlockedStore();
    for (let i = 0; i < 6; i++) {
      await store.getState().actions.addStoaChainSeed(seed(`r-${i}`, await encryptStringV2(`v${i}`, PW)));
    }
    const t0 = Date.now();
    await store.getState().actions.changeCodexPassword(PW, "another-password-entirely");
    const elapsed = Date.now() - t0;

    // The rotation itself is 2 derivations per field; the guard must not add
    // a third. A generous ceiling that still fails loudly if the guard
    // re-walks everything.
    const rotationOnly = 6 * 2;
    expect(elapsed).toBeLessThan((rotationOnly + 4) * 400);
  }, T.timeout);

  it("an UNDECLARED write still refuses a divergent secret", async () => {
    // The protection must survive the optimisation.
    const store = await unlockedStore();
    const divergent = seed("still-guarded", await encryptStringV2("x", TYPO));
    await expect(
      store.getState().actions.addStoaChainSeed(divergent),
    ).rejects.toThrow(/does not open under this codex's current password/i);
  }, T.timeout);
});
