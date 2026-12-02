/**
 * pact-arweave-tracker — regression lock for `src/zbom/arweaveTracker.ts`,
 * the on-chain `ouronet-ns.CODEX` Arweave-tracker reads + the self-service
 * record call's pure pact-code builder
 * (docs/work/codex-identity-onchain-tracking/design.md, "Self-service
 * recording").
 *
 * MAINNET HAZARD: `pactRead` defaults to `rawCalibratedDirtyRead` — a REAL
 * read against the live StoaChain node. Every test here installs a fake
 * reader via `setPactReader` before calling either read function (the same
 * seam/idiom `execute-confirmation-and-reads.test.ts` already uses), and
 * restores the original reader after each test so this file leaves no
 * global reader behind for whatever runs next in the same process.
 *
 * `isCodexIdentityRegisteredOnChain`'s central regression this file guards:
 * `UR_CIX|DataOrNull` returns an always-present SENTINEL object with
 * `is-registered: false` when the codex-id is absent, never Pact `null` — a
 * naive `response.result.data === null` check would silently treat every
 * codex as registered. The "read itself fails" and "data says
 * not-registered" cases must BOTH resolve to `false`, proven as two
 * separate assertions so neither can be conflated with the other.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setPactReader, getPactReader } from "@stoachain/stoa-core/reads";

import {
  isCodexIdentityRegisteredOnChain,
  listArweaveUploadsOnChain,
  buildRecordArweaveUploadPactCode,
  type RecordArweaveUploadParams,
} from "../src/zbom/arweaveTracker.js";

/** The reader stoa-core was booted with — restored after every test. */
const ORIGINAL_READER = getPactReader();

/** Every test starts with a reader that throws: `pactRead`'s default is a
 *  real call to a real StoaChain node, and a test that forgot to install
 *  its own fake reader must fail loudly, not silently read mainnet. */
beforeEach(() => {
  setPactReader(() => { throw new Error("no reader registered by this test"); });
});

afterEach(() => {
  setPactReader(ORIGINAL_READER);
});

const success = (data: unknown) => ({ result: { status: "success", data } });
const failure = () => ({ result: { status: "failure" } });

describe("isCodexIdentityRegisteredOnChain — the sentinel field, never a null check", () => {
  it("returns true when the sentinel data's is-registered field is true", async () => {
    setPactReader(async () => success({ "is-registered": true }));
    expect(await isCodexIdentityRegisteredOnChain("abc")).toBe(true);
  });

  it("returns false when the sentinel data's is-registered field is false (the absent-codex sentinel, not Pact null)", async () => {
    setPactReader(async () => success({ "is-registered": false }));
    expect(await isCodexIdentityRegisteredOnChain("abc")).toBe(false);
  });

  it("returns false (never throws) when the read itself fails — a read failure is never 'registered'", async () => {
    setPactReader(async () => failure());
    expect(await isCodexIdentityRegisteredOnChain("abc")).toBe(false);
  });

  it("returns false (never throws) when the reader itself REJECTS — a transport-level failure, distinct from a failure response — review finding: the doc comment's 'never thrown' claim was previously unenforced for this case", async () => {
    setPactReader(async () => { throw new Error("network timeout"); });
    await expect(isCodexIdentityRegisteredOnChain("abc")).resolves.toBe(false);
  });

  it("builds the exact UR_CIX|DataOrNull pact code for the given codex-id", async () => {
    const reader = vi.fn(async () => success({ "is-registered": true }));
    setPactReader(reader);
    await isCodexIdentityRegisteredOnChain("₱.STANDARD:Π.SMART");
    expect(reader).toHaveBeenCalledWith(
      `(ouronet-ns.CODEX.UR_CIX|DataOrNull "₱.STANDARD:Π.SMART")`,
      expect.objectContaining({ tier: "T3" }),
    );
  });
});

