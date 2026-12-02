// @vitest-environment node
/**
 * `backupCodexToLibrary`'s WRAP-INPUT SHAPE GATE.
 *
 * `// @vitest-environment node` for the same reason `e3-library-flow.test.ts`
 * carries the pragma: under the package's default jsdom/"client" environment
 * Vite resolves `arweave` via its `browser` field, whose `createTransaction`
 * cannot take a plain-string payload.
 *
 * WHY THIS FILE EXISTS. Arweave is permanent. A codex-backup upload's two
 * DEKs are wrapped under a scalar derived from each source's raw bitstring
 * (`BigInt("0b" + bitstring)`), and the ONLY thing that can ever unwrap them
 * again is the SAME bitstring, reproduced exactly, by a restorer years later.
 * Before this file, the sole gate on those two load-bearing inputs was
 * "present and non-empty" (`requireEnvelopeInputs`) plus `BigInt`'s own
 * binary-digit parse. A truncated, padded, concatenated, or simply
 * wrong-shaped-but-binary bitstring therefore wrapped successfully, posted
 * successfully, and produced a blob NO restorer could ever open — with no
 * error at any point and no possibility of repair or re-tagging afterwards.
 *
 * That failure mode is not hypothetical: `docs/work/codex-backup-bitstring-
 * reveal-bug/debug-findings.md` records a 286-character base-49 private
 * SCALAR arriving in a slot that required a 1600-bit bitstring. It surfaced
 * loudly there only because the PIN path happens to call the keygen
 * primitive's own `validateSeedBitString` downstream; the DEFAULT path — the
 * only path the app actually uses — had no equivalent check at all.
 *
 * The two widths asserted here are not taken on trust from any doc: each is
 * cross-checked below against the REAL primitive that produces it
 * (`@ouronet/dalos-crypto/registry`'s `DalosGenesis`/`Apollo`
 * `baseBitLength`) and, for the Master Seed, against this package's own
 * already-shipped `SEED_BIT_LENGTH` gate.
 */

import { describe, it, expect, beforeEach } from "vitest";
import type { CryptoSeam } from "@ancientpantheon/codex-core";
import { Apollo, DalosGenesis } from "@ouronet/dalos-crypto/registry";

import { MemoryLibraryStore } from "../src/library/memoryStore.js";
import { backupCodexToLibrary } from "../src/library/flow.js";
import { SEED_BIT_LENGTH } from "../src/seeds/resolveSeedBitString.js";
import {
  CAP,
  CODEX_PASSWORD,
  MASTER_SEED_BITSTRING,
  OWNER,
  STANDARD_APOLLO_BITSTRING,
  buildMinimalExportJson,
  keyAwareFakeSeam,
  makeUploadPool,
} from "./backup-envelope-helpers.js";
import { makeRecordingUploadApi, throwawayJwk } from "./e3-helpers";

/**
 * The two REAL widths, read off the primitives themselves rather than
 * restated from prose. `DalosGenesis` is the curve the Prime Arweave seed's
 * 1600-bit bitstring comes from; `Apollo`'s 1024 is ONE half of its 2048-bit
 * seed (`codex-identity/derivation.ts`'s `APOLLO_BITS_PER_HALF`), and the
 * Standard half's own private-key bitstring is exactly that width.
 */
const REAL_MASTER_SEED_BITS = DalosGenesis.metadata.baseBitLength;
const REAL_STANDARD_APOLLO_BITS = Apollo.metadata.baseBitLength;

/** A 286-character base-49-ALPHABET string: the SHAPE of the real defect
 *  `debug-findings.md` recorded (a DALOS private scalar handed in where a
 *  bitstring was required). Composed here rather than copied from that
 *  document, so no real scalar — throwaway or not — lives in a test. */
const BASE49_SCALAR_SHAPED = "4rdLm1dwIIduEo31JAHfoJ277i1wL9fM"
  .repeat(9)
  .slice(0, 286);

