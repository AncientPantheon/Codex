/**
 * Backup-upload secret-field re-encryption — the SANCTIONED seam for
 * swapping EVERY individual secret-ciphertext field inside a codex export
 * from one encryption key to another, without ever hand-parsing the export's
 * JSON shape.
 *
 * `codex-backup-envelope-encryption` T2: a whole-codex backup upload needs to
 * decrypt each secret field (today ciphertext under the user's local
 * password) and re-encrypt it under a per-upload DEK, before the whole
 * export is encrypted again as one opaque blob. `IMPORT_EXPORT_CONTRACT.md`
 * §1 forbids hand-parsing the export JSON against an invented idea of the
 * schema — exactly the shape of operation this module performs, which is
 * why it lives INSIDE codex-core (the codec's own package) instead of in a
 * consumer like `codex-arweave`/`arweave-core`.
 *
 * WHY THIS IS EXEMPT FROM THE "MUST NOT hand-parse" RULE: it is not a second
 * parser. The entire parse/validate step is `deserializeCodex` itself — the
 * real reader, enforcing the real version gate, the real unknown-top-level-
 * field rejection, and the real per-entry shape validation
 * (`IMPORT_EXPORT_CONTRACT.md` §3/§4). This function only walks the secret
 * field paths enumerated in `BACKUP_SECRET_FIELD_PATHS` below — the same set
 * `IMPORT_EXPORT_CONTRACT.md` §6 tabulates, kept in agreement by
 * `tests/backup-reencryption-coverage.test.ts`. If a new secret field is ever
 * added per §5's Extension protocol, that constant, §6's table and the
 * coverage test all move in the same change.
 *
 * 2026-12-06: this list was THREE paths for most of its life, and §6 said so
 * emphatically ("never a fourth, never fewer"). A real codex turned out to
 * carry 105 encrypted fields across EIGHT paths, so 99 of them were uploaded
 * still sealed under the codex password of the moment — unreadable after a
 * restore under a new password, and subsequently SKIPPED by `rekeyCodex`
 * (which keeps verbatim what it cannot decrypt), which is how it eventually
 * surfaced as a bare `AES-GCM auth-tag failure`. The lesson encoded here: the
 * authoritative answer to "what is a secret field" comes from a test that
 * inspects data, not from a sentence in a doc.
 *
 * WHY THE WRITE SIDE DOES NOT CALL `buildCodexExport`/`serializeCodex`:
 * those functions build a FRESH export from a live, in-memory
 * `PlaintextCodex` source — `buildCodexExport` always stamps a brand-new
 * `exportedAt` (`new Date().toISOString()`) and always re-wraps `foreignKeys`
 * under the CURRENT `FOREIGN_KEYS_BLOCK_SCHEMA_VERSION`, regardless of what
 * the source carried. Routing this function's output back through them would
 * silently change `exportedAt` and could silently bump an older
 * `foreignKeys.schemaVersion` — exactly the kind of "changed a field nobody
 * asked to change" bug `IMPORT_EXPORT_CONTRACT.md` exists to prevent. Because
 * this function only ever mutates known ciphertext LEAVES in place
 * (never adding, removing, or renaming a field), the already-`deserializeCodex`
 * -validated structure is safe to re-serialize directly with `JSON.stringify`
 * — every other field, including `version` and `exportedAt`, rides through
 * completely untouched. As a self-check (not a substitute for the caller's
 * own verification), this function re-runs the transformed JSON through
 * `deserializeCodex` once more before returning, so a shape bug in this file
 * itself fails loudly here rather than at restore time.
 *
 * CONTRACT:
 *   - Exactly the fields in `BACKUP_SECRET_FIELD_PATHS` are ever read or
 *     written. Order does NOT matter — each field is independent of the
 *     others — but the walk is SEQUENTIAL by design: every field is its own
 *     PBKDF2 derivation (per-field salts rule out sharing one), and a real
 *     codex has ~105, so running them concurrently would spike a browser tab
 *     for no wall-clock gain and scramble progress reporting.
 *   - `opts.decryptField` is called on a field's existing ciphertext, then
 *     `opts.encryptField` is called on the PLAINTEXT `decryptField` returned
 *     — never on the original ciphertext directly. Each is called EXACTLY
 *     once per secret field actually present in the input.
 *   - A "1.2" envelope (which predates these fields — they do not exist on
 *     that shape) is returned completely unchanged, string-identical:
 *     `deserializeCodex` still validates it, but there is nothing to
 *     transform.
 *   - A "1.3" envelope that omits one or more of the keyrings
 *     entirely (a valid, documented state — `IMPORT_EXPORT_CONTRACT.md` §2's
 *     "Omitted when" column) is handled with zero callback calls for the
 *     omitted keyring and no error.
 *   - NOT IDEMPOTENT. Calling this function twice with the same `opts`
 *     double-transforms: the second call's `decryptField` receives the
 *     FIRST call's `encryptField` output, not the original ciphertext, and
 *     will typically fail (or silently produce garbage) unless the caller's
 *     `decryptField` genuinely understands that shape. Callers call this
 *     exactly once per backup-upload operation, by design.
 */