describe("listArweaveUploadsOnChain — maps kebab-case on-chain rows to camelCase", () => {
  it("maps a multi-row response's kebab-case keys to the camelCase ArweaveTrackerRow shape", async () => {
    setPactReader(async () =>
      success([
        { "codex-id": "abc", "arweave-tx-id": "tx1", "upload-time": "2026-11-01T00:00:00Z", "uploaded-bytes": 100 },
        { "codex-id": "abc", "arweave-tx-id": "tx2", "upload-time": "2026-11-02T00:00:00Z", "uploaded-bytes": 200 },
      ]),
    );
    const rows = await listArweaveUploadsOnChain("abc");
    expect(rows).toEqual([
      { codexId: "abc", arweaveTxId: "tx1", uploadTime: "2026-11-01T00:00:00Z", uploadedBytes: 100 },
      { codexId: "abc", arweaveTxId: "tx2", uploadTime: "2026-11-02T00:00:00Z", uploadedBytes: 200 },
    ]);
  });

  it("returns [] on a failed read, never throws", async () => {
    setPactReader(async () => failure());
    expect(await listArweaveUploadsOnChain("abc")).toEqual([]);
  });

  it("returns [] (never throws) when the reader itself REJECTS — a transport-level failure, distinct from a failure response", async () => {
    setPactReader(async () => { throw new Error("network timeout"); });
    await expect(listArweaveUploadsOnChain("abc")).resolves.toEqual([]);
  });

  it("builds the exact UR_AWT|ListByCodex pact code for the given codex-id", async () => {
    const reader = vi.fn(async () => success([]));
    setPactReader(reader);
    await listArweaveUploadsOnChain("some-codex-id");
    expect(reader).toHaveBeenCalledWith(
      `(ouronet-ns.CODEX.UR_AWT|ListByCodex "some-codex-id")`,
      expect.objectContaining({ tier: "T3" }),
    );
  });
});

describe("buildRecordArweaveUploadPactCode — pure string builder, bare integer byte count", () => {
  it("produces the exact expected string, with uploadedBytes unquoted", () => {
    const params: RecordArweaveUploadParams = {
      patron: "k:patron",
      executor: "k:executor",
      codexId: "₱.STANDARD:Π.SMART",
      arweaveTxId: "tx-abc-123",
      uploadedBytes: 4096,
    };
    expect(buildRecordArweaveUploadPactCode(params)).toBe(
      `(ouronet-ns.CODEX.C_RecordArweaveUpload "k:patron" "k:executor" "₱.STANDARD:Π.SMART" "tx-abc-123" 4096)`,
    );
  });

  it("review finding: throws rather than interpolating a value that would break out of its Pact string literal", () => {
    const base: RecordArweaveUploadParams = {
      patron: "k:patron",
      executor: "k:executor",
      codexId: "₱.STANDARD:Π.SMART",
      arweaveTxId: "tx-abc-123",
      uploadedBytes: 4096,
    };
    expect(() =>
      buildRecordArweaveUploadPactCode({ ...base, patron: 'k:patron") (coin.TRANSFER "a" "b" 1.0) ("' }),
    ).toThrow(/quote, backslash, or control character/);
    expect(() =>
      buildRecordArweaveUploadPactCode({ ...base, arweaveTxId: 'tx"injected' }),
    ).toThrow(/quote, backslash, or control character/);
  });

  it("review finding: throws rather than splicing a non-integer/negative uploadedBytes in bare", () => {
    const base: RecordArweaveUploadParams = {
      patron: "k:patron",
      executor: "k:executor",
      codexId: "₱.STANDARD:Π.SMART",
      arweaveTxId: "tx-abc-123",
      uploadedBytes: 4096,
    };
    expect(() => buildRecordArweaveUploadPactCode({ ...base, uploadedBytes: -1 })).toThrow(
      /non-negative integer/,
    );
    expect(() => buildRecordArweaveUploadPactCode({ ...base, uploadedBytes: 1.5 })).toThrow(
      /non-negative integer/,
    );
  });
});
