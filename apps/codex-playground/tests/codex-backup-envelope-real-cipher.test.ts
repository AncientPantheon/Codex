// @vitest-environment node
/**
 * The codex-backup dual-key envelope, driven end-to-end through the REAL V2
 * cipher (`@stoachain/stoa-core/crypto`'s `encryptStringV2`/`smartDecrypt` —
 * PBKDF2-SHA512 at 600,000 iterations, AES-256-GCM), against a realistic
 * export.
 *
 * WHY HERE. `codex-arweave` deliberately does not (and must not) depend on
 * `@stoachain/stoa-core`, so every spec in that package injects a
 * deterministic `${key}::${plaintext}` fake seam. Useful, but it means no
 * test anywhere drove the REAL `encryptStringV2` → `wrapDekWithScalar` →
 * `smartDecrypt` chain that production actually runs — and the wrap keys are
 * not ordinary passwords, they are a 1600-bit scalar's ~1000-digit base-10
 * and ~280-character base-49 spellings. This app DOES depend on stoa-core
 * (it is where the real seam is constructed, in `realArweaveAdapter.ts`), so
 * it is the right place to close that gap.
 *
 * `// @vitest-environment node`, mirroring `codex-arweave`'s own
 * `e3-library-flow.test.ts`: under the default jsdom/"client" environment
 * Vite resolves `arweave` through its `browser` field, whose
 * `createTransaction` cannot accept a plain-string payload (an artifact of
 * the harness, not of the code).
 *
 * NOTHING here can reach the network: the gateway pool is arweave-core's real
 * `createGatewayPool` over a fake endpoint with a no-op sleep, every request
 * goes through an INJECTED `apiFactory`, and the fee cap is an INJECTED
 * callback. No `vi.mock` of any transport, price, or fetch — a mock that
 * silently stopped applying would fail OPEN onto mainnet with the owner's
 * wallet, so there are none to forget.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import type Transaction from "arweave/node/lib/transaction";
import { encryptStringV2, smartDecrypt } from "@stoachain/stoa-core/crypto";
import type { CryptoSeam } from "@ancientpantheon/codex-core";
import {
  createGatewayPool,
  type ArweaveJwk,
  type ChunkedUploader,
  type Tag,
  type UploadGatewayApi,
  type UploadGatewayApiFactory,
} from "@ancientpantheon/arweave-core";
import {
  MemoryLibraryStore,
  backupCodexToLibrary,
  restoreCodexFromBackupEnvelope,
} from "@ancientpantheon/codex-arweave";

const testDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(testDir, "..");

const throwawayJwk = JSON.parse(
  readFileSync(join(appRoot, "fixtures", "throwaway-arweave-keyfile.json"), "utf8"),
) as ArweaveJwk;

/** The REAL seam `realArweaveAdapter.ts` builds for `backupCodexToLibrary`. */
const realV2Seam: CryptoSeam = { encrypt: encryptStringV2, decrypt: smartDecrypt };

const CODEX_PASSWORD = "a-real-codex-unlock-password-9281";
/** Real widths: DALOS Genesis 1600, APOLLO Standard half 1024. */
const MASTER_SEED_BITSTRING = "1011".repeat(400);
const STANDARD_APOLLO_BITSTRING = "1101".repeat(256);

const CAP = 1_000_000_000_000n;
const HONEST_PRICE = "1000000000";

class FakeChunkedUploader implements ChunkedUploader {
  private done = false;
  get isComplete(): boolean {
    return this.done;
  }
  async uploadChunk(): Promise<void> {
    this.done = true;
  }
}

function decodeTags(tx: Transaction): Tag[] {
  return tx.tags.map((t) => ({
    name: t.get("name", { decode: true, string: true }),
    value: t.get("value", { decode: true, string: true }),
  }));
}

function makeRecordingApi(): {
  apiFactory: UploadGatewayApiFactory;
  calls: Array<{ data: Uint8Array; tags: Tag[] }>;
} {
  const calls: Array<{ data: Uint8Array; tags: Tag[] }> = [];
  const apiFactory: UploadGatewayApiFactory = (): UploadGatewayApi => ({
    async getAnchor() {
      return "abcdEFGHijkLMNopQRSTuvWXyz0123456789_-ABCDEF".slice(0, 43);
    },
    async getPrice() {
      return HONEST_PRICE;
    },
    async getUploader(tx: Transaction) {
      calls.push({ data: tx.data, tags: decodeTags(tx) });
      return new FakeChunkedUploader();
    },
  });
  return { apiFactory, calls };
}