import { deserializeCodex } from "./codec.js";

export type ReencryptBackupSecretFieldsOptions = {
  /** Decrypts one secret field's existing ciphertext back to plaintext. */
  decryptField: (ciphertext: string) => Promise<string>;
  /** Encrypts a secret field's plaintext (`decryptField`'s own output)
   *  under the new key. */
  encryptField: (plaintext: string) => Promise<string>;
  /**
   * OPTIONAL per-field progress. Fires once per field actually transformed,
   * with `done` counting 1..`total` and `total` fixed before the walk begins
   * (so a UI bar is determinate, never a spinner). `stage` names the field
   * path — e.g. `"ouronetWallets[oa-1].secret"` — and NEVER contains the
   * ciphertext or plaintext (`IMPORT_EXPORT_CONTRACT.md` §2's
   * never-echo-a-secret rule applies to progress labels too).
   *
   * Why this lives here: on a real codex this walk is ~105
   * PBKDF2-SHA512/600k derivations (~194 ms each, and each field carries its
   * own salt so a derivation cannot be shared) — minutes of apparent hang
   * with no feedback. This function is the only place that knows the true
   * field count, so it is the only place that can report determinate
   * progress.
   */
  onProgress?: (done: number, total: number, stage: string) => void;
};

/**
 * Every codex-password ciphertext field reachable in a "1.3" export, as
 * `[containing array, field names]`.
 *
 * WHY STRUCTURAL, NOT TYPED: `kadenaWallets`/`ouronetWallets` are consumer
 * generics in this package (`StoaChainSeed = unknown`, `OuroAccount =
 * unknown` — see `types.ts`: "The field contents are consumer-defined"), so
 * core cannot name their types. It CAN address their secret fields by name,
 * which is all re-encryption needs. The authoritative check that this list is
 * COMPLETE is `tests/backup-reencryption-coverage.test.ts`, which detects
 * self-identifying V2 envelopes anywhere in a full export and fails if any
 * sits at a path missing from here — a test that keeps working even though
 * core cannot import `iterateCodexSecretRefs` across the package boundary.
 *
 * Owner-reported 2026-12-06: before this list existed, only the three
 * `IMPORT_EXPORT_CONTRACT.md` §6 paths were re-encrypted — 6 of 105 fields on
 * a real codex. The other 99 travelled in the backup still sealed under the
 * uploading codex's password, which breaks restore-under-a-new-password and
 * seeds mixed-password stragglers that `rekeyCodex` later skips.
 */
const OPAQUE_SECRET_FIELDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["kadenaWallets", ["secret", "wordsSecret"]],
  ["ouronetWallets", ["secret", "backup"]],
];

/** Secret field names on the core-owned `arweaveSeeds` entries. */
const ARWEAVE_SEED_SECRET_FIELDS = ["secret", "wordsSecret"] as const;

/**
 * The canonical, documented list of every field path this module re-encrypts.
 *
 * Exported so it can be checked against `IMPORT_EXPORT_CONTRACT.md` §6's own
 * table by `tests/backup-reencryption-coverage.test.ts` — the contract and the
 * code cannot silently disagree, which is exactly how the 2026-12-06 gap
 * survived: §6 asserted "the exact three fields, never a fourth, never fewer"
 * while a real codex carried eight.
 */
export const BACKUP_SECRET_FIELD_PATHS: readonly string[] = [
  "arweaveSeeds[].secret",
  "arweaveSeeds[].wordsSecret",
  "foreignKeys.keys[].encryptedKeyfile",
  "pureKeypairs[].encryptedPrivateKey",
  "kadenaWallets[].secret",
  "kadenaWallets[].wordsSecret",
  "ouronetWallets[].secret",
  "ouronetWallets[].backup",
];

/**
 * Runs one field's decrypt→encrypt pair, attaching the field's IDENTITY to
 * any decrypt failure.
 *
 * Owner-reported bug: a real backup died with nothing but the crypto
 * primitive's own `AES-GCM auth-tag failure`, naming none of the
 * (potentially dozens of) secret fields it walked — so neither the user nor
 * a developer could tell which entry was unreadable, let alone act on it.
 * `decryptField` only ever receives a bare ciphertext string, and the three
 * keyring walks below run under `Promise.all`, so this walker is the ONLY
 * place that still knows which entry a given ciphertext came from.
 *
 * The original error is preserved verbatim as `cause` (and its message is
 * quoted, never replaced), so a caller that needs the typed crypto error —
 * `WrongPasswordError`, say — can still reach it through the chain.
 *
 * The message deliberately states only what is OBSERVED — this field did not
 * open with this key — and does not guess why. An earlier version asserted a
 * cause ("sealed under an older codex password... see rekeyCodex's
 * skip-not-drop behaviour"); on the real report that produced this code the
 * guess was WRONG (the codex was fine; the app had simply been unlocked with
 * a mistyped password) and it sent the investigation after the owner's
 * keyring instead of the password prompt. An error that names the field is
 * useful; one that invents a diagnosis is worse than a bare one.
 */
