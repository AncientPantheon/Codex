/**
 * RENDERED proof of the IGNIS honest state: when the chain returns an IGNIS
 * cost block this build cannot parse, the screen SAYS SO. It does not print a
 * zero, it does not print the word "Free", and it does not blank or crash.
 *
 * This is the IGNIS half of the Kadena→Stoa round. The STOA half was already
 * boundaried; the IGNIS reads still WORKED, which is exactly why they were
 * worth fixing before they didn't:
 *
 *     const ignisNeed = toNum(data?.ignis?.["ignis-need"]);   // undefined → 0
 *
 * 0 is the one IGNIS value the UI renders as the WORD "Free", and on every
 * screen where the patron's IGNIS gates signing the check is
 * `(patronIgnisBalance ?? 0) >= ignisCost` — vacuously TRUE at a cost of 0. So
 * a rename would not merely mis-display the cost: it would leave Execute
 * ENABLED on a cost nobody read. The three states therefore render
 * differently:
 *
 *   absent     → nothing at all (plenty of reads are not `ClientInfo`; a
 *                banner there would be a false alarm on every one of them)
 *   readable   → the figure — INCLUDING a genuine 0, which still says "Free"
 *   unreadable → an honest "could not read" state, and EXECUTE IS BLOCKED
 *
 * The repo's standing owner rule this complies with (`docs/work/codex-id-page/
 * design.md:28-31`): "No fake/dead buttons without honest state — every
 * affordance either works or visibly, honestly says it doesn't yet." A cost of
 * 0 that is really "unknown" is the fake version of that affordance. Equally,
 * nothing here THROWS inside a render path: a blanked working screen is as
 * dishonest as a zero.
 *
 * NO `vi.mock` OF ANY CHAIN MODULE — `pactRead` defaults to the REAL NETWORK
 * and a dropped mock fails OPEN onto mainnet. Reads are injected through
 * stoa-core's `setPactReader` seam; `FunctionInfoZone` takes its reader as a
 * `fetcher` PROP.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent, act } from "@testing-library/react";
import { setPactReader } from "@stoachain/stoa-core/reads";

import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";
import type { IOuroAccount, IStoaChainSeed, SeedType } from "../src/types/entities.js";
import {
  IGNIS_COST_UNREADABLE_NOTE,
  IGNIS_COST_UNREADABLE_SHORT,
  IGNIS_COST_UNREADABLE_BLOCKER,
} from "../src/zbom/debouncer/parseIgnisInfo.js";

import { FunctionInfoZone } from "../src/zbom/cfm/FunctionInfoZone.js";
import RegisterStoicTagModal from "../src/zbom/modals/RegisterStoicTagModal.js";
import RotatePaymentKeyModal from "../src/zbom/modals/RotatePaymentKeyModal.js";

afterEach(() => cleanup());

/** A conformant `ClientIgnisCosts` — the control. */
const IGNIS_COSTS = {
  "ignis-discount": 0.55,
  "ignis-full": 20,
  "ignis-need": 11,
  "ignis-text": "Costs 11 IGNIS after your Elite-tier discount.",
};

/** A conformant `ClientStoaCosts`. Kept NON-free in every fixture so the one
 *  "Free" these specs assert on can only have come from the IGNIS row. */
const STOA_COSTS = {
  "stoa-discount": 0.55,
  "stoa-full": 20,
  "stoa-need": 11,
  "stoa-split": [1.1, 2.2, 3.3, 4.4],
  "stoa-targets": ["Ѻ.T1", "Ѻ.T2", "Ѻ.T3", "Ѻ.T4"],
  "stoa-text": "Elite-tier discounted.",
};

/** THE NEXT RENAME: an IGNIS cost block that is unmistakably present, under
 *  names this build does not know. Every figure a consumer wants is in here
 *  and every one of them is unreachable. */
const UNREADABLE_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: {
    "ignis-gas-discount": 0.55,
    "ignis-gas-full": 20,
    "ignis-gas-need": 11,
    "ignis-gas-text": "Costs 11 IGNIS.",
  },
  stoa: STOA_COSTS,
  output: [],
};

const READABLE_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: IGNIS_COSTS,
  stoa: STOA_COSTS,
  output: [],
};

/** A genuinely free operation — the Gas Station covers the IGNIS. The
 *  loudness must not swallow this: it is the common case. */
const FREE_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: { "ignis-discount": 1, "ignis-full": 0, "ignis-need": 0, "ignis-text": "No IGNIS gas." },
  stoa: STOA_COSTS,
  output: [],
};

/** No `ignis` key at all — not a `ClientInfo`, so not a rename either. */
const STOA_ONLY_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  stoa: STOA_COSTS,
  output: [],
};

const RECEIVERS = ["k:aa", "k:bb", "k:cc", "k:dd"];

/** Installed per test; `infoFixture` decides what the chain "returns".
 *  `UR_AccountSupply` is answered with a HEALTHY patron balance on purpose: an
 *  unparseable balance would make `insufficientIgnis` fire and a spec could
 *  then pass on the wrong blocker. */