/**
 * Two REALISTIC "1.3" exports, both PRETTY-PRINTED exactly as the app's own
 * `useCodexBackup.exportForCloud` emits them (`JSON.stringify(payload, null,
 * 2)` — so re-serialization is NOT itself a source of size change), with
 * every one of the three documented secret-ciphertext fields carrying REAL
 * `encryptStringV2` ciphertext under the codex password:
 *
 *  - `"secret-heavy"`: two Arweave seeds (each secret a real 1600-bit
 *    bitstring) plus two foreign keys (each `encryptedKeyfile` a real ~3.1KB
 *    RSA-4096 JWK) and one pure keypair. The export's bulk is V2 ciphertext,
 *    which the envelope's IDEK pass makes SMALLER (a V2 envelope costs
 *    ~1.78x+140 bytes over its plaintext; base64(IV‖ct‖tag) costs ~1.33x),
 *    so the whole-blob EDEK's own ~1.33x is largely cancelled out.
 *  - `"secret-light"`: one Arweave seed and no keys yet, with an ordinary
 *    plaintext body (wallets, address book). Nothing shrinks, so the
 *    whole-blob 1.33x dominates.
 *
 * Both profiles are real states a real codex passes through, and the pair is
 * the point: the envelope's size ratio is CONTENT-DEPENDENT, which is exactly
 * why a fee cap can never be derived from the plaintext export's length.
 */
type ExportProfile = "secret-heavy" | "secret-light";

async function buildRealisticExportJson(profile: ExportProfile): Promise<{
  exportJson: string;
  seedPlaintexts: string[];
  keyfilePlaintext: string;
  purePlaintext: string;
}> {
  const keyfilePlaintext = JSON.stringify(throwawayJwk);
  const purePlaintext = "a1b2c3d4".repeat(8);
  const seedPlaintexts =
    profile === "secret-heavy" ? [MASTER_SEED_BITSTRING, "0110".repeat(400)] : [MASTER_SEED_BITSTRING];

  const arweaveSeeds = await Promise.all(
    seedPlaintexts.map(async (plain, i) => ({
      id: i === 0 ? "seed-prime" : `seed-${i}`,
      name: i === 0 ? "Prime Arweave Seed" : `Seed ${i}`,
      ...(i === 0 ? { isPrime: true } : {}),
      secret: await encryptStringV2(plain, CODEX_PASSWORD),
      createdAt: "2026-11-01T00:00:00.000Z",
    })),
  );

  const keyCount = profile === "secret-heavy" ? 2 : 0;
  const keys = await Promise.all(
    Array.from({ length: keyCount }, async (_unused, i) => ({
      id: `addr-${i}`,
      chainId: "arweave",
      encryptedKeyfile: await encryptStringV2(keyfilePlaintext, CODEX_PASSWORD),
      seedId: "seed-prime",
      index: i,
    })),
  );

  const pureKeypairs =
    profile === "secret-heavy"
      ? [
          {
            id: "pk-1",
            publicKey: "deadbeefdeadbeef",
            encryptedPrivateKey: await encryptStringV2(purePlaintext, CODEX_PASSWORD),
            createdAt: "2026-11-03T00:00:00.000Z",
          },
        ]
      : [];

  // An ordinary plaintext body — the part of a codex that is not ciphertext.
  const walletCount = profile === "secret-heavy" ? 1 : 5;
  const contactCount = profile === "secret-heavy" ? 1 : 30;

  const payload = {
    version: "1.3",
    exportedAt: "2026-11-29T00:00:00.000Z",
    // REAL V2 ciphertext, not an `ENCRYPTED::…` placeholder. As of the
    // 2026-12-06 full-coverage fix the envelope re-encrypts
    // `kadenaWallets[].secret` too, so a placeholder here would send
    // `smartDecrypt` down its V1 fallback and fail for a reason that has
    // nothing to do with what these cases measure. Sealing it properly also
    // means the size profile below reflects a real codex.
    kadenaWallets: await Promise.all(
      Array.from({ length: walletCount }, async (_unused, i) => ({
        id: `kw-${i}`,
        name: `Kadena Wallet ${i}`,
        seedType: "koala",
        isPrime: i === 0,
        secret: await encryptStringV2(`kadena-seed-plaintext-${i}`, CODEX_PASSWORD),
      })),
    ),
    ouronetWallets: [],
    addressBook: Array.from({ length: contactCount }, (_unused, i) => ({
      id: `ab-${i}`,
      label: `Contact ${i}`,
      address: `k:${"ab12cd34".repeat(8)}`,
      chain: "kadena",
    })),
    uiSettings: { dockPosition: "left" },
    arweaveSeeds,
    ...(keys.length > 0 ? { foreignKeys: { schemaVersion: 1, keys } } : {}),
    ...(pureKeypairs.length > 0 ? { pureKeypairs } : {}),
  };

  // PRETTY-PRINTED, exactly like the real `exportForCloud`.
  return {
    exportJson: JSON.stringify(payload, null, 2),
    seedPlaintexts,
    keyfilePlaintext,
    purePlaintext,
  };
}

