/**
 * `resealStaleSecrets` — repairs secrets left sealed under a DIFFERENT
 * password than the codex's current one.
 *
 * WHY THIS EXISTS (owner-reported, 2026-12-06, root cause fully traced):
 *   1. `authenticate()` cached whatever password it was handed, without ever
 *      checking it (fixed the same day by `verifyCodexPassword`).
 *   2. The owner unlocked with a 12-character typo of a 13-character
 *      password. The codex "unlocked".
 *   3. They then ran the structural migration ("Version your codex / Make
 *      Permaweb Eligible"), which CREATES a new field —
 *      `arweaveSeeds[].wordsSecret` — and encrypted it with the cached,
 *      wrong password.
 *   4. Every pre-existing field stayed under the correct password. Exactly
 *      ONE field out of 105 ended up sealed under the typo.
 *   5. Months later the backup's per-field walk hit it and died with
 *      `AES-GCM auth-tag failure`.
 *
 * Validating the unlock stops NEW stragglers. It does nothing for codices
 * that already have them, and the damage is silent until something happens
 * to touch the field. This repairs them.
 *
 * Design rules the cases below pin:
 *   - A field that already opens under the current password is NEVER
 *     re-encrypted. Rewriting a healthy secret for no reason is gratuitous
 *     risk on irreplaceable key material.
 *   - A field that opens under neither password is reported, never dropped,
 *     never overwritten — the same skip-not-drop discipline `rekeyCodex`
 *     follows, for the same reason: the ciphertext may be the only copy.
 *   - Pure: the caller's snapshot is never mutated, even on partial repair.
 *
 * Real crypto (PBKDF2-SHA512/600k), so fixtures stay small.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { encryptStringV2, smartDecrypt } from "@stoachain/stoa-core/crypto";
import { resealStaleSecrets, findStaleSecrets } from "@ancientpantheon/codex-ouronet/rekey";
import type { CodexSnapshot } from "@ancientpantheon/codex-ouronet/types";

const CURRENT = "J@n@08071983.";
const TYPO = "J@n@08071983"; // the real one: current minus its last character
const FOREIGN = "a-third-password-entirely";
const T = { timeout: 180_000 };

/** Mirrors the owner's actual damage: everything healthy except one
 *  `arweaveSeeds[].wordsSecret` sealed under the typo. */
async function damagedSnapshot(): Promise<CodexSnapshot> {
  return {
    schemaVersion: 3,
    lastUpdatedAt: null,
    lastUpdatedDevice: "main",
    uiSettings: {} as CodexSnapshot["uiSettings"],
    kadenaSeeds: [{ id: "ks1", secret: await encryptStringV2("ks1-bits", CURRENT) }],
    ouroAccounts: [],
    pureKeypairs: [],
    foreignKeys: [{ id: "fk1", encryptedKeyfile: await encryptStringV2("fk1-jwk", CURRENT) }],
    arweaveSeeds: [
      {
        id: "as1",
        secret: await encryptStringV2("as1-bits", CURRENT),
        wordsSecret: await encryptStringV2("the original seed words", TYPO),
      },
    ],
  } as unknown as CodexSnapshot;
}

describe("resealStaleSecrets", () => {
  let damaged: CodexSnapshot;
  beforeAll(async () => {
    damaged = await damagedSnapshot();
  }, T.timeout);

  it("re-seals the stale field under the current password and reports it by path", async () => {
    const { snapshot, report } = await resealStaleSecrets(damaged, CURRENT, TYPO);

    expect(report.repaired).toEqual([
      { slice: "arweaveSeeds", id: "as1", field: "wordsSecret" },
    ]);
    const out = snapshot as unknown as { arweaveSeeds: Array<{ wordsSecret: string }> };
    expect(await smartDecrypt(out.arweaveSeeds[0].wordsSecret, CURRENT)).toBe(
      "the original seed words",
    );
  }, T.timeout);

  it("leaves already-healthy fields BYTE-IDENTICAL — a working secret is never rewritten", async () => {
    const before = structuredClone(damaged) as unknown as {
      kadenaSeeds: Array<{ secret: string }>;
      arweaveSeeds: Array<{ secret: string }>;
      foreignKeys: Array<{ encryptedKeyfile: string }>;
    };
    const { snapshot } = await resealStaleSecrets(damaged, CURRENT, TYPO);
    const after = snapshot as unknown as typeof before;

    expect(after.kadenaSeeds[0].secret).toBe(before.kadenaSeeds[0].secret);
    expect(after.arweaveSeeds[0].secret).toBe(before.arweaveSeeds[0].secret);
    expect(after.foreignKeys[0].encryptedKeyfile).toBe(before.foreignKeys[0].encryptedKeyfile);
  }, T.timeout);

  it("never mutates the caller's snapshot", async () => {
    const before = structuredClone(damaged);
    await resealStaleSecrets(damaged, CURRENT, TYPO);
    expect(damaged).toEqual(before);
  }, T.timeout);

  it("reports — and does NOT touch — a field that opens under neither password", async () => {
    const { snapshot, report } = await resealStaleSecrets(damaged, CURRENT, FOREIGN);

    expect(report.repaired).toEqual([]);
    expect(report.stillStale).toEqual([
      { slice: "arweaveSeeds", id: "as1", field: "wordsSecret" },
    ]);
    // The original ciphertext survives verbatim — it may be the only copy.
    const out = snapshot as unknown as { arweaveSeeds: Array<{ wordsSecret: string }> };
    const orig = damaged as unknown as { arweaveSeeds: Array<{ wordsSecret: string }> };
    expect(out.arweaveSeeds[0].wordsSecret).toBe(orig.arweaveSeeds[0].wordsSecret);
  }, T.timeout);

  it("counts the healthy fields it skipped, so a caller can say 'nothing to repair'", async () => {
    const { report } = await resealStaleSecrets(damaged, CURRENT, TYPO);
    // ks1.secret, fk1.encryptedKeyfile, as1.secret
    expect(report.alreadyCurrent).toBe(3);
  }, T.timeout);

  it("is a no-op when the candidate IS the current password — never re-encrypts the whole codex by accident", async () => {
    const { snapshot, report } = await resealStaleSecrets(damaged, CURRENT, CURRENT);
    expect(report.repaired).toEqual([]);
    expect(snapshot).toEqual(damaged);
  }, T.timeout);
});