let infoFixture: unknown = UNREADABLE_INFO;
beforeEach(() => {
  infoFixture = UNREADABLE_INFO;
  setPactReader(async (code: string) => ({
    result: {
      status: "success",
      data: code.includes("UR_AccountSupply")
        ? { decimal: "500.0" }
        : code.includes("(let*")
          ? { info: infoFixture, receivers: RECEIVERS }
          : infoFixture,
    },
  }));
});

// ── Codex fixture (mirrors the STOA sibling spec's) ──────────────────────────

const KEY_0 = "3c".repeat(32);
const KEY_1 = "4d".repeat(32);

const SEED: IStoaChainSeed = {
  id: "cw-1",
  name: "Seed",
  seedType: "bip44" as SeedType,
  version: "1",
  index: 0,
  secret: "s",
  main: "m",
  isPrime: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  accounts: [
    { index: 0, publicKey: KEY_0, derivationPath: "m/0" },
    { index: 1, publicKey: KEY_1, derivationPath: "m/1" },
  ],
};

function acct(over: Partial<IOuroAccount> & { id: string; address: string }): IOuroAccount {
  return {
    name: undefined,
    version: "1.0",
    isSmart: false,
    guard: { pred: "keys-all", keys: [KEY_1] },
    stoaChainLedger: null,
    publicKey: "",
    secret: "",
    backup: "",
    ...over,
  };
}

const PATRON = acct({ id: "a-patron", address: "Ѻ.PATRON", name: "Patron", isActive: true });
const STANDARD = acct({ id: "a-std", address: "Ѻ.NEWACCOUNT", name: "Fresh", isActive: false });
const ACCOUNTS: IOuroAccount[] = [PATRON, STANDARD];

async function mount(node: React.ReactElement): Promise<void> {
  const a = new MemoryCodexAdapter("dev");
  await a.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: ACCOUNTS,
    kadenaSeeds: [SEED],
    uiSettings: {
      ...DEFAULT_UI_SETTINGS,
      zbomZone0: true,
      zbomZone1: true,
      zbomZone2: true,
      zbomZone3: true,
      infoZoneOpen: true,
    },
  });
  render(<CodexProvider adapter={a}>{node}</CodexProvider>);
}

function screenText(): string {
  return document.body.textContent ?? "";
}

/** See the sibling STOA spec: ZbomLayout mounts a mobile AND a desktop copy of
 *  each Zone 2 input, the second one rendering later. Fire on all of them. */
