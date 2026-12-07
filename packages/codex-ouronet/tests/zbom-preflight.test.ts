/**
 * zbom-preflight — ported from OuronetUI's own
 * `src/lib/signing/preflight.ts` (`docs/work/zbom-verify-without-sending/`),
 * behaviorally identical: runs the REAL signed command through the chain's
 * `preflight=true&signatureVerification=true` path and reports a verdict
 * without broadcasting. `globalThis.fetch` is mocked throughout — this
 * module must never make a real network call in a test run.
 *
 * Each test pins one behavior the design calls out explicitly:
 *   - a success response nested under `preflightResult` resolves `ok:true`
 *     with the metered gas — the "node honored the preflight query" shape.
 *   - a failure nested the same way resolves `ok:false` with the chain's
 *     OWN refusal message verbatim (never a paraphrase) — that message is
 *     the entire value proposition of running this instead of a dirty read.
 *   - a FLAT (non-nested) response is still parsed correctly — the
 *     "downgraded node that ignored preflight=true" case; reading only the
 *     nested shape would misreport a real success as a failure here.
 *   - a non-2xx HTTP status throws (a transport/node-level refusal is not a
 *     verdict about the transaction, and must never render as one).
 *   - unparseable JSON throws for the same reason.
 *   - `wasRealPreflight` is true only when the response actually carries
 *     `preflightWarnings` (even empty) — its PRESENCE, not its contents, is
 *     the discriminator between a real preflight and a quietly-downgraded
 *     dirty read.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { preflightSigned, wasRealPreflight } from "../src/zbom/execute/preflight.js";

const signed = { hash: "req-key-abc", cmd: "(+ 1 1)", sigs: [{ sig: "deadbeef" }] };

const jsonResponse = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(body),
});

describe("preflightSigned", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("a preflightResult-nested success response resolves {ok:true, gas:<number>, ...}", async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse(200, {
        preflightResult: { gas: 842, result: { status: "success", data: "registered" } },
        preflightWarnings: [],
      }),
    );

    const outcome = await preflightSigned(signed);

    expect(outcome).toEqual({
      ok: true,
      gas: 842,
      data: "registered",
      error: null,
      warnings: [],
      requestKey: "req-key-abc",
      realPreflight: true,
    });
  });

  it("a preflightResult-nested failure response resolves {ok:false, error:<the real message>}", async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse(200, {
        preflightResult: {
          gas: 120,
          result: { status: "failure", error: "StoicTag name k:account must be 3–256 glyphs from DALOS|CHARSET" },
        },
        preflightWarnings: [],
      }),
    );

    const outcome = await preflightSigned(signed);

    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("StoicTag name k:account must be 3–256 glyphs from DALOS|CHARSET");
    expect(outcome.requestKey).toBe("req-key-abc");
  });

  it("a FLAT (non-nested) response is still parsed correctly — the downgraded-node case", async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse(200, {
        gas: 55,
        result: { status: "success", data: "ok" },
      }),
    );

    const outcome = await preflightSigned(signed);

    expect(outcome.ok).toBe(true);
    expect(outcome.gas).toBe(55);
    expect(outcome.data).toBe("ok");
    expect(outcome.warnings).toEqual([]);
    // The whole point of this case: a downgraded node must be reported as
    // such, not silently presented as a real signature-verified preflight.
    expect(outcome.realPreflight).toBe(false);
  });

  it("a non-2xx HTTP status throws", async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => "internal error",
    });

    await expect(preflightSigned(signed)).rejects.toThrow(/preflight could not be run/);
  });

  it("unparseable JSON throws", async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => "not json at all",
    });

    await expect(preflightSigned(signed)).rejects.toThrow(/preflight returned a non-JSON body/);
  });

  it("wasRealPreflight is true only for a response carrying preflightWarnings", () => {
    expect(wasRealPreflight({ preflightWarnings: [] })).toBe(true);
    expect(wasRealPreflight({ preflightWarnings: ["gas near limit"] })).toBe(true);
    expect(wasRealPreflight({ gas: 55, result: { status: "success" } })).toBe(false);
    expect(wasRealPreflight(null)).toBe(false);
    expect(wasRealPreflight("not an object")).toBe(false);
  });
});
