/**
 * Shared fixtures for the codex-backup dual-key envelope's PRE-POST SAFETY
 * specs (`backup-envelope-wrap-shape`, `backup-envelope-self-check`,
 * `backup-fee-cap-from-blob`).
 *
 * `e3-library-flow.test.ts` declares its own copies of these per-describe (its
 * own documented convention); three NEW files sharing one set is the
 * `e3-helpers.ts` convention instead — one spelling of the two wrap-source
 * widths, so a width fixture can never drift between two of this topic's own
 * files while appearing to still cover it.
 *
 * NOTHING here touches the network: the pool is arweave-core's real
 * `createGatewayPool` over a fake endpoint with a no-op sleep (every actual
 * request is the caller's injected `apiFactory`), exactly as
 * `e3-library-flow.test.ts`'s own `makeUploadPool` does.
 */

import { createGatewayPool } from "@ancientpantheon/arweave-core";
import type { CryptoSeam } from "@ancientpantheon/codex-core";

import { KNOWN_ADDRESS } from "./e3-helpers";

/** The throwaway fixture JWK's own deterministic owner address. */
export const OWNER = KNOWN_ADDRESS;

/** A fee cap comfortably above the fake `getPrice` quote in `e3-helpers`. */
export const CAP = 1_000_000_000_000n;

/** A real 1600-bit "Master Seed" bitstring — the DALOS Genesis curve's own
 *  `baseBitLength`, the width `resolveSeedBitString.ts`'s `SEED_BIT_LENGTH`
 *  already gates every Arweave seed on. */
export const MASTER_SEED_BITSTRING = "1".repeat(800) + "0".repeat(800);

/** A real 1024-bit "Standard Apollo" bitstring — APOLLO's own per-half width
 *  (`codex-identity/derivation.ts`'s `APOLLO_BITS_PER_HALF`). */
export const STANDARD_APOLLO_BITSTRING = "1".repeat(512) + "0".repeat(512);

/** The codex's current local unlock password (the key every secret field in
 *  the fixture export below is already "encrypted" under). */
export const CODEX_PASSWORD = "the codex's own current unlock password";

/** The plaintext hiding inside the fixture export's `arweaveSeeds[0].secret`. */
export const ORIGINAL_SECRET_PLAINTEXT = "arweave-seed-secret-plaintext-words";

/**
 * A deterministic, KEY-AWARE fake `CryptoSeam` — the same fake
 * `crypto-backup-envelope.test.ts`/`e3-library-flow.test.ts` already use, so
 * a wrong-key decrypt genuinely throws instead of silently ignoring the key.
 * The REAL `encryptStringV2`/`smartDecrypt` V2 seam cannot be used from this
 * package at all (`@stoachain/stoa-core` is deliberately not a dependency of
 * `codex-arweave`); the real cipher is driven end-to-end from
 * `apps/codex-playground`'s own suite, which does depend on it.
 */
export const keyAwareFakeSeam: CryptoSeam = {
  encrypt: async (plaintext: string, key: string) => `${key}::${plaintext}`,
  decrypt: async (ciphertext: string, key: string) => {
    const prefix = `${key}::`;
    if (!ciphertext.startsWith(prefix)) {
      throw new Error("wrong key — auth-tag-equivalent failure");
    }
    return ciphertext.slice(prefix.length);
  },
};

/** A fresh, injected, no-network upload pool — one fake endpoint, zero real
 *  sleeps between pool retries. */
export function makeUploadPool() {
  return createGatewayPool({ endpoints: ["https://a.example"], sleep: async () => {} });
}

/** A minimal, REAL codec-valid "1.3" export carrying exactly ONE secret
 *  field (`arweaveSeeds[].secret`), already "encrypted" under
 *  {@link CODEX_PASSWORD} via {@link keyAwareFakeSeam}'s own convention. */
export function buildMinimalExportJson(): string {
  return JSON.stringify({
    version: "1.3",
    exportedAt: "2026-09-30T00:00:00.000Z",
    kadenaWallets: [],
    ouronetWallets: [],
    addressBook: [],
    uiSettings: {},
    arweaveSeeds: [
      {
        id: "seed-1",
        secret: `${CODEX_PASSWORD}::${ORIGINAL_SECRET_PLAINTEXT}`,
        createdAt: "2026-09-30T00:00:00.000Z",
      },
    ],
  });
}

/**
 * A codec-valid "1.3" export exercising ALL THREE documented secret-ciphertext
 * fields (`arweaveSeeds[].secret`, `foreignKeys.keys[].encryptedKeyfile`,
 * `pureKeypairs[].encryptedPrivateKey` — `IMPORT_EXPORT_CONTRACT.md` §2) at
 * once, so a self-check/round-trip spec covers every field path
 * `reencryptBackupSecretFields` walks rather than only the one the minimal
 * fixture happens to carry.
 */
export function buildThreeSecretFieldExportJson(): string {
  return JSON.stringify({
    version: "1.3",
    exportedAt: "2026-09-30T00:00:00.000Z",
    kadenaWallets: [],
    ouronetWallets: [],
    addressBook: [],
    uiSettings: {},
    arweaveSeeds: [
      {
        id: "seed-1",
        secret: `${CODEX_PASSWORD}::${ORIGINAL_SECRET_PLAINTEXT}`,
        createdAt: "2026-09-30T00:00:00.000Z",
      },
    ],
    foreignKeys: {
      schemaVersion: 1,
      keys: [
        {
          id: "fk-1",
          chainId: "arweave",
          encryptedKeyfile: `${CODEX_PASSWORD}::{"kty":"RSA","n":"fake-keyfile-plaintext"}`,
        },
      ],
    },
    pureKeypairs: [
      {
        id: "pk-1",
        publicKey: "deadbeef",
        encryptedPrivateKey: `${CODEX_PASSWORD}::pure-private-key-plaintext`,
        createdAt: "2026-09-30T00:00:00.000Z",
      },
    ],
  });
}
