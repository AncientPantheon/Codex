/**
 * The aftermath of a password change that reports a SKIPPED secret, driven
 * through the store rather than the pure primitive.
 *
 * WHAT HAPPENED (owner-reported, 2026-12-14): a change from `J@n@08071983.`
 * to `J@n@08071983` succeeded and reported one skipped field,
 * `arweaveSeeds[].wordsSecret`, with a message claiming that "any operation
 * that needs them (e.g. signing) will fail" and that the owner should contact
 * support rather than change the password again. Three things about that are
 * wrong and all three are store-visible:
 *
 *   D1 — the two passwords differ by ONE trailing character, and the
 *        2026-12-06 incident sealed exactly that field under exactly that
 *        one-character typo. The password being changed TO very plausibly
 *        opens it, and nothing tried it.
 *   D2 — `resealStaleSecrets` already performs the candidate-password repair
 *        and was simply not reachable from this flow.
 *   D3 — `arweaveSeeds[].wordsSecret` cannot be regenerated (words →
 *        bitstring is one-way), but it is OPTIONAL, so clearing it is the
 *        honest last resort — and must be impossible for key material.
 *
 * Plus the reason the change felt dead: ~2 PBKDF2-SHA512/600k derivations per
 * secret field with no progress at all.
 *
 * Fixture/setup shape mirrors `state-init-active-master.test.ts`
 * (`MemoryCodexAdapter` + `emptySnapshot` at `CURRENT_SCHEMA_VERSION`, so no
 * migration rewrites the rows under test), with REAL ciphertext in every
 * secret field — a placeholder string would read as a stale secret and change
 * what every assertion here means.
 */

import { describe, it, expect } from "vitest";
import { encryptStringV2, smartDecrypt } from "@stoachain/stoa-core/crypto";
import { createCodexStore, CURRENT_SCHEMA_VERSION } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";

/** The owner's real pair: one trailing character apart. */
const CURRENT = "J@n@08071983.";
const NEW = "J@n@08071983";
/** A password nothing in the codex is sealed under. */
const LOST = "the-password-nobody-remembers";

const T = { timeout: 180_000 };

const seedRow = (id: string, secret: string): IStoaChainSeed =>
  ({
    id,
    name: `Seed ${id}`,
    seedType: "koala",
    version: "1.0.0",
    index: 0,
    secret,
    main: "k:" + "0".repeat(64),
    createdAt: "2026-05-24T10:00:00.000Z",
    accounts: [],
  }) as unknown as IStoaChainSeed;

/**
 * The incident's exact damage: every secret healthy under the codex password
 * except ONE `arweaveSeeds[].wordsSecret`, sealed under `strandedUnder`.
 *
 * TWO healthy fields, not one, deliberately: `resealStaleSecrets`' direction
 * guard refuses a repair that would re-seal more fields than already open
 * under the current password, so a one-healthy-field fixture would exercise
 * the guard instead of the repair.
 */
async function damagedCodex(strandedUnder: string) {
  const adapter = new MemoryCodexAdapter("dev");
  const stranded = await encryptStringV2("scaffold tincture ladder quartz", strandedUnder);
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    kadenaSeeds: [seedRow("ks1", await encryptStringV2("ks1-words", CURRENT))],
    arweaveSeeds: [
      {
        id: "as1",
        name: "Prime Arweave Seed",
        secret: await encryptStringV2("1011".repeat(400), CURRENT),
        createdAt: "2026-10-28T10:00:00.000Z",
        isPrime: true,
        wordsSecret: stranded,
      },
    ],
  } as unknown as CodexSnapshot);

  const store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
  store.getState().actions.authenticate(CURRENT);
  return { store, adapter, stranded };
}

/** What the ADAPTER holds — state alone would not prove a repair persisted,
 *  nor that a refusal wrote nothing. */
async function persistedWordsSecret(adapter: MemoryCodexAdapter): Promise<string | undefined> {
  const snap = await adapter.loadAll();
  return (snap.arweaveSeeds ?? [])[0]?.wordsSecret;
}

