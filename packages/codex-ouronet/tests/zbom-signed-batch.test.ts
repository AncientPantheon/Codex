/**
 * zbom-signed-batch — ported from OuronetUI's own
 * `src/lib/signing/signedBatch.ts` (`docs/work/zbom-verify-without-sending/`),
 * behaviorally identical: a module-level "stack of one" that lets a real
 * `submit` call be CAPTURED instead of broadcast while a verify is running,
 * so a verify-without-sending uses the exact same construction path a real
 * send would.
 *
 * Each test below pins one behavior the design's `preflight`/modal-wiring
 * pieces (Waves 2-3) depend on:
 *   - `openBatch` guards against two overlapping verifies sharing one buffer
 *     (which would broadcast each other's captured transactions instead of
 *     either verifying or sending correctly).
 *   - `captureSigned` refuses to run with no batch open, and refuses a
 *     signed command with no `hash` (the request key IS the hash — without
 *     one there is nothing to report or poll).
 *   - the open -> capture -> capture -> close round trip is the exact shape
 *     a real multi-signer verify produces, and must leave `isCollecting()`
 *     false afterward so a later submit is never silently swallowed again.
 *   - `abandonBatch` is the `finally`-block safety net a thrown/cancelled
 *     verify relies on: it must clear an open batch without requiring
 *     `closeBatch()` first, and must be a no-op (never a throw) when
 *     nothing is open. Real callers gate the `finally` call on their OWN
 *     `openBatch()` having actually succeeded (never call it
 *     unconditionally) — a bare singleton has no owner, so an
 *     unconditional call would abandon a DIFFERENT, still in-flight
 *     caller's legitimately open batch.
 */
import { describe, it, expect, beforeEach } from "vitest";
import type { ICommand } from "@stoachain/kadena-stoic-legacy/types";
import {
  openBatch,
  captureSigned,
  peekBatch,
  closeBatch,
  abandonBatch,
  isCollecting,
} from "../src/zbom/execute/signedBatch.js";

/** Minimal signed command — only `hash` matters to this module. */
const signedCommand = (hash: string): ICommand =>
  ({ hash, cmd: "(+ 1 1)", sigs: [{ sig: "deadbeef" }] }) as unknown as ICommand;

describe("signedBatch", () => {
  // This `beforeEach` unconditionally resets the module singleton directly
  // — unlike a real caller's own `finally`, which gates `abandonBatch()` on
  // its own `openBatch()` having succeeded (see this file's header above) —
  // so a prior test's open/leaked batch never bleeds into the next one.
  beforeEach(() => {
    abandonBatch();
  });

  it("openBatch then openBatch again throws, so two overlapping verifies cannot share one buffer", () => {
    openBatch();
    expect(() => openBatch()).toThrow(
      "A transaction batch is already being constructed. Finish or abandon it first.",
    );
  });

  it("captureSigned with no open batch throws", () => {
    expect(isCollecting()).toBe(false);
    expect(() => captureSigned(signedCommand("abc123"))).toThrow();
  });

  it("captureSigned on a signed command with no hash throws", () => {
    openBatch();
    const noHash = { cmd: "(+ 1 1)", sigs: [{ sig: "deadbeef" }] } as unknown as ICommand;
    expect(() => captureSigned(noHash)).toThrow(
      "signed command carries no hash — cannot derive a request key",
    );
  });

  it("a normal open -> capture -> capture -> close round-trip returns both captured entries in order and leaves isCollecting() false", () => {
    openBatch();
    expect(isCollecting()).toBe(true);

    const keyOne = captureSigned(signedCommand("hash-one"));
    const keyTwo = captureSigned(signedCommand("hash-two"));
    expect(keyOne).toBe("hash-one");
    expect(keyTwo).toBe("hash-two");
    expect(peekBatch()).toHaveLength(2);

    const closed = closeBatch();
    expect(closed).toHaveLength(2);
    expect(closed[0]).toEqual({ signed: signedCommand("hash-one"), requestKey: "hash-one" });
    expect(closed[1]).toEqual({ signed: signedCommand("hash-two"), requestKey: "hash-two" });
    expect(isCollecting()).toBe(false);
  });

  it("abandonBatch after openBatch clears it without needing closeBatch first", () => {
    openBatch();
    captureSigned(signedCommand("stale-hash"));
    expect(isCollecting()).toBe(true);

    abandonBatch();
    expect(isCollecting()).toBe(false);
    // Reopening proves the stale batch was actually cleared, not merely hidden.
    openBatch();
    expect(peekBatch()).toHaveLength(0);
  });

  it("abandonBatch with nothing open is a no-op, not a throw", () => {
    expect(isCollecting()).toBe(false);
    expect(() => abandonBatch()).not.toThrow();
    expect(isCollecting()).toBe(false);
  });
});
