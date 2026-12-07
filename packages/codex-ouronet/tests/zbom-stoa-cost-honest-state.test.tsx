/**
 * RENDERED proof of the honest state: when the chain returns a STOA cost block
 * this build cannot parse, the screen SAYS SO. It does not print a zero, and
 * it does not blank or crash.
 *
 * This is the half of the Kadena→Stoa fix that is not the rename. The rename
 * alone leaves the trap armed for the next upstream sweep: a renamed field
 * becomes `undefined`, `toNum(undefined)` is 0, and a cost renders as FREE —
 * which a user may act on. So the three states are rendered differently:
 *
 *   absent     → nothing at all (most INFO reads are IGNIS-only; a banner
 *                here would be a false alarm on every one of them)
 *   readable   → the figure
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
  STOA_COST_UNREADABLE_NOTE,
  STOA_COST_UNREADABLE_SHORT,
  STOA_COST_UNREADABLE_BLOCKER,
} from "../src/zbom/debouncer/parseIgnisInfo.js";

import { FunctionInfoZone } from "../src/zbom/cfm/FunctionInfoZone.js";
import RegisterStoicTagModal from "../src/zbom/modals/RegisterStoicTagModal.js";
import ActivateStandardAccountModal from "../src/zbom/modals/ActivateStandardAccountModal.js";

afterEach(() => cleanup());

const IGNIS_COSTS = {
  "ignis-discount": 1,
  "ignis-full": 3,
  "ignis-need": 3,
  "ignis-text": "IGNIS note.",
};

/** A conformant STOA block — the control. */
const STOA_COSTS = {
  "stoa-discount": 0.55,
  "stoa-full": 20,
  "stoa-need": 11,
  "stoa-split": [1.1, 2.2, 3.3, 4.4],
  "stoa-targets": ["Ѻ.T1", "Ѻ.T2", "Ѻ.T3", "Ѻ.T4"],
  "stoa-text": "Elite-tier discounted.",
};

/** THE NEXT RENAME: a cost block that is unmistakably present, under names
 *  this build does not know. Every figure a consumer wants is in here and
 *  every one of them is unreachable. */
const UNREADABLE_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: IGNIS_COSTS,
  stoa: {
    "stoa-gas-need": 11,
    "stoa-gas-full": 20,
    "stoa-gas-split": [1.1, 2.2, 3.3, 4.4],
    "stoa-gas-targets": ["Ѻ.T1"],
  },
  output: [],
};

const READABLE_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: IGNIS_COSTS,
  stoa: STOA_COSTS,
  output: [],
};

const IGNIS_ONLY_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: IGNIS_COSTS,
  output: [],
};

const RECEIVERS = ["k:aa", "k:bb", "k:cc", "k:dd"];

/** Installed per test; `infoFixture` decides what the chain "returns". */
let infoFixture: unknown = UNREADABLE_INFO;
beforeEach(() => {
  infoFixture = UNREADABLE_INFO;
  setPactReader(async (code: string) => ({
    result: {
      status: "success",
      data: code.includes("(let*") ? { info: infoFixture, receivers: RECEIVERS } : infoFixture,
    },
  }));
});

// ── Codex fixture ────────────────────────────────────────────────────────────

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

/** See the sibling rename spec: ZbomLayout mounts a mobile AND a desktop copy
 *  of each Zone 2 input, the second one render later. Fire on all of them. */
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

// ── FunctionInfoZone ─────────────────────────────────────────────────────────

