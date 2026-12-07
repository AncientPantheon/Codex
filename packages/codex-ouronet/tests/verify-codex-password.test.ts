/**
 * `verifyCodexPassword` — the pre-flight unlock check.
 *
 * WHY THIS EXISTS (owner-reported, 2026-12-06): `authenticate()` caches
 * whatever password it is handed WITHOUT checking it ("Wrong-password
 * detection happens at the next decrypt attempt" — useCodexAuth.ts's own
 * note). An owner who dropped one trailing character from a 13-character
 * password got a fully "unlocked" codex, navigated into the Arweave backup
 * wizard, and only discovered the typo as a bare `AES-GCM auth-tag failure`
 * thrown from deep inside the backup pipeline — with nothing pointing back at
 * the unlock screen. Hours went into chasing a data-corruption theory for
 * what was a typo the app could have rejected instantly.
 *
 * The three-state verdict is the whole design. "indeterminate" must NOT be
 * treated as "wrong": a codex with no secrets yet (freshly created) or one
 * whose probes are all corrupt has nothing to verify against, and blocking
 * unlock there would lock an owner out of their own codex — a strictly worse
 * failure than the one being fixed. Only a definitive `WrongPasswordError`
 * from the crypto primitive may block.
 *
 * Real crypto (PBKDF2-SHA512/600k), so the fixture is kept to one small blob
 * per case and timeouts are generous.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { encryptStringV2 } from "@stoachain/stoa-core/crypto";
import { verifyCodexPassword } from "@ancientpantheon/codex-ouronet/rekey";
import type { CodexSnapshot } from "@ancientpantheon/codex-ouronet/types";

const RIGHT = "J-the-real-password-13";
const WRONG = "J-the-real-password-1"; // one character short, like the report
const T = { timeout: 120_000 };

function emptySnapshot(): CodexSnapshot {
  return {
    schemaVersion: 3,
    lastUpdatedAt: null,
    lastUpdatedDevice: "main",
    uiSettings: {} as CodexSnapshot["uiSettings"],
    kadenaSeeds: [],
    ouroAccounts: [],
    pureKeypairs: [],
    foreignKeys: [],
    arweaveSeeds: [],
  } as unknown as CodexSnapshot;
}

async function snapshotSealedUnder(pw: string): Promise<CodexSnapshot> {
  return {
    ...emptySnapshot(),
    kadenaSeeds: [{ id: "ks1", secret: await encryptStringV2("plain:ks1", pw) }],
  } as unknown as CodexSnapshot;
}

describe("verifyCodexPassword", () => {
  let sealed: CodexSnapshot;
  beforeAll(async () => {
    sealed = await snapshotSealedUnder(RIGHT);
  }, T.timeout);

  it("returns 'correct' for the password the codex is actually sealed under", async () => {
    expect(await verifyCodexPassword(sealed, RIGHT)).toBe("correct");
  }, T.timeout);

  it("returns 'wrong' for a password that is one character short — the exact owner-reported typo", async () => {
    expect(await verifyCodexPassword(sealed, WRONG)).toBe("wrong");
  }, T.timeout);

  it("returns 'indeterminate' for a codex with no secrets at all, so a fresh codex is never locked out", async () => {
    // A brand-new codex has nothing to verify against. Reporting "wrong" here
    // would make it impossible to unlock — worse than the bug being fixed.
    expect(await verifyCodexPassword(emptySnapshot(), RIGHT)).toBe("indeterminate");
  }, T.timeout);

  it("returns 'indeterminate' when every probe is corrupt rather than blaming the password", async () => {
    const corrupt = {
      ...emptySnapshot(),
      kadenaSeeds: [{ id: "ks1", secret: "not-a-v2-envelope-at-all" }],
    } as unknown as CodexSnapshot;
    expect(await verifyCodexPassword(corrupt, RIGHT)).toBe("indeterminate");
  }, T.timeout);

  it("looks past a corrupt probe to a later, readable secret before giving a verdict", async () => {
    // A single bad blob must not mask a good password — the same rule
    // `rekeyCodex`'s own pre-flight already follows.
    const mixed = {
      ...emptySnapshot(),
      kadenaSeeds: [{ id: "bad", secret: "not-a-v2-envelope-at-all" }],
      pureKeypairs: [
        { id: "pk1", encryptedPrivateKey: await encryptStringV2("plain:pk1", RIGHT) },
      ],
    } as unknown as CodexSnapshot;
    expect(await verifyCodexPassword(mixed, RIGHT)).toBe("correct");
  }, T.timeout);

  it("ignores empty-string secrets when choosing a probe", async () => {
    const withEmpty = {
      ...emptySnapshot(),
      kadenaSeeds: [{ id: "empty", secret: "" }],
      pureKeypairs: [
        { id: "pk1", encryptedPrivateKey: await encryptStringV2("plain:pk1", RIGHT) },
      ],
    } as unknown as CodexSnapshot;
    expect(await verifyCodexPassword(withEmpty, RIGHT)).toBe("correct");
  }, T.timeout);
});

/**
 * BOUNDED PROBING — a wrong password must FAIL, not grind.
 *
 * Owner-reported, 2026-12-07: "if i dont type the password properly it hangs
 * at checking and i cannot unhang it".
 *
 * It was not hung. An earlier fix made this function keep probing past the
 * first `WrongPasswordError`, so that one stale field could never condemn a
 * CORRECT password on a mixed-password codex. The cost of that was invisible
 * until a real codex met it: a correct password matches on the first probe
 * and returns at once, while a WRONG one walks EVERY secret — ~105
 * PBKDF2-SHA512/600k derivations under browser WebCrypto, with the submit
 * button disabled throughout.
 *
 * The cap keeps both properties: enough probes that a straggler or two
 * cannot produce a false "wrong", few enough that a genuine typo fails in
 * seconds. Unbounded correctness that nobody can wait for is not correctness.
 */
