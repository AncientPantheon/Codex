/**
 * `rekeyCodex` — the codex password-rotation primitive (Handoff 07).
 *
 * A pure, isomorphic (Node + browser) `snapshot → snapshot` transform that
 * re-encrypts EVERY codex-password-encrypted secret from an old password to a
 * new one. No store, no DOM, no persistence — the caller owns `saveAll`.
 *
 * Why this lives in the package (the load-bearing reason): the secret-field
 * inventory is package-owned and it GROWS (the CodexID's 9 encrypted fields
 * landed in 0.3.0). A consumer-inline field-walk silently misses any new secret
 * field a future codex adds → that secret stays under the OLD password → it is
 * permanently unusable after rotation. Only the package, which owns the snapshot
 * shape, can keep the walk correct as the shape evolves. The `ui/settings`
 * `collectCodexSecrets` helper predates this and covered only 3 slices — this is
 * now the single source of truth (it also serves the V1/V2 read).
 *
 * Algorithm (mirrors OuronetUI's proven `upgradeCodexEncryption`, but
 * old→new instead of same-password V1→V2):
 *   - PRE-FLIGHT verify `oldPassword` against a known ciphertext — a
 *     `WrongPasswordError` aborts BEFORE anything is mutated (we work on a clone
 *     regardless, so the input snapshot is never touched).
 *   - RE-KEY every ciphertext field: `smartDecrypt(blob, old)` (handles V1+V2)
 *     then `encryptStringV2(plain, new)` — output is always V2 (a re-key is the
 *     moment to upgrade any lingering V1 envelope).
 *   - SKIP-NOT-DROP: a field that cannot be decrypted with `oldPassword` keeps
 *     its ORIGINAL ciphertext and is recorded in `skipped` — never silently
 *     dropped (OuronetUI's safety pattern).
 *   - Non-secret fields (public keys, uiSettings, addressBook, ids, timestamps)
 *     are left untouched.
 *
 * NOTE on the `uiSettings_enc` sidecar: that is an ADAPTER-owned CK slot, not a
 * field on the snapshot object, so it is out of scope for this snapshot→snapshot
 * transform. A server adapter (e.g. Mnemosyne, master-key sealed) re-seals it on
 * `saveAll`; a browser adapter that stores a CK-encrypted uiSettings sidecar
 * must re-key that slot itself. Documented, deliberately not walked here.
 */

import { smartDecrypt, encryptStringV2, WrongPasswordError } from "@stoachain/stoa-core/crypto";
import type { CodexSnapshot } from "../adapters/types.js";
import type { ICodexIdentity } from "../types/entities.js";

/**
 * Every codex-password-encrypted field on `ICodexIdentity`, in one place. The
 * `rekey-inventory` guard test asserts this list stays in lockstep with the
 * type — add an `encrypted*` field to the identity and the test fails until it
 * is listed here (the correctness guarantee the primitive exists to provide).
 */
export const CODEX_IDENTITY_SECRET_FIELDS = [
  "encryptedSeedWords",
  "encryptedStandardBitstring",
  "encryptedSmartBitstring",
  "encryptedStandardBase10",
  "encryptedSmartBase10",
  "encryptedStandardBase49",
  "encryptedSmartBase49",
  "encryptedStandardPrivateKey", // optional
  "encryptedSmartPrivateKey", // optional
] as const satisfies readonly (keyof ICodexIdentity)[];

/** A locator for one ciphertext blob in a snapshot: read it, write it back. */
export interface SecretRef {
  slice: string;
  id?: string;
  field: string;
  read(): string | undefined;
  write(value: string): void;
}

/**
 * Walk EVERY codex-password ciphertext in a snapshot. The single inventory both
 * `rekeyCodex` and `collectCodexPasswordSecrets` iterate — add a new secret
 * slice/field here and both stay correct automatically.
 */