describe("changeCodexPassword — a field sealed under the NEW password", () => {
  it("repairs it automatically and reports it as repaired, not skipped", async () => {
    const { store } = await damagedCodex(NEW);

    const { skipped, repaired } = await store
      .getState()
      .actions.changeCodexPassword(CURRENT, NEW);

    expect(skipped).toEqual([]);
    expect(repaired).toEqual([
      { slice: "arweaveSeeds", id: "as1", field: "wordsSecret", how: "new-password" },
    ]);
  }, T.timeout);

  it("leaves the whole codex — the repaired field included — on ONE key in live state", async () => {
    // `arweaveSeeds` was once missing from this action's own `set()` (found
    // 2026-12-06): the re-keyed rows were persisted while memory kept the old
    // ciphertext, so every read for the rest of the session decrypted under a
    // password that no longer matched. A repair that only lands on disk would
    // reproduce exactly that.
    const { store } = await damagedCodex(NEW);
    await store.getState().actions.changeCodexPassword(CURRENT, NEW);

    const seed = store.getState().arweaveSeeds[0]!;
    expect(await smartDecrypt(seed.wordsSecret!, NEW)).toBe("scaffold tincture ladder quartz");
    expect(await smartDecrypt(seed.secret, NEW)).toBe("1011".repeat(400));
  }, T.timeout);

  it("still reports a field sealed under a THIRD password as skipped", async () => {
    const { store, stranded } = await damagedCodex(LOST);

    const { skipped, repaired } = await store
      .getState()
      .actions.changeCodexPassword(CURRENT, NEW);

    expect(repaired).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ slice: "arweaveSeeds", id: "as1", field: "wordsSecret" });
    // Skip-not-drop: the only copy is kept verbatim.
    expect(store.getState().arweaveSeeds[0]!.wordsSecret).toBe(stranded);
  }, T.timeout);
});

describe("changeCodexPassword — progress", () => {
  it("reports (done, total, stage) through the change", async () => {
    // The reported symptom was a permanently-stuck "Submitting…": a real
    // codex is ~105 secret fields × 2 PBKDF2-SHA512/600k derivations, a
    // minutes-long motionless wait a user cannot tell apart from a dead
    // button. The store took no progress parameter at all, so even a card
    // that wanted to show a bar could not.
    const { store } = await damagedCodex(NEW);
    const seen: Array<{ done: number; total: number; stage: string }> = [];

    await store
      .getState()
      .actions.changeCodexPassword(CURRENT, NEW, (done, total, stage) =>
        seen.push({ done, total, stage }),
      );

    expect(seen.length).toBeGreaterThan(1);
    // A determinate bar: `total` fixed from the first call, and it finishes.
    expect(new Set(seen.map((s) => s.total)).size).toBe(1);
    expect(seen[0]!.done).toBe(0);
    expect(seen[seen.length - 1]!.done).toBe(seen[0]!.total);
    // A stage is a field PATH, never a secret.
    expect(seen.some((s) => s.stage.includes("arweaveSeeds[as1].wordsSecret"))).toBe(true);
    for (const s of seen) expect(s.stage).not.toContain("scaffold tincture");
  }, T.timeout);

  it("still works when called with two arguments", async () => {
    // Every existing caller (`CodexSettingsSection`, the write-guard specs)
    // passes exactly two. The parameter is additive or it is a breaking
    // change dressed as a feature.
    const { store } = await damagedCodex(NEW);
    await expect(
      store.getState().actions.changeCodexPassword(CURRENT, NEW),
    ).resolves.toBeDefined();
    expect(await smartDecrypt(store.getState().kadenaSeeds[0]!.secret, NEW)).toBe("ks1-words");
  }, T.timeout);
});

/**
 * D2 — the candidate-password repair, reachable from this flow.
 *
 * `resealStaleSecrets` has always done exactly this; the defect was that the
 * password-change aftermath pointed at support instead of at it. This action
 * is a NAMED ENTRY POINT onto the existing repair (it delegates to
 * `resealStaleCodexSecrets`), never a second implementation — a parallel
 * repair is how one of the two loses the direction guard that stops a wrong
 * `current` password from re-sealing the entire codex.
 */