async function reencryptOneField(
  ciphertext: string,
  locator: { slice: string; id?: string; field: string },
  opts: ReencryptBackupSecretFieldsOptions,
): Promise<string> {
  let plaintext: string;
  try {
    plaintext = await opts.decryptField(ciphertext);
  } catch (err) {
    const where = `${locator.slice}${locator.id === undefined ? "" : `[${locator.id}]`}.${locator.field}`;
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not decrypt ${where} while preparing the backup: ${detail}. ` +
        `This field and the key supplied do not match.`,
      { cause: err },
    );
  }
  return opts.encryptField(plaintext);
}

/** One re-encryptable field located inside the mutable export object. */
type SecretTarget = {
  read: () => string | undefined;
  write: (value: string) => void;
  locator: { slice: string; id?: string; field: string };
};

function entriesOf(container: unknown, key: string): Array<Record<string, unknown>> {
  const raw = (container as Record<string, unknown>)[key];
  return Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
}

/** Adds one target per NON-EMPTY named string field on each entry. A field
 *  that is absent or empty is not a target: it must not be counted in the
 *  progress total, must not be transformed, and must not be invented on an
 *  entry that never had it. */
function pushEntryFields(
  out: SecretTarget[],
  entries: Array<Record<string, unknown>>,
  slice: string,
  fields: readonly string[],
): void {
  for (const entry of entries) {
    for (const field of fields) {
      const value = entry[field];
      if (typeof value !== "string" || value.length === 0) continue;
      out.push({
        read: () => entry[field] as string,
        write: (v) => {
          entry[field] = v;
        },
        locator: { slice, id: typeof entry.id === "string" ? entry.id : undefined, field },
      });
    }
  }
}

/**
 * Every re-encryptable field in a mutable "1.3" export object, in a stable
 * order. Collected BEFORE any work starts so `total` is known up front and
 * the progress bar is determinate.
 */
function collectSecretTargets(root: Record<string, unknown>): SecretTarget[] {
  const out: SecretTarget[] = [];

  pushEntryFields(out, entriesOf(root, "arweaveSeeds"), "arweaveSeeds", ARWEAVE_SEED_SECRET_FIELDS);

  const foreignKeys = root.foreignKeys;
  if (foreignKeys !== null && typeof foreignKeys === "object") {
    pushEntryFields(out, entriesOf(foreignKeys, "keys"), "foreignKeys.keys", ["encryptedKeyfile"]);
  }

  pushEntryFields(out, entriesOf(root, "pureKeypairs"), "pureKeypairs", ["encryptedPrivateKey"]);

  for (const [slice, fields] of OPAQUE_SECRET_FIELDS) {
    pushEntryFields(out, entriesOf(root, slice), slice, fields);
  }

  return out;
}

/** `"ouronetWallets[oa-1].secret"` — a progress/error label that identifies
 *  the field without ever containing its value. */
function describeLocator(locator: SecretTarget["locator"]): string {
  const id = locator.id === undefined ? "" : `[${locator.id}]`;
  return `${locator.slice}${id}.${locator.field}`;
}

/**
 * Re-encrypts every individual secret-ciphertext field inside a codex export
 * from whatever key `opts.decryptField` understands to whatever key
 * `opts.encryptField` produces. See this module's own doc comment for the
 * full contract (exemption rationale, field-path list, ordering, idempotency).
 */
export async function reencryptBackupSecretFields(
  exportJson: string,
  opts: ReencryptBackupSecretFieldsOptions,
): Promise<string> {
  const parsed = deserializeCodex(exportJson);

  // "1.2" envelopes predate every secret-field path — nothing to do.
  if (parsed.version !== "1.3") {
    return exportJson;
  }

  // Mutate a RAW clone of the caller's own JSON rather than rebuilding the
  // envelope from `deserializeCodex`'s return value: the raw object carries
  // every field exactly as it arrived (`exportedAt`, `foreignKeys.schemaVersion`,
  // anything core does not model), so no field can be silently dropped or
  // restamped by this function. `deserializeCodex` above has already proven
  // the document valid; the re-parse below proves the output still is.
  const next = JSON.parse(exportJson) as Record<string, unknown>;

  const targets = collectSecretTargets(next);
  const total = targets.length;

  // SEQUENTIAL on purpose. Each field is its own PBKDF2-SHA512/600k
  // derivation (per-field salts make a shared derivation impossible), and a
  // real codex has ~105 of them. Firing all of them at once would spike CPU
  // and memory in a browser tab for no wall-clock win, and would make
  // progress arrive in a meaningless order.
  let done = 0;
  for (const target of targets) {
    target.write(await reencryptOneField(target.read() as string, target.locator, opts));
    done += 1;
    opts.onProgress?.(done, total, describeLocator(target.locator));
  }

  const outputJson = JSON.stringify(next, null, 2);

  // Self-check: the transformed output must still be a codec-valid "1.3"
  // export. A shape bug here must fail loudly at the source, not silently
  // produce an unrestorable backup discovered only later.
  deserializeCodex(outputJson);

  return outputJson;
}
