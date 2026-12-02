/**
 * The IGNIS cost block's validating boundary — `readIgnisCost`.
 *
 * WHY THIS EXISTS AT ALL. The STOA half of `ClientInfo` was already fixed and
 * boundaried after the 2026-08-31 upstream sweep renamed `kadena-*` →
 * `stoa-*` and five preview screens read the old names through optional
 * chains. The IGNIS half was NOT renamed, so it works today — and it is
 * written in exactly the shape that made the STOA break silent:
 *
 *     const ignisNeed = toNum(data?.ignis?.["ignis-need"]);   // undefined → 0
 *
 * `toNum(undefined)` is `0`, and `0` is the one cost value the UI renders as
 * the WORD "Free". So the day `ClientIgnisCosts` is swept the same way, every
 * IGNIS cost renders as free and — on the screens where the cost gates
 * signing — a transaction becomes signable with amounts nobody read. That is
 * not hypothetical: the same sweep that renamed `ClientStoaCosts` also renamed
 * the `kadena-konto` COLUMN, caused a mainnet outage, and was reverted
 * (`01_DALOS.pact:853-869`).
 *
 * `ClientIgnisCosts` (02_IGNIS.pact:173-178) is exactly four fields:
 * `ignis-discount / ignis-full / ignis-need / ignis-text`, and `ClientInfo`
 * declares `ignis:object{ClientIgnisCosts}` NON-optional.
 *
 * THE DISCRIMINATION mirrors `readStoaCost` field for field:
 *
 *   absent      no `ignis` and nothing cost-shaped elsewhere ⇒ this payload is
 *               another function's return shape, not a rename. SILENT, because
 *               shouting here would fire on every non-ClientInfo read and
 *               false alarms are how real ones get ignored.
 *   readable    a conformant block. Parse it — INCLUDING a genuine `0`.
 *   unreadable  a cost block IS present under names this build does not know.
 *               Figures stay `null`; no consumer can print a figure it never
 *               read.
 *
 * NO `vi.mock` OF ANY CHAIN MODULE and no reader installed: every assertion
 * here is on a pure function over a literal payload, so nothing in this file
 * can reach a node.
 */

import { describe, it, expect } from "vitest";

import {
  readIgnisCost,
  parseIgnisInfo,
  IGNIS_COST_UNREADABLE_NOTE,
  IGNIS_COST_UNREADABLE_SHORT,
  IGNIS_COST_UNREADABLE_BLOCKER,
  readStoaCost,
} from "../src/zbom/debouncer/parseIgnisInfo.js";

/** `ClientIgnisCosts` exactly as `02_IGNIS.pact` declares it. */
const IGNIS_COSTS = {
  "ignis-discount": 0.55,
  "ignis-full": 20.0,
  "ignis-need": 11.0,
  "ignis-text": "Costs 11.0 IGNIS after your Elite-tier discount.",
};

/** `ClientStoaCosts`, for the payloads that carry both blocks. */
const STOA_COSTS = {
  "stoa-discount": 0.55,
  "stoa-full": 20.0,
  "stoa-need": 11.0,
  "stoa-split": [1.1, 2.2, 3.3, 4.4],
  "stoa-targets": ["Ѻ.T1", "Ѻ.T2", "Ѻ.T3", "Ѻ.T4"],
  "stoa-text": "Elite-tier discounted.",
};

const CLIENT_INFO = {
  "pre-text": ["Registers a StoicTag."],
  "post-text": ["Done."],
  ignis: IGNIS_COSTS,
  stoa: STOA_COSTS,
  output: [],
};