export function* iterateCodexSecretRefs(snapshot: CodexSnapshot): Generator<SecretRef> {
  for (const s of snapshot.kadenaSeeds ?? []) {
    yield { slice: "kadenaSeeds", id: s.id, field: "secret", read: () => s.secret, write: (v) => { s.secret = v; } };
    // `wordsSecret` (round 22/23 — see `IStoaChainSeed.wordsSecret`'s own
    // doc comment) is a SEPARATE encrypted envelope, only ever present on a
    // `"stoic"` seed that was captured with real words behind it — the
    // SAME `ouroAccounts` `secret`+`backup` dual-field precedent just
    // below. Omitting it here would leave it sealed under the OLD password
    // after a rekey, silently failing to decrypt from then on.
    yield { slice: "kadenaSeeds", id: s.id, field: "wordsSecret", read: () => s.wordsSecret, write: (v) => { s.wordsSecret = v; } };
  }
  for (const a of snapshot.ouroAccounts ?? []) {
    yield { slice: "ouroAccounts", id: a.id, field: "secret", read: () => a.secret, write: (v) => { a.secret = v; } };
    yield { slice: "ouroAccounts", id: a.id, field: "backup", read: () => a.backup, write: (v) => { a.backup = v; } };
  }
  for (const k of snapshot.pureKeypairs ?? []) {
    yield { slice: "pureKeypairs", id: k.id, field: "encryptedPrivateKey", read: () => k.encryptedPrivateKey, write: (v) => { k.encryptedPrivateKey = v; } };
  }
  for (const f of snapshot.foreignKeys ?? []) {
    yield { slice: "foreignKeys", id: f.id, field: "encryptedKeyfile", read: () => f.encryptedKeyfile, write: (v) => { f.encryptedKeyfile = v; } };
  }
  // Arweave seeds hold the 1600-bit value that deterministically reproduces
  // EVERY RSA key beneath them, sealed under the codex password. Omitting them
  // here does not lose the rows — rekey structuredClones the snapshot — but it
  // leaves them encrypted under the OLD password, so after a password change
  // they silently stop decrypting and every key under them becomes
  // unreproducible. They must re-key with every other secret slice.
  for (const s of snapshot.arweaveSeeds ?? []) {
    yield { slice: "arweaveSeeds", id: s.id, field: "secret", read: () => s.secret, write: (v) => { s.secret = v; } };
    // `wordsSecret` — same reasoning as `kadenaSeeds`' own identical
    // yield just above (see `IArweaveSeed.wordsSecret`'s own doc comment).
    yield { slice: "arweaveSeeds", id: s.id, field: "wordsSecret", read: () => s.wordsSecret, write: (v) => { s.wordsSecret = v; } };
  }
  const identity = snapshot.codexIdentity;
  if (identity) {
    for (const field of CODEX_IDENTITY_SECRET_FIELDS) {
      yield {
        slice: "codexIdentity",
        field,
        read: () => identity[field] as string | undefined,
        write: (v) => { (identity as unknown as Record<string, unknown>)[field] = v; },
      };
    }
  }
}

/**
 * Collect every non-empty codex-password ciphertext across the WHOLE inventory
 * (kadenaSeeds, ouroAccounts.secret+backup, pureKeypairs, foreignKeys, and all
 * CodexID `encrypted*` fields). The complete, drift-proof superset of the older
 * `ui/settings` `collectCodexSecrets` — reuse this for the V1/V2 level read.
 */
export function collectCodexPasswordSecrets(snapshot: CodexSnapshot): string[] {
  const out: string[] = [];
  for (const ref of iterateCodexSecretRefs(snapshot)) {
    const blob = ref.read();
    if (typeof blob === "string" && blob.length > 0) out.push(blob);
  }
  return out;
}

/**
 * The verdict of a pre-flight password check.
 *
 * `"indeterminate"` is NOT a synonym for `"wrong"` and callers must never
 * treat it as one: it means the codex offered nothing to check against (a
 * freshly created codex with no secrets yet, or one whose every probe is
 * corrupt). Refusing to unlock on `"indeterminate"` would lock an owner out
 * of their own codex — strictly worse than the mis-typed-password problem
 * this check exists to solve.
 */
export type CodexPasswordVerdict = "correct" | "wrong" | "indeterminate";

/**
 * Does `password` actually open this codex? A pre-flight check for the unlock
 * screen, so a typo is caught AT the password prompt instead of surfacing
 * later as a bare crypto error from whatever operation happens to decrypt
 * first.
 *
 * Owner-reported, 2026-12-06: `authenticate()` caches whatever it is handed
 * without checking it (see `useCodexAuth.ts`'s own note — "Wrong-password
 * detection happens at the next decrypt attempt"). Dropping ONE trailing
 * character from a 13-character password produced a fully "unlocked" codex
 * that failed, much later and far away, with `AES-GCM auth-tag failure` raised
 * inside the Arweave backup pipeline — an error that reads like data
 * corruption and sent the investigation chasing the owner's keyring instead of
 * the password prompt.
 *
 * Probing rule is deliberately identical to {@link rekeyCodex}'s own
 * pre-flight: walk secrets until one either decrypts (`"correct"`) or reports
 * a definitive {@link WrongPasswordError} (`"wrong"`); a blob that fails any
 * OTHER way is corrupt or foreign, so keep probing rather than let one bad
 * field condemn a good password.
 *
 * Cost is one PBKDF2-SHA512/600k derivation — the same price the first real
 * decrypt would have paid anyway, just moved to where it can be explained.
 */
