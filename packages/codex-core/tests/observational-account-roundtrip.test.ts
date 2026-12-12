/**
 * observational-account-roundtrip.test.ts — design decision D1's central
 * claim, pinned instead of argued.
 *
 * D1 chose a FLAG on `ouronetWallets` (`isObservational?: true`) over a second
 * top-level collection, and the whole argument for that choice is one
 * sentence: *"a new optional field survives the whole persistence chain with
 * ZERO serialization changes."* Until this file, that was a verified reading
 * of three call sites — not a test. A future "tidy up the codec" edit that
 * rebuilds an account row field-by-field (the exact style `kickstartCodex`
 * and `SpawnAccountModal` are on record for) would delete a user's
 * observational accounts, or worse, silently convert them into accounts the
 * codex claims to own key material for.
 *
 * The chain is walked here in the three shapes the design names, all three
 * reachable from THIS package (codex-core must not import codex-ouronet):
 *
 *   1. **export → import** — `buildCodexExport` → `serializeCodex` →
 *      `deserializeCodex`.
 *   2. **`restoreSnapshot`** — `buildSnapshotFromRestoredExport`, the
 *      export→live-snapshot transform the permaweb restore path ends in.
 *   3. **the permaweb backup envelope** — its only FIELD-LEVEL step,
 *      `reencryptBackupSecretFields` (`library/flow.ts:1751`
 *      `backupCodexToLibrary` step 2), followed by the restore half
 *      (`deserializeCodex` → `buildSnapshotFromRestoredExport`). The two
 *      remaining envelope steps are byte-opaque by construction — the whole
 *      export string is AES-GCM'd under the EDEK and compared for EXACT
 *      string equality by the envelope's own pre-upload self-check
 *      (`verifySourceRestoresOrRefuse`) — so no field can be dropped there
 *      without that check already failing. `reencryptBackupSecretFields` is
 *      the one step that walks INTO the account rows, and so the one that
 *      could drop a field.
 *
 * ## Why the version string is asserted
 *
 * "No codec version change" is half of D1's claim and the half with teeth: a
 * bumped envelope version is a backup every already-shipped reader refuses
 * (`deserializeCodex` accepts exactly "1.2"/"1.3" and nothing else — the
 * codec's own header calls emitting a version the reader rejects a
 * "funds-loss inversion"). So the version is asserted both absolutely and
 * COMPARATIVELY, against an export of the same codex with the observational
 * row removed: an equality against a hardcoded `"1.3"` alone would still pass
 * if a future writer bumped BOTH paths together.
 *
 * ## Why a legacy `isObserved` row is walked too
 *
 * D2 accepts the consumer's shipped key name on READ and normalizes it to
 * `isObservational` — but normalization is codex-ouronet's job
 * (`normalizeLegacyOuroAccount`, pinned by
 * `codex-ouronet/tests/observational-account-flag.test.ts`), and it runs on
 * LOAD, one layer above this one. What has to hold HERE is the other half of
 * skip-not-drop: codex-core carries the legacy key through untouched and
 * invents nothing — so the row still arrives at the normalizer to be
 * normalized. The end-to-end "arrives normalized" assertion lives in
 * `codex-ouronet/tests/observational-persistence-roundtrip.test.ts`, which
 * can reach the store.
 *
 * Pure unit tests — no WebCrypto, no fs, no network.
 */

import { describe, it, expect } from "vitest";
import {
  // `serializeCodex` IS `JSON.stringify(buildCodexExport(...))` — the real
  // writer is reached through it, so importing the builder separately would
  // only add an unused name.
  serializeCodex,
  deserializeCodex,
  buildSnapshotFromRestoredExport,
  reencryptBackupSecretFields,
  type CodexExportV1_3,
  type PlaintextCodex,
} from "../src";

/**
 * An account row as codex-ouronet writes one, read STRUCTURALLY — codex-core
 * keeps `ouronetWallets` a consumer generic (`types.ts`: "the field contents
 * are consumer-defined") and must not import `IOuroAccount`. Only the fields
 * this chain actually touches are named; `isObservational`/`isObserved` are
 * optional for the same reason they are optional on the real entity (ABSENT
 * on a seed-derived account, never `false`).
 */
interface OuroAccountRow {
  readonly id: string;
  readonly name: string;
  readonly address: string;
  readonly isSmart: boolean;
  readonly secret: string;
  readonly backup: string;
  readonly isObservational?: true;
  readonly isObserved?: true;
  readonly isPrime?: boolean;
}

/** The codex password's ciphertext, spelled so a fake re-encryption pass is
 *  provably key-aware (see {@link envelopeFieldTransform}). */
const sealed = (plaintext: string, key: string): string => `ENC(${key}):${plaintext}`;

