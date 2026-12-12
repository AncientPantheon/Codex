/**
 * Chain hydration is PERSISTED for observational rows — the half of the
 * add-by-address feature that was display-only (review finding, 2026-12-12,
 * against `docs/work/observational-ouronet-accounts/design.md` D3/D6).
 *
 * `hydrate(account, d)` (`OuronetAccountsTab.tsx`) overlays live URC_0027
 * state onto a codex row for DISPLAY, and its result went into one local memo
 * and nowhere else. For a SEED-DERIVED row that is correct: it carries its own
 * `guard` and `stoaChainLedger` from derivation, and its codex-local guard is
 * deliberately not overwritten from chain here.
 *
 * An OBSERVATIONAL row has `guard: null` and `stoaChainLedger: null` and NO
 * other source for either. So with the answer kept in a memo, the persisted
 * row stayed null forever and every store-reading surface disagreed with the
 * tab that had just rendered the account as controllable:
 *
 *   - the exported `useAccountControl` hook — which design D3 tells consumers
 *     to branch on — reads the STORE, so it returned `guardKnown: false` and
 *     the "still reading from chain" sentence INDEFINITELY;
 *   - `isPatronEligible` requires `canSpend`, which could never become true,
 *     so acceptance criteria 7 and 10 were unreachable from the package's own
 *     data: "my watched account is never offered as a patron even though I
 *     hold its key", with no sentence explaining why.
 *
 * Shape follows the existing chain→codex writer,
 * `ui/settings/PendingKeyChangesSection.tsx`'s `reconcileAccountFromChainState`:
 * write ONLY when the chain answer differs from the stored row (so it cannot
 * loop), and never let a failed write surface — a cache write must not take
 * the tab down.
 */

import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import type { AccountSelectorData } from "@ouronet/ouronet-core/interactions/ouroTypes";

// The per-spec URC_0027 answer. Mocked at the package-LOCAL read seam, the
// same module `ui-ouronet-accounts-payment-key.test.tsx` intercepts.
const selectorRows = vi.fn<() => Promise<AccountSelectorData[]>>(async () => []);
vi.mock("../src/zbom/ouroSelectorReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getAccountSelectorDataLive: () => selectorRows() };
});
vi.mock("../src/zbom/pythia/deployApiKey.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getApiKeySelectorData: async () => [] };
});

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useOuroAccounts } from "@ancientpantheon/codex-ouronet/hooks";
import { OuronetAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import { describeAccountControl } from "../src/accounts/accountControl.js";

afterEach(cleanup);

const WATCHED = "Ѻ.watched";
const MINE = "Ѻ.mine";
/** The chain's answer for the watched account — the guard that decides
 *  `canControl` and the registered payment key that decides `canSpend`. */
const CHAIN_GUARD = { pred: "keys-all", keys: ["a".repeat(64)] };
const CHAIN_PAYMENT_KEY = `k:${"b".repeat(64)}`;
/** The seed-derived row's own codex-local guard, which the chain disagrees
 *  with — nothing here may touch it (that is a separate decision). */
const LOCAL_GUARD = { pred: "keys-all" as const, keys: ["c".repeat(64)] };
const OTHER_CHAIN_GUARD = { pred: "keys-all", keys: ["d".repeat(64)] };

const ouroFx = (over: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: "o1",
  name: "Account",
  version: "1.0.0",
  isSmart: false,
  address: MINE,
  guard: null,
  stoaChainLedger: null,
  publicKey: "p".repeat(64),
  secret: "s",
  backup: "b",
  ...over,
});

const observationalFx = (over: Partial<IOuroAccount> = {}): IOuroAccount =>
  ouroFx({
    id: "watched",
    name: "Watched",
    address: WATCHED,
    secret: "",
    backup: "",
    publicKey: "",
    isObservational: true,
    ...over,
  });

function selectorRow(address: string, over: Partial<AccountSelectorData> = {}): AccountSelectorData {
  return {
    "iz-activated": true,
    "ouronet-account": address,
    "ouronet-account-guard": CHAIN_GUARD,
    "iz-smart": false,
    "ouro-balance": 0,
    "ignis-balance": 0,
    "payment-key-existance": true,
    "payment-key": CHAIN_PAYMENT_KEY,
    "payment-key-balance": 0,
    "payment-key-guard": false,
    "ignis-discount": false,
    "stoa-discount": false,
    "public-key": "p".repeat(64),
    "sovereign": false,
    "governor": false,
    "stoic-tag-has": false,
    "stoic-tag": "No StoicTag yet",
    "stoic-tag-registered-at": false,
    ...over,
  } as AccountSelectorData;
}

/** Seeds the codex and exposes the LIVE store rows, so a spec asserts what the
 *  store holds rather than what the list happens to paint. */