async function type(placeholder: string, value: string): Promise<void> {
  const selector = `input[placeholder="${placeholder}"]`;
  await waitFor(() => {
    if (!document.querySelector(selector)) throw new Error(`no input with placeholder "${placeholder}"`);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  for (const el of Array.from(document.querySelectorAll(selector)) as HTMLInputElement[]) {
    await act(async () => { fireEvent.change(el, { target: { value } }); });
  }
}

// ── FunctionInfoZone — the INFO cost row every CFM screen embeds ─────────────

describe("FunctionInfoZone — an unreadable IGNIS block is observable, not zero", () => {
  it("says so in words instead of rendering a cost", async () => {
    await mount(<FunctionInfoZone label="unreadable" fetcher={async () => UNREADABLE_INFO} />);
    await waitFor(() => expect(screen.getByText(IGNIS_COST_UNREADABLE_NOTE)).toBeDefined());
    // The trap: `toNum(undefined)` → 0 → IgnisCostDisplay's `isFree` branch →
    // the word "Free" on an 11-IGNIS operation.
    expect(screenText()).not.toContain("Free");
    expect(screenText()).not.toContain("0 IGNIS");
  });

  it("does NOT blank the rest of the screen — the readable parts still render", async () => {
    await mount(<FunctionInfoZone label="unreadable" fetcher={async () => UNREADABLE_INFO} />);
    await waitFor(() => expect(screen.getByText(IGNIS_COST_UNREADABLE_NOTE)).toBeDefined());
    // An honest "could not read" state beside a still-working sibling column
    // beats both a zero and a crash.
    expect(screen.getByText("11 STOA")).toBeDefined();
    expect(screen.getByText("Pre.")).toBeDefined();
    expect(screen.getByText("Post.")).toBeDefined();
    expect(screenText()).not.toContain("No data returned");
  });

  it("shows the real figures on a conformant block, and stays silent", async () => {
    await mount(<FunctionInfoZone label="readable" fetcher={async () => READABLE_INFO} />);
    await waitFor(() => expect(screen.getByText("11 IGNIS")).toBeDefined());
    expect(screen.getByText("11 STOA")).toBeDefined();
    expect(screen.queryByText(IGNIS_COST_UNREADABLE_NOTE)).toBeNull();
  });

  it("A GENUINELY FREE OPERATION STILL SAYS FREE — the loudness swallows no real zeros", async () => {
    await mount(<FunctionInfoZone label="free" fetcher={async () => FREE_INFO} />);
    await waitFor(() => expect(screen.getByText("Free")).toBeDefined());
    expect(screen.queryByText(IGNIS_COST_UNREADABLE_NOTE)).toBeNull();
  });

  it("stays SILENT when the payload carries no IGNIS block at all (no false alarm)", async () => {
    await mount(<FunctionInfoZone label="stoa-only" fetcher={async () => STOA_ONLY_INFO} />);
    await waitFor(() => expect(screen.getByText("11 STOA")).toBeDefined());
    expect(screen.queryByText(IGNIS_COST_UNREADABLE_NOTE)).toBeNull();
    expect(screenText()).not.toContain("IGNIS");
  });
});

// ── A blockerReason screen: Add StoicTag ─────────────────────────────────────

describe("Add StoicTag — an unreadable IGNIS cost refuses to become a signable zero", () => {
  it("shows the honest state in the patron spend row instead of \"Free\"", async () => {
    await mount(
      <RegisterStoicTagModal open onClose={() => {}} account={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await type("type your StoicTag…", "Ionel");
    // The STOA block in this fixture is conformant, so the only "unreadable"
    // on screen is the IGNIS one.
    await waitFor(() => expect(screen.getAllByText(IGNIS_COST_UNREADABLE_SHORT).length).toBeGreaterThan(0));
    expect(screenText()).not.toContain("Free");
    expect(screenText()).not.toContain("0 IGNIS");
  });

  it("names the reason on the Execute button and disables it", async () => {
    await mount(
      <RegisterStoicTagModal open onClose={() => {}} account={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await type("type your StoicTag…", "Ionel");
    // The button label IS the blocker reason on this screen — the user is told
    // why, not just stopped. `getAllByText` (not `getByText`): the "Verify
    // without sending" control (docs/work/zbom-verify-without-sending/)
    // shares the SAME blocker reason as its own disabled label/title, so
    // more than one element can legitimately carry this exact text now —
    // every one of them must still sit inside a disabled button.
    const labels = await waitFor(() => screen.getAllByText(IGNIS_COST_UNREADABLE_BLOCKER));
    // Exactly two: the Execute CTA and the Verify CTA. Pinning the count (not
    // just >0) catches either one losing its honest-state label — a loose
    // lower bound would still pass if only one of the two kept working.
    expect(labels.length).toBe(2);
    for (const label of labels) {
      const button = label.closest("button");
      expect(button).not.toBeNull();
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }

    // Specifically the EXECUTE button, not just "some disabled button
    // somewhere" — `ZbomLayout`'s `ExecuteZone` button carries
    // `data-testid="zbom-execute-button"` (matching that file's own
    // `papyrus-badge*` test-id convention); the Verify CTA (`SigningZone`)
    // has no test-id at all. A regression that broke only the Execute
    // button's labeling — while Verify kept working via the same
    // `blockerReason` wiring — would leave this `undefined` even though the
    // loop above still passes.
    const executeButton = screen.getByTestId("zbom-execute-button");
    expect(labels.map((label) => label.closest("button"))).toContain(executeButton);
    expect((executeButton as HTMLButtonElement).disabled).toBe(true);
  });

  it("a conformant block on the same screen is NOT blocked by this reason", async () => {
    infoFixture = READABLE_INFO;
    await mount(
      <RegisterStoicTagModal open onClose={() => {}} account={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await type("type your StoicTag…", "Ionel");
    await waitFor(() => expect(screen.getAllByText("11 IGNIS").length).toBeGreaterThan(0));
    expect(screen.queryByText(IGNIS_COST_UNREADABLE_BLOCKER)).toBeNull();
  });
});

// ── A canExecute-only screen: Rotate Payment Key ─────────────────────────────
//
// This screen gates on `hasEnoughIgnis = (patronIgnisBalance ?? 0) >=
// ignisCost` and NOTHING else about the amount — the exact hole the STOA round
// found in both Activate modals. At a silent cost of 0 that comparison is
// true for any balance, so Rotate stayed ENABLED.

describe("Rotate Payment Key — an unreadable IGNIS cost blocks the rotation", () => {
  it("disables Rotate and says why on the button", async () => {
    await mount(
      <RotatePaymentKeyModal open onClose={() => {}} account={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    const label = await waitFor(() => screen.getAllByText(IGNIS_COST_UNREADABLE_BLOCKER)[0]);
    const button = label.closest("button");
    expect(button).not.toBeNull();
    expect((button as HTMLButtonElement).disabled).toBe(true);
    // Not "Free", and not a figure either — the patron row says it plainly.
    expect(screenText()).not.toContain("Free");
  });

  it("a conformant block on the same screen is NOT blocked by this reason", async () => {
    infoFixture = READABLE_INFO;
    await mount(
      <RotatePaymentKeyModal open onClose={() => {}} account={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await waitFor(() => expect(screen.getAllByText("11 IGNIS").length).toBeGreaterThan(0));
    expect(screen.queryByText(IGNIS_COST_UNREADABLE_BLOCKER)).toBeNull();
    expect(screen.getAllByText("Rotate Payment Key").length).toBeGreaterThan(0);
  });
});
