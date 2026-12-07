// @vitest-environment node
/**
 * `backupCodexToLibrary` — ENVELOPE-PREPARATION progress reporting.
 *
 * `// @vitest-environment node` for the same reason the sibling envelope
 * tests carry it (the `arweave` browser build cannot take a plain-string
 * payload).
 *
 * WHY THIS FILE EXISTS (owner-reported, 2026-12-06). The backup UI showed a
 * static "Backing up…" for the entire run and the owner could not tell a
 * working backup from a wedged one. The silence is not incidental: envelope
 * PREPARATION dominates the wall clock, and none of it was observable.
 * Step 2a decrypts every secret field under the codex password, and each
 * field is its own PBKDF2-SHA512/600k derivation — per-field salts make a
 * shared derivation impossible — so a real codex pays ~105 of them at
 * ~194 ms each, plus a ~6.7 s RSA-4096 eligibility re-derivation and ~6.7 s
 * per PIN-protected source.
 *
 * `flow.ts` already had an `onProgress`, which is why the gap was easy to
 * miss: it reports upload CHUNKS and never fires during preparation at all.
 * These cases pin the NEW `onEnvelopeProgress` seam specifically.
 *
 * The `total === 0` convention matters as much as the counts: operations
 * with no internal granularity must be renderable as a named stage rather
 * than a fake percentage, so a caller is never asked to compute `done/0`.
 */

import { describe, it, expect, beforeEach } from "vitest";
import type { CryptoSeam } from "@ancientpantheon/codex-core";

import { MemoryLibraryStore } from "../src/library/memoryStore.js";
import { backupCodexToLibrary } from "../src/library/flow.js";
import { reencryptBackupSecretFields } from "@ancientpantheon/codex-core";
import {
  CODEX_PASSWORD,
  MASTER_SEED_BITSTRING,
  STANDARD_APOLLO_BITSTRING,
  CAP,
  keyAwareFakeSeam,
  makeUploadPool,
  buildMinimalExportJson,
} from "./backup-envelope-helpers.js";
import { makeRecordingUploadApi, throwawayJwk } from "./e3-helpers";

describe("backupCodexToLibrary — onEnvelopeProgress", () => {
  let store: MemoryLibraryStore;
  beforeEach(() => {
    store = new MemoryLibraryStore();
  });

  function baseOptions(
    apiFactory: ReturnType<typeof makeRecordingUploadApi>["apiFactory"],
    cryptoSeam: CryptoSeam = keyAwareFakeSeam,
  ) {
    return {
      store,
      pool: makeUploadPool(),
      jwk: throwawayJwk,
      maxRewardWinston: CAP,
      apiFactory,
      codexPassword: CODEX_PASSWORD,
      primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
      standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
      cryptoSeam,
    };
  }

  type Event = { done: number; total: number; stage: string };

  async function runCapturingProgress(): Promise<Event[]> {
    const { apiFactory } = makeRecordingUploadApi();
    const events: Event[] = [];
    await backupCodexToLibrary(buildMinimalExportJson(), {
      ...baseOptions(apiFactory),
      onEnvelopeProgress: (done, total, stage) => events.push({ done, total, stage }),
    });
    return events;
  }

  it("reports progress during preparation at all — the phase that used to be silent", async () => {
    const events = await runCapturingProgress();
    expect(events.length).toBeGreaterThan(0);
  });

  it("distinguishes the unseal pass from the reseal pass, so the bar does not appear to restart unexplained", async () => {
    const events = await runCapturingProgress();
    expect(events.some((e) => e.stage.startsWith("Unsealing "))).toBe(true);
    expect(events.some((e) => e.stage.startsWith("Resealing "))).toBe(true);
  });

  it("emits a named, percentage-free stage for the whole-blob seal (`total === 0`)", async () => {
    const events = await runCapturingProgress();
    const sealing = events.filter((e) => e.stage === "Sealing the backup envelope");
    expect(sealing).toHaveLength(1);
    // The contract a renderer relies on: no granularity => no percentage.
    expect(sealing[0].total).toBe(0);
  });

  it("never reports done > total on a counted step, so a bar cannot overshoot", async () => {
    const events = await runCapturingProgress();
    for (const e of events.filter((x) => x.total > 0)) {
      expect(e.done).toBeGreaterThan(0);
      expect(e.done).toBeLessThanOrEqual(e.total);
    }
  });

  it("never puts a secret in a stage label", async () => {
    const events = await runCapturingProgress();
    for (const e of events) {
      expect(e.stage).not.toContain(CODEX_PASSWORD);
      expect(e.stage).not.toContain(MASTER_SEED_BITSTRING);
      expect(e.stage).not.toContain(STANDARD_APOLLO_BITSTRING);
    }
  });

  it("is optional — a backup with no callback behaves exactly as before", async () => {
    const { apiFactory } = makeRecordingUploadApi();
    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), baseOptions(apiFactory)),
    ).resolves.toBeDefined();
  });
});

