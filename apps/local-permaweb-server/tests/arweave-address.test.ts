/**
 * arweave-address.test.ts — cross-check `deriveAddressFromOwner` against the
 * REAL production `addressOf` (`@ancientpantheon/arweave-core`).
 *
 * WHY this matters: this server's GraphQL `owners` filter (Wave 3's
 * `queryOwnerUploads` shape) only works if the address it computes for a
 * posted tx's `owner` field is the SAME address Codex itself derives for
 * that owner when it builds the `owners` query variable. If this module
 * silently reimplemented the derivation slightly wrong (e.g. hashed the
 * base64url STRING instead of the DECODED modulus bytes), every owner-scoped
 * restore query against this server would come back empty — a real,
 * user-visible "my backup vanished" failure. The only test that actually
 * proves this is a genuine cross-check against the real `addressOf`, fed a
 * real RSA modulus, not a hand-rolled self-consistency check against this
 * module's own math.
 */

import { describe, expect, it } from "vitest";
import { addressOf } from "@ancientpantheon/arweave-core";

import { TEST_KEYFILE } from "../../../packages/arweave-core/tests/fixtures/test-keyfile.js";
import { deriveAddressFromOwner } from "../src/arweaveAddress.js";

describe("deriveAddressFromOwner", () => {
  it("produces the identical address string as the real addressOf for the same owner modulus", async () => {
    const expected = await addressOf(TEST_KEYFILE);
    const actual = deriveAddressFromOwner(TEST_KEYFILE.n);

    expect(actual).toBe(expected);
    // Sanity: a real derived address is the canonical 43-char base64url form.
    expect(actual).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
