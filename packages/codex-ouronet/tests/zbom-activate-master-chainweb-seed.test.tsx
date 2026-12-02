/**
 * A newly activated account is guarded by the MASTER Chainweb Seed's keys.
 *
 * `ActivateStandardAccountModal` and `ActivateSmartAccountModal` read their
 * "CodexPrime keys" as `kadenaSeeds[0]?.accounts?.[0|1]?.publicKey`. On a
 * SETTLED (migrated) codex `kadenaSeeds[0]` is not the Master Chainweb Seed —
 * it is whichever seed happens to sit first, typically the displaced legacy
 * one. Those keys feed, in the Standard modal's auto mode:
 *
 *   - `autoStoaChainAddr` (`k:<key #0>`) — INPUT III `<stoa:string>` (the
 *     contract's own parameter name: `C_DeployStandardAccount (executor:string
 *     guard:guard stoa:string public:string)`, `01_DALOS.pact:368, :2142`), the
 *     StoaChain payment address attached to the new account, and
 *   - the auto-mode GUARD of the account being created (`<key #1>`) — INPUT II
 *     `<guard:guard>`, the keyset handed to the pact code's `ks` data slot.
 *
 * So a brand-new account got PERMANENTLY GUARDED by keys from the wrong seed.
 * The Smart modal uses key #0 as the gas-payer/`paymentKey`.
 *
 * Both must resolve from `codexMasterSeed.chainwebSeedId` via
 * `resolveMasterChainwebSeed` (settled id → `isPrime` → position 0), so a
 * never-migrated codex is unchanged and a settled one is correct.
 *
 * WHAT IS ASSERTED: the keyset actually written into the transaction's inputs,
 * not a label. INPUT II's rendered JSON *is* the `ks` keyset; INPUT III's
 * `title` is the full untruncated `kadena` argument; Zone 3's gas-payer card
 * is the key that signs GAS_PAYER + the TRANSFERs.
 *
 * NO `vi.mock` — NOT ONE. The real chain-edge modules load; with no configured
 * connection the INFO reads simply never produce data, which leaves the
 * seed-derived inputs under test deterministic. State comes from a real
 * `MemoryCodexAdapter` snapshot through the real `<CodexProvider>`.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`.
 */

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";

import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";
import type { IOuroAccount, IStoaChainSeed, SeedType } from "../src/types/entities.js";

import ActivateStandardAccountModal from "../src/zbom/modals/ActivateStandardAccountModal.js";
import ActivateSmartAccountModal from "../src/zbom/modals/ActivateSmartAccountModal.js";

afterEach(() => cleanup());

// ── Fixture: a SETTLED codex whose master Chainweb seed is NOT at index 0 ───

const LEGACY_KEY_0 = "1a".repeat(32);
const LEGACY_KEY_1 = "2b".repeat(32);
const MASTER_KEY_0 = "3c".repeat(32);
const MASTER_KEY_1 = "4d".repeat(32);

function seed(
  over: Partial<IStoaChainSeed> & { id: string; accounts: IStoaChainSeed["accounts"] },
): IStoaChainSeed {
  return {
    seedType: "bip44" as SeedType,
    version: "1",
    index: 0,
    secret: "s",
    main: "m",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

/** Index 0 — the DISPLACED legacy seed. Still `isPrime` (provenance), still
 *  first, and what both modals used to take their keys from. */
const LEGACY_SEED = seed({
  id: "cw-legacy",
  name: "Initial Seed",
  isPrime: true,
  accounts: [
    { index: 0, publicKey: LEGACY_KEY_0, derivationPath: "m/0" },
    { index: 1, publicKey: LEGACY_KEY_1, derivationPath: "m/1" },
  ],
});
/** Index 1 — the seed the eligibility wizard settled as Master Chainweb Seed. */
const MASTER_SEED = seed({
  id: "cw-master",
  name: "Master Seed",
  index: 1,
  createdAt: "2026-01-02T00:00:00.000Z",
  accounts: [
    { index: 0, publicKey: MASTER_KEY_0, derivationPath: "m/0" },
    { index: 1, publicKey: MASTER_KEY_1, derivationPath: "m/1" },
  ],
});

const SEEDS: IStoaChainSeed[] = [LEGACY_SEED, MASTER_SEED];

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
    ...over,
  };
}

