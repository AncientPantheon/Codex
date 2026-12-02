/**
 * The §5 migration gate's IGNIS costs — the one IGNIS read that is not a cost
 * DISPLAY.
 *
 * `PendingKeyChangesSection`'s `readPreconditionFacts` reads both rotations'
 * `ignis-need` and hands them to `checkMigrationPreconditions`, whose whole
 * job is "a chain that dies at step 7 of 20 for a reason knowable at step 0 is
 * a bug" (`migrationChain.ts` design §5). The check is
 *
 *     if (ignisNeed > 0 && ignisHeld < ignisNeed) → refuse
 *
 * so a cost that silently reads as 0 does not merely mis-display: it switches
 * the gas gate OFF for the whole press, and the chain then dies at the
 * rotation it was supposed to refuse before the first transaction.
 *
 * Unlike every other IGNIS consumer this is NOT a render path, so the honest
 * state here is a REFUSAL rather than a word on a screen: `ignisNeedOf` throws,
 * `readPreconditionFacts` runs before anything is submitted (`engine.ts` step
 * 2, above the toast), and the press's own `catch` reports it as "The chain
 * could not be run". That is the same shape as this file's
 * `keyMissingMessage`: "Thrown, not returned — the engine turns a throw into a
 * halt that names the step, and nothing is submitted."
 *
 * NO `vi.mock` OF ANY CHAIN MODULE and no reader installed: `ignisNeedOf` is a
 * pure function over a payload the caller already read.
 */

import { describe, it, expect } from "vitest";

import { ignisNeedOf } from "../src/ui/settings/PendingKeyChangesSection.js";
import { IGNIS_COST_UNREADABLE_BLOCKER } from "../src/zbom/debouncer/parseIgnisInfo.js";

const IGNIS_COSTS = {
  "ignis-discount": 1.0,
  "ignis-full": 2.0,
  "ignis-need": 2.0,
  "ignis-text": "Costs 2.0 IGNIS.",
};

describe("ignisNeedOf — the gas gate's input", () => {
  it("reads the real cost, including the Pact decimal shape", () => {
    expect(ignisNeedOf({ ignis: IGNIS_COSTS })).toBe(2.0);
    expect(ignisNeedOf({ ignis: { "ignis-need": { decimal: "11.5" } } })).toBe(11.5);
  });

  it("a genuinely free rotation contributes 0, as it must", () => {
    // `sumIgnisNeed` adds this up; a free step has to add nothing, and that
    // zero must stay available to the gate.
    expect(ignisNeedOf({ ignis: { ...IGNIS_COSTS, "ignis-need": 0 } })).toBe(0);
  });

  it("an INFO read that failed contributes 0 — the caller already catches to null", () => {
    // `readPreconditionFacts` does `.catch(() => null)` on both INFO reads, so
    // `null` here means "could not read the chain", which other §5 facts and
    // the engine's own failures own. It must not be re-reported as a rename.
    expect(ignisNeedOf(null)).toBe(0);
    expect(ignisNeedOf(undefined)).toBe(0);
    expect(ignisNeedOf({ "pre-text": ["x"] })).toBe(0);
  });

  it("REFUSES to report a number for a cost block it could not parse", () => {
    // The whole point: no silent 0, because a 0 here disables the gas gate for
    // the entire press.
    expect(() =>
      ignisNeedOf({ ignis: { "ignis-gas-need": 2.0, "ignis-gas-full": 2.0 } }),
    ).toThrow(IGNIS_COST_UNREADABLE_BLOCKER);
  });

  it("names the block it could not read, so the refusal is actionable", () => {
    let message = "";
    try {
      ignisNeedOf({ ignis: { "ignis-gas-need": 2.0, "ignis-gas-full": 2.0 } });
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    expect(message).toContain("ignis-gas-need");
    // And it says what was NOT done — the press reports this verbatim.
    expect(message).toContain("Nothing was submitted");
  });
});
