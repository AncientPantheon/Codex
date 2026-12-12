/**
 * Patron eligibility requires the PAYMENT key for observational accounts
 * (design H3).
 *
 * The patron is not a label: it pays the IGNIS and its keys are attached as
 * signers. Today's three eligibility filters ask `analyzeGuard(...).satisfied`
 * — the GUARD — and being able to sign *for* an account is not permission to
 * spend its money. An account added by address therefore passes all three, and
 * 1.9.1 already paid for the other end of this exact mismatch: the patron's
 * `k:` konto guard is enforced BARE inside the module, so a patron whose
 * payment key the codex lacks produces `Keyset failure (keys-all)` at submit
 * time — after the user has committed to a mainnet transaction.
 *
 * So every case below gives the observational account a guard the codex DOES
 * satisfy. That is the whole point: the pre-existing guard check cannot be
 * what excludes it, and an assertion that passes because the guard analysis
 * rejected the account would prove nothing about H3.
 *
 * ## The scope-creep guard is a test, not a comment
 *
 * `a seed-derived account whose payment key the codex lacks is STILL eligible`
 * is asserted deliberately (design D4/H3). Gating seed-derived accounts on
 * `canSpend` is a behaviour change to every existing codex — it is the same
 * latent defect, logged in `docs/work/backlog.md` awaiting its own decision —
 * and that case is what fails if this change quietly widens into it.
 *
 * ## All three filters, plus the slot that has none
 *
 *   - `usePatronAutoSelect.ts:158-160` — the wealthiest pool;
 *   - `PatronSpend.tsx:192` — the Custom patron dropdown, the most exposed of
 *     the three (it filters on `isActive` alone, so not even the accidental
 *     guard check reaches it);
 *   - `PatronSpend.tsx:527` — `PatronZonePattern2`'s duplicate of the hook's
 *     pool rule;
 *   - and `usePatronAutoSelect.ts:130-134`, the `"prime"` slot, which returns
 *     the resolved master UNCONDITIONALLY. The `catch`-path reset to `"prime"`
 *     runs through that same memo, which is why the reset is asserted through
 *     it rather than by forcing a throw.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`, so
 * plain `textContent` / `queryByText(...) === null` checks only.
 */

import * as React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  renderHook,
  waitFor,
  act,
} from "@testing-library/react";

// The 527 pool reads IGNIS off the network through this module (it is not
// injectable there the way `usePatronAutoSelect`'s reader is), and the pool's
// ORDER is what decides which account wins — so the balances have to be
// deterministic. `vi.hoisted` because the factory runs before the test body.
const { ignisBalances } = vi.hoisted(() => ({
  ignisBalances: new Map<string, number>(),
}));
vi.mock("../src/zbom/debouncer/monitoredReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getIgnisBalance: async (address: string) => {
      const bal = ignisBalances.get(address);
      return bal === undefined ? null : String(bal);
    },
  };
});

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import {
  MemoryCodexAdapter,
  emptySnapshot,
} from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex } from "@ancientpantheon/codex-ouronet/hooks";
import { DEFAULT_UI_SETTINGS } from "@ancientpantheon/codex-ouronet/types";
import type {
  IOuroAccount,
  IStoaChainSeed,
  PatronSelectionMode,
} from "@ancientpantheon/codex-ouronet/types";

import { usePatronAutoSelect } from "../src/zbom/patron/usePatronAutoSelect.js";
import { PatronZonePattern2 } from "../src/zbom/cfm/PatronSpend.js";

afterEach(() => {
  cleanup();
  ignisBalances.clear();
});

// ── Key material (public halves only) ───────────────────────────────────────

const GUARD_PUB = "a".repeat(63) + "1";
const PAYMENT_PUB = "b".repeat(63) + "2";
const FOREIGN_PAYMENT_PUB = "d".repeat(63) + "4";
const FOREIGN_GUARD_PUB = "c".repeat(63) + "3";
/** Held ONLY as a pure keypair — never in a seed. */
const PURE_GUARD_PUB = "e".repeat(63) + "5";

/** The codex's own key material, in the nested `seeds[].accounts[]` shape
 *  `buildCodexPubSet`'s first argument walks. */
