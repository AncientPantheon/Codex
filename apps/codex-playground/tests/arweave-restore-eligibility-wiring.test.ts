/**
 * `codex-seed-restore-activation` T3 — the REAL host-app wiring of
 * `ArweavePanelDeps.checkArweaveRestoreEligibility` and the
 * eligibility-gated `backupCodexToLibrary` params (`codexPassword`/
 * `primeArweaveSeedBitstring`/`cryptoSeam`), both in `buildRealPanelDeps`
 * (realArweaveAdapter.ts), plus `buildArweaveWiring`'s threading of the
 * Prime Ouronet account / Prime Arweave seed identity into it
 * (ForeignChainsWiring.tsx).
 *
 * Mirrors `codex-backup-wiring.test.ts`'s own "drive `buildRealPanelDeps`/
 * `buildArweaveWiring` directly, assert on the resulting `deps`" style, and
 * `real-arweave-adapter-send.test.ts`'s "a real encrypted `ForeignKeyEntry`,
 * fed through the real `decryptArweaveKey`" pattern for `jwk`.
 *
 * NO real network, NO real RSA-4096 keygen for the KEY material itself:
 * `estimateFee` (arweave-core) and `backupCodexToLibrary` (codex-arweave)
 * are both mocked at the MODULE boundary (`vi.mock` + `vi.hoisted`, keeping
 * every other export REAL via `importOriginal`) — the fee quote because
 * `bufferedFeeCap` has no injectable `apiFactory` seam of its own (unlike
 * `uploadAndTrack`'s `library/flow.ts` counterpart), and the upload because
 * exercising a real `uploadCodexBackup` needs a live/faked gateway
 * transport this file does not attempt to fake at that layer — the task's
 * own "Done when" explicitly allows "a real or faked `uploadCodexBackup`
 * call". The mocked `backupCodexToLibrary` still runs the REAL
 * `Codex-Backup-Recovery-Key` tag recipe (`opts.cryptoSeam.encrypt(
 * codexPassword, primeArweaveSeedBitstring)` — the exact one-liner
 * `accountKeyCipher.ts`'s own `encryptWithAccountKey` is), through the REAL
 * injected `cryptoSeam` (`{ encrypt: encryptStringV2, decrypt: smartDecrypt
 * }`) `buildRealPanelDeps` actually constructs — so the recovery-tag
 * round-trip assertion below exercises REAL crypto; only the
 * network-touching upload call itself is faked.
 *
 * The ELIGIBILITY re-derivation (`checkArweaveRestoreEligibility`, T1) is
 * NOT mocked — it runs for real, against an injected `FakeWorker` mirroring
 * `seeds-derive-prime-seed.test.ts`'s own convention (the worker replies
 * ASYNCHRONOUSLY, from inside `postMessage`, rather than requiring the test
 * to synchronously `emit()` right after construction — this resolver awaits
 * `revealAccountSecret`/`revealArweaveSeedSecret` BEFORE the worker is ever
 * built, so the synchronous-emit convention those simpler tests use does
 * not apply here).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { smartDecrypt, encryptStringV2 } from "@stoachain/stoa-core/crypto";
import type { ForeignKeyEntry } from "@ancientpantheon/codex-core";
import type { ArweaveJwk } from "@ancientpantheon/arweave-core";
import { ARWEAVE_CHAIN_ID } from "@ancientpantheon/codex-arweave/address-book";
import type { KeygenWorkerMsg } from "@ancientpantheon/codex-arweave/keygen";
import type { ICodexIdentity, IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import { isCollecting, captureSigned, abandonBatch } from "@ancientpantheon/codex-ouronet/zbom";

const {
  backupCodexToLibraryMock,
  isCodexIdentityRegisteredOnChainMock,
  listArweaveUploadsOnChainMock,
  preflightSignedMock,
} = vi.hoisted(() => {
  return {
    backupCodexToLibraryMock: vi.fn(),
    // `codex-identity-onchain-tracking` T4: `createRecordArweaveUpload`'s own
    // module-level import — mocked so its "not registered yet" no-op (and
    // its happy path) are driven directly, with ZERO real `pactRead` call.
    isCodexIdentityRegisteredOnChainMock: vi.fn(async () => true),
    // `docs/work/zbom-verify-without-sending/` T4: `createRecordArweaveUpload`'s
    // own `verifyOnly` path calls the REAL `preflightSigned` import — mocked
    // at the module level (same convention as the two mocks above) so the
    // verify tests below never make a real network call.
    preflightSignedMock: vi.fn(async () => ({
      ok: true,
      gas: 777,
      data: null,
      error: null,
      warnings: [] as string[],
      requestKey: "preflight-req-key",
      realPreflight: true,
    })),
    // `codex-identity-onchain-tracking` T5 (review-fix: `getArweaveUploadHistory`
    // had zero coverage) — `buildRealPanelDeps().getArweaveUploadHistory`'s own
    // module-level import, mocked with ZERO real `pactRead` call.
    // The element type is stated explicitly: a bare `async () => []` infers
    // `Promise<never[]>`, which makes every `mockResolvedValue([{ ... }])`
    // below a type error (`not assignable to type 'never'`).
    listArweaveUploadsOnChainMock: vi.fn(
      async (): Promise<
        Array<{ codexId: string; arweaveTxId: string; uploadTime: string; uploadedBytes: number }>
      > => [],
    ),
  };
});

vi.mock("@ancientpantheon/arweave-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ancientpantheon/arweave-core")>();
  return {
    ...actual,
    // No injectable `apiFactory` seam on `bufferedFeeCap` — fake the quote
    // itself so `backupCodex` never reaches a real gateway.
    estimateFee: vi.fn(async () => 1_000_000n),
  };
});

vi.mock("@ancientpantheon/codex-arweave", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ancientpantheon/codex-arweave")>();
  return {
    ...actual,
    backupCodexToLibrary: backupCodexToLibraryMock,
  };
});

vi.mock("@ancientpantheon/codex-ouronet/zbom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ancientpantheon/codex-ouronet/zbom")>();
  return {
    ...actual,
    isCodexIdentityRegisteredOnChain: isCodexIdentityRegisteredOnChainMock,
    listArweaveUploadsOnChain: listArweaveUploadsOnChainMock,
    preflightSigned: preflightSignedMock,
  };
});

const { buildRealPanelDeps } = await import("../src/realArweaveAdapter");
const {
  buildArweaveWiring,
  createRevealArweaveSeedSecret,
  createRevealStandardApolloBitstring,
  createRecordArweaveUpload,
  ARWEAVE_WIRING_MODE_REAL,
} = await import("../src/ForeignChainsWiring");

const TEST_PASSWORD = "correct horse battery staple";
const OURONET_BITSTRING = "1".repeat(1600);
const WRONG_BITSTRING = "0".repeat(1600);
const PRIME_ARWEAVE_SEED_BITSTRING = "1".repeat(800) + "0".repeat(800);
const STANDARD_APOLLO_BITSTRING = "1".repeat(400) + "0".repeat(624);
const DERIVED_ADDRESS = "derived-arweave-address-0";
const STORED_PRIME_ARWEAVE_ADDRESS = DERIVED_ADDRESS;
const WRONG_STORED_ADDRESS = "some-other-stored-address";
const OWNER_ADDRESS = "test-arweave-owner-address";
const FAKE_JWK = { kty: "RSA", n: "fake", e: "AQAB" };

/**
 * The Prime Ouronet (CodexPrime) account `checkArweaveRestoreEligibility`
 * needs in order to turn `revealAccountSecret`'s plaintext into a bitstring
 * at all.
 *
 * `docs/work/codex-backup-bitstring-reveal-bug/`: `revealAccountSecret` does
 * NOT resolve a bitstring (`IOuroAccount.secret` holds the representation the
 * account's own `originMode` names), so `buildRealPanelDeps` now requires the
 * ACCOUNT alongside its id and runs the plaintext through
 * `bitStringOf(account, plaintext)`. These suites' `OURONET_BITSTRING` fake is
 * kept as-is — their `makeFakeWorker` answers with a CONSTANT address, so what
 * they lock is the WIRING, not the bitstring's value. The real round trip
 * (which a constant-address fake can never check) is locked separately by
 * `arweave-restore-eligibility-real-roundtrip.test.ts`.
 */
