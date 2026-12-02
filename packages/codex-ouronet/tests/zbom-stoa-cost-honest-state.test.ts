/**
 * A MISSING STOA COST BLOCK MUST BE OBSERVABLE, NEVER A ZERO.
 *
 * Owner's diagnosis of the Kadena→Stoa rename defect, and the reason this file
 * exists: "Optional-chained JS reads are especially bad here: a renamed field
 * becomes `undefined`, `toNum(undefined)` becomes 0, and a COST RENDERS AS
 * ZERO rather than failing."
 *
 * A silent zero on a cost display is worse than a blank, because a user may
 * ACT on it — sign a transaction believing an operation is free. Re-pointing
 * the optional chains at `stoa-*` and leaving the `?? 0` / `?? []` coercions
 * in place reproduces the identical trap under new names, so the boundary has
 * to distinguish:
 *
 *   absent     — the INFO function genuinely has no STOA cost. STAYS SILENT.
 *   readable   — a conformant `ClientStoaCosts` block. Parse it.
 *   unreadable — a cost block IS present, under field names this build does
 *                not know. A DEFECT. Never a number.
 *
 * CAN THEY ALWAYS BE TOLD APART? Not quite, and the one ambiguous case is
 * resolved CONSERVATIVELY (silent), on this reasoning: `ClientInfo` declares
 * `stoa:object{ClientStoaCosts}` as a NON-optional field, so any
 * schema-conformant ClientInfo always carries a `stoa` key. A payload with no
 * `stoa` key AND nothing cost-shaped under another name is therefore not a
 * ClientInfo at all (a different INFO function's return shape) — not a
 * renamed field. Shouting "unreadable" there would fire on every IGNIS-only
 * read on every screen, which is a false alarm, and false alarms are how real
 * ones get ignored. Rename detection instead keys on the two signatures a
 * rename ACTUALLY produces, both of which are unambiguous and both of which
 * are asserted below:
 *
 *   1. the `stoa` key is there but none of the six canonical fields are
 *      (the INNER names moved), and
 *   2. the `stoa` key is gone but an UNEXPECTED top-level key holds something
 *      cost-shaped (the BLOCK name moved) — i.e. exactly what the 2026-08-31
 *      sweep did, seen from the far side.
 *
 * These are PURE-function tests. No reader, no network, nothing to mock.
 */

import { describe, it, expect } from "vitest";
import {
  readStoaCost,
  parseStoaChainInfo,
  parseStoaChainSplit,
} from "../src/zbom/debouncer/parseIgnisInfo.js";

/** Conformant `ClientStoaCosts` (02_IGNIS.pact `OuronetInfoV4`). */
const STOA_COSTS = {
  "stoa-discount": 0.55,
  "stoa-full": 20,
  "stoa-need": 11,
  "stoa-split": [1.1, 2.2, 3.3, 4.4],
  "stoa-targets": ["Ѻ.T1", "Ѻ.T2", "Ѻ.T3", "Ѻ.T4"],
  "stoa-text": "Elite-tier discounted.",
};

const IGNIS_COSTS = {
  "ignis-discount": 1,
  "ignis-full": 3,
  "ignis-need": 3,
  "ignis-text": "IGNIS note.",
};

describe("readStoaCost — a conformant block is readable", () => {
  it("reports `readable` and the chain's real figures", () => {
    const r = readStoaCost({ ignis: IGNIS_COSTS, stoa: STOA_COSTS, output: [] });
    expect(r.status).toBe("readable");
    expect(r.need).toBe(11);
    expect(r.full).toBe(20);
    expect(r.discount).toBe(0.55);
    expect(r.text).toBe("Elite-tier discounted.");
    expect(r.targets).toEqual(["Ѻ.T1", "Ѻ.T2", "Ѻ.T3", "Ѻ.T4"]);
    expect(r.reason).toBeNull();
  });

  it("preserves the split BOTH raw and normalized", () => {
    const r = readStoaCost({ stoa: STOA_COSTS });
    // `splitRaw` keeps the chain's own values untouched — these become
    // `coin.TRANSFER` amounts, and a lossy round-trip here is money.
    expect(r.splitRaw).toEqual([1.1, 2.2, 3.3, 4.4]);
    expect(r.split).toEqual(["1.1", "2.2", "3.3", "4.4"]);
  });

  it("unwraps the dirty-read envelope and Pact `{ decimal }` values", () => {
    const r = readStoaCost({
      result: { data: { stoa: { "stoa-need": { decimal: "11.0" }, "stoa-full": "20" } } },
    });
    expect(r.status).toBe("readable");
    expect(r.need).toBe(11);
    expect(r.full).toBe(20);
  });

  it("a genuinely FREE operation reads as readable zero — not as a defect", () => {
    const r = readStoaCost({ stoa: { ...STOA_COSTS, "stoa-need": 0, "stoa-full": 0 } });
    expect(r.status).toBe("readable");
    expect(r.need).toBe(0);
  });
});