describe("codex-backup envelope — REAL V2 cipher, realistic export", () => {
  it(
    "posts (so the pre-post self-check PASSED through the real PBKDF2/AES-GCM seam), and the posted artifact independently restores to the true plaintext via EITHER wrap source",
    async () => {
      const store = new MemoryLibraryStore();
      const { apiFactory, calls } = makeRecordingApi();
      const { exportJson, seedPlaintexts, keyfilePlaintext, purePlaintext } =
        await buildRealisticExportJson("secret-heavy");

      const quotedByteSizes: number[] = [];
      const startedAt = Date.now();
      await backupCodexToLibrary(exportJson, {
        store,
        pool: createGatewayPool({ endpoints: ["https://a.example"], sleep: async () => {} }),
        jwk: throwawayJwk,
        apiFactory,
        maxRewardWinston: async (byteSize: number) => {
          quotedByteSizes.push(byteSize);
          return CAP;
        },
        codexPassword: CODEX_PASSWORD,
        primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
        standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
        cryptoSeam: realV2Seam,
      });
      const backupMs = Date.now() - startedAt;

      expect(calls).toHaveLength(1);
      const posted = calls[0];
      const opaqueBlob = Buffer.from(posted.data).toString("utf8");

      // The fee cap was quoted against exactly the posted bytes.
      expect(quotedByteSizes).toEqual([new TextEncoder().encode(opaqueBlob).byteLength]);

      // MEASURED envelope size change over the plaintext export, with the
      // REAL cipher and a realistic secret-heavy codex. It is NOT a fixed
      // multiplier: here the IDEK pass shrinks the V2-ciphertext bulk by
      // roughly as much as the whole-blob EDEK inflates it, so the ratio sits
      // near 1 — while the secret-LIGHT profile below sits materially higher
      // (~1.16 as measured, after the 2026-12-06 full-coverage fix; it was
      // above 1.2 before that fix replaced bulky V2 envelopes with compact
      // IDEK blobs). A fee cap sized off the plaintext length is therefore a
      // cap computed for a DIFFERENT transaction than the one that gets
      // signed, whichever way the content happens to push it.
      const plaintextBytes = new TextEncoder().encode(exportJson).byteLength;
      const postedBytes = posted.data.byteLength;
      // eslint-disable-next-line no-console
      console.log(
        `[measured secret-heavy] plaintext export = ${plaintextBytes} B; posted envelope = ` +
          `${postedBytes} B; ratio = ${(postedBytes / plaintextBytes).toFixed(4)}; whole backup ` +
          `(incl. the pre-post self-check, real V2 cipher) = ${backupMs} ms`,
      );
      // The comment above claims "the ratio sits near 1"; assert THAT, rather
      // than `not.toBe`, which passes for a one-byte difference and equally
      // for a 100x blowup — so a regression that dropped the IDEK pass and
      // doubled the posted bytes would have been invisible here (review
      // finding).
      const heavyRatio = postedBytes / plaintextBytes;
      expect(heavyRatio).toBeGreaterThan(0.8);
      expect(heavyRatio).toBeLessThan(1.1);

      // An INDEPENDENT restore of the real posted artifact, per source.
      const viaMasterSeed = await restoreCodexFromBackupEnvelope({
        tags: posted.tags,
        opaqueBlob,
        source: "masterSeed",
        bitstring: MASTER_SEED_BITSTRING,
        cryptoSeam: realV2Seam,
      });
      const viaStandardApollo = await restoreCodexFromBackupEnvelope({
        tags: posted.tags,
        opaqueBlob,
        source: "standardApollo",
        bitstring: STANDARD_APOLLO_BITSTRING,
        cryptoSeam: realV2Seam,
      });
      expect(viaStandardApollo).toBe(viaMasterSeed);

      const restored = JSON.parse(viaMasterSeed) as {
        arweaveSeeds: Array<{ secret: string }>;
        foreignKeys: { keys: Array<{ encryptedKeyfile: string }> };
        pureKeypairs: Array<{ encryptedPrivateKey: string }>;
      };
      expect(restored.arweaveSeeds.map((s) => s.secret)).toEqual(seedPlaintexts);
      expect(restored.foreignKeys.keys[0].encryptedKeyfile).toBe(keyfilePlaintext);
      expect(restored.foreignKeys.keys[1].encryptedKeyfile).toBe(keyfilePlaintext);
      expect(restored.pureKeypairs[0].encryptedPrivateKey).toBe(purePlaintext);

      // The posted bytes leak nothing about the codex's shape or contents.
      expect(() => JSON.parse(opaqueBlob)).toThrow();
      expect(opaqueBlob).not.toContain("arweaveSeeds");
      expect(opaqueBlob).not.toContain(CODEX_PASSWORD);
      expect(opaqueBlob).not.toContain(MASTER_SEED_BITSTRING.slice(0, 64));
    },
    180_000,
  );

  it(
    "refuses to post when the real seam cannot reproduce the envelope — a wrap whose key material does not round-trip is caught by the self-check, with the real cipher",
    async () => {
      const store = new MemoryLibraryStore();
      const { apiFactory, calls } = makeRecordingApi();
      const { exportJson } = await buildRealisticExportJson("secret-light");

      // A seam that is the REAL cipher in both directions, except it encrypts
      // the Standard Apollo IDEK wrap under a DIFFERENT key than the restore
      // side will derive — the shape of any wrap-side key-material bug, which
      // no amount of input validation can detect and only a real round-trip
      // can.
      const apolloScalar = BigInt(`0b${STANDARD_APOLLO_BITSTRING}`);
      const BASE49 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLM";
      let x = apolloScalar;
      const digits: string[] = [];
      while (x > 0n) {
        digits.push(BASE49[Number(x % 49n)]);
        x /= 49n;
      }
      const apolloBase49 = digits.reverse().join("");

      const driftingSeam: CryptoSeam = {
        encrypt: (plaintext, key) =>
          encryptStringV2(plaintext, key === apolloBase49 ? `${key}-drifted` : key),
        decrypt: smartDecrypt,
      };

      await expect(
        backupCodexToLibrary(exportJson, {
          store,
          pool: createGatewayPool({ endpoints: ["https://a.example"], sleep: async () => {} }),
          jwk: throwawayJwk,
          apiFactory,
          maxRewardWinston: CAP,
          codexPassword: CODEX_PASSWORD,
          primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
          standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
          cryptoSeam: driftingSeam,
        }),
      ).rejects.toThrow(/self-check FAILED/);

      expect(calls).toHaveLength(0);
      expect(await store.list("tzXauR_QBlPW3ZRey3xBzaiDqPqLfiqWk1SWmk2BjM4")).toHaveLength(0);
    },
    180_000,
  );
  it(
    "MEASURES the secret-light profile's inflation — the posted envelope is bigger than the plaintext export, by a margin no fixed plaintext-derived buffer can predict",
    async () => {
      const store = new MemoryLibraryStore();
      const { apiFactory, calls } = makeRecordingApi();
      const { exportJson } = await buildRealisticExportJson("secret-light");

      await backupCodexToLibrary(exportJson, {
        store,
        pool: createGatewayPool({ endpoints: ["https://a.example"], sleep: async () => {} }),
        jwk: throwawayJwk,
        apiFactory,
        maxRewardWinston: CAP,
        codexPassword: CODEX_PASSWORD,
        primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
        standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
        cryptoSeam: realV2Seam,
      });

      expect(calls).toHaveLength(1);
      const plaintextBytes = new TextEncoder().encode(exportJson).byteLength;
      const postedBytes = calls[0].data.byteLength;
      const ratio = postedBytes / plaintextBytes;
      // eslint-disable-next-line no-console
      console.log(
        `[measured secret-light] plaintext export = ${plaintextBytes} B; posted envelope = ` +
          `${postedBytes} B; ratio = ${ratio.toFixed(4)}`,
      );
      // 2026-12-06 — THIS MEASUREMENT CHANGED, and the change is the point.
      //
      // It used to assert `ratio > 1.2`, reading that as proof the old
      // `bufferedFeeCap(plaintextBytes) = quote * 12n / 10n` ceiling was
      // necessarily too small. After the full-coverage re-encryption fix the
      // measured ratio for this profile is ~1.16, i.e. BELOW that old buffer.
      // Nothing regressed: the fix replaces each wallet secret's V2 envelope
      // (base64 of a JSON object carrying salt + iv + ciphertext) with a
      // compact iv-prefixed AES-GCM blob under the IDEK, so the fields that
      // used to ride through verbatim now get SMALLER. The envelope grew in
      // coverage and shrank in bytes.
      //
      // So the honest claim is not "always above 1.2" — it is that the
      // inflation depends on the codex's own composition (how much of its
      // body is ciphertext vs plaintext) and cannot be known from the
      // plaintext size alone. That is exactly why `maxRewardWinston` is
      // DEFERRED and resolved against the bytes actually posted
      // (`bufferedFeeCap(resolvedPool, byteSize)` in `realArweaveAdapter`),
      // rather than any fixed multiple of the export.
      //
      // Bounds, not a magic number: strictly larger than the plaintext
      // export (an envelope that did not grow would mean the whole-blob
      // encryption or base64 step silently went missing), and below the
      // ~1.33x base64 ceiling plus envelope overhead that any correct
      // implementation must stay under.
      expect(ratio).toBeGreaterThan(1.0);
      expect(ratio).toBeLessThan(1.5);
    },
    180_000,
  );
});