const SEED: IStoaChainSeed = {
  id: "seed-1",
  seedType: "koala",
  version: "1.0",
  index: 0,
  secret: "ct-seed-secret",
  main: "k:" + GUARD_PUB,
  createdAt: "2026-12-01T00:00:00.000Z",
  isPrime: true,
  accounts: [
    { index: 0, publicKey: GUARD_PUB, derivationPath: "m/44'/626'/0'/0/0" },
    { index: 1, publicKey: PAYMENT_PUB, derivationPath: "m/44'/626'/0'/0/1" },
  ],
};

// ── Accounts ────────────────────────────────────────────────────────────────

function acct(
  over: Partial<IOuroAccount> & { id: string; address: string },
): IOuroAccount {
  return {
    name: undefined,
    version: "1.0",
    isSmart: false,
    guard: { pred: "keys-all", keys: [GUARD_PUB] },
    stoaChainLedger: "k:" + PAYMENT_PUB,
    publicKey: "",
    secret: "",
    backup: "",
    isActive: true,
    ...over,
  };
}

/** Seed-derived, and the codex holds BOTH its keys. */
const PRIME = acct({
  id: "prime",
  address: "Ѻ.PRIMEseedDerived01",
  isPrime: true,
});

/** Seed-derived, guard held — but its payment key is SOMEONE ELSE'S. This is
 *  the account that must stay eligible: the identical defect, out of scope. */
const SEED_NO_PAY = acct({
  id: "seed-no-pay",
  address: "Ѻ.BEEseedDerived002",
  stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
});

/** Added by address. Guard SATISFIABLE (so the accidental guard check cannot
 *  be what excludes it), payment key foreign → `canSpend` false → ineligible. */
const OBS_FOREIGN_PAY = acct({
  id: "obs-foreign",
  address: "Ѻ.WATCHforeignPay03",
  stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
  isObservational: true,
});

/** Added by address, and the codex holds its payment key → eligible. The gate
 *  is capability, never provenance. */
const OBS_OWN_PAY = acct({
  id: "obs-own",
  address: "Ѻ.OWNEDpaymentKey04",
  isObservational: true,
});

/** Seed-derived, payment key held — but its GUARD is satisfiable only by a
 *  PURE KEYPAIR, which is the slot `buildCodexPubSet`'s third argument fills.
 *  Nothing about observational accounts; it exists to catch the two-argument
 *  call at `PatronSpend.tsx:559`. */
const PURE_GUARDED = acct({
  id: "pure-guarded",
  address: "Ѻ.PUREkeypairGuard6",
  guard: { pred: "keys-all", keys: [PURE_GUARD_PUB] },
});

/** A prime slot the codex cannot control, so the 527 pool's winner is decided
 *  by the pool itself rather than by the prime short-circuit. */
const PRIME_UNSAT = acct({
  id: "prime-unsat",
  address: "Ѻ.UNSATprimeAcc005",
  guard: { pred: "keys-all", keys: [FOREIGN_GUARD_PUB] },
  isPrime: true,
});

// ── Store harness ───────────────────────────────────────────────────────────

interface SeedOpts {
  readonly accounts: IOuroAccount[];
  readonly setting?: PatronSelectionMode;
  /** `codexMasterSeed.ouroAccountId` — the SETTLED master, which outranks
   *  `isPrime` and position in `useMasterPatronAccount`. */
  readonly settled?: string;
  /** Public halves of pure keypairs the codex holds. */
  readonly pureKeypairPubs?: readonly string[];
}

async function seededAdapter({
  accounts,
  setting = "wealthiest",
  settled,
  pureKeypairPubs = [],
}: SeedOpts): Promise<MemoryCodexAdapter> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: accounts,
    kadenaSeeds: [SEED],
    pureKeypairs: pureKeypairPubs.map((publicKey, i) => ({
      id: `pure-${i}`,
      publicKey,
      encryptedPrivateKey: "ct-pure-private",
      createdAt: "2026-12-01T00:00:00.000Z",
    })),
    uiSettings: {
      ...DEFAULT_UI_SETTINGS,
      zbomZone1: true,
      patronSelectionMode: setting,
    },
    codexMasterSeed: settled
      ? {
          ouroAccountId: settled,
          chainwebSeedId: "cw-1",
          establishedAt: "2026-11-01T00:00:00.000Z",
        }
      : undefined,
  });
  return adapter;
}

