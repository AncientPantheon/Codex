/**
 * `rekeyCodex` — codex password-rotation primitive (Handoff 07).
 *
 * Real crypto (PBKDF2-SHA512/600k) — decrypt-old → re-encrypt-new per field is
 * 2 KDF passes each, so the round-trip fixture is kept compact and timeouts are
 * generous.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { encryptStringV2, smartDecrypt, WrongPasswordError } from "@stoachain/stoa-core/crypto";
import {
  rekeyCodex,
  collectCodexPasswordSecrets,
  describeSecretConsequence,
  dropOptionalSecretField,
  iterateCodexSecretRefs,
  CODEX_IDENTITY_SECRET_FIELDS,
} from "@ancientpantheon/codex-ouronet/rekey";
import type { CodexSnapshot } from "@ancientpantheon/codex-ouronet/types";

const OLD = "old-codex-password-01";
const NEW = "new-codex-password-02";
const T = { timeout: 120_000 };

/** Build a snapshot whose every secret field is a real V2 blob under `pw`. */
async function makeSnapshot(pw: string): Promise<CodexSnapshot> {
  const enc = (label: string) => encryptStringV2(`plain:${label}`, pw);
  return {
    schemaVersion: 3,
    lastUpdatedAt: null,
    lastUpdatedDevice: "main",
    uiSettings: {} as CodexSnapshot["uiSettings"],
    kadenaSeeds: [{ id: "ks1", secret: await enc("ks1") }],
    ouroAccounts: [{ id: "oa1", secret: await enc("oa1-secret"), backup: await enc("oa1-backup") }],
    pureKeypairs: [{ id: "pk1", encryptedPrivateKey: await enc("pk1") }],
    foreignKeys: [{ id: "fk1", encryptedKeyfile: await enc("fk1") }],
    // An Arweave seed holds the 1600-bit value that reproduces EVERY RSA key
    // beneath it. If rekey skips it, a password change leaves it sealed under
    // the old password and every derived key becomes unreproducible.
    arweaveSeeds: [{ id: "as1", secret: await enc("as1-bits") }],
    codexIdentity: {
      encryptedSeedWords: await enc("id-seed"),
      encryptedStandardBitstring: await enc("id-std-bits"),
    },
  } as unknown as CodexSnapshot;
}