/**
 * The question the repair lives or dies on: can a WRONG candidate password
 * ever "succeed" and overwrite a secret with garbage?
 *
 * The safety argument is that V2 is AES-GCM, which is AUTHENTICATED — a
 * wrong key fails the auth tag rather than returning plausible-looking
 * plaintext, so `smartDecrypt` throws instead of handing back garbage to
 * re-encrypt. That argument is load-bearing for irreplaceable key material,
 * so it is asserted here rather than assumed, across many random wrong keys.
 */
describe("resealStaleSecrets — a wrong candidate can never overwrite a secret", () => {
  it("refuses every one of 25 random wrong passwords, leaving the ciphertext verbatim", async () => {
    const snap = (await damagedSnapshot()) as unknown as {
      arweaveSeeds: Array<{ wordsSecret: string }>;
    };
    const original = snap.arweaveSeeds[0].wordsSecret;

    for (let i = 0; i < 25; i++) {
      const wrong = `wrong-candidate-${i}-${Math.random()}`;
      const { snapshot, report } = await resealStaleSecrets(
        snap as unknown as CodexSnapshot,
        CURRENT,
        wrong,
      );
      expect(report.repaired).toEqual([]);
      const out = snapshot as unknown as { arweaveSeeds: Array<{ wordsSecret: string }> };
      // Byte-identical: a wrong key must never produce a write.
      expect(out.arweaveSeeds[0].wordsSecret).toBe(original);
    }
  }, 600_000);

  it("a repaired field round-trips to the EXACT original plaintext, not merely to something decryptable", async () => {
    // Guards the subtler failure: re-encrypting the wrong bytes under the
    // right key would decrypt cleanly forever while silently holding the
    // wrong seed words.
    const snap = await damagedSnapshot();
    const { snapshot } = await resealStaleSecrets(snap, CURRENT, TYPO);
    const out = snapshot as unknown as { arweaveSeeds: Array<{ wordsSecret: string }> };
    expect(await smartDecrypt(out.arweaveSeeds[0].wordsSecret, CURRENT)).toBe(
      "the original seed words",
    );
  }, 600_000);
});

/**
 * REVIEW FINDING (correctness lens) — the repair must prove `currentPassword`
 * is really this codex's password before it rewrites anything.
 *
 * The attack path is not hypothetical. `SeedRevealModal` caches whatever
 * password opens the ONE field being revealed:
 *     const result = await decryptWith(password);
 *     if (!result.ok) return { ok: false };
 *     if (!wasUnlocked) state?.actions.authenticate(password);
 * On a mixed-password codex — precisely the codex this repair exists for —
 * revealing the STRAGGLER seed therefore caches the STRAGGLER's password.
 * `resealStaleCodexSecrets` then reads that cached value as `currentPassword`,
 * finds all 104 healthy fields "unreadable", opens each with the candidate,
 * and re-seals the ENTIRE codex under the typo — persisted via `saveAll`.
 *
 * The user's real password is then rejected at the next unlock, and because
 * the repair itself needs an unlocked codex, they cannot reach the thing that
 * would undo it. `rekeyCodex` already pre-flights its `oldPassword` for this
 * exact reason; this did not.
 */