describe("verifyCodexPassword — bounded probing", () => {
  async function snapshotWithManySecrets(count: number): Promise<CodexSnapshot> {
    const kadenaSeeds = [];
    for (let i = 0; i < count; i++) {
      kadenaSeeds.push({ id: `ks${i}`, secret: await encryptStringV2(`s${i}`, RIGHT) });
    }
    return { ...emptySnapshot(), kadenaSeeds } as unknown as CodexSnapshot;
  }

  it("stops after a bounded number of probes on a wrong password", async () => {
    const snap = await snapshotWithManySecrets(40);
    const probed: string[] = [];
    await verifyCodexPassword(snap, WRONG, { onProbe: (path) => probed.push(path) });
    // Far fewer than the 40 present — the whole point.
    expect(probed.length).toBeGreaterThan(0);
    expect(probed.length).toBeLessThanOrEqual(8);
  }, T.timeout);

  it("still answers 'wrong' for a wrong password", async () => {
    const snap = await snapshotWithManySecrets(40);
    expect(await verifyCodexPassword(snap, WRONG)).toBe("wrong");
  }, T.timeout);

  it("still answers 'correct' immediately for the right password", async () => {
    const snap = await snapshotWithManySecrets(40);
    const probed: string[] = [];
    expect(
      await verifyCodexPassword(snap, RIGHT, { onProbe: (p) => probed.push(p) }),
    ).toBe("correct");
    // One probe is enough: a single success proves the password opens the codex.
    expect(probed.length).toBe(1);
  }, T.timeout);

  it("still looks PAST a stale straggler rather than condemning a correct password", async () => {
    // The property the unbounded walk existed to protect — it must survive
    // the cap, or this fix reintroduces the lockout it replaced.
    const snap = {
      ...emptySnapshot(),
      kadenaSeeds: [
        { id: "stale", secret: await encryptStringV2("x", "a-different-old-password") },
        { id: "good", secret: await encryptStringV2("y", RIGHT) },
      ],
    } as unknown as CodexSnapshot;
    expect(await verifyCodexPassword(snap, RIGHT)).toBe("correct");
  }, T.timeout);
});