describe("rekeyCodex", () => {
  let snap: CodexSnapshot;
  beforeAll(async () => { snap = await makeSnapshot(OLD); }, T.timeout);

  it("re-keys every secret from old→new so all decrypt under the new password", async () => {
    const before = structuredClone(snap);
    const { snapshot: out, skipped } = await rekeyCodex(snap, OLD, NEW);

    expect(skipped).toEqual([]);
    // Input is never mutated (pure).
    expect(snap).toEqual(before);

    // Every field now decrypts under NEW back to its original plaintext.
    expect(await smartDecrypt(out.kadenaSeeds[0].secret, NEW)).toBe("plain:ks1");
    expect(await smartDecrypt(out.ouroAccounts[0].secret, NEW)).toBe("plain:oa1-secret");
    expect(await smartDecrypt(out.ouroAccounts[0].backup, NEW)).toBe("plain:oa1-backup");
    expect(await smartDecrypt(out.pureKeypairs[0].encryptedPrivateKey, NEW)).toBe("plain:pk1");
    expect(await smartDecrypt(out.foreignKeys![0].encryptedKeyfile, NEW)).toBe("plain:fk1");
    expect(await smartDecrypt(out.arweaveSeeds![0].secret, NEW)).toBe("plain:as1-bits");
    expect(await smartDecrypt(out.codexIdentity!.encryptedSeedWords, NEW)).toBe("plain:id-seed");
    expect(await smartDecrypt(out.codexIdentity!.encryptedStandardBitstring, NEW)).toBe("plain:id-std-bits");

    // The old ciphertext no longer decrypts under NEW (it was genuinely re-keyed).
    await expect(smartDecrypt(before.kadenaSeeds[0].secret, NEW)).rejects.toThrow();
  }, T.timeout);

  it("throws WrongPasswordError on a bad old password and mutates nothing", async () => {
    const before = structuredClone(snap);
    await expect(rekeyCodex(snap, "not-the-password", NEW)).rejects.toBeInstanceOf(WrongPasswordError);
    expect(snap).toEqual(before);
  }, T.timeout);

  it("skips (does not drop) a field encrypted under a different password", async () => {
    const foreign = await encryptStringV2("plain:foreign", "some-other-password");
    const mixed = structuredClone(snap);
    mixed.pureKeypairs[0].encryptedPrivateKey = foreign;

    const { snapshot: out, skipped } = await rekeyCodex(mixed, OLD, NEW);

    // The foreign field is recorded, not dropped, and keeps its original blob.
    expect(skipped).toEqual([{ slice: "pureKeypairs", id: "pk1", field: "encryptedPrivateKey", reason: expect.any(String) }]);
    expect(out.pureKeypairs[0].encryptedPrivateKey).toBe(foreign);
    // …while the rest re-keyed normally.
    expect(await smartDecrypt(out.kadenaSeeds[0].secret, NEW)).toBe("plain:ks1");
  }, T.timeout);

  it("returns an empty codex unchanged (no secrets, no throw)", async () => {
    const empty = {
      schemaVersion: 3, lastUpdatedAt: null, lastUpdatedDevice: "main",
      uiSettings: {}, kadenaSeeds: [], ouroAccounts: [], pureKeypairs: [],
    } as unknown as CodexSnapshot;
    const { snapshot: out, skipped } = await rekeyCodex(empty, OLD, NEW);
    expect(skipped).toEqual([]);
    expect(out).toEqual(empty);
  }, T.timeout);

  it("collectCodexPasswordSecrets covers the FULL inventory (not just the legacy 3 slices)", () => {
    // 1 kadena + 2 ouro(secret,backup) + 1 pure + 1 foreign + 1 arweaveSeed
    // + 2 identity = 8. This count is deliberately hardcoded: adding a secret
    // slice without re-keying it leaves it sealed under the OLD password, so a
    // new slice MUST break this test and force the author to wire it in.
    const refs = collectCodexPasswordSecrets(snap);
    expect(refs).toHaveLength(8);
    // Name the new slice explicitly: the count alone would still pass if a
    // future edit swapped one secret for another.
    expect(refs).toContain(snap.arweaveSeeds![0].secret);
  });

  it("inventory guard: the identity secret-field list is non-empty and unique", () => {
    // Lockstep guard — the list is the single source of truth the re-key walks.
    expect(CODEX_IDENTITY_SECRET_FIELDS.length).toBeGreaterThanOrEqual(9);
    expect(new Set(CODEX_IDENTITY_SECRET_FIELDS).size).toBe(CODEX_IDENTITY_SECRET_FIELDS.length);
  });
});

/**
 * D1 — THE NEW PASSWORD IS TRIED BEFORE ANYTHING IS REPORTED AS SKIPPED.
 *
 * The real report (2026-12-14): a password change from `J@n@08071983.` to
 * `J@n@08071983` reported `arweaveSeeds.wordsSecret` skipped. The two
 * passwords differ by ONE trailing character — and the 2026-12-06 incident
 * sealed exactly that field under exactly that one-character typo. So the
 * password the field was sealed under was, in all probability, the password
 * being changed TO, and nothing tried it.
 *
 * Trying it is free: no prompt, no user decision, two derivations on a field
 * that was about to be declared damaged.
 */