/**
 * STATIC source guard (the `build-isolation.test.ts` idiom in this same
 * directory) on `realArweaveAdapter.ts`'s `backupCodex` closure.
 *
 * It is a source scan rather than an execution test for a deliberate reason:
 * reaching `backupCodex`'s fee-cap line through `buildRealPanelDeps` requires
 * passing the real RSA-4096 restore-eligibility derivation, and the only
 * un-mocked way to then observe the cap is a live `estimateFee` — i.e. a real
 * gateway read. The BEHAVIOUR (the callback receives the posted blob's own
 * byte length; a refused backup never quotes; a spike still trips the cap) is
 * covered against the real engine in
 * `packages/codex-arweave/tests/backup-fee-cap-from-blob.test.ts`. What is
 * left to pin is narrower and exactly what a scan can prove: this adapter
 * must never again size the cap from the PLAINTEXT export.
 */
describe("realArweaveAdapter.backupCodex — the fee cap is never sized from the plaintext export", () => {
  /** Comments stripped before scanning: this file's own doc comments NAME the
   *  removed plaintext-sizing expression (so a future reader understands what
   *  must never come back), and a guard that a comment can trip is a guard
   *  that teaches people not to document. Only executable source is scanned. */
  const adapterSource = readFileSync(join(appRoot, "src", "realArweaveAdapter.ts"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

  it("does not encode `payload` for a byte length anywhere — that was the plaintext-sized cap that made every real backup refuse", () => {
    expect(adapterSource).not.toMatch(/encode\(payload\)/);
  });

  it("hands `maxRewardWinston` to backupCodexToLibrary as a byteSize callback, resolved after the envelope exists", () => {
    expect(adapterSource).toMatch(
      /const maxRewardWinston\s*=\s*\(byteSize: number\)[^;]*bufferedFeeCap\(/,
    );
  });

  it("still derives that quote from a live estimateFee with the 1.2x spike buffer — the cap was not removed or widened", () => {
    expect(adapterSource).toMatch(/const quote = await estimateFee\(pool, byteSize\);/);
    expect(adapterSource).toMatch(/return \(quote \* 12n\) \/ 10n;/);
  });
});