let latestAccounts: IOuroAccount[] = [];
function Seeder({ accounts }: { accounts: IOuroAccount[] }) {
  const { addAccount, accounts: live } = useOuroAccounts();
  const { isReady } = useCodex();
  latestAccounts = live;
  React.useEffect(() => {
    if (!isReady) return;
    accounts.forEach((a) => void addAccount(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);
  return null;
}

/** Renders the tab over a seeded codex, recording every `saveOuroAccounts`
 *  payload so a spec can count the writes as well as read the result. */
async function renderTab(accounts: IOuroAccount[]) {
  latestAccounts = [];
  const adapter = new MemoryCodexAdapter("dev");
  const saves: IOuroAccount[][] = [];
  const save = adapter.saveOuroAccounts.bind(adapter);
  vi.spyOn(adapter, "saveOuroAccounts").mockImplementation(async (rows) => {
    saves.push(rows.map((r) => ({ ...r })));
    await save(rows);
  });
  render(
    <CodexProvider adapter={adapter}>
      <Seeder accounts={accounts} />
      <OuronetAccountsTab />
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByText("Codex Ouronet Master")).toBeTruthy());
  return { adapter, saves };
}

const rowOf = (id: string): IOuroAccount | undefined =>
  latestAccounts.find((a) => a.id === id);

/** How many persisted writes carried a hydrated guard for the watched row —
 *  the loop counter. One is correct; two means the writer re-fires on its own
 *  output. */
const writesCarryingChainGuard = (saves: IOuroAccount[][]): number =>
  saves.filter((rows) =>
    rows.some((r) => r.id === "watched" && r.guard?.keys?.[0] === CHAIN_GUARD.keys[0]),
  ).length;

describe("observational rows persist the chain answer", () => {
  it("writes the chain guard and payment key back onto the stored row", async () => {
    selectorRows.mockResolvedValue([selectorRow(WATCHED)]);
    const { adapter } = await renderTab([
      ouroFx({ id: "mine", address: MINE }),
      observationalFx(),
    ]);

    await waitFor(() => expect(rowOf("watched")?.guard).toBeTruthy());
    expect(rowOf("watched")?.guard).toEqual(CHAIN_GUARD);
    expect(rowOf("watched")?.stoaChainLedger).toBe(CHAIN_PAYMENT_KEY);

    // PERSISTED, not merely in React state: a row that reverts on the next
    // load is the same defect one reload later.
    const persisted = (await adapter.loadAll()).ouroAccounts.find((a) => a.id === "watched");
    expect(persisted?.guard).toEqual(CHAIN_GUARD);
    expect(persisted?.stoaChainLedger).toBe(CHAIN_PAYMENT_KEY);
  });

  it("makes the STORE's own capability answer stop saying 'not known yet'", async () => {
    // The feature's core promise, read the way a consumer reads it: through
    // the primitive `useAccountControl` wraps, over the STORED row. Before
    // this writeback it answered `guardKnown: false` forever.
    selectorRows.mockResolvedValue([selectorRow(WATCHED)]);
    await renderTab([ouroFx({ id: "mine", address: MINE }), observationalFx()]);

    await waitFor(() => expect(rowOf("watched")?.guard).toBeTruthy());
    const control = describeAccountControl(rowOf("watched"), {
      kadenaSeeds: [],
      pureKeypairs: [],
    });
    expect(control.guardKnown).toBe(true);
    expect(control.paymentKnown).toBe(true);
    // Still observational, and still honest about what this codex can sign —
    // the writeback carries no key material and grants no capability.
    expect(control.observational).toBe(true);
    expect(control.canControl).toBe(false);
  });

  it("writes ONCE and does not re-fire on its own output", async () => {
    selectorRows.mockResolvedValue([selectorRow(WATCHED)]);
    const { saves } = await renderTab([
      ouroFx({ id: "mine", address: MINE }),
      observationalFx(),
    ]);

    await waitFor(() => expect(rowOf("watched")?.guard).toBeTruthy());
    const after = writesCarryingChainGuard(saves);
    expect(after).toBe(1);
    // Let every pending render/effect settle: a writer that compared by
    // object identity rather than by value would keep going.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(writesCarryingChainGuard(saves)).toBe(after);
  });

  it("writes NOTHING when the stored row already says what the chain says", async () => {
    selectorRows.mockResolvedValue([selectorRow(WATCHED)]);
    const { saves } = await renderTab([
      ouroFx({ id: "mine", address: MINE }),
      observationalFx({
        guard: CHAIN_GUARD as IOuroAccount["guard"],
        stoaChainLedger: CHAIN_PAYMENT_KEY,
        isActive: true,
      }),
    ]);

    const seedWrites = saves.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Only the two seeding adds; the reconciler added no churn of its own.
    expect(saves.length).toBe(seedWrites);
    expect(rowOf("watched")?.guard).toEqual(CHAIN_GUARD);
  });

  it("leaves a SEED-DERIVED row's codex-local guard alone", async () => {
    // Scoped to observational rows on purpose: a seed-derived row keeps its
    // own guard, and widening this writeback to all accounts is a separate
    // decision (it would silently overwrite every codex's stored guards).
    selectorRows.mockResolvedValue([
      selectorRow(MINE, { "ouronet-account-guard": OTHER_CHAIN_GUARD }),
      selectorRow(WATCHED),
    ]);
    const { adapter } = await renderTab([
      ouroFx({ id: "mine", address: MINE, guard: LOCAL_GUARD }),
      observationalFx(),
    ]);

    await waitFor(() => expect(rowOf("watched")?.guard).toBeTruthy());
    expect(rowOf("mine")?.guard).toEqual(LOCAL_GUARD);
    expect(rowOf("mine")?.stoaChainLedger).toBeNull();
    const persisted = (await adapter.loadAll()).ouroAccounts.find((a) => a.id === "mine");
    expect(persisted?.guard).toEqual(LOCAL_GUARD);
  });

  it("writes nothing for an observational row the chain returned no data for", async () => {
    // A dead node and a nonexistent address read identically here
    // (`useAccountChainData`), so silence must never be stored as an answer.
    selectorRows.mockResolvedValue([]);
    const { saves } = await renderTab([
      ouroFx({ id: "mine", address: MINE }),
      observationalFx(),
    ]);

    const seedWrites = saves.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(saves.length).toBe(seedWrites);
    expect(rowOf("watched")?.guard).toBeNull();
    expect(rowOf("watched")?.stoaChainLedger).toBeNull();
  });
});