describe("rekeyCodex — a field already sealed under the NEW password", () => {
  it("repairs it instead of skipping it, and it opens under the new password", async () => {
    const snap = await makeSnapshot(OLD);
    // Exactly the incident's damage: the migration CREATED this one field
    // under the password that is now being changed TO.
    const typed = "scaffold tincture ladder quartz";
    snap.arweaveSeeds![0].wordsSecret = await encryptStringV2(typed, NEW);

    const { snapshot: out, skipped, repaired } = await rekeyCodex(snap, OLD, NEW);

    expect(skipped).toEqual([]);
    expect(repaired).toEqual([
      { slice: "arweaveSeeds", id: "as1", field: "wordsSecret", how: "new-password" },
    ]);
    // The whole point: the codex ends up on ONE key.
    expect(await smartDecrypt(out.arweaveSeeds![0].wordsSecret!, NEW)).toBe(typed);
  }, T.timeout);

  it("does not disturb the fields that re-keyed normally", async () => {
    // Guards the obvious over-reach: an auto-try that re-seals (or re-labels)
    // healthy fields would turn a 1-field repair into a 105-field rewrite.
    const snap = await makeSnapshot(OLD);
    snap.arweaveSeeds![0].wordsSecret = await encryptStringV2("words", NEW);

    const { snapshot: out, repaired } = await rekeyCodex(snap, OLD, NEW);

    expect(repaired).toHaveLength(1);
    expect(await smartDecrypt(out.arweaveSeeds![0].secret, NEW)).toBe("plain:as1-bits");
    expect(await smartDecrypt(out.kadenaSeeds[0].secret, NEW)).toBe("plain:ks1");
    expect(await smartDecrypt(out.pureKeypairs[0].encryptedPrivateKey, NEW)).toBe("plain:pk1");
  }, T.timeout);

  it("still SKIPS a field sealed under a third password — the auto-try swallows nothing", async () => {
    // The auto-try must narrow the skip list, never hide it: a field on a
    // genuinely unknown key still has to reach the user, because that is the
    // only case where a candidate password or a drop is needed.
    const snap = await makeSnapshot(OLD);
    const foreign = await encryptStringV2("words", "a-third-password-entirely");
    snap.arweaveSeeds![0].wordsSecret = foreign;

    const { snapshot: out, skipped, repaired } = await rekeyCodex(snap, OLD, NEW);

    expect(repaired).toEqual([]);
    expect(skipped).toEqual([
      { slice: "arweaveSeeds", id: "as1", field: "wordsSecret", reason: expect.any(String) },
    ]);
    // Skip-not-drop still holds — the ciphertext is kept verbatim.
    expect(out.arweaveSeeds![0].wordsSecret).toBe(foreign);
  }, T.timeout);

  it("reports `repaired: []` on a clean rotation (the field exists for every caller)", async () => {
    const snap = await makeSnapshot(OLD);
    const { repaired } = await rekeyCodex(snap, OLD, NEW);
    expect(repaired).toEqual([]);
  }, T.timeout);
});

/**
 * D4 — WHAT A FIELD LEFT ON THE OLD PASSWORD ACTUALLY COSTS.
 *
 * The shipped message told the owner that "any operation that needs them
 * (e.g. signing) will fail" and to contact support. For
 * `arweaveSeeds[].wordsSecret` the first claim is FALSE and the second is a
 * dead end. Verified by reading every consumer: the field is read by the
 * backup re-encryption inventory (`codex-core/src/codex/backupReencryption.ts`)
 * and by the "View Seed" words tab. No signing path touches it — every
 * Arweave RSA-4096 key derives from `secret`, the bitstring.
 *
 * So the consequence is per FIELD, and these cases pin the two classes apart.
 */
