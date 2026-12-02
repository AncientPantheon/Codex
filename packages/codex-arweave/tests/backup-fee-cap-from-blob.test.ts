// @vitest-environment node
/**
 * `backupCodexToLibrary`'s FEE CAP, derived from the bytes ACTUALLY POSTED.
 *
 * `// @vitest-environment node` for the same reason `e3-library-flow.test.ts`
 * carries the pragma (the `arweave` browser build cannot take a plain-string
 * payload).
 *
 * WHY THIS FILE EXISTS. The real app derived the backup's `maxRewardWinston`
 * from `new TextEncoder().encode(payload).byteLength` — the PLAINTEXT export's
 * size — and buffered it by 1.2x, because the adapter computes the cap BEFORE
 * `backupCodexToLibrary` has built anything and so cannot know the real size.
 * But the envelope genuinely inflates the payload (each secret field becomes
 * base64(IV‖ciphertext), the whole resulting JSON becomes base64(IV‖
 * ciphertext) again, and `reencryptBackupSecretFields` re-serializes
 * pretty-printed). The posted blob therefore exceeds the plaintext by MORE
 * than the 1.2x buffer, the quote exceeds the cap, and `postArweaveData`
 * throws `RewardExceedsCapError` before building or signing — a clean
 * failure, but one that refuses every real backup.
 *
 * The fix is not a bigger multiplier (that is a guess that drifts with the
 * cipher): `maxRewardWinston` additionally accepts a QUOTE CALLBACK, resolved
 * against the finished blob's own byte length, after the envelope exists.
 * The cap stays a cap — it exists so a fee spike cannot drain the wallet —
 * which is why the spike spec below is as load-bearing as the sizing one.
 *
 * NO MOCKS of any price/upload transport anywhere in this file: the quote is
 * an injected callback and the gateway is an injected `apiFactory`, so a
 * forgotten mock cannot fall through onto mainnet.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import type Transaction from "arweave/node/lib/transaction";
import { RewardExceedsCapError } from "@ancientpantheon/arweave-core";
import type {
  ChunkedUploader,
  UploadGatewayApi,
  UploadGatewayApiFactory,
} from "@ancientpantheon/arweave-core";

import { MemoryLibraryStore } from "../src/library/memoryStore.js";
import { backupCodexToLibrary } from "../src/library/flow.js";
import {
  CAP,
  CODEX_PASSWORD,
  MASTER_SEED_BITSTRING,
  OWNER,
  STANDARD_APOLLO_BITSTRING,
  buildThreeSecretFieldExportJson,
  keyAwareFakeSeam,
  makeUploadPool,
} from "./backup-envelope-helpers.js";
import { throwawayJwk } from "./e3-helpers";

/** An honest Winston quote for the fake gateway below. */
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

/**
 * A recording fake gateway with a CONFIGURABLE price — mirrors
 * `e3-helpers.ts`'s own `makeRecordingUploadApi` (whose price is fixed) plus
 * `arweave-core/tests/upload-codex-backup.test.ts`'s `price` option, so a
 * genuine gateway-side fee spike can be modelled where real spikes actually
 * happen: in the quote `postArweaveData` reads at post time.
 */
function makeRecordingApi(price: string = HONEST_PRICE): {
  apiFactory: UploadGatewayApiFactory;
  calls: Array<{ data: Uint8Array }>;
} {
  const calls: Array<{ data: Uint8Array }> = [];
  const apiFactory: UploadGatewayApiFactory = (): UploadGatewayApi => ({
    async getAnchor() {
      return "abcdEFGHijkLMNopQRSTuvWXyz0123456789_-ABCDEF".slice(0, 43);
    },
    async getPrice() {
      return price;
    },
    async getUploader(tx: Transaction) {
      calls.push({ data: tx.data });
      return new FakeChunkedUploader();
    },
  });
  return { apiFactory, calls };
}