describe("backupCodexToLibrary — the wrap-input shape gate (Master Seed 1600 bits, Standard Apollo 1024 bits)", () => {
  let store: MemoryLibraryStore;
  beforeEach(() => {
    store = new MemoryLibraryStore();
  });

  function baseOptions(apiFactory: ReturnType<typeof makeRecordingUploadApi>["apiFactory"]) {
    return {
      store,
      pool: makeUploadPool(),
      jwk: throwawayJwk,
      maxRewardWinston: CAP,
      apiFactory,
      codexPassword: CODEX_PASSWORD,
      primeArweaveSeedBitstring: MASTER_SEED_BITSTRING,
      standardApolloBitstring: STANDARD_APOLLO_BITSTRING,
      cryptoSeam: keyAwareFakeSeam as CryptoSeam,
    };
  }

  it("the two asserted widths ARE the real primitives' own widths (no trusted prose: DALOS Genesis 1600, APOLLO half 1024)", () => {
    // Guards against the whole file passing vacuously if either fixture
    // drifted from the real curve it stands for.
    expect(REAL_MASTER_SEED_BITS).toBe(1600);
    expect(REAL_STANDARD_APOLLO_BITS).toBe(1024);
    // The same width this package's already-shipped seed gate enforces.
    expect(SEED_BIT_LENGTH).toBe(REAL_MASTER_SEED_BITS);
    expect(MASTER_SEED_BITSTRING).toHaveLength(REAL_MASTER_SEED_BITS);
    expect(STANDARD_APOLLO_BITSTRING).toHaveLength(REAL_STANDARD_APOLLO_BITS);
  });

  /**
   * Each case below is a DIFFERENT real way a caller can hand over a wrong
   * bitstring, all of which wrapped-and-posted silently before this gate.
   * Every one must refuse BEFORE any upload is attempted: a refusal is
   * recoverable (press the button again), a posted unopenable blob never is.
   */
  const refusalCases: Array<{ label: string; patch: Record<string, string> }> = [
    {
      label: "a TRUNCATED Master Seed bitstring (1599 of 1600 bits)",
      patch: { primeArweaveSeedBitstring: MASTER_SEED_BITSTRING.slice(0, 1599) },
    },
    {
      label: "a PADDED Master Seed bitstring (1601 bits — one leading zero too many)",
      patch: { primeArweaveSeedBitstring: `0${MASTER_SEED_BITSTRING}` },
    },
    {
      label: "a CONCATENATED Master Seed bitstring (1600 + 1024 bits run together)",
      patch: {
        primeArweaveSeedBitstring: `${MASTER_SEED_BITSTRING}${STANDARD_APOLLO_BITSTRING}`,
      },
    },
    {
      label: "a CORRECT-WIDTH but NON-BINARY Master Seed value (1600 chars, one '2')",
      patch: {
        primeArweaveSeedBitstring: `2${MASTER_SEED_BITSTRING.slice(1)}`,
      },
    },
    {
      label:
        "the REAL recorded defect's shape: a 286-character base-49 private SCALAR where the Master Seed bitstring belongs",
      patch: { primeArweaveSeedBitstring: BASE49_SCALAR_SHAPED },
    },
    {
      label: "a TRUNCATED Standard Apollo bitstring (1023 of 1024 bits)",
      patch: { standardApolloBitstring: STANDARD_APOLLO_BITSTRING.slice(0, 1023) },
    },
    {
      label: "a PADDED Standard Apollo bitstring (1025 bits)",
      patch: { standardApolloBitstring: `0${STANDARD_APOLLO_BITSTRING}` },
    },
    {
      label:
        "the Master Seed's own 1600-bit bitstring in the Standard Apollo slot (a real, plausible wiring mix-up — binary, but the wrong width for this source)",
      patch: { standardApolloBitstring: MASTER_SEED_BITSTRING },
    },
    {
      label: "a CORRECT-WIDTH but NON-BINARY Standard Apollo value (1024 chars, one 'x')",
      patch: { standardApolloBitstring: `x${STANDARD_APOLLO_BITSTRING.slice(1)}` },
    },
  ];

  for (const { label, patch } of refusalCases) {
    it(`REFUSES ${label} — nothing is posted and no entry is appended`, async () => {
      const { apiFactory, calls } = makeRecordingUploadApi();

      await expect(
        backupCodexToLibrary(buildMinimalExportJson(), {
          ...baseOptions(apiFactory),
          ...patch,
        }),
      ).rejects.toThrow(/bitstring/i);

      // The whole point: a permanent, unopenable blob is never written.
      expect(calls).toHaveLength(0);
      expect(await store.list(OWNER)).toHaveLength(0);
    });
  }

  it("names the offending FIELD, the required width, and the width actually received — and never echoes the bitstring itself", async () => {
    const { apiFactory } = makeRecordingUploadApi();
    const truncated = MASTER_SEED_BITSTRING.slice(0, 1599);

    let message = "";
    try {
      await backupCodexToLibrary(buildMinimalExportJson(), {
        ...baseOptions(apiFactory),
        primeArweaveSeedBitstring: truncated,
      });
      expect.unreachable("a 1599-bit Master Seed bitstring must be refused");
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }

    expect(message).toContain("primeArweaveSeedBitstring");
    expect(message).toContain("1600");
    expect(message).toContain("1599");
    // Secret hygiene: these bitstrings ARE the user's private key material.
    // `BackupCodexToLibraryOptions` documents them as never logged, never
    // echoed — an error message is a log line in every practical sense.
    expect(message).not.toContain(truncated);
    expect(message).not.toContain(truncated.slice(0, 64));
  });

  it("CORRECT widths still pass: a conformant backup builds and posts exactly as before the gate existed", async () => {
    const { apiFactory, calls } = makeRecordingUploadApi();

    const result = await backupCodexToLibrary(
      buildMinimalExportJson(),
      baseOptions(apiFactory),
    );

    expect(calls).toHaveLength(1);
    expect(result.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await store.list(OWNER)).toHaveLength(1);
  });
});