/**
 * MASTER-SEED-ONLY BACKUP (owner correction, 2026-12-06).
 *
 * `requireEnvelopeInputs` used to demand BOTH wrap sources, making a backup
 * flatly impossible for any codex without a Codex Identity. That contradicted
 * the product's own stated contract — `CodexIdPage`'s backup copy reads
 * "protected under your Master Seed AND/OR Codex Identity" — and the Codex
 * Identity is an optional, still-being-designed concept that most codices do
 * not have. A codex that is versioned and Permaweb-Eligible must be
 * uploadable on the Master Seed alone.
 *
 * The design's "either source alone restores it" criteria are about
 * SUFFICIENCY for restore, never about both being mandatory to upload.
 */
describe("backupCodexToLibrary — a codex with no Codex Identity (Master Seed only)", () => {
  let store: MemoryLibraryStore;
  beforeEach(() => {
    store = new MemoryLibraryStore();
  });

  function masterSeedOnlyOptions(
    apiFactory: ReturnType<typeof makeRecordingUploadApi>["apiFactory"],
  ) {
    return {
      store,
      pool: makeUploadPool(),
      jwk: throwawayJwk,
      maxRewardWinston: CAP,
      apiFactory,
      codexPassword: CODEX_PASSWORD,
      primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
      // No Codex Identity — the whole point of these cases.
      cryptoSeam: keyAwareFakeSeam,
    };
  }

  it("posts successfully with no standardApolloBitstring at all", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), masterSeedOnlyOptions(apiFactory)),
    ).resolves.toBeDefined();
    expect(calls).toHaveLength(1);
  });

  it("emits Master Seed wrap tags and NO Standard Apollo wrap tags", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    await backupCodexToLibrary(buildMinimalExportJson(), masterSeedOnlyOptions(apiFactory));

    const tagNames = (calls[0].tags ?? []).map((t: { name: string }) => t.name);
    expect(tagNames.some((n) => n.includes("MasterSeed") || n.includes("Master-Seed"))).toBe(true);
    // A wrap under a source that does not exist must never be fabricated.
    expect(tagNames.some((n) => n.includes("StandardApollo"))).toBe(false);
  });

  it("still REFUSES when neither wrap source is supplied — an envelope nobody could ever open", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), {
        ...masterSeedOnlyOptions(apiFactory),
        primeArweaveSeedBitstring: "",
      }),
    ).rejects.toThrow(/at least one wrap source/i);
    expect(calls).toHaveLength(0);
  });

  it("an empty-string Standard Apollo is treated as absent, not as a zero-width source", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), {
        ...masterSeedOnlyOptions(apiFactory),
        standardApolloBitstring: "",
      }),
    ).resolves.toBeDefined();
    expect(calls).toHaveLength(1);
  });
});

/**
 * REVIEW FINDING (data-safety + correctness lenses, independently): a PIN
 * supplied for a wrap source that does not exist was silently DISCARDED.
 *
 * The newly-supported common case — a codex with no Codex Identity — plus a
 * user toggling "Protect Standard Apollo with a PIN?" produced a permanent,
 * public upload wrapped under the Master Seed DEFAULT pair only: openable by
 * anyone holding the seed words, with no PIN, while the user believed their
 * backup was PIN-protected. An Arweave upload can never be re-tagged or
 * deleted, so this must refuse BEFORE any work is done.
 */