describe("backupCodexToLibrary — maxRewardWinston derived from the REAL posted blob", () => {
  let store: MemoryLibraryStore;
  beforeEach(() => {
    store = new MemoryLibraryStore();
  });

  function baseOptions(apiFactory: UploadGatewayApiFactory) {
    return {
      store,
      pool: makeUploadPool(),
      jwk: throwawayJwk,
      apiFactory,
      codexPassword: CODEX_PASSWORD,
      primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
      standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
      cryptoSeam: keyAwareFakeSeam,
    };
  }

  it("resolves the quote callback with the ACTUAL posted byte length — the opaque blob's own size, not the plaintext export's — and that size is genuinely larger (the exact mismatch that made every real backup refuse)", async () => {
    const { apiFactory, calls } = makeRecordingApi();
    const exportJson = buildThreeSecretFieldExportJson();
    const plaintextByteLength = new TextEncoder().encode(exportJson).byteLength;

    const seenByteSizes: number[] = [];
    await backupCodexToLibrary(exportJson, {
      ...baseOptions(apiFactory),
      maxRewardWinston: async (byteSize: number) => {
        seenByteSizes.push(byteSize);
        return CAP;
      },
    });

    expect(calls).toHaveLength(1);
    const postedByteLength = calls[0].data.byteLength;

    // Exactly one quote per backup, against exactly the posted bytes.
    expect(seenByteSizes).toEqual([postedByteLength]);
    // Not vacuous: the envelope really does inflate the payload, so a cap
    // derived from the plaintext length is a cap for the wrong transaction.
    expect(postedByteLength).toBeGreaterThan(plaintextByteLength);
    // Pins the inflation ABOVE the 1.2x buffer the old plaintext-derived cap
    // used — the arithmetic reason the feature could not work. (Measured
    // ratio for this fixture is reported in the task's own notes; the
    // assertion is deliberately a floor, not an equality, so it survives a
    // legitimate fixture change without pretending to pin the cipher.)
    expect(postedByteLength / plaintextByteLength).toBeGreaterThan(1.2);
  });

  it("uses the callback's resolved value VERBATIM as the cap: a cap below the gateway's quote refuses — a genuine fee spike still trips it, nothing is signed or posted", async () => {
    // The gateway quotes 5000x the honest price at post time (a real spike
    // happens exactly here, after the caller already decided its ceiling).
    const { apiFactory, calls } = makeRecordingApi("5000000000000");
    const onSuccess = vi.fn();

    await expect(
      backupCodexToLibrary(buildThreeSecretFieldExportJson(), {
        ...baseOptions(apiFactory),
        // A 1.2x-buffered cap over the HONEST price — exactly what the real
        // adapter's `bufferedFeeCap` produces, now against the real size.
        maxRewardWinston: async () => (BigInt(HONEST_PRICE) * 12n) / 10n,
        onSuccess,
      }),
    ).rejects.toBeInstanceOf(RewardExceedsCapError);

    expect(calls).toHaveLength(0);
    expect(await store.list(OWNER)).toHaveLength(0);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("a cap the real quote fits under posts normally — the cap was not quietly disabled", async () => {
    const { apiFactory, calls } = makeRecordingApi();

    await backupCodexToLibrary(buildThreeSecretFieldExportJson(), {
      ...baseOptions(apiFactory),
      maxRewardWinston: async () => (BigInt(HONEST_PRICE) * 12n) / 10n,
    });

    expect(calls).toHaveLength(1);
    expect(await store.list(OWNER)).toHaveLength(1);
  });

  it("the plain bigint form still works unchanged — existing callers are not broken by the callback form", async () => {
    const { apiFactory, calls } = makeRecordingApi();

    await backupCodexToLibrary(buildThreeSecretFieldExportJson(), {
      ...baseOptions(apiFactory),
      maxRewardWinston: CAP,
    });

    expect(calls).toHaveLength(1);
  });

  it("never quotes at all when the backup is refused before posting (a bad wrap input) — a refused backup costs no gateway round-trip", async () => {
    const { apiFactory, calls } = makeRecordingApi();
    const quote = vi.fn(async () => CAP);

    await expect(
      backupCodexToLibrary(buildThreeSecretFieldExportJson(), {
        ...baseOptions(apiFactory),
        primeArweaveSeedBitstring: MASTER_SEED_BITSTRING.slice(0, 1599),
        maxRewardWinston: quote,
      }),
    ).rejects.toThrow(/bitstring/i);

    expect(quote).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("a quote callback resolving a NON-bigint refuses the backup — arweave-core compares the cap with `>`, where a non-bigint silently evaluates to 'no cap at all'", async () => {
    const { apiFactory, calls } = makeRecordingApi("5000000000000");

    await expect(
      backupCodexToLibrary(buildThreeSecretFieldExportJson(), {
        ...baseOptions(apiFactory),
        // A plain JS caller (or a `number`-returning estimate helper) reaching
        // this seam must not be able to disable the wallet's own ceiling: a
        // `reward > <non-bigint>` comparison one layer down is `false` for a
        // function and lossy for a float, so the cap has to be type-checked
        // HERE, where a bigint is still guaranteed-able.
        maxRewardWinston: (async () => 1200000000) as unknown as (
          byteSize: number,
        ) => Promise<bigint>,
      }),
    ).rejects.toThrow(/maxRewardWinston/);

    expect(calls).toHaveLength(0);
    expect(await store.list(OWNER)).toHaveLength(0);
  });

  it("a throwing quote callback refuses the backup and posts nothing — an unresolvable ceiling is never silently treated as 'no ceiling'", async () => {
    const { apiFactory, calls } = makeRecordingApi();

    await expect(
      backupCodexToLibrary(buildThreeSecretFieldExportJson(), {
        ...baseOptions(apiFactory),
        maxRewardWinston: async () => {
          throw new Error("every gateway refused a price quote");
        },
      }),
    ).rejects.toThrow(/price quote/);

    expect(calls).toHaveLength(0);
    expect(await store.list(OWNER)).toHaveLength(0);
  });
});