describe("readIgnisCost — a conformant block is readable", () => {
  it("reads all four ClientIgnisCosts fields off a real ClientInfo", () => {
    const r = readIgnisCost(CLIENT_INFO);
    expect(r.status).toBe("readable");
    expect(r.need).toBe(11.0);
    expect(r.full).toBe(20.0);
    expect(r.discount).toBe(0.55);
    expect(r.text).toBe("Costs 11.0 IGNIS after your Elite-tier discount.");
    expect(r.reason).toBeNull();
  });

  it("unwraps the @kadena/client dirty-read envelope first", () => {
    const r = readIgnisCost({ result: { status: "success", data: CLIENT_INFO } });
    expect(r.status).toBe("readable");
    expect(r.need).toBe(11.0);
  });

  it("coerces Pact decimal shapes, as the chain actually sends them", () => {
    const r = readIgnisCost({
      ignis: { ...IGNIS_COSTS, "ignis-need": { decimal: "11.0" }, "ignis-full": "20.0" },
    });
    expect(r.status).toBe("readable");
    expect(r.need).toBe(11.0);
    expect(r.full).toBe(20.0);
  });

  it("A GENUINELY FREE OPERATION STAYS FREE — `ignis-need: 0` is readable, not missing", () => {
    // The loudness must not swallow real zeros: most `INFO_*` reads on a
    // Gas-Station-covered op legitimately report 0, and that must keep
    // rendering as "Free".
    const r = readIgnisCost({
      ignis: { "ignis-discount": 1.0, "ignis-full": 0, "ignis-need": 0, "ignis-text": "Free." },
    });
    expect(r.status).toBe("readable");
    expect(r.need).toBe(0);
  });

  it("is readable on a PARTIAL block — one canonical field is enough to parse", () => {
    // Several INFO functions report only `ignis-need`. A missing sibling field
    // is not a rename, and must not blank a cost the chain did send.
    const r = readIgnisCost({ ignis: { "ignis-need": 1.0 } });
    expect(r.status).toBe("readable");
    expect(r.need).toBe(1.0);
    expect(r.full).toBeNull();
    expect(r.text).toBe("");
  });
});

describe("readIgnisCost — absent BY DESIGN stays silent", () => {
  it("a payload with no `ignis` block is not a ClientInfo, and not a defect", () => {
    const r = readIgnisCost({ stoa: STOA_COSTS, receivers: ["k:a"], output: [] });
    expect(r.status).toBe("absent");
    expect(r.reason).toBeNull();
  });

  it("a read that has not settled is absent, not unreadable (loading owns it)", () => {
    expect(readIgnisCost(null).status).toBe("absent");
    expect(readIgnisCost(undefined).status).toBe("absent");
    expect(readIgnisCost({ result: { data: null } }).status).toBe("absent");
  });

  it("absent reports NULL figures, never 0 — a caller must not print a cost", () => {
    const r = readIgnisCost({ stoa: STOA_COSTS });
    expect(r.need).toBeNull();
    expect(r.full).toBeNull();
    expect(r.discount).toBeNull();
    expect(r.text).toBe("");
  });
});

describe("readIgnisCost — present-but-unreadable is a DEFECT, loudly", () => {
  it("catches an INNER field rename: `ignis` present, none of the four fields", () => {
    const r = readIgnisCost({
      ...CLIENT_INFO,
      ignis: { "ignis-gas-need": 11, "ignis-gas-full": 20, "ignis-gas-discount": 0.55 },
    });
    expect(r.status).toBe("unreadable");
    // The diagnostic has to name what WAS there, or the next person debugging
    // this learns nothing from it.
    expect(r.reason).toContain("ignis-gas-need");
  });

  it("catches a BLOCK rename: no `ignis`, but an unexpected sibling holds the costs", () => {
    // The 2026-08-31 sweep's own signature, pointed at the IGNIS block: a cost
    // block sitting under a top-level key `ClientInfo` does not define.
    const r = readIgnisCost({
      "pre-text": ["Pre."],
      fuel: { "fuel-need": 11, "fuel-full": 20, "fuel-discount": 0.55 },
      stoa: STOA_COSTS,
      output: [],
    });
    expect(r.status).toBe("unreadable");
    expect(r.reason).toContain("fuel");
  });

  it("catches an `ignis` key that is not even an object", () => {
    expect(readIgnisCost({ ignis: "11.0" }).status).toBe("unreadable");
    expect(readIgnisCost({ ignis: [] }).status).toBe("unreadable");
  });

  it("catches an EMPTY `ignis` object (the block exists and says nothing)", () => {
    expect(readIgnisCost({ ignis: {} }).status).toBe("unreadable");
  });

  it("NEVER coerces an unreadable block to 0 — this is the whole point", () => {
    const r = readIgnisCost({ ignis: { "ignis-gas-need": 11, "ignis-gas-full": 20 } });
    expect(r.need).toBeNull();
    expect(r.full).toBeNull();
    expect(r.discount).toBeNull();
    expect(r.text).toBe("");
  });

  it("does not mistake the `let*` wrapper's own `info`/`receivers` keys for a renamed block", () => {
    // `ouroSelectorReads`/`deployApiKey`/`dualLinkOps` wrap the INFO read in
    // `{ info, receivers }`. Those keys are OURS and must never trip the
    // unknown-sibling detector.
    const r = readIgnisCost({ info: CLIENT_INFO, receivers: ["k:a", "k:b"] });
    expect(r.status).toBe("absent");
    expect(r.reason).toBeNull();
  });

  it("a non-cost-shaped extra key is not a false alarm", () => {
    const r = readIgnisCost({ ignis: IGNIS_COSTS, "some-metadata": { "a-name": "x" } });
    expect(r.status).toBe("readable");
  });
});