const FAKE_PRIME_ACCOUNT: IOuroAccount = {
  id: "ouro-prime",
  version: "2",
  isSmart: false,
  address: "test-prime-ouronet-address",
  guard: null,
  stoaChainLedger: null,
  publicKey: "fake-pub",
  secret: "fake-ciphertext",
  backup: "",
  isPrime: true,
  originMode: "seedWords",
  originCurve: "dalos",
};

/** A fake `Worker` that replies ASYNCHRONOUSLY from `postMessage` (a
 *  microtask after the message is posted) rather than requiring the caller
 *  to synchronously `emit()` right after construction — this suite's
 *  resolver awaits other async seams BEFORE the worker is ever built, so
 *  the worker cannot assume its `onmessage` is already wired by the time
 *  the test gets control back. */
function makeFakeWorker(address: string): Worker {
  const worker = {
    onmessage: null as ((ev: { data: KeygenWorkerMsg }) => void) | null,
    onerror: null as ((ev: unknown) => void) | null,
    posted: [] as unknown[],
    postMessage(msg: unknown): void {
      worker.posted.push(msg);
      queueMicrotask(() => {
        worker.onmessage?.({
          data: { kind: "key", index: 0, jwk: {} as ArweaveJwk, address },
        });
        worker.onmessage?.({ data: { kind: "batch-done" } });
      });
    },
    terminate(): void {},
  };
  return worker as unknown as Worker;
}

async function makeEntry(address: string = OWNER_ADDRESS): Promise<ForeignKeyEntry> {
  const encryptedKeyfile = await encryptStringV2(JSON.stringify(FAKE_JWK), TEST_PASSWORD);
  return {
    id: address,
    chainId: ARWEAVE_CHAIN_ID,
    encryptedKeyfile,
    address,
  };
}

