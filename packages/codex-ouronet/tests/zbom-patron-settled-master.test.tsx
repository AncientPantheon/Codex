/**
 * The ZBOM patron is the SETTLED Codex Ouronet Master, not array position 0.
 *
 * Nine CFM modals resolved their "Prime" patron slot as `accounts[0] ?? null`.
 * On a SETTLED (migrated) codex position 0 is the DISPLACED LEGACY PRIME, not
 * the Codex Ouronet Master — so the wrong account paid the IGNIS and the wrong
 * account's keys were attached as the patron's guard signers. That either
 * fails outright (those keys cannot satisfy the real patron's guard) or
 * succeeds against an account the owner never chose. The owner is running
 * exactly such a codex.
 *
 * WHAT IS ASSERTED, AND WHY IT IS NOT A LABEL
 * -------------------------------------------
 * A name assertion would prove nothing here: on a settled codex the master's
 * display name is "Codex Ouronet Master" either way — the BUG renders that
 * label over the legacy prime's address. So each case asserts the two things
 * that actually reach the chain:
 *
 *   1. `INPUT I <patron:string>` — Zone 2's autonomous rendering of the pact
 *      call's own `patron` argument, straight off `patronAccount.address`.
 *      Its `title` carries the FULL, untruncated address.
 *   2. Zone 3's "Patron Guard" card — the pure signing keys collected from
 *      the patron's guard (`analyzeGuard(patronAccount.guard, codexPubs)`),
 *      i.e. the keys that get attached to the transaction.
 *
 * The fixture gives the legacy prime and the settled master DIFFERENT guard
 * keys, both present in the codex's Chainweb seed, so (2) can only read right
 * if the right account was resolved.
 *
 * NO `vi.mock` — NOT ONE
 * ----------------------
 * These modals submit real transactions, so nothing on the chain edge is
 * stubbed: the real `monitoredReads` / `ouroSelectorReads` / `@ouronet/
 * ouronet-core` modules are loaded. In the test environment there is no
 * configured chain connection, so the INFO read and the on-chain guard
 * resolution simply never produce data, and each modal falls back to the
 * LOCAL `IOuroAccount.guard` it was handed — which is precisely the state
 * these assertions need and is deterministic. State comes from a real
 * `MemoryCodexAdapter` snapshot through the real `<CodexProvider>`, the same
 * way `zbom-master-name-pickers.test.tsx` seeds a settled master.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`, so
 * plain `textContent` / attribute checks only.
 */

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";

import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";
import type { IOuroAccount, IStoaChainSeed, SeedType } from "../src/types/entities.js";
import { OURONET_CODEX_MASTER } from "@ancientpantheon/codex-core";

import RotateGuardModal from "../src/zbom/modals/RotateGuardModal.js";
import RotatePaymentKeyModal from "../src/zbom/modals/RotatePaymentKeyModal.js";
import RotateSovereignModal from "../src/zbom/modals/RotateSovereignModal.js";
import RotateGovernorModal from "../src/zbom/modals/RotateGovernorModal.js";
import RegisterStoicTagModal from "../src/zbom/modals/RegisterStoicTagModal.js";
import ReleaseStoicTagModal from "../src/zbom/modals/ReleaseStoicTagModal.js";
import RevokeDualLinkModal from "../src/zbom/modals/RevokeDualLinkModal.js";
import RenameDualLaneModal from "../src/zbom/modals/RenameDualLaneModal.js";
import ActivateApolloPythiaKeyModal from "../src/zbom/modals/ActivateApolloPythiaKeyModal.js";

afterEach(() => cleanup());

// ── Fixture: a SETTLED codex whose master is NOT at index 0 ─────────────────

const LEGACY_KEY = "1a".repeat(32);
const MASTER_KEY = "2b".repeat(32);
const TARGET_KEY = "3c".repeat(32);
const SPARE_KEY = "4d".repeat(32);

function acct(
  over: Partial<IOuroAccount> & { id: string; address: string },
): IOuroAccount {
  return {
    name: undefined,
    version: "1.0",
    isSmart: false,
    guard: { pred: "keys-all", keys: [] },
    stoaChainLedger: null,
    publicKey: "",
    secret: "",
    backup: "",
    isActive: true,
    ...over,
  };
}

/** Index 0 — the DISPLACED legacy prime. Still carries `isPrime` (provenance),
 *  still sits first, and is what every one of these modals used to pay with. */
const LEGACY = acct({
  id: "acc-legacy",
  address: "Ѻ.LEGACYPRIME",
  name: "CodexPrime",
  isPrime: true,
  guard: { pred: "keys-all", keys: [LEGACY_KEY] },
});
/** Index 1 — the account the eligibility wizard settled as Codex Ouronet
 *  Master. The patron every one of these modals must now use. */