describe("resealStaleSecrets — refuses to run under a bogus current password", () => {
  it("throws rather than re-sealing the whole codex when currentPassword opens nothing", async () => {
    const snap = await damagedSnapshot();
    // The reversed-direction call: the STRAGGLER's password passed as
    // "current", the real one as the candidate.
    await expect(resealStaleSecrets(snap, TYPO, CURRENT)).rejects.toThrow(
      /current password/i,
    );
  }, T.timeout);

  it("leaves every field untouched when it refuses", async () => {
    const snap = await damagedSnapshot();
    const before = structuredClone(snap);
    await resealStaleSecrets(snap, TYPO, CURRENT).catch(() => undefined);
    expect(snap).toEqual(before);
  }, T.timeout);

  it("still runs normally when currentPassword opens at least one field", async () => {
    // The healthy direction must keep working — the guard must not make the
    // repair unusable on the very codex it was built for.
    const snap = await damagedSnapshot();
    const { report } = await resealStaleSecrets(snap, CURRENT, TYPO);
    expect(report.repaired).toHaveLength(1);
  }, T.timeout);
});

/**
 * `findStaleSecrets` — the DISCOVERY path.
 *
 * The meta-lesson of the 2026-12-06 incident: the stale field existed from
 * late October and nothing surfaced it until a backup happened to touch it in
 * December. Every other operation that read secrets read only the ones it
 * needed, so the damage stayed invisible for six weeks. `resealStaleSecrets`
 * can repair, but only once you already know — and the only thing that told
 * the owner was a failed operation.
 *
 * This is read-only on purpose: a scan must never write. It exists to be run
 * BEFORE something irreversible, so it reports and changes nothing.
 */
describe("findStaleSecrets — read-only discovery", () => {
  it("names every field that does not open under the codex password", async () => {
    const snap = await damagedSnapshot();
    const { stale } = await findStaleSecrets(snap, CURRENT);
    expect(stale).toEqual([{ slice: "arweaveSeeds", id: "as1", field: "wordsSecret" }]);
  }, T.timeout);

  it("returns an empty list for a healthy codex", async () => {
    const healthy = {
      ...(await damagedSnapshot()),
      arweaveSeeds: [{ id: "as1", secret: await encryptStringV2("as1-bits", CURRENT) }],
    } as unknown as CodexSnapshot;
    const { stale } = await findStaleSecrets(healthy, CURRENT);
    expect(stale).toEqual([]);
  }, T.timeout);

  it("WRITES NOTHING — the snapshot is byte-identical afterwards", async () => {
    const snap = await damagedSnapshot();
    const before = structuredClone(snap);
    await findStaleSecrets(snap, CURRENT);
    expect(snap).toEqual(before);
  }, T.timeout);

  it("reports how many fields it checked, so 'nothing found' is distinguishable from 'nothing looked at'", async () => {
    const snap = await damagedSnapshot();
    const { stale, checked } = await findStaleSecrets(snap, CURRENT);
    // 3 healthy + 1 stale — a scan that silently walked nothing would
    // otherwise report the same empty `stale` list as a clean codex.
    expect(checked).toBe(4);
    expect(stale).toHaveLength(1);
  }, T.timeout);

  it("emits per-field progress, since a real codex is ~105 derivations", async () => {
    const snap = await damagedSnapshot();
    const seen: Array<{ done: number; total: number }> = [];
    await findStaleSecrets(snap, CURRENT, (done, total) => seen.push({ done, total }));
    expect(seen).toHaveLength(4);
    expect(seen.every((s) => s.total === 4)).toBe(true);
    expect(seen.map((s) => s.done)).toEqual([1, 2, 3, 4]);
  }, T.timeout);
});

describe("resealStaleSecrets — progress", () => {
  it("reports once per field, counting 1..total, so the repair is not a blind wait", async () => {
    // Owner report: the repair walks every secret under the current password
    // and re-derives for each candidate it tries — ~105+ PBKDF2-SHA512/600k
    // derivations on a real codex. Unreported, that is tens of seconds
    // indistinguishable from a hang.
    const snap = await damagedSnapshot();
    const seen: Array<{ done: number; total: number; stage: string }> = [];
    await resealStaleSecrets(snap, CURRENT, TYPO, (done, total, stage) =>
      seen.push({ done, total, stage }),
    );
    // 4 non-empty secrets in the fixture: 3 healthy + 1 stale.
    expect(seen).toHaveLength(4);
    expect(seen.map((s) => s.done)).toEqual([1, 2, 3, 4]);
    expect(seen.every((s) => s.total === 4)).toBe(true);
  }, T.timeout);

  it("names the field path and never a secret", async () => {
    const snap = await damagedSnapshot();
    const stages: string[] = [];
    await resealStaleSecrets(snap, CURRENT, TYPO, (_d, _t, stage) => stages.push(stage));
    expect(stages.some((s) => s.includes("arweaveSeeds") && s.includes("wordsSecret"))).toBe(true);
    for (const stage of stages) {
      expect(stage).not.toContain(CURRENT);
      expect(stage).not.toContain(TYPO);
      expect(stage).not.toContain("the original seed words");
    }
  }, T.timeout);

  it("still reports progress on the refusal path, so a refused repair is not silent", async () => {
    const snap = await damagedSnapshot();
    const seen: number[] = [];
    await resealStaleSecrets(snap, TYPO, CURRENT, (done) => seen.push(done)).catch(() => undefined);
    expect(seen.length).toBeGreaterThan(0);
  }, T.timeout);
});