function mkWrapper(adapter: MemoryCodexAdapter) {
  return ({ children }: { children: React.ReactNode }) => (
    <CodexProvider adapter={adapter}>{children}</CodexProvider>
  );
}

/** Injected balance reader for the hook (its production reader is a chain
 *  read; the options seam exists for exactly this). */
function balanceReader(map: Record<string, number>) {
  return async (address: string): Promise<string | null> =>
    address in map ? String(map[address]) : null;
}

// ── The wealthiest pool — usePatronAutoSelect.ts:158-160 ────────────────────

describe("the wealthiest patron pool", () => {
  it("excludes an observational account whose payment key the codex lacks, even as the richest with a satisfiable guard", async () => {
    const adapter = await seededAdapter({
      accounts: [PRIME, SEED_NO_PAY, OBS_FOREIGN_PAY],
    });
    const getIgnisBalance = balanceReader({
      [PRIME.address]: 5,
      [SEED_NO_PAY.address]: 100,
      [OBS_FOREIGN_PAY.address]: 1000,
    });
    const { result } = renderHook(() => usePatronAutoSelect({ getIgnisBalance }), {
      wrapper: mkWrapper(adapter),
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));

    // The watched account is richest AND its guard analysis passes — only the
    // payment key disqualifies it.
    expect(result.current.patronAccount?.address).toBe(SEED_NO_PAY.address);
  });

  it("keeps an observational account whose payment key the codex HOLDS", async () => {
    const adapter = await seededAdapter({
      accounts: [PRIME, SEED_NO_PAY, OBS_OWN_PAY],
    });
    const getIgnisBalance = balanceReader({
      [PRIME.address]: 5,
      [SEED_NO_PAY.address]: 100,
      [OBS_OWN_PAY.address]: 1000,
    });
    const { result } = renderHook(() => usePatronAutoSelect({ getIgnisBalance }), {
      wrapper: mkWrapper(adapter),
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(result.current.patronAccount?.address).toBe(OBS_OWN_PAY.address);
  });

  it("still offers a SEED-DERIVED account whose payment key the codex lacks", async () => {
    // The scope guard (design D4/H3). This case is green before and after the
    // change by design: if it ever goes red, the `canSpend` requirement has
    // leaked onto seed-derived accounts and changed behaviour for every
    // existing codex.
    const adapter = await seededAdapter({ accounts: [PRIME, SEED_NO_PAY] });
    const getIgnisBalance = balanceReader({
      [PRIME.address]: 5,
      [SEED_NO_PAY.address]: 100,
    });
    const { result } = renderHook(() => usePatronAutoSelect({ getIgnisBalance }), {
      wrapper: mkWrapper(adapter),
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(result.current.patronAccount?.address).toBe(SEED_NO_PAY.address);
  });
});

// ── The Prime slot — usePatronAutoSelect.ts:130-134 ─────────────────────────

describe("the Prime patron slot", () => {
  it("does not hand back an ineligible observational master", async () => {
    const adapter = await seededAdapter({
      accounts: [PRIME, OBS_FOREIGN_PAY],
      setting: "prime",
      settled: OBS_FOREIGN_PAY.id,
    });
    const getIgnisBalance = balanceReader({
      [PRIME.address]: 500,
      [OBS_FOREIGN_PAY.address]: 500,
    });
    const { result } = renderHook(() => usePatronAutoSelect({ getIgnisBalance }), {
      wrapper: mkWrapper(adapter),
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(result.current.patronMode).toBe("prime");
    expect(result.current.patronAccount).toBe(null);
  });

  it("hands back an observational master whose payment key the codex holds", async () => {
    const adapter = await seededAdapter({
      accounts: [PRIME, OBS_OWN_PAY],
      setting: "prime",
      settled: OBS_OWN_PAY.id,
    });
    const getIgnisBalance = balanceReader({
      [PRIME.address]: 500,
      [OBS_OWN_PAY.address]: 500,
    });
    const { result } = renderHook(() => usePatronAutoSelect({ getIgnisBalance }), {
      wrapper: mkWrapper(adapter),
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(result.current.patronAccount?.address).toBe(OBS_OWN_PAY.address);
  });

  it("cannot resurface the ineligible master through a reset to 'prime'", async () => {
    // The `catch`-path reset (`setPatronMode("prime")`) resolves the slot
    // through the same memo, so the invariant is asserted on the MODE: with an
    // ineligible observational master, arriving in `"prime"` mode from
    // anywhere yields nothing rather than an account that cannot pay.
    const adapter = await seededAdapter({
      accounts: [PRIME, SEED_NO_PAY, OBS_FOREIGN_PAY],
      setting: "wealthiest",
      settled: OBS_FOREIGN_PAY.id,
    });
    const getIgnisBalance = balanceReader({
      [PRIME.address]: 5,
      [SEED_NO_PAY.address]: 100,
      [OBS_FOREIGN_PAY.address]: 1000,
    });
    const { result } = renderHook(() => usePatronAutoSelect({ getIgnisBalance }), {
      wrapper: mkWrapper(adapter),
    });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(result.current.patronAccount?.address).toBe(SEED_NO_PAY.address);

    act(() => result.current.setPatronMode("prime"));

    expect(result.current.patronMode).toBe("prime");
    expect(result.current.patronAccount).toBe(null);
  });
});

// ── The Custom dropdown — PatronSpend.tsx:192 ──────────────────────────────

/** Mirror of `PatronSpend`'s own `truncAddr` — each dropdown option's
 *  identifier line, so a presence check names ONE account. */
function truncAddr(addr: string): string {
  if (addr.length <= 10) return addr;
  return addr.slice(0, 4) + "…" + addr.slice(-4);
}

/**
 * Mounts the patron zone only once the store carries the codex's key
 * material, and reports that it did.
 *
 * Both halves matter. An un-hydrated store has no seeds, so EVERY account is
 * unspendable — which would green the exclusion assertions for entirely the
 * wrong reason. And `PatronZonePattern2`'s auto-select effect re-runs on
 * `[autoSelectBestPatron, autoSelected, primeAccount?.address,
 * codexAccounts.length]` only: hydration changes none of those, so an effect
 * that fires pre-hydration builds an EMPTY pub set, finds no satisfiable
 * guard, and latches `autoSelected` forever. That race is pre-existing and
 * out of scope here, so the zone is mounted after hydration rather than
 * worked around inside it.
 */
function HydrationGate({ children }: { children: React.ReactNode }) {
  const { kadenaSeeds } = useCodex();
  const seedCount = (kadenaSeeds ?? []).length;
  return (
    <>
      <span data-testid="seed-count">{seedCount}</span>
      {seedCount > 0 ? children : null}
    </>
  );
}

interface MountOpts {
  readonly accounts: IOuroAccount[];
  readonly patronMode?: "prime" | "resident" | "custom";
  readonly primeAccount?: IOuroAccount | null;
  readonly autoSelectBestPatron?: boolean;
  readonly onSelectCustomAccount?: (a: IOuroAccount) => void;
  readonly onPatronModeChange?: (m: "prime" | "resident" | "custom") => void;
  readonly pureKeypairPubs?: readonly string[];
}

async function mountPatronZone({
  accounts,
  patronMode = "custom",
  primeAccount = PRIME,
  autoSelectBestPatron = false,
  onSelectCustomAccount = () => {},
  onPatronModeChange = () => {},
  pureKeypairPubs = [],
}: MountOpts): Promise<void> {
  const adapter = await seededAdapter({ accounts, pureKeypairPubs });
  render(
    <CodexProvider adapter={adapter}>
      <HydrationGate>
      <PatronZonePattern2
        patronMode={patronMode}
        onPatronModeChange={onPatronModeChange}
        primeAccount={primeAccount}
        residentAccount={null}
        codexAccounts={accounts}
        selectedCustomAccount={null}
        onSelectCustomAccount={onSelectCustomAccount}
        ignisCost={10}
        virtualToggleActive
        patronIgnisBalance={100}
        autoSelectBestPatron={autoSelectBestPatron}
      />
      </HydrationGate>
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("seed-count").textContent).toBe("1"),
  );
}

/** Open the Custom dropdown through the 3-way toggle the trigger sits under. */
function openCustomDropdown(): void {
  const toggleRow = screen.getByText("Custom").parentElement!;
  fireEvent.click(toggleRow.nextElementSibling as HTMLElement);
}

describe("the Custom patron dropdown", () => {
  it("omits an observational account the codex cannot spend from, and lists the one it can", async () => {
    await mountPatronZone({
      accounts: [PRIME, SEED_NO_PAY, OBS_FOREIGN_PAY, OBS_OWN_PAY],
    });
    openCustomDropdown();

    // This dropdown filters on `isActive` alone, so nothing else was keeping
    // a watched account out of the list of accounts offered to pay.
    expect(screen.queryByText(truncAddr(OBS_FOREIGN_PAY.address))).toBe(null);
    expect(
      screen.getByText(truncAddr(OBS_OWN_PAY.address)).textContent,
    ).toBe(truncAddr(OBS_OWN_PAY.address));
    expect(screen.getByText(truncAddr(PRIME.address))).toBeTruthy();
    // The out-of-scope seed-derived case, at the dropdown too.
    expect(screen.getByText(truncAddr(SEED_NO_PAY.address))).toBeTruthy();
  });
});

// ── PatronZonePattern2's own pool — PatronSpend.tsx:527 ────────────────────

describe("PatronZonePattern2's auto-select pool", () => {
  it("passes over the richest observational account the codex cannot spend from", async () => {
    ignisBalances.set(OBS_FOREIGN_PAY.address, 1000);
    ignisBalances.set(SEED_NO_PAY.address, 100);
    ignisBalances.set(PRIME_UNSAT.address, 5);
    const selected: IOuroAccount[] = [];

    await mountPatronZone({
      accounts: [OBS_FOREIGN_PAY, SEED_NO_PAY, PRIME_UNSAT],
      patronMode: "prime",
      primeAccount: PRIME_UNSAT,
      autoSelectBestPatron: true,
      onSelectCustomAccount: (a) => selected.push(a),
    });

    await waitFor(() => expect(selected.length).toBe(1));
    expect(selected[0]?.address).toBe(SEED_NO_PAY.address);
  });

  it("selects an observational account whose payment key the codex holds", async () => {
    ignisBalances.set(OBS_OWN_PAY.address, 1000);
    ignisBalances.set(SEED_NO_PAY.address, 100);
    ignisBalances.set(PRIME_UNSAT.address, 5);
    const selected: IOuroAccount[] = [];

    await mountPatronZone({
      accounts: [OBS_OWN_PAY, SEED_NO_PAY, PRIME_UNSAT],
      patronMode: "prime",
      primeAccount: PRIME_UNSAT,
      autoSelectBestPatron: true,
      onSelectCustomAccount: (a) => selected.push(a),
    });

    await waitFor(() => expect(selected.length).toBe(1));
    expect(selected[0]?.address).toBe(OBS_OWN_PAY.address);
  });
});

/**
 * THE POOL'S OWN GUARD CHECK MUST SEE PURE KEYPAIRS.
 *
 * `PatronSpend.tsx:559` built its pub set as
 * `buildCodexPubSet(kadenaSeeds, stoaChainAccounts)` — TWO arguments. The
 * third slot is pure keypairs, and omitting it silently under-selects: an
 * account whose guard is satisfiable only by a pure keypair is reported
 * unreachable and skipped, so the pool hands the patron slot to a poorer
 * account (or to none) for no reason the user can see.
 *
 * Pre-existing, and nothing to do with accounts added by address — but it is
 * the SAME under-selection the capability primitive documents at length
 * (`accounts/accountControl.ts`, "THE THREE-ARGUMENT FORM"), sitting in the
 * one place that duplicates the pool rule. The hook's own copy
 * (`usePatronAutoSelect.ts:227`) always passed all three.
 */
describe("PatronZonePattern2's guard check — the third argument", () => {
  it("selects an account whose guard is satisfied only by a PURE KEYPAIR", async () => {
    ignisBalances.set(PURE_GUARDED.address, 1000);
    ignisBalances.set(SEED_NO_PAY.address, 100);
    ignisBalances.set(PRIME_UNSAT.address, 5);
    const selected: IOuroAccount[] = [];

    await mountPatronZone({
      accounts: [PURE_GUARDED, SEED_NO_PAY, PRIME_UNSAT],
      patronMode: "prime",
      primeAccount: PRIME_UNSAT,
      autoSelectBestPatron: true,
      pureKeypairPubs: [PURE_GUARD_PUB],
      onSelectCustomAccount: (a) => selected.push(a),
    });

    await waitFor(() => expect(selected.length).toBe(1));
    // With the two-argument call this is SEED_NO_PAY — the poorer account.
    expect(selected[0]?.address).toBe(PURE_GUARDED.address);
  });
});