describe("repairSkippedSecretsWithPassword", () => {
  it("re-seals a field the candidate password opens, under the codex's current password", async () => {
    const { store, adapter, stranded } = await damagedCodex(LOST);

    const report = await store.getState().actions.repairSkippedSecretsWithPassword(LOST);

    expect(report.repaired).toEqual([{ slice: "arweaveSeeds", id: "as1", field: "wordsSecret" }]);
    expect(report.stillStale).toEqual([]);
    const now = store.getState().arweaveSeeds[0]!.wordsSecret!;
    expect(now).not.toBe(stranded);
    expect(await smartDecrypt(now, CURRENT)).toBe("scaffold tincture ladder quartz");
    // Persisted, not merely mirrored.
    expect(await persistedWordsSecret(adapter)).toBe(now);
  }, T.timeout);

  it("changes NOTHING on a wrong candidate — the stored ciphertext is byte-identical", async () => {
    const { store, adapter, stranded } = await damagedCodex(LOST);
    const before = await adapter.loadAll();

    const report = await store
      .getState()
      .actions.repairSkippedSecretsWithPassword("not-the-password-either");

    expect(report.repaired).toEqual([]);
    expect(report.stillStale).toEqual([{ slice: "arweaveSeeds", id: "as1", field: "wordsSecret" }]);
    expect(store.getState().arweaveSeeds[0]!.wordsSecret).toBe(stranded);
    expect(await persistedWordsSecret(adapter)).toBe(stranded);
    // Nor may a failed repair touch anything else, or bump the codex's own
    // "last updated" — a no-op must leave no trace at all.
    const after = await adapter.loadAll();
    expect(after.kadenaSeeds).toEqual(before.kadenaSeeds);
    expect(after.lastUpdatedAt).toBe(before.lastUpdatedAt);
  }, T.timeout);
});

/**
 * D3 — dropping an unrecoverable OPTIONAL field.
 *
 * Offered, explained, never automatic, and never possible for key material:
 * `arweaveSeeds[].wordsSecret` is a words display record, while
 * `arweaveSeeds[].secret` is the 1600-bit bitstring every RSA-4096 key of the
 * codex derives from.
 */
describe("dropSkippedSecretField", () => {
  it("clears an optional words record that nothing can open, and persists the clearing", async () => {
    const { store, adapter } = await damagedCodex(LOST);

    await store
      .getState()
      .actions.dropSkippedSecretField({ slice: "arweaveSeeds", id: "as1", field: "wordsSecret" });

    expect(store.getState().arweaveSeeds[0]!.wordsSecret).toBeUndefined();
    expect(await persistedWordsSecret(adapter)).toBeUndefined();
    // The seed itself — and therefore every key under it — is untouched.
    expect(await smartDecrypt(store.getState().arweaveSeeds[0]!.secret, CURRENT)).toBe(
      "1011".repeat(400),
    );
  }, T.timeout);

  it("REFUSES to drop key material, and writes nothing", async () => {
    const { store, adapter } = await damagedCodex(LOST);
    const before = await adapter.loadAll();

    await expect(
      store
        .getState()
        .actions.dropSkippedSecretField({ slice: "arweaveSeeds", id: "as1", field: "secret" }),
    ).rejects.toThrow(/key material/i);

    expect(await adapter.loadAll()).toEqual(before);
  }, T.timeout);

  it("REFUSES to drop a field that opens under the current password", async () => {
    // A words record that is perfectly readable is not garbage, whatever a
    // stale skip report from an earlier run might still claim. Costs one
    // derivation and is the difference between clearing damage and
    // destroying data.
    const { store, adapter } = await damagedCodex(CURRENT);
    const before = await adapter.loadAll();

    await expect(
      store
        .getState()
        .actions.dropSkippedSecretField({ slice: "arweaveSeeds", id: "as1", field: "wordsSecret" }),
    ).rejects.toThrow(/opens under this codex's current password/i);

    expect(await adapter.loadAll()).toEqual(before);
  }, T.timeout);
});