describe("FunctionInfoZone — an unreadable STOA block is observable, not zero", () => {
  it("says so in words instead of rendering a cost", async () => {
    await mount(<FunctionInfoZone label="unreadable" fetcher={async () => UNREADABLE_INFO} />);
    await waitFor(() => expect(screen.getByText(STOA_COST_UNREADABLE_NOTE)).toBeDefined());
    // The trap: `toNum(undefined)` → 0 → StoaChainCostDisplay's `isFree`
    // branch → the word "Free" on a 20-STOA operation.
    expect(screenText()).not.toContain("Free");
    expect(screenText()).not.toContain("0 STOA");
    expect(screen.queryByLabelText("STOA")).toBeNull();
  });

  it("does NOT blank the rest of the screen — the readable parts still render", async () => {
    await mount(<FunctionInfoZone label="unreadable" fetcher={async () => UNREADABLE_INFO} />);
    await waitFor(() => expect(screen.getByText(STOA_COST_UNREADABLE_NOTE)).toBeDefined());
    // An honest "could not read" state beats both a zero and a crash.
    expect(screen.getByText("3 IGNIS")).toBeDefined();
    expect(screen.getByText("Pre.")).toBeDefined();
    expect(screen.getByText("Post.")).toBeDefined();
    expect(screenText()).not.toContain("No data returned");
  });

  it("stays SILENT when the INFO has no STOA cost by design (no false alarm)", async () => {
    await mount(<FunctionInfoZone label="ignis-only" fetcher={async () => IGNIS_ONLY_INFO} />);
    await waitFor(() => expect(screen.getByText("3 IGNIS")).toBeDefined());
    expect(screen.queryByText(STOA_COST_UNREADABLE_NOTE)).toBeNull();
  });

  it("stays SILENT on a conformant block and shows the figure", async () => {
    await mount(<FunctionInfoZone label="readable" fetcher={async () => READABLE_INFO} />);
    await waitFor(() => expect(screen.getByText("11 STOA")).toBeDefined());
    expect(screen.queryByText(STOA_COST_UNREADABLE_NOTE)).toBeNull();
  });
});

// ── A blockerReason screen: Add StoicTag ─────────────────────────────────────

describe("Add StoicTag — an unreadable cost refuses to become a signable zero", () => {
  it("shows the honest state in the cost row instead of a figure", async () => {
    await mount(
      <RegisterStoicTagModal open onClose={() => {}} account={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await type("type your StoicTag…", "Ionel");
    await waitFor(() => expect(screen.getAllByText(STOA_COST_UNREADABLE_SHORT).length).toBeGreaterThan(0));
    expect(screenText()).not.toContain("0 STOA");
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
    const labels = await waitFor(() => screen.getAllByText(STOA_COST_UNREADABLE_BLOCKER));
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
    await waitFor(() => expect(screen.getAllByText("20 STOA").length).toBeGreaterThan(0));
    expect(screen.queryByText(STOA_COST_UNREADABLE_BLOCKER)).toBeNull();
  });
});

// ── A canExecute-only screen: Spawn Standard Account ────────────────────────

describe("Spawn Standard Account — an unreadable cost blocks the spawn", () => {
  it("shows the honest banner rather than a `need ≥ 0` that reads as free", async () => {
    await mount(
      <ActivateStandardAccountModal open onClose={() => {}} ouroAccount={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    // Both this screen's own banner AND its embedded INFO zone say it — hence
    // getAllByText. Either alone would be enough for the user; both is what
    // the two independent consumers of the boundary produce.
    await waitFor(() => expect(screen.getAllByText(STOA_COST_UNREADABLE_NOTE).length).toBeGreaterThan(0));
    expect(screen.getAllByText(STOA_COST_UNREADABLE_NOTE).some((e) => e.tagName === "P")).toBe(true);
    // This screen's old failure mode: `?? 0` made the requirement 0, so
    // "Insufficient STOA" never fired and Activate looked ready to go.
    expect(screenText()).not.toContain("/ 0 required");
  });

  it("disables Activate — we do not sign a payment whose amounts we could not read", async () => {
    await mount(
      <ActivateStandardAccountModal open onClose={() => {}} ouroAccount={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await waitFor(() => expect(screen.getAllByText(STOA_COST_UNREADABLE_NOTE).length).toBeGreaterThan(0));
    const button = screen.getAllByText("Activate")[0].closest("button");
    expect(button).not.toBeNull();
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});
