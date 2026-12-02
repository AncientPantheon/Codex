/**
 * RENDERED proof that the Kadena→Stoa `ClientStoaCosts` rename reaches the
 * screen — the five Ouronet-account preview surfaces, plus the two presence
 * GATES in `FunctionInfoZone` that decide whether the STOA cost column exists
 * at all.
 *
 * WHY A RENDER TEST AND NOT A STRING TEST: a test that asserts a field name
 * changed passes while the screen stays broken. `FunctionInfoZone` reads its
 * figures from `data?.stoa?.[...]` BUT gates the whole `StoaChainCostDisplay`
 * on `data?.kadena !== undefined` — fix the field names without the gates and
 * the cost column never renders, and the fix looks like it did not work. The
 * only assertion that catches that is "the figure is on the screen".
 *
 * WHY THE FIGURES AND NOT JUST PRESENCE: `toNum(undefined)` is 0 and
 * `?? []` is an empty split, so a renamed field renders a COST OF ZERO rather
 * than failing. A user can act on a zero. So each test pins the actual numbers
 * from the fixture.
 *
 * NO `vi.mock` OF ANY CHAIN MODULE — `pactRead` defaults to the REAL NETWORK
 * and a dropped mock fails OPEN onto mainnet. The modals' chain reads are fed
 * through stoa-core's `setPactReader` DEPENDENCY-INJECTION seam, installed in
 * `beforeEach`; `FunctionInfoZone` takes its reader as a `fetcher` PROP.
 * State comes from a real `MemoryCodexAdapter` through the real
 * `<CodexProvider>`.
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

import { FunctionInfoZone } from "../src/zbom/cfm/FunctionInfoZone.js";
import RegisterStoicTagModal from "../src/zbom/modals/RegisterStoicTagModal.js";
import ActivateStandardAccountModal from "../src/zbom/modals/ActivateStandardAccountModal.js";
import ActivateSmartAccountModal from "../src/zbom/modals/ActivateSmartAccountModal.js";
import ActivateApolloPythiaKeyModal from "../src/zbom/modals/ActivateApolloPythiaKeyModal.js";
import RenameDualLaneModal from "../src/zbom/modals/RenameDualLaneModal.js";

afterEach(() => cleanup());

// ── The real ClientInfo shape (02_IGNIS.pact OuronetInfoV4) ──────────────────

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

/** A full ClientInfo — both cost blocks present. */
const CLIENT_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: IGNIS_COSTS,
  stoa: STOA_COSTS,
  output: [],
};

/** An INFO payload with NO STOA cost at all — absent BY DESIGN. The STOA
 *  column must stay silent here; an "unreadable" banner would be a false
 *  alarm on every IGNIS-only operation. */
const IGNIS_ONLY_INFO = {
  "pre-text": ["Pre."],
  "post-text": ["Post."],
  ignis: IGNIS_COSTS,
  output: [],
};

const RECEIVERS = ["k:" + "aa".repeat(32), "k:" + "bb".repeat(32), "k:" + "cc".repeat(32), "k:" + "dd".repeat(32)];

/** Every modal read in this file resolves to the `let*` composite's shape;
 *  a bare `INFO_*` read (the FunctionInfoZone fetchers) gets the info object
 *  itself. Both are answered, since one reader serves every call. */
