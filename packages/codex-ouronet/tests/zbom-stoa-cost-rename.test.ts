/**
 * The Kadena→Stoa `ClientStoaCosts` rename — Pact-side and parser-side.
 *
 * The live `OuronetInfoV4.ClientInfo` interface
 * (`OuroborosNetwork/_onchain/Ouronet/1_SOVEREIGN/STAGE_01/2_Core/02_IGNIS.pact`)
 * is:
 *
 *     pre-text:[string]  post-text:[string]
 *     ignis:object{ClientIgnisCosts}
 *     stoa:object{ClientStoaCosts}
 *     output:list
 *
 * There is NO `kadena` key, and `ClientStoaCosts` is exactly
 * `stoa-discount / stoa-full / stoa-need / stoa-split / stoa-targets /
 * stoa-text` — a 1:1 rename of the former `kadena-*` set (the 2026-08-31
 * KDA→STOA sweep, 0b0ad318; safe for THIS schema precisely because it backs
 * no table, per `01_DALOS.pact`'s own post-outage note at the reverted
 * `kadena-konto` COLUMN).
 *
 * WHY THESE TESTS MATTER: each of the five `let*` composites below reads
 * `(at "kadena-targets" (at "kadena" info))`. `(at "kadena" info)` throws on
 * a key that is not in the object, which fails the WHOLE `let*` — so the read
 * returns nothing and five preview screens (Add StoicTag, Spawn Standard,
 * Spawn Smart, Deploy API Key, Rename Dual Lane) report "No data returned —
 * chain may have rejected the call". A regression here does not degrade a
 * figure; it blanks the screen.
 *
 * NO `vi.mock` OF ANY CHAIN MODULE. `pactRead` defaults to the REAL NETWORK,
 * so a dropped mock would fail OPEN onto mainnet. Reads here go through
 * stoa-core's own `setPactReader` DEPENDENCY-INJECTION seam (the same seam
 * `ouronet-execute-wiring.test.ts` uses): a fixture reader is installed before
 * every test, so no code path in this file can reach a node.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { setPactReader } from "@stoachain/stoa-core/reads";

import {
  getRegisterStoicTagInfoLive,
  getDeployStandardAccountInfoLive,
  getDeploySmartAccountInfoLive,
} from "../src/zbom/ouroSelectorReads.js";
import { getDeployApiKeyInfo } from "../src/zbom/pythia/deployApiKey.js";
import { getRenameDualLaneInfo } from "../src/zbom/pythia/dualLinkOps.js";
import {
  parseStoaChainInfo,
  parseStoaChainSplit,
} from "../src/zbom/debouncer/parseIgnisInfo.js";

// ── The real ClientInfo shape, as mainnet returns it ─────────────────────────

/** `ClientStoaCosts` exactly as `02_IGNIS.pact` declares it. The split is the
 *  chain's own 10/20/30/40 discount-applied division of `stoa-full`, NOT an
 *  equal share — so the four amounts must survive index-aligned and distinct. */
export const STOA_COSTS = {
  "stoa-discount": 0.55,
  "stoa-full": 20.0,
  "stoa-need": 11.0,
  "stoa-split": [1.1, 2.2, 3.3, 4.4],
  "stoa-targets": ["Ѻ.T1", "Ѻ.T2", "Ѻ.T3", "Ѻ.T4"],
  "stoa-text": "Costs 11.0 STOA after your Elite-tier discount.",
} as const;

export const CLIENT_INFO = {
  "pre-text": ["Registers a StoicTag."],
  "post-text": ["Done."],
  ignis: {
    "ignis-discount": 1.0,
    "ignis-full": 2.0,
    "ignis-need": 2.0,
    "ignis-text": "Costs 2.0 IGNIS.",
  },
  stoa: STOA_COSTS,
  output: [],
} as const;

const RECEIVERS = ["k:aa", "k:bb", "k:cc", "k:dd"];

/** Installs a fixture reader that captures the Pact code and answers with the
 *  `let*` composite's own return shape. Never touches the network. */
function fixtureReader(): { codes: string[] } {
  const captured: { codes: string[] } = { codes: [] };
  setPactReader(async (code: string) => {
    captured.codes.push(code);
    return {
      result: {
        status: "success",
        data: { info: CLIENT_INFO, receivers: RECEIVERS },
      },
    };
  });
  return captured;
}

let captured: { codes: string[] };
beforeEach(() => {
  captured = fixtureReader();
});

// ── The five `let*` composites ───────────────────────────────────────────────