describe("describeSecretConsequence", () => {
  it("says a seed's wordsSecret does NOT affect signing, and may be dropped", () => {
    for (const slice of ["arweaveSeeds", "kadenaSeeds"]) {
      const c = describeSecretConsequence({ slice, field: "wordsSecret" });
      expect(c.materiality).toBe("display-record");
      expect(c.affectsSigning).toBe(false);
      expect(c.droppable).toBe(true);
    }
  });

  it("says key material DOES affect signing, and must never be dropped", () => {
    for (const where of [
      { slice: "arweaveSeeds", field: "secret" },
      { slice: "kadenaSeeds", field: "secret" },
      { slice: "ouroAccounts", field: "secret" },
      { slice: "ouroAccounts", field: "backup" },
      { slice: "pureKeypairs", field: "encryptedPrivateKey" },
      { slice: "foreignKeys", field: "encryptedKeyfile" },
      { slice: "codexIdentity", field: "encryptedStandardPrivateKey" },
    ]) {
      const c = describeSecretConsequence(where);
      expect(c.materiality).toBe("key-material");
      expect(c.affectsSigning).toBe(true);
      expect(c.droppable).toBe(false);
    }
  });

  it("refuses to guess an unrecognised field (and never calls it droppable)", () => {
    // An honest "unknown" is the whole point of this classifier: the defect
    // being fixed is a confident claim that happened to be false.
    const c = describeSecretConsequence({ slice: "somethingNew", field: "encryptedThing" });
    expect(c.materiality).toBe("unknown");
    expect(c.affectsSigning).toBe("unknown");
    expect(c.droppable).toBe(false);
  });

  it("classifies EVERY field the secret inventory yields (drift guard)", async () => {
    // Lockstep with `iterateCodexSecretRefs`, exactly like the identity
    // inventory guard above: a new secret slice that nobody classified would
    // otherwise reach a user as "unknown consequence" in the one message
    // whose entire purpose is to state the consequence.
    const snap = await makeSnapshot(OLD);
    snap.arweaveSeeds![0].wordsSecret = await encryptStringV2("w", OLD);
    snap.kadenaSeeds[0].wordsSecret = await encryptStringV2("w", OLD);
    for (const field of CODEX_IDENTITY_SECRET_FIELDS) {
      (snap.codexIdentity as unknown as Record<string, string>)[field] = "ENC(v2:x)";
    }
    const unclassified = [...iterateCodexSecretRefs(snap)]
      .filter((ref) => describeSecretConsequence(ref).materiality === "unknown")
      .map((ref) => `${ref.slice}.${ref.field}`);
    expect(unclassified).toEqual([]);
  }, T.timeout);
});

/**
 * D3 — DROPPING AN UNRECOVERABLE OPTIONAL FIELD.
 *
 * `arweaveSeeds[].wordsSecret` cannot be regenerated: words → bitstring is a
 * one-way hash and the words were "thrown away the instant the bitstring was
 * derived" (the field's own doc). Pretending to remake it would be a lie
 * dressed as a feature. What IS true is that the field is optional and
 * non-cryptographic, so clearing it returns the codex to one key at the cost
 * of a words display — and the same must NEVER be possible for key material.
 */
describe("dropOptionalSecretField", () => {
  it("clears an optional display record, purely", async () => {
    const snap = await makeSnapshot(OLD);
    snap.arweaveSeeds![0].wordsSecret = await encryptStringV2("words", "a-lost-password");
    const before = structuredClone(snap);

    const { snapshot: out, dropped } = dropOptionalSecretField(snap, {
      slice: "arweaveSeeds", id: "as1", field: "wordsSecret",
    });

    expect(dropped).toBe(true);
    expect(out.arweaveSeeds![0].wordsSecret).toBeUndefined();
    // The seed itself — the thing every RSA key derives from — is untouched.
    expect(out.arweaveSeeds![0].secret).toBe(before.arweaveSeeds![0].secret);
    expect(snap).toEqual(before);
  }, T.timeout);

  it("REFUSES to drop key material", async () => {
    const snap = await makeSnapshot(OLD);
    const before = structuredClone(snap);

    expect(() =>
      dropOptionalSecretField(snap, { slice: "arweaveSeeds", id: "as1", field: "secret" }),
    ).toThrow(/key material/i);
    expect(snap).toEqual(before);
  }, T.timeout);

  it("reports `dropped: false` for a field that is not there", async () => {
    const snap = await makeSnapshot(OLD);
    const { dropped } = dropOptionalSecretField(snap, {
      slice: "arweaveSeeds", id: "no-such-seed", field: "wordsSecret",
    });
    expect(dropped).toBe(false);
  }, T.timeout);
});