const MASTER = acct({
  id: "acc-master",
  address: "Ѻ.HODLERMASTER",
  name: "AncientHodler",
  guard: { pred: "keys-all", keys: [MASTER_KEY] },
});
/** The unrelated subject of each operation. */
const TARGET = acct({
  id: "acc-target",
  address: "Ѻ.TARGETACC",
  name: "Target",
  stoicTag: "targettag",
  guard: { pred: "keys-all", keys: [TARGET_KEY] },
});
const SMART = acct({
  id: "acc-smart",
  address: "Σ.SMARTACC",
  name: "Smarty",
  isSmart: true,
  guard: { pred: "keys-all", keys: [TARGET_KEY] },
});
const APOLLO = acct({
  id: "acc-apollo",
  address: "₱.APOLLOACC",
  name: "Apollo",
  guard: { pred: "keys-all", keys: [TARGET_KEY] },
});

const ACCOUNTS: IOuroAccount[] = [LEGACY, MASTER, TARGET, SMART, APOLLO];

/** One Chainweb seed carrying BOTH candidate guard keys, so `buildCodexPubSet`
 *  classifies either as a codex key and Zone 3 can only differ because a
 *  different ACCOUNT was resolved as patron. */
const SEEDS: IStoaChainSeed[] = [
  {
    id: "cw-1",
    seedType: "bip44" as SeedType,
    version: "1",
    index: 0,
    secret: "s",
    main: "m",
    createdAt: "2026-01-01T00:00:00.000Z",
    isPrime: true,
    accounts: [
      { index: 0, publicKey: LEGACY_KEY, derivationPath: "m/0" },
      { index: 1, publicKey: MASTER_KEY, derivationPath: "m/1" },
      { index: 2, publicKey: TARGET_KEY, derivationPath: "m/2" },
      { index: 3, publicKey: SPARE_KEY, derivationPath: "m/3" },
    ],
  },
];

/** A real adapter snapshot: three+ accounts, the master settled on index 1,
 *  every ZBOM zone expanded so Zone 2's inputs and Zone 3's signing cards are
 *  actually mounted, and `patronSelectionMode: "prime"` so the patron slot
 *  under test is the one selected. */
async function settledAdapter(): Promise<MemoryCodexAdapter> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: ACCOUNTS,
    kadenaSeeds: SEEDS,
    uiSettings: {
      ...DEFAULT_UI_SETTINGS,
      zbomZone0: true,
      zbomZone1: true,
      zbomZone2: true,
      zbomZone3: true,
      patronSelectionMode: "prime",
    },
    codexMasterSeed: {
      ouroAccountId: MASTER.id,
      chainwebSeedId: "cw-1",
      establishedAt: "2026-11-01T00:00:00.000Z",
    },
  });
  return adapter;
}

// ── Readers ─────────────────────────────────────────────────────────────────

/** The Zone 2 input block whose type annotation is `varLabel`
 *  (e.g. `<patron:string>`): label span → header row → block. */
function inputBlock(varLabel: string): HTMLElement {
  const label = screen.getByText(varLabel);
  const block = label.parentElement?.parentElement;
  if (!block) throw new Error(`no Zone 2 input block for ${varLabel}`);
  return block as HTMLElement;
}

/** The FULL value an autonomous (SYSTEM) Zone 2 input is carrying — the
 *  `title` attribute, which is the untruncated string the pact call receives
 *  (the visible text is deliberately elided with `·····`). */
function autonomousInputValue(varLabel: string): string {
  const field = inputBlock(varLabel).querySelector("[title]");
  if (!field) throw new Error(`no value field inside ${varLabel}`);
  return field.getAttribute("title") ?? "";
}

/** The key list Zone 3 shows for a named signing card — the keys that get
 *  attached to the transaction for that guard. */
function signingCardKeys(cardLabel: string): string {
  const label = screen.getByText(cardLabel);
  const card = label.parentElement?.parentElement;
  const code = card?.querySelector("code");
  if (!code) throw new Error(`no key list in the "${cardLabel}" signing card`);
  return code.textContent ?? "";
}

/** The subject name a modal prints beside its `Account:` header label. */
function headerAccountName(): string {
  const label = screen.getByText("Account:");
  return label.nextElementSibling?.textContent?.trim() ?? "";
}

async function mount(node: React.ReactElement): Promise<void> {
  render(<CodexProvider adapter={await settledAdapter()}>{node}</CodexProvider>);
  // The patron only resolves once the adapter snapshot has hydrated the store.
  await waitFor(() => expect(screen.queryByText("<patron:string>")).not.toBeNull());
}

// ── The patron that pays, per modal ─────────────────────────────────────────

interface PatronCase {
  readonly name: string;
  readonly node: () => React.ReactElement;
}