/** The #0 `ForeignKeyEntry` generated for the Prime Arweave seed — the
 *  only place this host app caches "the Prime Arweave seed's actual stored
 *  address" (an Arweave seed is nothing but a 1600-bit bitstring; it gets an
 *  address only once a key is actually derived from it, same provenance
 *  `ArweaveSeedsArea.tsx`'s own `indicesOfSeed` already keys on). */
async function primeSeedIndexZeroEntry(address: string): Promise<ForeignKeyEntry> {
  return {
    id: "generated-key-id",
    chainId: ARWEAVE_CHAIN_ID,
    // REAL ciphertext: as of the 2026-12-07 ruling a codex backup is signed
    // by the PRIME SEED'S #0 key, so this entry is now the one decrypted.
    // It used to be inert because the backup signed with whatever account
    // was configured — the bug that produced unrecoverable uploads.
    encryptedKeyfile: await encryptStringV2(JSON.stringify(FAKE_JWK), TEST_PASSWORD),
    seedId: "seed-prime",
    index: 0,
    address,
  };
}

beforeEach(() => {
  backupCodexToLibraryMock.mockReset();
  backupCodexToLibraryMock.mockImplementation(
    async (
      _exportJson: string,
      opts: {
        codexPassword?: string;
        primeArweaveSeedBitstring?: string;
        standardApolloBitstring?: string;
        cryptoSeam?: { encrypt: typeof encryptStringV2; decrypt: typeof smartDecrypt };
      },
    ) => {
      const tags: { name: string; value: string }[] = [];
      if (
        opts.codexPassword !== undefined &&
        opts.primeArweaveSeedBitstring !== undefined &&
        opts.cryptoSeam !== undefined
      ) {
        tags.push({
          name: "Codex-Backup-Recovery-Key",
          value: await opts.cryptoSeam.encrypt(opts.codexPassword, opts.primeArweaveSeedBitstring),
        });
      }
      return { id: "fake-backup-id", tags };
    },
  );
});

describe("buildRealPanelDeps — checkArweaveRestoreEligibility", () => {
  it("resolves true when the re-derived address matches the Prime Arweave seed's stored #0 address", async () => {
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      foreignKeys: [await primeSeedIndexZeroEntry(STORED_PRIME_ARWEAVE_ADDRESS)],
      primeOuronetAccountId: "ouro-prime",
      primeOuronetAccount: FAKE_PRIME_ACCOUNT,
      revealAccountSecret: async (id) => (id === "ouro-prime" ? OURONET_BITSTRING : null),
      primeArweaveSeedId: "seed-prime",
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(deps.checkArweaveRestoreEligibility?.()).resolves.toBe(true);
  });

  it("resolves false when the re-derived address does NOT match the stored address (unrelated-words seed)", async () => {
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      foreignKeys: [await primeSeedIndexZeroEntry(WRONG_STORED_ADDRESS)],
      primeOuronetAccountId: "ouro-prime",
      primeOuronetAccount: FAKE_PRIME_ACCOUNT,
      revealAccountSecret: async (id) => (id === "ouro-prime" ? WRONG_BITSTRING : null),
      primeArweaveSeedId: "seed-prime",
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(deps.checkArweaveRestoreEligibility?.()).resolves.toBe(false);
  });

  it("resolves false (never throws) when there is no Prime Ouronet account id", async () => {
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      foreignKeys: [await primeSeedIndexZeroEntry(STORED_PRIME_ARWEAVE_ADDRESS)],
      primeArweaveSeedId: "seed-prime",
      revealAccountSecret: async () => OURONET_BITSTRING,
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(deps.checkArweaveRestoreEligibility?.()).resolves.toBe(false);
  });

  it("resolves false (never throws) when there is no Prime Arweave seed at all", async () => {
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      foreignKeys: [],
      primeOuronetAccountId: "ouro-prime",
      primeOuronetAccount: FAKE_PRIME_ACCOUNT,
      revealAccountSecret: async () => OURONET_BITSTRING,
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(deps.checkArweaveRestoreEligibility?.()).resolves.toBe(false);
  });

  it("resolves false when the Prime Arweave seed exists but no #0 key has been generated for it yet", async () => {
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      foreignKeys: [],
      primeOuronetAccountId: "ouro-prime",
      primeOuronetAccount: FAKE_PRIME_ACCOUNT,
      revealAccountSecret: async () => OURONET_BITSTRING,
      primeArweaveSeedId: "seed-prime",
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(deps.checkArweaveRestoreEligibility?.()).resolves.toBe(false);
  });
});