describe("readStoaCost — absent BY DESIGN stays silent", () => {
  it("an IGNIS-only INFO has no STOA cost and is not a defect", () => {
    const r = readStoaCost({ "pre-text": ["x"], ignis: IGNIS_COSTS, output: [] });
    expect(r.status).toBe("absent");
    expect(r.reason).toBeNull();
  });

  it("a read that has not settled is absent, not unreadable (the loading state owns it)", () => {
    expect(readStoaCost(null).status).toBe("absent");
    expect(readStoaCost(undefined).status).toBe("absent");
    expect(readStoaCost({ result: { data: null } }).status).toBe("absent");
  });

  it("absent reports NULL figures, never 0 — a caller must not be able to print a cost", () => {
    const r = readStoaCost({ ignis: IGNIS_COSTS });
    expect(r.need).toBeNull();
    expect(r.full).toBeNull();
    expect(r.discount).toBeNull();
    expect(r.split).toEqual([]);
    expect(r.splitRaw).toEqual([]);
  });
});

describe("readStoaCost — present-but-unreadable is a DEFECT, loudly", () => {
  it("catches an INNER field rename: `stoa` present, none of the six canonical fields", () => {
    const r = readStoaCost({
      ignis: IGNIS_COSTS,
      stoa: { "stoa-gas-need": 11, "stoa-gas-full": 20, "stoa-gas-split": [1, 2] },
    });
    expect(r.status).toBe("unreadable");
    // The diagnostic has to name what WAS there, or the next person debugging
    // this learns nothing from it.
    expect(r.reason).toContain("stoa-gas-need");
  });

  it("catches a BLOCK rename: the 2026-08-31 sweep's own signature, seen from the far side", () => {
    // This is literally the defect this whole change fixes, with the names
    // swapped: a cost block sitting under a top-level key that is not in
    // `ClientInfo`. Under the old code this read 0; it must now be loud.
    const r = readStoaCost({
      ignis: IGNIS_COSTS,
      kadena: {
        "kadena-need": 11,
        "kadena-full": 20,
        "kadena-split": [1.1, 2.2],
        "kadena-targets": ["Ѻ.T1"],
      },
    });
    expect(r.status).toBe("unreadable");
    expect(r.reason).toContain("kadena");
  });

  it("catches a `stoa` key that is not even an object", () => {
    expect(readStoaCost({ ignis: IGNIS_COSTS, stoa: "20.0" }).status).toBe("unreadable");
    expect(readStoaCost({ ignis: IGNIS_COSTS, stoa: [] }).status).toBe("unreadable");
  });

  it("catches an EMPTY `stoa` object (the block exists and says nothing)", () => {
    expect(readStoaCost({ ignis: IGNIS_COSTS, stoa: {} }).status).toBe("unreadable");
  });

  it("NEVER coerces an unreadable block to 0 or [] — this is the whole point", () => {
    const r = readStoaCost({ stoa: { "stoa-gas-need": 11, "stoa-gas-full": 20 } });
    expect(r.need).toBeNull();
    expect(r.full).toBeNull();
    expect(r.discount).toBeNull();
    expect(r.split).toEqual([]);
    expect(r.splitRaw).toEqual([]);
    expect(r.targets).toEqual([]);
  });

  it("does not mistake the `let*` wrapper's own `receivers`/`info` keys for a renamed block", () => {
    // `ouroSelectorReads`/`deployApiKey`/`dualLinkOps` all wrap the INFO read
    // in `{ "info": info, "receivers": receivers }`. Those keys are OURS and
    // must never trip the unknown-sibling detector.
    const r = readStoaCost({ stoa: STOA_COSTS, receivers: ["k:a"], output: [] });
    expect(r.status).toBe("readable");
  });

  it("a non-cost-shaped extra key is not a false alarm", () => {
    // Only something that looks like a cost block counts. An unrelated extra
    // field must not blank a working cost display.
    const r = readStoaCost({ stoa: STOA_COSTS, "some-metadata": { "a-name": "x" } });
    expect(r.status).toBe("readable");
  });
});

describe("the legacy parsers carry the same status, so no consumer can read a cost blind", () => {
  it("parseStoaChainInfo reports status alongside its figures", () => {
    expect(parseStoaChainInfo({ stoa: STOA_COSTS }).status).toBe("readable");
    expect(parseStoaChainInfo({ ignis: IGNIS_COSTS }).status).toBe("absent");
    expect(parseStoaChainInfo({ stoa: { "stoa-gas-need": 1 } }).status).toBe("unreadable");
  });

  it("parseStoaChainInfo leaves its figures NULL when unreadable", () => {
    const p = parseStoaChainInfo({ stoa: { "stoa-gas-need": 11 } });
    expect(p.stoaChainNeed).toBeNull();
    expect(p.stoaChainFull).toBeNull();
  });

  it("parseStoaChainSplit reports status and emits NO transfer legs when unreadable", () => {
    const p = parseStoaChainSplit({
      receivers: ["k:a", "k:b"],
      stoa: { "stoa-gas-split": [1, 2] },
    });
    expect(p.status).toBe("unreadable");
    // Receivers without amounts must not become transfers. The execute glue
    // already refuses on an empty split; it must stay empty here.
    expect(p.amounts).toEqual([]);
  });
});