/**
 * How many secrets a WRONG password is probed against before the verdict is
 * returned.
 *
 * Owner-reported, 2026-12-07: "if i dont type the password properly it hangs
 * at checking and i cannot unhang it". It was not hung. Probing past the
 * first `WrongPasswordError` — added so one stale field could never condemn
 * a CORRECT password — meant a wrong password walked EVERY secret: ~105
 * PBKDF2-SHA512/600k derivations under browser WebCrypto, with the submit
 * button disabled throughout.
 *
 * Five keeps both properties. A correct password still returns on its FIRST
 * matching probe (usually probe #1, cost unchanged). A wrong one costs five
 * derivations — seconds, not minutes — while still looking past several
 * stale or corrupt blobs before blaming the password. A codex would need
 * five consecutive stragglers ahead of every healthy secret to produce a
 * false "wrong", which the real incident (one stale field in 105) is nowhere
 * near.
 *
 * Unbounded correctness nobody can wait for is not correctness.
 */
const WRONG_PASSWORD_PROBE_LIMIT = 5;

export async function verifyCodexPassword(
  snapshot: CodexSnapshot,
  password: string,
  opts?: { onProbe?: (path: string) => void },
): Promise<CodexPasswordVerdict> {
  let sawDefinitiveWrong = false;
  let probes = 0;
  for (const blob of collectCodexPasswordSecrets(snapshot)) {
    if (probes >= WRONG_PASSWORD_PROBE_LIMIT) break;
    probes += 1;
    opts?.onProbe?.(`secret #${probes}`);
    try {
      await smartDecrypt(blob, password);
      // ONE success is proof enough: this password opens this codex.
      return "correct";
    } catch (err) {
      if (err instanceof WrongPasswordError) sawDefinitiveWrong = true;
      // Corrupt/foreign/stale blob — keep probing for one that can give a
      // verdict. Returning "wrong" on the FIRST WrongPasswordError (as this
      // did) is unsafe on a MIXED-password codex, which `resealStaleSecrets`
      // below documents as a real, shipped condition: a single straggler
      // sealed under an old password would condemn the owner's CORRECT
      // password purely because `iterateCodexSecretRefs` happened to probe
      // that slice first. The owner would then be locked out of their codex
      // AND out of the repair that fixes it (the repair needs an unlocked
      // codex). Review finding.
    }
  }
  return sawDefinitiveWrong ? "wrong" : "indeterminate";
}

/** Where a repaired (or unrepairable) secret lives. */
export interface SecretLocation {
  slice: string;
  id?: string;
  field: string;
}

/** What {@link resealStaleSecrets} did. */
export interface ResealReport {
  /** Fields that were sealed under `candidatePassword` and are now sealed
   *  under the current one. */
  repaired: SecretLocation[];
  /** Fields that opened under NEITHER password — reported, never touched. */
  stillStale: SecretLocation[];
  /** Healthy fields, left byte-identical. */
  alreadyCurrent: number;
}

/** What {@link findStaleSecrets} saw. */
export interface StaleScanReport {
  /** Fields that do NOT open under the supplied password. */
  stale: SecretLocation[];
  /** How many non-empty secret fields were examined. Distinguishes "nothing
   *  is wrong" from "nothing was looked at" — an empty `stale` list means
   *  very different things in those two cases. */
  checked: number;
}

/**
 * READ-ONLY scan for secrets that do not open under `password`.
 *
 * The discovery path. The 2026-12-06 incident's stale field was created in
 * late October and nothing surfaced it until a backup happened to touch it
 * six weeks later: every other operation read only the secrets it needed, so
 * the damage stayed invisible. {@link resealStaleSecrets} can repair — but
 * only once somebody already knows, and the only thing that told the owner
 * was an irreversible operation failing halfway.
 *
 * Writes NOTHING, by construction: it never calls `ref.write`. Run it before
 * something that cannot be undone.
 *
 * Cost is one derivation per secret field (~105 on a real codex), so
 * `onProgress` is offered for the same reason the backup walk offers it.
 */
export async function findStaleSecrets(
  snapshot: CodexSnapshot,
  password: string,
  onProgress?: (done: number, total: number, stage: string) => void,
): Promise<StaleScanReport> {
  const refs = [...iterateCodexSecretRefs(snapshot)].filter((ref) => {
    const blob = ref.read();
    return typeof blob === "string" && blob.length > 0;
  });

  const stale: SecretLocation[] = [];
  let done = 0;
  for (const ref of refs) {
    const where: SecretLocation = { slice: ref.slice, id: ref.id, field: ref.field };
    try {
      await smartDecrypt(ref.read() as string, password);
    } catch {
      stale.push(where);
    }
    done += 1;
    onProgress?.(done, refs.length, `Checking ${describeSecretLocation(where)}`);
  }

  return { stale, checked: refs.length };
}