describe("buildRealPanelDeps().backupCodex — eligibility-gated envelope inputs", () => {
  it("ELIGIBLE: calls backupCodexToLibrary with codexPassword/primeArweaveSeedBitstring/standardApolloBitstring/cryptoSeam, and the posted recovery tag decrypts back to the exact codex password", async () => {
    const entry = await makeEntry();
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      address: OWNER_ADDRESS,
      foreignKeys: [entry, await primeSeedIndexZeroEntry(STORED_PRIME_ARWEAVE_ADDRESS)],
      getPassword: () => TEST_PASSWORD,
      getExportJson: async () => '{"codex":"export"}',
      primeOuronetAccountId: "ouro-prime",
      primeOuronetAccount: FAKE_PRIME_ACCOUNT,
      revealAccountSecret: async (id) => (id === "ouro-prime" ? OURONET_BITSTRING : null),
      primeArweaveSeedId: "seed-prime",
      revealArweaveSeedSecret: async (id) =>
        id === "seed-prime" ? PRIME_ARWEAVE_SEED_BITSTRING : null,
      revealStandardApolloBitstring: async () => STANDARD_APOLLO_BITSTRING,
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await deps.backupCodex('{"codex":"export"}');

    expect(backupCodexToLibraryMock).toHaveBeenCalledTimes(1);
    const [, opts] = backupCodexToLibraryMock.mock.calls[0] as [
      string,
      {
        codexPassword?: string;
        primeArweaveSeedBitstring?: string;
        standardApolloBitstring?: string;
        cryptoSeam?: { encrypt: typeof encryptStringV2; decrypt: typeof smartDecrypt };
      },
    ];
    expect(opts.codexPassword).toBe(TEST_PASSWORD);
    expect(opts.primeArweaveSeedBitstring).toBe(PRIME_ARWEAVE_SEED_BITSTRING);
    expect(opts.standardApolloBitstring).toBe(STANDARD_APOLLO_BITSTRING);
    expect(opts.cryptoSeam).toBeDefined();

    const result = backupCodexToLibraryMock.mock.results[0]!.value as Promise<{
      tags: { name: string; value: string }[];
    }>;
    const { tags } = await result;
    const recoveryTag = tags.find((t) => t.name === "Codex-Backup-Recovery-Key");
    expect(recoveryTag).toBeDefined();
    const decrypted = await smartDecrypt(recoveryTag!.value, PRIME_ARWEAVE_SEED_BITSTRING);
    expect(decrypted).toBe(TEST_PASSWORD);
  });

  // FLAGGED BEHAVIOR CHANGE (`codex-backup-envelope-encryption` T3's own
  // real `BackupCodexToLibraryOptions` now REQUIRES codexPassword/
  // primeArweaveSeedBitstring/standardApolloBitstring/cryptoSeam
  // unconditionally — the old "ineligible codex still calls
  // backupCodexToLibrary, just with none of the new params" fallback is no
  // longer a valid shape (it would be a straight runtime throw inside
  // backupCodexToLibrary itself). Per the parent design doc's own
  // acceptance criterion ("must not silently produce a broken/unencrypted-
  // wrong upload") and that topic's T3 task text (the backup action is
  // simply unavailable/blocked upstream for an ineligible codex), the
  // correct replacement behavior is: `backupCodex` REFUSES with a clear,
  // named error and `backupCodexToLibrary` is NEVER called at all — this
  // test is updated to assert exactly that, rather than a successful call
  // with a reduced options shape.
  it("INELIGIBLE: backupCodex refuses with a clear error and backupCodexToLibrary is never called", async () => {
    const entry = await makeEntry();
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      address: OWNER_ADDRESS,
      foreignKeys: [entry],
      getPassword: () => TEST_PASSWORD,
      getExportJson: async () => '{"codex":"export"}',
      // No primeOuronetAccountId / primeArweaveSeedId / reveal seams wired —
      // this codex has neither configured, so eligibility must resolve
      // false, not throw.
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(deps.backupCodex('{"codex":"export"}')).rejects.toThrow(/eligible/i);

    expect(backupCodexToLibraryMock).not.toHaveBeenCalled();
  });

  // FLAGGED BEHAVIOR CHANGE — see the INELIGIBLE test's own comment just
  // above for the full reasoning: a reveal that resolves `null` now blocks
  // the backup action entirely (there is no reduced-shape call left to fall
  // back to), rather than silently posting the no-envelope base shape.
  it("ELIGIBLE but the seed's own plaintext bits cannot be read: refuses rather than posting a broken/degraded envelope", async () => {
    const entry = await makeEntry();
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      address: OWNER_ADDRESS,
      foreignKeys: [entry, await primeSeedIndexZeroEntry(STORED_PRIME_ARWEAVE_ADDRESS)],
      getPassword: () => TEST_PASSWORD,
      getExportJson: async () => '{"codex":"export"}',
      primeOuronetAccountId: "ouro-prime",
      primeOuronetAccount: FAKE_PRIME_ACCOUNT,
      revealAccountSecret: async (id) => (id === "ouro-prime" ? OURONET_BITSTRING : null),
      primeArweaveSeedId: "seed-prime",
      // Reveal refuses (e.g. a race against a re-lock) — must not crash the
      // process, but must also not post a degraded upload.
      revealArweaveSeedSecret: async () => null,
      revealStandardApolloBitstring: async () => STANDARD_APOLLO_BITSTRING,
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(deps.backupCodex('{"codex":"export"}')).rejects.toThrow();
    expect(backupCodexToLibraryMock).not.toHaveBeenCalled();
  });

  it("checks eligibility exactly ONCE per backupCodex call (never two RSA re-derivations for one logical action)", async () => {
    const entry = await makeEntry();
    const workerFactory = vi.fn(() => makeFakeWorker(DERIVED_ADDRESS));
    const deps = buildRealPanelDeps({
      gatewayUrl: "https://arweave.example.invalid",
      address: OWNER_ADDRESS,
      foreignKeys: [entry, await primeSeedIndexZeroEntry(STORED_PRIME_ARWEAVE_ADDRESS)],
      getPassword: () => TEST_PASSWORD,
      getExportJson: async () => '{"codex":"export"}',
      primeOuronetAccountId: "ouro-prime",
      primeOuronetAccount: FAKE_PRIME_ACCOUNT,
      revealAccountSecret: async () => OURONET_BITSTRING,
      primeArweaveSeedId: "seed-prime",
      revealArweaveSeedSecret: async () => PRIME_ARWEAVE_SEED_BITSTRING,
      revealStandardApolloBitstring: async () => STANDARD_APOLLO_BITSTRING,
      workerFactory,
    });

    await deps.backupCodex('{"codex":"export"}');

    expect(workerFactory).toHaveBeenCalledTimes(1);
  });
});