describe("the two boundaries judge their OWN block only", () => {
  it("a renamed STOA block does not make the IGNIS block unreadable", () => {
    const payload = {
      ignis: IGNIS_COSTS,
      kadena: { "kadena-need": 11, "kadena-full": 20, "kadena-split": [1.1, 2.2] },
    };
    expect(readIgnisCost(payload).status).toBe("readable");
    expect(readIgnisCost(payload).need).toBe(11.0);
    // …and the STOA side still reports its own defect, unchanged.
    expect(readStoaCost(payload).status).toBe("unreadable");
  });

  it("a renamed IGNIS block does not make the STOA block unreadable", () => {
    const payload = {
      fuel: { "fuel-need": 11, "fuel-full": 20, "fuel-discount": 0.55 },
      stoa: STOA_COSTS,
    };
    expect(readStoaCost(payload).status).toBe("readable");
    expect(readStoaCost(payload).need).toBe(11.0);
    expect(readIgnisCost(payload).status).toBe("unreadable");
  });
});

describe("parseIgnisInfo carries the status, so no consumer reads a cost blind", () => {
  it("reports the status alongside its figures", () => {
    expect(parseIgnisInfo(CLIENT_INFO).status).toBe("readable");
    expect(parseIgnisInfo({ stoa: STOA_COSTS }).status).toBe("absent");
    expect(parseIgnisInfo({ ignis: { "ignis-gas-need": 1 } }).status).toBe("unreadable");
  });

  it("leaves its figures NULL when unreadable, and keeps its old shape otherwise", () => {
    const p = parseIgnisInfo({ result: { data: { ignis: { "ignis-gas-need": 11 } } } });
    expect(p.ignisNeed).toBeNull();
    expect(p.ignisFull).toBeNull();
    expect(p.ignisText).toBe("");
    expect(p.reason).toContain("ignis-gas-need");

    const ok = parseIgnisInfo({ result: { data: CLIENT_INFO } });
    expect(ok.ignisNeed).toBe(11.0);
    expect(ok.ignisText).toBe("Costs 11.0 IGNIS after your Elite-tier discount.");
    expect(ok.reason).toBeNull();
  });
});

describe("the honest-state copy is exported from the boundary, not retyped per screen", () => {
  it("names IGNIS, says it could not be read, and promises nothing", () => {
    // One string, read by a test and by a user. Six consumers share it so they
    // cannot drift apart.
    expect(IGNIS_COST_UNREADABLE_NOTE).toContain("IGNIS");
    expect(IGNIS_COST_UNREADABLE_NOTE).toContain("unreadable");
    expect(IGNIS_COST_UNREADABLE_SHORT).toBe("unreadable");
    // The blocker is what a disabled Execute button says: a refusal with a
    // reason, not a silent dead button.
    expect(IGNIS_COST_UNREADABLE_BLOCKER).toContain("IGNIS");
    expect(IGNIS_COST_UNREADABLE_BLOCKER).toContain("not signing");
    // Never a figure, and never the word a free operation uses.
    expect(IGNIS_COST_UNREADABLE_NOTE).not.toContain("Free");
    expect(IGNIS_COST_UNREADABLE_BLOCKER).not.toContain("Free");
  });
});