beforeEach(() => {
  setPactReader(async (code: string) => ({
    result: {
      status: "success",
      data: code.includes("(let*")
        ? { info: CLIENT_INFO, receivers: RECEIVERS }
        : CLIENT_INFO,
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
const SMART = acct({ id: "a-smart", address: "Σ.NEWSMART", name: "FreshSmart", isSmart: true, isActive: false });
const APOLLO = acct({ id: "a-apollo", address: "₱.APOLLO", name: "Apollo", publicKey: KEY_0, isActive: false });
const ACCOUNTS: IOuroAccount[] = [PATRON, STANDARD, SMART, APOLLO];

async function adapter(): Promise<MemoryCodexAdapter> {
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
  return a;
}

async function mount(node: React.ReactElement): Promise<void> {
  render(<CodexProvider adapter={await adapter()}>{node}</CodexProvider>);
}

/** The whole rendered document's text. Every assertion below is on what a
 *  user can actually read on the screen. */
function screenText(): string {
  return document.body.textContent ?? "";
}

/** Types into a free-text Zone 2 input. Three of the five screens hold their
 *  INFO read until a required argument is typed (`tag-name`, `new-name`,
 *  INPUT III `kadena`) — so the cost cannot appear until the user supplies it,
 *  exactly as on the real screen.
 *
 *  Fires on EVERY matching input, and only after one settled tick: ZbomLayout
 *  mounts a mobile AND a desktop copy of each Zone 2 input, and the second
 *  copy appears one render after `useIsMobile` resolves. Firing on a stale
 *  single node silently does nothing (the node is already replaced), which
 *  reads exactly like the product bug this file is about. */
async function type(placeholder: string, value: string): Promise<void> {
  const selector = `input[placeholder="${placeholder}"]`;
  await waitFor(() => {
    if (!document.querySelector(selector)) throw new Error(`no input with placeholder "${placeholder}"`);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const els = Array.from(document.querySelectorAll(selector)) as HTMLInputElement[];
  for (const el of els) {
    await act(async () => { fireEvent.change(el, { target: { value } }); });
  }
}

// ── FunctionInfoZone — the two presence GATES + the figures ──────────────────

describe("FunctionInfoZone renders the STOA cost column for a `stoa`-shaped ClientInfo", () => {
  it("renders the real STOA figures beside the IGNIS ones (both-blocks gate)", async () => {
    await mount(
      <FunctionInfoZone label="INFO_CODEX|RegisterStoicTag" fetcher={async () => CLIENT_INFO} />,
    );
    // The gate that decides this column exists at all.
    await waitFor(() => expect(screen.queryByLabelText("STOA")).not.toBeNull());
    // Exact element text, not a substring of the document: "0 STOA" is a
    // substring of "20 STOA", so a document-level `not.toContain("0 STOA")`
    // would be satisfied by the very bug under test.
    expect(screen.getByText("11 STOA")).toBeDefined();  // stoa-need
    expect(screen.getByText("20")).toBeDefined();       // stoa-full, struck through
    expect(screen.getByText("55%")).toBeDefined();      // stoa-discount × 100
    // The IGNIS column must still be there — this is the "both present" branch.
    expect(screen.getByText("3 IGNIS")).toBeDefined();
  });

  it("renders the STOA column on its own when the INFO carries no `ignis` block (single-block gate)", async () => {
    await mount(
      <FunctionInfoZone label="stoa-only" fetcher={async () => ({ stoa: STOA_COSTS, output: [] })} />,
    );
    await waitFor(() => expect(screen.queryByLabelText("STOA")).not.toBeNull());
    expect(screen.getByText("11 STOA")).toBeDefined();
    expect(screenText()).not.toContain("IGNIS");
  });

  it("omits the STOA column entirely for an INFO with no STOA block (absent BY DESIGN stays silent)", async () => {
    await mount(
      <FunctionInfoZone label="ignis-only" fetcher={async () => IGNIS_ONLY_INFO} />,
    );
    await waitFor(() => expect(screenText()).toContain("3 IGNIS"));
    expect(screen.queryByLabelText("STOA")).toBeNull();
    expect(screenText()).not.toContain("STOA");
  });
});

// ── The five preview screens — the cost figure a user acts on ───────────────

describe("the five preview screens show the chain's real STOA cost", () => {
  it("Add StoicTag (RegisterStoicTagModal) shows stoa-full, not 0", async () => {
    await mount(
      <RegisterStoicTagModal open onClose={() => {}} account={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await type("type your StoicTag…", "Ionel");
    // The Zone 1 cost row — `${stoaCost} STOA`, exact element text.
    await waitFor(() => expect(screen.getAllByText("20 STOA").length).toBeGreaterThan(0));
    // And the four `stoa-split` legs reached Zone 3 as real coin.TRANSFER
    // capabilities — an empty split would render no TRANSFER caps at all.
    expect(screen.getByText(/5 Caps/)).toBeDefined();
  });

  it("Spawn Standard Account shows the real requirement in its balance warning, not `need ≥ 0`", async () => {
    await mount(
      <ActivateStandardAccountModal open onClose={() => {}} ouroAccount={STANDARD}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await waitFor(() => expect(screenText()).toContain("Insufficient STOA (0 / 20 required)."));
  });

  it("Spawn Smart Account shows the real requirement, not `/ 0 required`", async () => {
    await mount(
      <ActivateSmartAccountModal open onClose={() => {}} ouroAccount={SMART}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    // The Smart screen's STOA payment address is MANUAL only (no auto mode),
    // and the balance/requirement line is gated on it.
    await type("(k:, c:, u:, w:, or custom account)", "k:" + KEY_0);
    await waitFor(() => expect(screenText()).toContain("Insufficient STOA (0 / 20 required)."));
  });

  it("Deploy API Key shows stoa-full, not 0", async () => {
    await mount(
      <ActivateApolloPythiaKeyModal open onClose={() => {}} account={APOLLO}
        accounts={ACCOUNTS} kadenaSeeds={[SEED]} stoaChainAccounts={[]} />,
    );
    await waitFor(() => expect(screen.getAllByText("20 STOA").length).toBeGreaterThan(0));
    expect(screen.getByText(/5 Caps/)).toBeDefined();
  });

  it("Rename Dual Lane shows stoa-full, not 0", async () => {
    await mount(
      <RenameDualLaneModal open onClose={() => {}} dualLinkKey="₱.APOLLO|Π.B"
        standardOwner="Ѻ.PATRON" smartOwner="Ѻ.PATRON" accounts={ACCOUNTS} />,
    );
    await type("e.g. Mnemosyne-v2", "NewLane");
    await waitFor(() => expect(screen.getAllByText("20 STOA").length).toBeGreaterThan(0));
    expect(screen.getByText(/5 Caps/)).toBeDefined();
  });
});