describe("buildArweaveWiring (real mode) — threads the Prime identity + reveal seams into buildRealPanelDeps", () => {
  it("derives primeOuronetAccountId from ouronetAccounts' isDefault entry and primeArweaveSeedId from arweaveSeeds' isPrime entry, reaching a real eligible result end to end", async () => {
    const { panelDeps } = buildArweaveWiring({
      mode: ARWEAVE_WIRING_MODE_REAL,
      gatewayUrl: "https://arweave.example.invalid",
      foreignKeys: [await primeSeedIndexZeroEntry(STORED_PRIME_ARWEAVE_ADDRESS)],
      ouronetAccounts: [{ id: "ouro-prime", label: "CodexPrime", account: FAKE_PRIME_ACCOUNT, isDefault: true }],
      arweaveSeeds: [{ id: "seed-prime", label: "Prime Arweave Seed", bits: "", isPrime: true }],
      revealAccountSecret: async (id) => (id === "ouro-prime" ? OURONET_BITSTRING : null),
      revealArweaveSeedSecret: async (id) =>
        id === "seed-prime" ? PRIME_ARWEAVE_SEED_BITSTRING : null,
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(panelDeps.checkArweaveRestoreEligibility?.()).resolves.toBe(true);
  });

  it("no isDefault Ouronet account and no isPrime Arweave seed at all: resolves false, not a throw", async () => {
    const { panelDeps } = buildArweaveWiring({
      mode: ARWEAVE_WIRING_MODE_REAL,
      gatewayUrl: "https://arweave.example.invalid",
      ouronetAccounts: [],
      arweaveSeeds: [],
      workerFactory: () => makeFakeWorker(DERIVED_ADDRESS),
    });

    await expect(panelDeps.checkArweaveRestoreEligibility?.()).resolves.toBe(false);
  });
});

describe("createRevealArweaveSeedSecret — the Prime Arweave seed's on-demand plaintext-bits reveal seam", () => {
  it("decrypts the named seed's secret under the current codex password", async () => {
    const secret = await encryptStringV2(PRIME_ARWEAVE_SEED_BITSTRING, TEST_PASSWORD);
    const reveal = createRevealArweaveSeedSecret({
      seeds: [{ id: "seed-prime", secret, createdAt: new Date().toISOString(), isPrime: true }],
      getPassword: () => TEST_PASSWORD,
    });

    await expect(reveal("seed-prime")).resolves.toBe(PRIME_ARWEAVE_SEED_BITSTRING);
  });

  it("resolves null (never throws) for an unknown seed id", async () => {
    const reveal = createRevealArweaveSeedSecret({ seeds: [], getPassword: () => TEST_PASSWORD });

    await expect(reveal("no-such-seed")).resolves.toBeNull();
  });

  it("resolves null (never throws) when the decrypt fails (locked codex / wrong password)", async () => {
    const secret = await encryptStringV2(PRIME_ARWEAVE_SEED_BITSTRING, TEST_PASSWORD);
    const reveal = createRevealArweaveSeedSecret({
      seeds: [{ id: "seed-prime", secret, createdAt: new Date().toISOString(), isPrime: true }],
      getPassword: () => {
        throw new Error("locked");
      },
    });

    await expect(reveal("seed-prime")).resolves.toBeNull();
  });
});

describe("createRevealStandardApolloBitstring — the Codex Identity's Standard half on-demand plaintext-bits reveal seam", () => {
  function fullIdentity(encryptedStandardBitstring: string): ICodexIdentity {
    return {
      formatted: "₱.fake-standard:Π.fake-smart",
      standardPublicKey: "fake-standard-pub",
      smartPublicKey: "fake-smart-pub",
      encryptedSeedWords: "enc-seed-words",
      encryptedStandardBitstring,
      encryptedSmartBitstring: "enc-smart-bits",
      encryptedStandardBase10: "enc-std-b10",
      encryptedSmartBase10: "enc-smart-b10",
      encryptedStandardBase49: "enc-std-b49",
      encryptedSmartBase49: "enc-smart-b49",
      totalWordCount: 6,
      splitIndex: 3,
      createdAt: "2026-05-29T00:00:00.000Z",
    };
  }

  it("decrypts the Codex Identity's Standard-half bitstring under the current codex password", async () => {
    const encryptedStandardBitstring = await encryptStringV2(STANDARD_APOLLO_BITSTRING, TEST_PASSWORD);
    const reveal = createRevealStandardApolloBitstring({
      identity: fullIdentity(encryptedStandardBitstring),
      getPassword: () => TEST_PASSWORD,
    });

    await expect(reveal()).resolves.toBe(STANDARD_APOLLO_BITSTRING);
  });

  it("resolves null (never throws) when the codex has no Codex Identity yet", async () => {
    const reveal = createRevealStandardApolloBitstring({
      identity: null,
      getPassword: () => TEST_PASSWORD,
    });

    await expect(reveal()).resolves.toBeNull();
  });

  it("resolves null (never throws) when the decrypt fails (locked codex / wrong password)", async () => {
    const encryptedStandardBitstring = await encryptStringV2(STANDARD_APOLLO_BITSTRING, TEST_PASSWORD);
    const reveal = createRevealStandardApolloBitstring({
      identity: fullIdentity(encryptedStandardBitstring),
      getPassword: () => {
        throw new Error("locked");
      },
    });

    await expect(reveal()).resolves.toBeNull();
  });
});

describe("createRecordArweaveUpload — the self-service C_RecordArweaveUpload seam", () => {
  const CODEX_ID = "₱.fake-standard:Π.fake-smart";
  const GUARD_PUB = "fake-codex-guard-pub";
  const PRIME_ACCOUNT_ENTRY = {
    id: "ouro-prime",
    label: "CodexPrime",
    account: FAKE_PRIME_ACCOUNT,
    isDefault: true,
  };

  const FULL_IDENTITY: ICodexIdentity = {
    formatted: CODEX_ID,
    standardPublicKey: "fake-standard-pub",
    smartPublicKey: "fake-smart-pub",
    encryptedSeedWords: "enc-seed-words",
    encryptedStandardBitstring: "enc-std-bits",
    encryptedSmartBitstring: "enc-smart-bits",
    encryptedStandardBase10: "enc-std-b10",
    encryptedSmartBase10: "enc-smart-b10",
    encryptedStandardBase49: "enc-std-b49",
    encryptedSmartBase49: "enc-smart-b49",
    totalWordCount: 6,
    splitIndex: 3,
    createdAt: "2026-05-29T00:00:00.000Z",
  };

  beforeEach(() => {
    isCodexIdentityRegisteredOnChainMock.mockReset();
    isCodexIdentityRegisteredOnChainMock.mockResolvedValue(true);
    preflightSignedMock.mockClear();
    // A verify that threw in an earlier test (or a leftover open batch from
    // a prior file) must never bleed into this describe block's own tests.
    abandonBatch();
  });

  it("no-ops (never calls execute, never even checks on-chain registration) when the codex has no identity at all", async () => {
    const execute = vi.fn();
    const recordArweaveUpload = createRecordArweaveUpload({
      getCodexIdentity: () => null,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute,
    });

    await recordArweaveUpload({ arweaveTxId: "tx-1", uploadedBytes: 123 });

    expect(isCodexIdentityRegisteredOnChainMock).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("no-ops (never calls execute) when isCodexIdentityRegisteredOnChain resolves false — the honest 'not registered yet' state, never a submission attempt", async () => {
    isCodexIdentityRegisteredOnChainMock.mockResolvedValue(false);
    const execute = vi.fn();
    const recordArweaveUpload = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute,
    });

    await recordArweaveUpload({ arweaveTxId: "tx-1", uploadedBytes: 123 });

    expect(isCodexIdentityRegisteredOnChainMock).toHaveBeenCalledWith(CODEX_ID);
    expect(execute).not.toHaveBeenCalled();
  });

  it("no-ops (never calls execute) when there is no prime Ouronet account to self-serve as", async () => {
    const execute = vi.fn();
    const recordArweaveUpload = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [],
      execute,
    });

    await recordArweaveUpload({ arweaveTxId: "tx-1", uploadedBytes: 123 });

    expect(execute).not.toHaveBeenCalled();
  });

  it("no-ops (never calls execute) when the codex has no guard", async () => {
    const execute = vi.fn();
    const recordArweaveUpload = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => null,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute,
    });

    await recordArweaveUpload({ arweaveTxId: "tx-1", uploadedBytes: 123 });

    expect(execute).not.toHaveBeenCalled();
  });

  it("calls execute exactly once, with the codex's own guard as the only signer and a build closure that produces a real transaction, when every precondition is satisfied", async () => {
    const execute = vi.fn(async (_args: unknown) => ({ requestKey: "fake-request-key", raw: {} }));
    const recordArweaveUpload = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute,
    });

    await recordArweaveUpload({ arweaveTxId: "real-tx-id", uploadedBytes: 4096 });

    expect(isCodexIdentityRegisteredOnChainMock).toHaveBeenCalledWith(CODEX_ID);
    expect(execute).toHaveBeenCalledTimes(1);

    const [callArgs] = execute.mock.calls[0] as [
      {
        build: (ctx: {
          gasLimit: number;
          capsKeyPub: string;
          guardPubs: string[];
          gasPrice: number;
          creationTime: number;
        }) => unknown;
        guards: Array<{ keys: string[]; pred: string }>;
      },
    ];
    // Only the codex's own guard signs — no patron payment-key guard, since
    // `C_RecordArweaveUpload` carries no coin transfer.
    expect(callArgs.guards).toEqual([{ keys: [GUARD_PUB], pred: "keys-all" }]);
    // The build closure actually produces a transaction, not a throw, when
    // invoked with representative ctx values (mirrors what the real
    // `CodexSigningStrategy.execute` pipeline would pass in).
    expect(() =>
      callArgs.build({
        gasLimit: 1000,
        capsKeyPub: "fake-caps-pub",
        guardPubs: [GUARD_PUB],
        gasPrice: 0.0000001,
        creationTime: Math.floor(Date.now() / 1000),
      }),
    ).not.toThrow();
  });

  // `docs/work/zbom-verify-without-sending/` T4: the headless `verifyOnly`
  // path. `execute` here plays the same role resolverProvider.ts's real
  // batch-aware `pactClient.submit` wrap does for a real strategy — this is
  // the "minimal fake this call path needs" (no `CodexSigningStrategy`/real
  // Pact client is constructed in this file's own tests at all), mirroring
  // `resolver-provider-verify-batch.test.ts`'s own convention one layer up.
  it("resolves a PreflightOutcome (not void) when called with verifyOnly: true, and never reaches a real broadcast", async () => {
    const submitMock = vi.fn(async () => ({ requestKey: "real-broadcast-key" }));
    const execute = vi.fn(async (_args: unknown) => {
      const fakeSigned = { hash: "fake-verify-hash", cmd: "(+ 1 1)", sigs: [{ sig: "deadbeef" }] };
      if (isCollecting()) {
        // Mirrors resolverProvider.ts's own batch-aware `submit`: capture
        // instead of broadcasting while a verify's batch is open.
        return { requestKey: captureSigned(fakeSigned as never), raw: {} };
      }
      return { requestKey: (await submitMock()).requestKey, raw: {} };
    });
    const recordArweaveUpload = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute,
    });

    const outcome = await recordArweaveUpload({
      arweaveTxId: "verify-tx-id",
      uploadedBytes: 2048,
      verifyOnly: true,
    });

    // The real broadcast path was never reached — only the capture path ran.
    expect(submitMock).not.toHaveBeenCalled();
    expect(preflightSignedMock).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      ok: true,
      gas: 777,
      data: null,
      error: null,
      warnings: [],
      requestKey: "preflight-req-key",
      realPreflight: true,
    });
    // The batch is closed, not left open, once the verify resolves.
    expect(isCollecting()).toBe(false);
  });

  it("leaves no open batch after a verify that throws mid-execute (isCollecting() is false afterward) — a later real call is never silently captured instead of sent", async () => {
    const execute = vi.fn(async () => {
      throw new Error("simulated mid-build failure");
    });
    const recordArweaveUpload = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute,
    });

    await expect(
      recordArweaveUpload({ arweaveTxId: "verify-tx-id-2", uploadedBytes: 1, verifyOnly: true }),
    ).rejects.toThrow("simulated mid-build failure");

    expect(isCollecting()).toBe(false);
  });

  // Review finding (zbom-verify-without-sending, security+correctness+
  // conventions lenses, merged): `signedBatch.ts`'s module-singleton batch
  // has no owner, so a SECOND, concurrent `verifyOnly` call whose own
  // `openBatch()` throws (because a first call's batch is still open) must
  // never abandon the first call's legitimately open batch.
  //
  // HONEST SCOPE NOTE (round 2 review — tests lens): in THIS file,
  // `createRecordArweaveUpload` calls `openBatch()` BEFORE its own `try`
  // block, so when `openBatch()` throws (caller B's exact scenario below),
  // the function throws immediately and `finally`/`abandonBatch()` is never
  // reached at all — this test proves two concurrent `createRecordArweaveUpload`
  // calls behave correctly today, but it does NOT regression-guard the
  // `openedBatch` flag itself (it would pass even without that flag, as
  // long as `openBatch()` stays outside `try`). The flag's real regression
  // coverage — for the actual historical bug, where `openBatch()` sits
  // INSIDE the `try` — lives in
  // `packages/codex-ouronet/tests/zbom-register-stoic-tag-verify.test.tsx`'s
  // "a failed openBatch()..." test, against `RegisterStoicTagModal.tsx`.
  it("a losing concurrent verify-only call's failed openBatch() must not abandon a different, still-open batch (two uploads' own non-blocking verify-only calls racing)", async () => {
    let releaseA: () => void;
    const aGate = new Promise<void>((resolve) => {
      releaseA = resolve;
    });

    // Caller A: opens its batch, then stalls inside execute() — mirrors a
    // real signing path that is mid-flight (network/gas calibration) when
    // another caller's own verify-only attempt races in.
    const executeA = vi.fn(async () => {
      await aGate;
      const fakeSigned = { hash: "race-a-hash", cmd: "(+ 1 1)", sigs: [{ sig: "deadbeef" }] };
      if (isCollecting()) return { requestKey: captureSigned(fakeSigned as never), raw: {} };
      throw new Error("A's batch was not open when A's own submit ran — real submit would have fired");
    });
    const recordArweaveUploadA = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute: executeA,
    });

    // Caller B: an entirely separate verify-only call (e.g. a second
    // upload's own non-blocking backupCodex→recordArweaveUpload) that never
    // gets to open its own batch, because A's is still open.
    const executeB = vi.fn();
    const recordArweaveUploadB = createRecordArweaveUpload({
      getCodexIdentity: () => FULL_IDENTITY,
      getCodexGuardPublic: () => GUARD_PUB,
      ouronetAccounts: [PRIME_ACCOUNT_ENTRY],
      execute: executeB,
    });

    preflightSignedMock.mockResolvedValueOnce({
      ok: true,
      gas: 1,
      data: null,
      error: null,
      warnings: [],
      requestKey: "race-a-hash",
      realPreflight: true,
    });

    // A starts and runs up to its own openBatch() + the stalled execute().
    const aPromise = recordArweaveUploadA({ arweaveTxId: "tx-a", uploadedBytes: 1, verifyOnly: true });

    // B races in while A's batch is still open — B's own openBatch() must
    // throw, and B must give up WITHOUT touching A's batch.
    await expect(
      recordArweaveUploadB({ arweaveTxId: "tx-b", uploadedBytes: 1, verifyOnly: true }),
    ).rejects.toThrow("A transaction batch is already being constructed");
    expect(executeB).not.toHaveBeenCalled();

    // A's batch must have survived B's failed, concurrent attempt.
    expect(isCollecting()).toBe(true);
    releaseA!();
    const outcomeA = await aPromise;
    expect(outcomeA).toEqual({
      ok: true,
      gas: 1,
      data: null,
      error: null,
      warnings: [],
      requestKey: "race-a-hash",
      realPreflight: true,
    });
    expect(isCollecting()).toBe(false);
  });
});