/** `"arweaveSeeds[as1].wordsSecret"` — a label that identifies a field
 *  without ever containing its value. */
export function describeSecretLocation(where: SecretLocation): string {
  const id = where.id === undefined ? "" : `[${where.id}]`;
  return `${where.slice}${id}.${where.field}`;
}

/**
 * Repairs secrets left sealed under a DIFFERENT password than the codex's
 * current one, by re-sealing whatever `candidatePassword` can open.
 *
 * WHY THIS EXISTS — the owner's 2026-12-06 incident, root cause fully
 * traced: `authenticate()` used to cache a password without checking it, the
 * owner unlocked with a one-character typo, and the structural migration
 * they then ran CREATED a new field (`arweaveSeeds[].wordsSecret`) sealed
 * under that typo. Exactly one field of 105 ended up on a different key, and
 * nothing surfaced it until a backup's per-field walk hit it months later
 * with a bare `AES-GCM auth-tag failure`.
 *
 * Validating the unlock (see `verifyCodexPassword`) prevents NEW stragglers;
 * it cannot help a codex that already has one. This is that repair.
 *
 * Deliberate rules:
 *   - A field that ALREADY opens under `currentPassword` is left
 *     byte-identical. Rewriting a healthy secret buys nothing and risks
 *     irreplaceable key material.
 *   - A field that opens under neither is reported in `stillStale` and left
 *     verbatim — the same skip-not-drop discipline {@link rekeyCodex}
 *     follows, for the same reason: that ciphertext may be the only copy.
 *   - Pure: the caller's snapshot is never mutated, even on partial repair.
 */
export async function resealStaleSecrets(
  snapshot: CodexSnapshot,
  currentPassword: string,
  candidatePassword: string,
  /** OPTIONAL per-field progress. A repair probes EVERY secret under the
   *  current password and re-derives for each candidate it tries, so a real
   *  codex costs ~105+ PBKDF2-SHA512/600k derivations — tens of seconds of
   *  apparent hang. `total` is fixed before the walk so a bar is
   *  determinate; `stage` is a field PATH and never contains a secret. */
  onProgress?: (done: number, total: number, stage: string) => void,
): Promise<{ snapshot: CodexSnapshot; report: ResealReport }> {
  const next = structuredClone(snapshot);
  const report: ResealReport = { repaired: [], stillStale: [], alreadyCurrent: 0 };

  // Counted up front so the caller's bar is determinate rather than a spinner.
  const refs = [...iterateCodexSecretRefs(next)].filter((r) => {
    const b = r.read();
    return typeof b === "string" && b.length > 0;
  });
  const total = refs.length;
  let done = 0;

  for (const ref of refs) {
    const blob = ref.read();
    if (!blob) continue;

    const emit = (where: SecretLocation): void => {
      done += 1;
      onProgress?.(done, total, describeSecretLocation(where));
    };

    try {
      await smartDecrypt(blob, currentPassword);
      report.alreadyCurrent += 1;
      emit({ slice: ref.slice, id: ref.id, field: ref.field });
      continue;
    } catch {
      // Not readable under the current password — a repair candidate.
    }

    const where: SecretLocation = { slice: ref.slice, id: ref.id, field: ref.field };

    // A candidate identical to the current password cannot rescue anything
    // the current password just failed on; skip the pointless derivation.
    if (candidatePassword === currentPassword) {
      report.stillStale.push(where);
      emit(where);
      continue;
    }

    try {
      const plain = await smartDecrypt(blob, candidatePassword);
      const resealed = await encryptStringV2(plain, currentPassword);

      // VERIFY BEFORE DISCARDING THE ONLY COPY. Once the caller persists,
      // the pre-repair ciphertext is gone — and the field being repaired is
      // typically `arweaveSeeds[].wordsSecret`, the seed words behind a seed
      // that reproduces every RSA key under it. A shape or seam defect in
      // the new envelope would otherwise surface only at the moment of need,
      // with nothing left to fall back on. This is the same decrypt-back-
      // and-compare discipline `importRestoredCodex` already applies before
      // persisting a restore; it costs one extra derivation per REPAIRED
      // field (usually one). Review finding.
      if ((await smartDecrypt(resealed, currentPassword)) !== plain) {
        report.stillStale.push(where);
        emit(where);
        continue;
      }
      ref.write(resealed);
      report.repaired.push(where);
    } catch {
      report.stillStale.push(where);
    }
    emit(where);
  }

  // DIRECTION GUARD — the destination key must be the codex's AUTHORITATIVE
  // one, not merely a key that opens something.
  //
  // Without this, one wrong `currentPassword` re-seals the ENTIRE codex under
  // it. The path is real, not hypothetical: several prompts cache whatever
  // password opens the ONE field they needed (`SeedRevealModal` calls
  // `authenticate(password)` after a single successful reveal), so on a
  // mixed-password codex the cache can legitimately hold the STRAGGLER's
  // password. This function would then find every healthy field
  // "unreadable", open each with the candidate, and rewrite all of them
  // under the straggler's password — originals gone, the codex sealed under
  // a string the owner typed by mistake and cannot reproduce.
  //
  // `verifyCodexPassword` cannot be the gate here: its one-success rule is
  // deliberately permissive so a straggler never condemns a correct password
  // at the UNLOCK screen — which means a straggler's password also passes
  // it. The discriminator that actually works is the SHAPE of the repair. A
  // genuine repair fixes a minority: the owner's real case was 1 stale field
  // against 104 healthy ones. A reversed direction inverts that ratio.
  // Nothing has escaped at this point — `next` is a local clone and the
  // caller persists only what is returned. Review finding (correctness +
  // data-safety lenses, independently).
  if (report.repaired.length > report.alreadyCurrent) {
    throw new Error(
      `resealStaleSecrets: refusing to run — this would re-seal ` +
        `${report.repaired.length} field(s) while only ${report.alreadyCurrent} ` +
        `already open under the supplied current password. That is the ` +
        `signature of a REVERSED repair: the "current" password is probably ` +
        `the stale one, and proceeding would rewrite the whole codex under a ` +
        `password it does not use, destroying the originals.`,
    );
  }

  return { snapshot: next, report };
}

