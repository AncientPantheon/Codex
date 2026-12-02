/**
 * RED matrix for `fetchArweaveBlob` — the shared "fetch a transaction's raw
 * on-chain bytes via `openUrl`" helper extracted from `LibraryArea.tsx`'s
 * own inline `downloadEntry` pattern (T2, `permaweb-restore-findability`).
 *
 * Pins the contract the design calls out explicitly:
 *   - a successful fetch returns the EXACT bytes the injected `fetchFn`
 *     resolved (no re-encoding, no truncation);
 *   - a non-ok HTTP response throws an `Error` whose message names the
 *     status code — a 404 here means "tags confirmed, data not yet
 *     propagated (or never will be)", never silently swallowed into an
 *     empty/undefined result;
 *   - a rejected `fetchFn` (a genuine network failure) rejects with that
 *     SAME underlying error object — never caught-and-rewrapped, never
 *     reworded;
 *   - omitting `fetchFn` falls through to the real global `fetch` (spied
 *     here, never re-implemented against a fake HTTP client).
 *
 * FAILS RED because `../src/library/fetchArweaveBlob` does not exist yet.
 */

import { describe, it, expect, vi, afterEach } from "vitest";

import { fetchArweaveBlob } from "../src/library/fetchArweaveBlob.js";
import { makeHealthPool } from "./e3-helpers.js";

const ID = "known-tx-id-0001";

describe("fetchArweaveBlob", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves the exact bytes the injected fetchFn's Response resolved", async () => {
    const pool = makeHealthPool();
    const openUrl = vi.fn((id: string) => `https://gateway.example/${id}`);
    const bytes = new TextEncoder().encode("hello, this is on-chain data");
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => bytes.slice().buffer,
    })) as unknown as (url: string) => Promise<Response>;

    const result = await fetchArweaveBlob(ID, { pool, openUrl, fetchFn });

    // `Array.from(...)` on both sides, NOT a direct Uint8Array `toEqual` —
    // this codebase's own established workaround (`e4-panel-library.test.tsx`'s
    // download assertions) for a jsdom-environment quirk where
    // `TextEncoder().encode()`'s Uint8Array and a locally-constructed one are
    // cross-realm and compare unequal by reference despite identical bytes.
    expect(Array.from(result)).toEqual(Array.from(bytes));
    expect(openUrl).toHaveBeenCalledWith(ID, { pool });
    expect(fetchFn).toHaveBeenCalledWith("https://gateway.example/" + ID);
  });

  it("throws an Error whose message contains the status code on a non-ok response (e.g. 404)", async () => {
    const pool = makeHealthPool();
    const openUrl = (id: string) => `https://gateway.example/${id}`;
    const fetchFn = vi.fn(async () => ({
      ok: false,
      status: 404,
    })) as unknown as (url: string) => Promise<Response>;

    await expect(fetchArweaveBlob(ID, { pool, openUrl, fetchFn })).rejects.toThrow(/404/);
  });

  it("rejects with the SAME underlying error a network-failing fetchFn threw, not a reworded one", async () => {
    const pool = makeHealthPool();
    const openUrl = (id: string) => `https://gateway.example/${id}`;
    const networkError = new Error("network down");
    const fetchFn = vi.fn(async () => {
      throw networkError;
    }) as unknown as (url: string) => Promise<Response>;

    await expect(fetchArweaveBlob(ID, { pool, openUrl, fetchFn })).rejects.toBe(networkError);
  });

  it("calls the global fetch, spied rather than re-implemented, when fetchFn is omitted", async () => {
    const pool = makeHealthPool();
    const openUrl = (id: string) => `https://gateway.example/${id}`;
    const bytes = new TextEncoder().encode("global fetch bytes");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () => bytes.slice().buffer,
    } as Response);

    const result = await fetchArweaveBlob(ID, { pool, openUrl });

    expect(Array.from(result)).toEqual(Array.from(bytes));
    expect(fetchSpy).toHaveBeenCalledWith("https://gateway.example/" + ID);
  });
});