/**
 * Review finding (codex-identity-onchain-tracking, T5): this closure had
 * ZERO test coverage — every sibling closure `buildRealPanelDeps` grew in
 * this same changeset (`checkArweaveRestoreEligibility`/`recordArweaveUpload`
 * above, PIN wiring, split-upload wiring in `codex-backup-wiring.test.ts`)
 * has its own describe block; this one did not. Mirrors the
 * `isCodexIdentityRegisteredOnChainMock` module-mock pattern already used
 * above, adding the sibling `listArweaveUploadsOnChainMock`.
 */
describe("buildRealPanelDeps().getArweaveUploadHistory", () => {
  beforeEach(() => {
    isCodexIdentityRegisteredOnChainMock.mockReset();
    listArweaveUploadsOnChainMock.mockReset();
  });

  it("short-circuits to { registered: false, uploads: [] } WITHOUT ever calling listArweaveUploadsOnChain, when the identity isn't registered on-chain", async () => {
    isCodexIdentityRegisteredOnChainMock.mockResolvedValue(false);
    const deps = buildRealPanelDeps({ gatewayUrl: "https://arweave.example.invalid" });

    const result = await deps.getArweaveUploadHistory?.("some-codex-id");

    expect(result).toEqual({ registered: false, uploads: [] });
    expect(listArweaveUploadsOnChainMock).not.toHaveBeenCalled();
  });

  it("maps a registered codex's on-chain rows field-for-field into the camelCase shape the UI expects", async () => {
    isCodexIdentityRegisteredOnChainMock.mockResolvedValue(true);
    listArweaveUploadsOnChainMock.mockResolvedValue([
      { codexId: "some-codex-id", arweaveTxId: "tx-1", uploadTime: "2026-11-01T00:00:00Z", uploadedBytes: 100 },
      { codexId: "some-codex-id", arweaveTxId: "tx-2", uploadTime: "2026-11-02T00:00:00Z", uploadedBytes: 200 },
    ]);
    const deps = buildRealPanelDeps({ gatewayUrl: "https://arweave.example.invalid" });

    const result = await deps.getArweaveUploadHistory?.("some-codex-id");

    expect(listArweaveUploadsOnChainMock).toHaveBeenCalledWith("some-codex-id");
    expect(result).toEqual({
      registered: true,
      uploads: [
        { arweaveTxId: "tx-1", uploadTime: "2026-11-01T00:00:00Z", uploadedBytes: 100 },
        { arweaveTxId: "tx-2", uploadTime: "2026-11-02T00:00:00Z", uploadedBytes: 200 },
      ],
    });
  });

  it("resolves { registered: true, uploads: [] } (distinct from the not-registered state) when a registered codex simply has zero tracked uploads yet", async () => {
    isCodexIdentityRegisteredOnChainMock.mockResolvedValue(true);
    listArweaveUploadsOnChainMock.mockResolvedValue([]);
    const deps = buildRealPanelDeps({ gatewayUrl: "https://arweave.example.invalid" });

    const result = await deps.getArweaveUploadHistory?.("some-codex-id");

    expect(result).toEqual({ registered: true, uploads: [] });
  });
});