const PATRON_CASES: readonly PatronCase[] = [
  {
    name: "RotateGuardModal",
    node: () => (
      <RotateGuardModal open onClose={() => {}} account={TARGET}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RotatePaymentKeyModal",
    node: () => (
      <RotatePaymentKeyModal open onClose={() => {}} account={TARGET}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RotateSovereignModal",
    node: () => (
      <RotateSovereignModal open onClose={() => {}} account={SMART}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RotateGovernorModal",
    node: () => (
      <RotateGovernorModal open onClose={() => {}} account={SMART}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RegisterStoicTagModal",
    node: () => (
      <RegisterStoicTagModal open onClose={() => {}} account={TARGET}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "ReleaseStoicTagModal",
    node: () => (
      <ReleaseStoicTagModal open onClose={() => {}} account={TARGET}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RevokeDualLinkModal",
    node: () => (
      <RevokeDualLinkModal open onClose={() => {}} dualLinkKey="dl-1"
        standardOwner={TARGET.address} smartOwner={SMART.address} accounts={ACCOUNTS} />
    ),
  },
  {
    name: "RenameDualLaneModal",
    node: () => (
      <RenameDualLaneModal open onClose={() => {}} dualLinkKey="dl-1"
        standardOwner={TARGET.address} smartOwner={SMART.address} accounts={ACCOUNTS} />
    ),
  },
  {
    name: "ActivateApolloPythiaKeyModal",
    node: () => (
      <ActivateApolloPythiaKeyModal open onClose={() => {}} account={APOLLO}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
];

describe("ZBOM patron on a settled codex — the account that PAYS and SIGNS", () => {
  for (const c of PATRON_CASES) {
    it(`${c.name} sends the settled master as <patron:string>, not the displaced index-0 prime`, async () => {
      await mount(c.node());
      expect(autonomousInputValue("<patron:string>")).toBe(MASTER.address);
    });

    it(`${c.name} attaches the settled master's guard keys as the patron signers`, async () => {
      await mount(c.node());
      const keys = signingCardKeys("Patron Guard");
      expect(keys).toContain(MASTER_KEY.slice(0, 16));
      expect(keys).not.toContain(LEGACY_KEY.slice(0, 16));
    });
  }
});

// ── The master NAME beside the patron ───────────────────────────────────────

describe("ZBOM modals name the settled master, not list position 0", () => {
  const HEADER_CASES: readonly PatronCase[] = [
    {
      name: "RotateGuardModal",
      node: () => (
        <RotateGuardModal open onClose={() => {}} account={LEGACY}
          accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
      ),
    },
    {
      name: "RotatePaymentKeyModal",
      node: () => (
        <RotatePaymentKeyModal open onClose={() => {}} account={LEGACY}
          accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
      ),
    },
    {
      name: "RotateSovereignModal",
      node: () => (
        <RotateSovereignModal open onClose={() => {}} account={LEGACY}
          accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
      ),
    },
    {
      name: "RotateGovernorModal",
      node: () => (
        <RotateGovernorModal open onClose={() => {}} account={LEGACY}
          accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
      ),
    },
    {
      name: "RegisterStoicTagModal",
      node: () => (
        <RegisterStoicTagModal open onClose={() => {}} account={LEGACY}
          accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
      ),
    },
    {
      name: "ReleaseStoicTagModal",
      node: () => (
        <ReleaseStoicTagModal open onClose={() => {}} account={LEGACY}
          accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
      ),
    },
  ];

  // The six modals that print their subject beside an `Account:` header label.
  // Each is handed the DISPLACED legacy prime as its subject: the one account
  // that positional naming wrongly crowned. (Whether the subject is a Ѻ. or a
  // Σ. account is irrelevant to the naming rule under test — these modals name
  // whatever account they are given.)
  for (const c of HEADER_CASES) {
    it(`${c.name} calls the displaced index-0 prime by its own name`, async () => {
      await mount(c.node());
      expect(headerAccountName()).toBe(LEGACY.name);
    });
  }

  it("RevokeDualLinkModal names both halves by identity, not by position", async () => {
    await mount(
      <RevokeDualLinkModal open onClose={() => {}} dualLinkKey="dl-1"
        standardOwner={LEGACY.address} smartOwner={MASTER.address} accounts={ACCOUNTS} />,
    );
    expect(screen.getByText(/^standard owner ·/).textContent).toBe(
      `standard owner · ${LEGACY.name} · smart owner · ${OURONET_CODEX_MASTER}`,
    );
  });

  it("RenameDualLaneModal names both halves by identity, not by position", async () => {
    await mount(
      <RenameDualLaneModal open onClose={() => {}} dualLinkKey="dl-1"
        standardOwner={LEGACY.address} smartOwner={MASTER.address} accounts={ACCOUNTS} />,
    );
    expect(screen.getByText(/^standard owner ·/).textContent).toBe(
      `standard owner · ${LEGACY.name} · smart owner · ${OURONET_CODEX_MASTER}`,
    );
  });

  it("ActivateApolloPythiaKeyModal names the settled master as the owner account", async () => {
    // The owner is the ACTIVE Ouronet account, which store init already picks
    // by identity (`resolveMasterOuronetAccount`) — so the settled master is
    // the owner here, and positional naming printed its FORMER name.
    await mount(
      <ActivateApolloPythiaKeyModal open onClose={() => {}} account={APOLLO}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />,
    );
    const label = screen.getByText("Owner account (guard signs)");
    expect(label.parentElement?.nextElementSibling?.textContent?.trim()).toBe(
      OURONET_CODEX_MASTER,
    );
  });
});