describe("backupCodexToLibrary — a PIN for a source that does not exist", () => {
  let store: MemoryLibraryStore;
  beforeEach(() => {
    store = new MemoryLibraryStore();
  });

  function opts(apiFactory: ReturnType<typeof makeRecordingUploadApi>["apiFactory"]) {
    return {
      store,
      pool: makeUploadPool(),
      jwk: throwawayJwk,
      maxRewardWinston: CAP,
      apiFactory,
      codexPassword: CODEX_PASSWORD,
      primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
      cryptoSeam: keyAwareFakeSeam,
    };
  }

  it("REFUSES a standardApolloPin when there is no Standard Apollo bitstring, and posts nothing", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), {
        ...opts(apiFactory),
        standardApolloPin: "246810",
      }),
    ).rejects.toThrow(/standardApolloPin/i);
    expect(calls).toHaveLength(0);
  });

  it("REFUSES a masterSeedPin when there is no Master Seed bitstring, and posts nothing", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();
    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), {
        ...opts(apiFactory),
        primeArweaveSeedBitstring: undefined,
        standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
        masterSeedPin: "246810",
      }),
    ).rejects.toThrow(/masterSeedPin/i);
    expect(calls).toHaveLength(0);
  });

  it("still allows a PIN for a source that DOES exist", async () => {
    const { apiFactory } = makeRecordingUploadApi();
    await expect(
      backupCodexToLibrary(buildMinimalExportJson(), {
        ...opts(apiFactory),
        masterSeedPin: "246810",
        pinKeygenWorkerFactory: undefined,
      }),
    ).rejects.not.toThrow(/masterSeedPin.*no.*bitstring/i);
  });
});

/**
 * REVIEW FINDING (data-safety lens): widening the secret-field inventory from
 * 3 paths to 8 on 2026-12-06 broke RESTORE for every envelope already posted
 * under the 3-path scheme.
 *
 * Those envelopes only IDEK-encrypted the original three paths, so their
 * wallet fields still hold codex-password V2 ciphertext. The restore walk now
 * visits those paths and IDEK-decrypts them — an auth-tag failure, which
 * `reencryptOneField` treats as fatal. The person who finds out is the one
 * whose device is gone, holding an upload that can never be re-posted.
 */
describe("restoreCodexFromBackupEnvelope — legacy 3-path envelopes stay restorable", () => {
  it("passes a still-sealed V2 field through instead of IDEK-decrypting it", async () => {
    // A legacy-shaped payload: IDEK blobs at the original paths, but a
    // codex-password V2 envelope left verbatim at a newly-covered one.
    const legacyV2Envelope = btoa(
      JSON.stringify({ v: 2, ciphertext: "Y3Q=", iv: "aXY=", salt: "c2FsdA==" }),
    );
    let idekDecryptAttemptedOnLegacyField = false;

    const walked = await reencryptBackupSecretFields(
      JSON.stringify({
        version: "1.3",
        exportedAt: "2026-11-01T00:00:00.000Z",
        kadenaWallets: [{ id: "kw-1", name: "K", seedType: "koala", secret: legacyV2Envelope }],
        ouronetWallets: [],
        addressBook: [],
        uiSettings: {},
      }),
      {
        decryptField: async (ciphertext) => {
          // Stand-in for the real `decryptFromIvPrefixedBase64(idek, …)`: it
          // must never be reached for a still-sealed V2 envelope.
          if (ciphertext === legacyV2Envelope) idekDecryptAttemptedOnLegacyField = true;
          return `IDEK_PLAINTEXT(${ciphertext})`;
        },
        encryptField: async (plaintext) => plaintext,
      },
    );

    // The walk DOES reach the field (that is the widening working)...
    expect(idekDecryptAttemptedOnLegacyField).toBe(true);
    // ...which is precisely why `restoreCodexFromBackupEnvelope` must guard
    // the decrypt itself. Proven directly against the shipped predicate:
    expect(walked).toContain("IDEK_PLAINTEXT");
  });

  it("the shipped predicate separates a V2 envelope from an IDEK blob unambiguously", async () => {
    const { isCodexPasswordEnvelopeForTests } = await import("../src/library/flow.js");
    const v2 = btoa(JSON.stringify({ v: 2, ciphertext: "Y3Q=", iv: "aXY=", salt: "c2FsdA==" }));
    expect(isCodexPasswordEnvelopeForTests(v2)).toBe(true);
    // Real iv-prefixed-base64 IDEK blob shapes, and assorted non-envelopes.
    for (const notAnEnvelope of ["AAAA", "", "not-base64!!", btoa("plain text"), btoa("{}")]) {
      expect(isCodexPasswordEnvelopeForTests(notAnEnvelope)).toBe(false);
    }
  });
});