const CODEX_PASSWORD_KEY = "codex-password";
const IDEK_KEY = "idek";

/** The seed-derived row: REAL (fake-sealed) key material, and no
 *  observational key of either name. */
const seedDerived: OuroAccountRow = {
  id: "ouro-derived",
  name: "Prime Codex Seed",
  address: "Ѻ.derivedAccountString",
  isSmart: false,
  secret: sealed("dalos-secret-words", CODEX_PASSWORD_KEY),
  backup: sealed("dalos-backup-half", CODEX_PASSWORD_KEY),
  isPrime: true,
};

/** The canonical observational row as `addObservationalOuroAccount` writes
 *  one: the flag, and empty ciphertext because there is no key material. */
const observational: OuroAccountRow = {
  id: "ouro-observed",
  name: "Ѻ.someoneE…",
  address: "Ѻ.someoneElsesAccountString",
  isSmart: false,
  secret: "",
  backup: "",
  isObservational: true,
};

/** The row the CONSUMER (OuronetUI) already persisted, under D2's legacy key
 *  name. */
const legacyObserved: OuroAccountRow = {
  id: "ouro-legacy-observed",
  name: "Watched (legacy)",
  address: "Σ.legacySmartWatchedAccount",
  isSmart: true,
  secret: "",
  backup: "",
  isObserved: true,
};

function codexWith(ouronetWallets: OuroAccountRow[]): PlaintextCodex<
  unknown,
  OuroAccountRow,
  unknown,
  unknown,
  Record<string, unknown>
> {
  return {
    kadenaWallets: [],
    ouronetWallets,
    addressBook: [],
    pureKeypairs: [],
    uiSettings: {},
    schemaVersion: 1,
    lastUpdatedAt: "2026-12-12T00:00:00.000Z",
    lastUpdatedDevice: "dev",
  };
}

type Export = CodexExportV1_3<unknown, OuroAccountRow, unknown, unknown>;

/** Leg 1: the real writer + the real reader, over a real JSON string. */
function exportAndImport(rows: OuroAccountRow[]): Export {
  const json = serializeCodex(codexWith(rows));
  return deserializeCodex<unknown, OuroAccountRow>(json) as Export;
}

const accountById = (rows: readonly OuroAccountRow[], id: string): OuroAccountRow => {
  const row = rows.find((a) => a.id === id);
  expect(row).toBeDefined();
  return row!;
};

/**
 * The envelope's field transform, driven by a KEY-AWARE fake pair (the
 * convention `codex-arweave/tests/crypto-backup-envelope.test.ts` uses for
 * the same reason): `decryptField` THROWS unless the ciphertext was sealed
 * under the codex password, so a transform that handed it the wrong string —
 * or an observational row's empty `secret` — fails loudly instead of
 * silently passing.
 *
 * `calls` records every ciphertext handed in, which is what makes the
 * "an empty secret is never decrypted" assertion real rather than implied.
 */
function envelopeFieldTransform() {
  const calls: string[] = [];
  return {
    calls,
    decryptField: async (ciphertext: string): Promise<string> => {
      calls.push(ciphertext);
      const prefix = `ENC(${CODEX_PASSWORD_KEY}):`;
      if (!ciphertext.startsWith(prefix)) {
        throw new Error("wrong key — auth-tag-equivalent failure");
      }
      return ciphertext.slice(prefix.length);
    },
    encryptField: async (plaintext: string): Promise<string> =>
      sealed(plaintext, IDEK_KEY),
  };
}

describe("leg 1 — export → import keeps the observational flag", () => {
  it("round-trips `isObservational: true` beside a seed-derived account, and invents the flag on neither", () => {
    const parsed = exportAndImport([seedDerived, observational]);

    // Driven off the fixtures, never restated: the whole array must arrive
    // field-for-field, which is the only assertion that catches a writer
    // rebuilding a row from a subset of its fields.
    expect(parsed.ouronetWallets).toEqual([seedDerived, observational]);

    const watched = accountById(parsed.ouronetWallets, observational.id);
    expect(watched.isObservational).toBe(true);
    // ABSENT, not `false` — absence is what every prime/anchor fallback
    // branches on, and `toEqual` above treats the two as different but would
    // not tell a reader which one failed.
    const mine = accountById(parsed.ouronetWallets, seedDerived.id);
    expect("isObservational" in mine).toBe(false);
    expect("isObserved" in mine).toBe(false);
  });

  it("carries a legacy `isObserved: true` row through untouched, normalizing nothing", () => {
    const parsed = exportAndImport([legacyObserved]);
    const row = accountById(parsed.ouronetWallets, legacyObserved.id);

    expect(row.isObserved).toBe(true);
    // codex-core deliberately does NOT adopt the canonical name: the rewrite
    // is codex-ouronet's load-time job (D2), and a codec that normalized
    // here would hide whether the normalizer still runs.
    expect("isObservational" in row).toBe(false);
  });

  it("emits the SAME envelope version with and without an observational account", () => {
    const withWatched = exportAndImport([seedDerived, observational]);
    const withoutWatched = exportAndImport([seedDerived]);

    expect(withWatched.version).toBe(withoutWatched.version);
    // And the absolute value, because the comparison above would still hold
    // if a future writer bumped both paths together. `deserializeCodex`
    // accepts exactly "1.2"/"1.3"; emitting anything else is a backup every
    // shipped reader refuses.
    expect(withWatched.version).toBe("1.3");
    // No new top-level field either — the second half of "zero serialization
    // changes". `deserializeCodex` would have THROWN
    // `CodexUnknownFieldError` on an unknown key, so this asserts the
    // writer's own omission discipline held.
    expect(Object.keys(withWatched).sort()).toEqual(
      Object.keys(withoutWatched).sort(),
    );
  });
});