/** The not-yet-activated accounts each modal deploys. */
const NEW_STANDARD = acct({
  id: "acc-new-standard",
  address: "Ѻ.NEWACCOUNT",
  name: "Fresh",
  isActive: false,
});
const NEW_SMART = acct({
  id: "acc-new-smart",
  address: "Σ.NEWSMART",
  name: "FreshSmart",
  isSmart: true,
  isActive: false,
});
const ACCOUNTS: IOuroAccount[] = [NEW_STANDARD, NEW_SMART];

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
    },
    codexMasterSeed: {
      ouroAccountId: NEW_STANDARD.id,
      chainwebSeedId: MASTER_SEED.id,
      establishedAt: "2026-11-01T00:00:00.000Z",
    },
  });
  return adapter;
}

// ── Readers (shared with zbom-patron-settled-master.test.tsx's rationale) ───

function inputBlock(varLabel: string): HTMLElement {
  const label = screen.getByText(varLabel);
  const block = label.parentElement?.parentElement;
  if (!block) throw new Error(`no Zone 2 input block for ${varLabel}`);
  return block as HTMLElement;
}

function autonomousInputValue(varLabel: string): string {
  const field = inputBlock(varLabel).querySelector("[title]");
  if (!field) throw new Error(`no value field inside ${varLabel}`);
  return field.getAttribute("title") ?? "";
}

function signingCardKeys(cardLabel: string): string {
  const label = screen.getByText(cardLabel);
  const card = label.parentElement?.parentElement;
  const code = card?.querySelector("code");
  if (!code) throw new Error(`no key list in the "${cardLabel}" signing card`);
  return code.textContent ?? "";
}

async function mount(node: React.ReactElement): Promise<void> {
  render(<CodexProvider adapter={await settledAdapter()}>{node}</CodexProvider>);
  await waitFor(() =>
    expect(screen.queryByText("CodexPrime Key #0 (GAS_PAYER + TRANSFERs)")).not.toBeNull(),
  );
}

function standardModal(): React.ReactElement {
  return (
    <ActivateStandardAccountModal open onClose={() => {}} ouroAccount={NEW_STANDARD}
      accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
  );
}

describe("ActivateStandardAccountModal — auto mode on a settled codex", () => {
  it("guards the new account with the MASTER Chainweb Seed's key #1", async () => {
    await mount(standardModal());
    // INPUT II renders the `{keys,pred}` keyset verbatim — this IS the guard
    // the account is created with (and the `ks` data slot of the pact call).
    const guard = inputBlock("<guard:guard>").textContent ?? "";
    expect(guard).toContain(MASTER_KEY_1);
    expect(guard).not.toContain(LEGACY_KEY_1);
  });

  it("attaches the MASTER Chainweb Seed's key #0 as the payment address", async () => {
    await mount(standardModal());
    expect(autonomousInputValue("<stoa:string>")).toBe(`k:${MASTER_KEY_0}`);
  });

  it("signs GAS_PAYER with the MASTER Chainweb Seed's key #0", async () => {
    await mount(standardModal());
    const keys = signingCardKeys("CodexPrime Key #0 (GAS_PAYER + TRANSFERs)");
    expect(keys).toContain(MASTER_KEY_0.slice(0, 16));
    expect(keys).not.toContain(LEGACY_KEY_0.slice(0, 16));
  });
});

describe("ActivateSmartAccountModal — on a settled codex", () => {
  it("signs GAS_PAYER with the MASTER Chainweb Seed's key #0", async () => {
    await mount(
      <ActivateSmartAccountModal open onClose={() => {}} ouroAccount={NEW_SMART}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />,
    );
    const keys = signingCardKeys("CodexPrime Key #0 (GAS_PAYER + TRANSFERs)");
    expect(keys).toContain(MASTER_KEY_0.slice(0, 16));
    expect(keys).not.toContain(LEGACY_KEY_0.slice(0, 16));
  });
});

// ── Backwards compatibility: a codex that NEVER migrated ───────────────────

describe("a codex with no settled Codex Master Seed is unchanged", () => {
  it("still takes its keys from the isPrime seed at position 0", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    await adapter.saveAll({
      ...emptySnapshot("dev"),
      ouroAccounts: ACCOUNTS,
      kadenaSeeds: SEEDS,
      uiSettings: {
        ...DEFAULT_UI_SETTINGS,
        zbomZone0: true, zbomZone1: true, zbomZone2: true, zbomZone3: true,
      },
      // No `codexMasterSeed` at all — the wizard was never run.
    });
    render(<CodexProvider adapter={adapter}>{standardModal()}</CodexProvider>);
    await waitFor(() =>
      expect(screen.queryByText("CodexPrime Key #0 (GAS_PAYER + TRANSFERs)")).not.toBeNull(),
    );
    expect(autonomousInputValue("<stoa:string>")).toBe(`k:${LEGACY_KEY_0}`);
    expect(inputBlock("<guard:guard>").textContent ?? "").toContain(LEGACY_KEY_1);
  });
});