/** One secret that could not be re-keyed (kept verbatim under the old password). */
export interface RekeySkip {
  slice: string;
  id?: string;
  field: string;
  reason: string;
}

/** The result of a re-key: the new snapshot + any skipped (non-dropped) fields. */
export interface RekeyResult {
  snapshot: CodexSnapshot;
  skipped: RekeySkip[];
}

/**
 * Re-encrypt every codex-password secret in `snapshot` from `oldPassword` to
 * `newPassword`. Pure: returns a NEW snapshot; the input is never mutated.
 *
 * @throws {WrongPasswordError} if `oldPassword` does not decrypt the codex
 *   (verified pre-flight, before any field is re-keyed).
 */
export async function rekeyCodex(
  snapshot: CodexSnapshot,
  oldPassword: string,
  newPassword: string,
): Promise<RekeyResult> {
  // Work on a deep clone so the caller's snapshot is never touched, even on a
  // mid-way throw. structuredClone is isomorphic (Node 17+ / browsers) and the
  // snapshot is pure data.
  const next = structuredClone(snapshot);
  const refs = [...iterateCodexSecretRefs(next)];

  // ── Pre-flight: verify oldPassword against a real ciphertext. A
  //    WrongPasswordError here aborts before we re-key anything. Corrupt probes
  //    (a different error) are skipped so a single bad blob can't mask a
  //    good password — we look for the first blob that either decrypts or
  //    definitively reports the wrong password.
  let verified = false;
  for (const ref of refs) {
    const blob = ref.read();
    if (!blob) continue;
    try {
      await smartDecrypt(blob, oldPassword);
      verified = true;
      break;
    } catch (err) {
      if (err instanceof WrongPasswordError) throw err;
      // else: this blob is corrupt/foreign — keep probing.
    }
  }
  // No decryptable secrets at all (empty codex, or every blob corrupt): nothing
  // to verify against and nothing to lose — return the clone unchanged.
  if (!verified) return { snapshot: next, skipped: [] };

  // ── Re-key pass: decrypt-old → encrypt-new-V2 per field; skip-not-drop.
  const skipped: RekeySkip[] = [];
  for (const ref of refs) {
    const blob = ref.read();
    if (!blob) continue;
    try {
      const plain = await smartDecrypt(blob, oldPassword);
      ref.write(await encryptStringV2(plain, newPassword));
    } catch (err) {
      // oldPassword is verified, so this is a genuinely un-decryptable field
      // (corrupt, or encrypted under a different key). Keep the original blob.
      skipped.push({
        slice: ref.slice,
        id: ref.id,
        field: ref.field,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { snapshot: next, skipped };
}