/** Every INFO composite that resolves the STOA split targets. `run` performs
 *  the read with valid args so the builder actually emits its code. */
const COMPOSITES: Array<{ name: string; run: () => Promise<unknown> }> = [
  {
    name: "getRegisterStoicTagInfoLive (Add StoicTag)",
    run: () => getRegisterStoicTagInfoLive("Ѻ.PATRON", "Ionel", "Ѻ.ACCOUNT"),
  },
  {
    name: "getDeployStandardAccountInfoLive (Spawn Standard Account)",
    run: () => getDeployStandardAccountInfoLive("Ѻ.ACCOUNT"),
  },
  {
    name: "getDeploySmartAccountInfoLive (Spawn Smart Account)",
    run: () => getDeploySmartAccountInfoLive("Σ.ACCOUNT"),
  },
  {
    name: "getDeployApiKeyInfo (Deploy API Key)",
    run: () =>
      getDeployApiKeyInfo({
        patron: "Ѻ.PATRON",
        ownerAccount: "Ѻ.OWNER",
        apolloAccount: "₱.APOLLO",
        publicKey: "PUBKEY",
      }),
  },
  {
    name: "getRenameDualLaneInfo (Rename Dual Lane)",
    run: () =>
      getRenameDualLaneInfo({
        patron: "Ѻ.PATRON",
        dualLinkKey: "₱.A|Π.B",
        newName: "NewLane",
      }),
  },
];

describe("the five INFO `let*` composites address the STOA cost block", () => {
  for (const { name, run } of COMPOSITES) {
    it(`${name} maps UR_AccountStoa over (at "stoa-targets" (at "stoa" info))`, async () => {
      await run();
      expect(captured.codes).toHaveLength(1);
      expect(captured.codes[0]).toContain(`(at "stoa-targets" (at "stoa" info))`);
    });

    it(`${name} emits no "kadena" field reference at all`, async () => {
      await run();
      // `kadena` is not a key of ClientInfo. `(at "kadena" info)` THROWS, which
      // fails the whole let* and blanks the screen — so the emitted code must
      // not mention it in any form.
      expect(captured.codes[0]).not.toContain("kadena");
    });

    it(`${name} returns the chain's info + receivers unchanged`, async () => {
      const out = (await run()) as { info: unknown; receivers: string[] };
      expect(out.info).toEqual(CLIENT_INFO);
      expect(out.receivers).toEqual(RECEIVERS);
    });
  }
});

// ── The parser boundary ──────────────────────────────────────────────────────

describe("parseStoaChainInfo on a real `stoa`-shaped ClientInfo", () => {
  it("reads the real figures, not zeros", () => {
    const parsed = parseStoaChainInfo(CLIENT_INFO);
    expect(parsed.stoaChainNeed).toBe(11.0);
    expect(parsed.stoaChainFull).toBe(20.0);
    expect(parsed.stoaChainDiscount).toBe(0.55);
    expect(parsed.stoaChainText).toBe(STOA_COSTS["stoa-text"]);
  });

  it("unwraps the @kadena/client dirty-read envelope first", () => {
    const parsed = parseStoaChainInfo({ result: { data: CLIENT_INFO } });
    expect(parsed.stoaChainNeed).toBe(11.0);
  });

  it("coerces Pact `{ decimal }` representations", () => {
    const parsed = parseStoaChainInfo({
      stoa: { "stoa-need": { decimal: "11.0" }, "stoa-full": { decimal: "20.0" } },
    });
    expect(parsed.stoaChainNeed).toBe(11.0);
    expect(parsed.stoaChainFull).toBe(20.0);
  });
});

describe("parseStoaChainSplit on a real `stoa`-shaped ClientInfo", () => {
  it("returns the chain's four distinct split amounts index-aligned with receivers", () => {
    const split = parseStoaChainSplit({ ...CLIENT_INFO, receivers: RECEIVERS });
    expect(split.receivers).toEqual(RECEIVERS);
    // The 10/20/30/40 split of the DISCOUNTED price — an equal division, or a
    // silently-empty list, would send the wrong money.
    expect(split.amounts).toEqual(["1.1", "2.2", "3.3", "4.4"]);
  });

  it("keeps receivers and amounts the same length (one coin.TRANSFER leg each)", () => {
    const split = parseStoaChainSplit({ ...CLIENT_INFO, receivers: RECEIVERS });
    expect(split.amounts).toHaveLength(split.receivers.length);
  });
});
