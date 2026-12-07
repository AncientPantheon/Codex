/**
 * resolverProvider — the real pactClient's `submit` gets wrapped with
 * batch-awareness (`docs/work/zbom-verify-without-sending/`).
 *
 * `createSigningStrategy` is the ONLY place in this repo a real `pactClient`
 * is constructed and handed to `CodexSigningStrategy` (confirmed in
 * design.md). This pins the wrap: while a verify-without-sending batch is
 * open (`openBatch()` from Wave 1's `signedBatch.ts`), the strategy's own
 * `.client.submit(...)` must capture instead of reaching the real client's
 * `submit` — so a verify's signing/simulation runs through the EXACT same
 * client a real send would, and only the final broadcast differs. Outside
 * any open batch (the overwhelmingly common case — every existing caller
 * today), `submit` must pass straight through, unchanged, exactly once.
 *
 * The wrap must apply REGARDLESS of whether the client came from
 * `options.clientOverride` (as here) or the real `createClient(...)` default
 * — a test-injected fake gets the identical batch-awareness so this test can
 * exercise the mechanism without a real Pact node.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { ICommand } from "@stoachain/kadena-stoic-legacy/types";
import { createOuronetResolverProvider } from "../src/resolver/resolverProvider.js";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { openBatch, closeBatch, abandonBatch, captureSigned } from "../src/zbom/execute/signedBatch.js";

/** Minimal signed command — only `hash` matters to the batch/capture path. */
const signedCommand = (hash: string): ICommand =>
  ({ hash, cmd: "(+ 1 1)", sigs: [{ sig: "deadbeef" }] }) as unknown as ICommand;

describe("createSigningStrategy — submit batch-awareness", () => {
  // This file's own leaked batches must never bleed into the next test —
  // real callers gate their `finally`-block abandon on their own
  // `openBatch()` having succeeded (see `signedBatch.ts`), but this
  // `beforeEach` is simpler: it unconditionally resets the module
  // singleton directly, independent of any caller's own gating.
  beforeEach(() => {
    abandonBatch();
  });

  it("captures instead of broadcasting while a batch is open, returning the same request key captureSigned would", () => {
    const fakeClient = {
      dirtyRead: vi.fn(),
      submit: vi.fn(async () => ({ requestKey: "real-broadcast-key" })),
    };
    const store = createCodexStore();
    const provider = createOuronetResolverProvider(store);
    const strategy = provider.createSigningStrategy(store, { clientOverride: fakeClient });

    openBatch();
    const tx = signedCommand("hash-under-verify");
    const result = strategy.client.submit(tx);

    return result.then((outcome: { requestKey: string }) => {
      // The real fake client's own submit must never have been reached —
      // that is the entire point of collecting instead of broadcasting.
      expect(fakeClient.submit).not.toHaveBeenCalled();
      expect(outcome).toEqual({ requestKey: "hash-under-verify" });

      // The capture actually landed in the shared batch, not a side-channel —
      // closing it hands back exactly what was captured.
      const closed = closeBatch();
      expect(closed).toEqual([{ signed: tx, requestKey: "hash-under-verify" }]);
    });
  });

  it("passes submit straight through to the real fake client, called exactly once, outside any open batch", async () => {
    const fakeClient = {
      dirtyRead: vi.fn(),
      submit: vi.fn(async () => ({ requestKey: "real-broadcast-key" })),
    };
    const store = createCodexStore();
    const provider = createOuronetResolverProvider(store);
    const strategy = provider.createSigningStrategy(store, { clientOverride: fakeClient });

    const tx = signedCommand("hash-for-real-send");
    const outcome = await strategy.client.submit(tx);

    expect(fakeClient.submit).toHaveBeenCalledTimes(1);
    expect(fakeClient.submit).toHaveBeenCalledWith(tx);
    expect(outcome).toEqual({ requestKey: "real-broadcast-key" });
  });

  it("leaves every other client method (dirtyRead) passing through untouched, regardless of batch state", async () => {
    const fakeClient = {
      dirtyRead: vi.fn(async () => ({ gas: 500, result: { status: "success" } })),
      submit: vi.fn(async () => ({ requestKey: "real-broadcast-key" })),
    };
    const store = createCodexStore();
    const provider = createOuronetResolverProvider(store);
    const strategy = provider.createSigningStrategy(store, { clientOverride: fakeClient });

    openBatch();
    const simOutcome = await strategy.client.dirtyRead({} as never);
    expect(fakeClient.dirtyRead).toHaveBeenCalledTimes(1);
    expect(simOutcome).toEqual({ gas: 500, result: { status: "success" } });
  });

  it("captureSigned's own return for the same signed command matches the wrapped submit's requestKey", () => {
    const fakeClient = {
      dirtyRead: vi.fn(),
      submit: vi.fn(async () => ({ requestKey: "real-broadcast-key" })),
    };
    const store = createCodexStore();
    const provider = createOuronetResolverProvider(store);
    const strategy = provider.createSigningStrategy(store, { clientOverride: fakeClient });

    openBatch();
    const tx = signedCommand("hash-matches-capture");
    return strategy.client.submit(tx).then((outcome: { requestKey: string }) => {
      // Reopen is not needed — captureSigned is pure w.r.t. the hash it reads,
      // so calling it again on an identical tx in a FRESH batch must yield
      // the identical requestKey the wrapped submit already returned.
      abandonBatch();
      openBatch();
      const direct = captureSigned(signedCommand("hash-matches-capture"));
      expect(outcome.requestKey).toBe(direct);
    });
  });
});
