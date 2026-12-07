/**
 * Local, Node-only Arweave address derivation.
 *
 * An Arweave address IS `Base64URL(SHA-256(n))` where `n` is the DECODED
 * bytes of the public RSA modulus — the same derivation
 * `@ancientpantheon/arweave-core`'s `addressOf` performs
 * (`packages/arweave-core/src/keys/address.ts`), confirmed byte-identical by
 * `tests/arweave-address.test.ts`'s cross-check against the real function.
 *
 * `addressOf` is async (it hashes via `crypto.subtle.digest`, the one code
 * path shared with browsers); this module is Node-only server code with no
 * such cross-runtime constraint, so it hashes synchronously via
 * `node:crypto`'s `createHash` — the SAME SHA-256 algorithm, so the digest
 * bytes (and therefore the encoded address) are identical either way. This
 * keeps `beginTx` (Wave 1's own `storage.ts`) a plain synchronous call.
 *
 * Uses Node's built-in `Buffer` base64url codec rather than reimplementing
 * `arweave-core`'s own strict decoder: that package deliberately keeps
 * `base64urlEncode`/`base64urlDecode` OFF its public surface (implementation
 * detail, not public API — see `keys/encoding.ts`'s own doc comment), so this
 * standalone app cannot import it; `Buffer`'s `"base64url"` encoding is the
 * same unpadded RFC 4648 §5 alphabet, so it decodes any valid owner modulus
 * identically.
 */

import { createHash } from "node:crypto";

/**
 * Derives the deterministic Arweave address for a tx's `owner` field (the
 * signer's base64url-encoded RSA public modulus).
 */
export function deriveAddressFromOwner(ownerBase64url: string): string {
  const modulusBytes = Buffer.from(ownerBase64url, "base64url");
  const digest = createHash("sha256").update(modulusBytes).digest();
  return digest.toString("base64url");
}