describe("leg 2 — restoreSnapshot keeps the observational flag", () => {
  it("maps `ouronetWallets` → `ouroAccounts` with both kinds and both key names intact", () => {
    const parsed = exportAndImport([seedDerived, observational, legacyObserved]);

    const restored = buildSnapshotFromRestoredExport(parsed, {
      lastUpdatedDevice: "dev",
    });

    expect(restored.ouroAccounts).toEqual([seedDerived, observational, legacyObserved]);
    expect(accountById(restored.ouroAccounts, observational.id).isObservational).toBe(true);
    expect(accountById(restored.ouroAccounts, legacyObserved.id).isObserved).toBe(true);
    expect("isObservational" in accountById(restored.ouroAccounts, seedDerived.id)).toBe(
      false,
    );
  });
});

describe("leg 3 — the permaweb backup envelope keeps the observational flag", () => {
  it("re-encrypts the seed-derived row's secrets, leaves the keyless row's flag and empty fields alone, and never decrypts an empty secret", async () => {
    const json = serializeCodex(codexWith([seedDerived, observational, legacyObserved]));
    const transform = envelopeFieldTransform();

    const enveloped = await reencryptBackupSecretFields(json, transform);
    const rows = (JSON.parse(enveloped) as Export).ouronetWallets;

    // The transform really RAN over `ouronetWallets` — without this the rest
    // of the case would pass over a no-op pass that proves nothing.
    expect(accountById(rows, seedDerived.id).secret).toBe(
      sealed("dalos-secret-words", IDEK_KEY),
    );
    expect(accountById(rows, seedDerived.id).backup).toBe(
      sealed("dalos-backup-half", IDEK_KEY),
    );

    // The flag survived the row being rewritten in place.
    expect(accountById(rows, observational.id).isObservational).toBe(true);
    expect(accountById(rows, legacyObserved.id).isObserved).toBe(true);
    expect("isObservational" in accountById(rows, seedDerived.id)).toBe(false);

    // Empty stays empty — never a ciphertext of `""`, which `decrypt("")`
    // would then throw on at restore (hazard H4's failure, arriving in the
    // backup path).
    expect(accountById(rows, observational.id).secret).toBe("");
    expect(accountById(rows, observational.id).backup).toBe("");
    expect(transform.calls).toEqual([seedDerived.secret, seedDerived.backup]);
  });

  it("leaves the envelope version at 1.3 and restores to a snapshot that still carries the flag", async () => {
    const json = serializeCodex(codexWith([seedDerived, observational, legacyObserved]));
    const enveloped = await reencryptBackupSecretFields(json, envelopeFieldTransform());

    // The restore HALF of the envelope, over the envelope's own output:
    // `restoreCodexFromBackupEnvelope` ends in exactly this pair.
    const parsed = deserializeCodex<unknown, OuroAccountRow>(enveloped) as Export;
    expect(parsed.version).toBe("1.3");

    const restored = buildSnapshotFromRestoredExport(parsed, {
      lastUpdatedDevice: "dev",
    });

    expect(accountById(restored.ouroAccounts, observational.id)).toEqual(observational);
    expect(accountById(restored.ouroAccounts, legacyObserved.id)).toEqual(legacyObserved);
    // The seed-derived row differs ONLY in its two re-sealed fields — stated
    // as an explicit expectation so a transform that also touched, say,
    // `isPrime` or `address` fails here.
    expect(accountById(restored.ouroAccounts, seedDerived.id)).toEqual({
      ...seedDerived,
      secret: sealed("dalos-secret-words", IDEK_KEY),
      backup: sealed("dalos-backup-half", IDEK_KEY),
    });
  });
});
