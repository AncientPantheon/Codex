/**
 * <OuronetAccountsTab> — canon rule 7 proof, the `accounts[0]`/single-account
 * edge case: with exactly ONE codex account, that account is BOTH the row's
 * own account (`self`) and the prime account (`accounts[0]`) — the
 * `resolvePatronFillValue`/`withPatron` ternary in `OuronetAccountsTab.tsx`
 * must still produce a real, defined `patron` value here, not `undefined`
 * or a crash. A genuinely empty accounts list never reaches `AccountRow`
 * at all (confirmed: `OuronetAccountsTab.tsx` only renders rows for a
 * non-empty list), so this single-account case is the real, reachable edge
 * this file's own pure-function tests (`zbom-prezbom-fill-map.test.ts`)
 * cannot exercise on their own.
 */
import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

/** Expand a collapsed account row by clicking its header button — mirrors
 *  ui-ouronet-accounts-tab.test.tsx's own `expandRow` helper exactly. */
function expandRow(card: HTMLElement) {
  const header = card.querySelector('[role="button"]') as HTMLElement;
  fireEvent.click(header);
}

vi.mock("../src/zbom/ouroSelectorReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getAccountSelectorDataLive: async () => [] };
});

const capturedValues: Record<string, Array<Record<string, string> | undefined>> = {};
vi.mock("../src/zbom/cfm/PreZbomHint.js", () => ({
  default: ({ entrypoint, values, children }: { entrypoint: string | readonly string[]; values?: Record<string, string>; children: React.ReactNode }) => {
    // See ui-dual-api-panel.test.tsx's own comment on this exact line shape:
    // `Array.isArray`'s `arg is any[]` predicate can't narrow a
    // `readonly string[]` union member back to `string` in the false
    // branch, so the cast is required, not decorative.
    const key: string = Array.isArray(entrypoint) ? entrypoint.join(",") : (entrypoint as string);
    (capturedValues[key] ??= []).push(values);
    return <>{children}</>;
  },
}));

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useOuroAccounts } from "@ancientpantheon/codex-ouronet/hooks";
import { OuronetAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
import { DEFAULT_UI_SETTINGS } from "@ancientpantheon/codex-ouronet/types";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

// Several cases in this file now mount the tab, so the unmount is explicit
// rather than left to the auto-cleanup — a leftover tree would keep pushing
// into `capturedValues` while the next case reads it.
afterEach(() => cleanup());

const KEY = "a".repeat(64);
const ADDRESS = "Ѻ.only-account";

const ouroFx = (over: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: over.id ?? "o1",
  name: over.name ?? "My Account",
  version: "1.0.0",
  isSmart: over.isSmart ?? false,
  address: over.address ?? ADDRESS,
  // Activated + guarded, so the expanded row's "Rotate Guard" launcher
  // (gated on `isActivated && account.guard`, OuronetAccountsTab.tsx:750)
  // actually renders — a bare, never-activated fixture never reaches a
  // `withPatron`-filled PreZbomHint at all.
  guard: over.guard ?? { pred: "keys-all", keys: [KEY] },
  isActive: over.isActive ?? true,
  stoaChainLedger: over.stoaChainLedger ?? null,
  publicKey: over.publicKey ?? KEY,
  secret: "s",
  backup: "b",
  ...over,
});

function Seeder({ accounts }: { accounts: IOuroAccount[] }) {
  const { addAccount } = useOuroAccounts();
  const { isReady } = useCodex();
  React.useEffect(() => {
    if (isReady) accounts.forEach((a) => void addAccount(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);
  return null;
}

describe("<OuronetAccountsTab> — single-account codex, accounts[0] IS the only account", () => {
  it("withPatron's patron value is defined and real (the account's own address) — never undefined, never a crash, for a single-account codex", async () => {
    Object.keys(capturedValues).forEach((k) => delete capturedValues[k]);
    const adapter = new MemoryCodexAdapter("dev");
    render(
      <CodexProvider adapter={adapter}>
        <Seeder accounts={[ouroFx()]} />
        <OuronetAccountsTab />
      </CodexProvider>,
    );
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card);

    const calls = await waitFor(() => {
      const found = capturedValues["TS01-C1.DALOS|C_RotateGuard"];
      expect(found, "C_RotateGuard was never rendered").toBeTruthy();
      return found;
    });
    const last = calls[calls.length - 1];
    expect(last?.patron).toBe(ADDRESS);
    expect(last?.executor).toBe(ADDRESS);
  });
});

/**
 * ── The patron preview on a SETTLED codex ───────────────────────────────────
 *
 * The block above covers the single-account codex, where `accounts[0]` and the
 * master are necessarily the same row and nothing can disagree. These two
 * cases cover the codex the owner actually runs: a MIGRATED one, where the
 * eligibility wizard settled the master at a position that is NOT 0, so
 * position 0 holds the DISPLACED LEGACY PRIME.
 *
 * WHY THIS MATTERS, concretely: the pre-ZBOM tooltip exists to show the user
 * the REAL transaction before they press — and this tab's own comment on
 * `patronFillValue` promises it "shows the SAME patron the modal is about to
 * open with, not a guess". The nine modals now resolve their patron by
 * IDENTITY (`useMasterPatronAccount`), so a preview still reading `accounts[0]`
 * names an account that will neither pay the IGNIS nor sign — a trust defect,
 * and one the user can only discover by pressing.
 *
 * The assertion is the captured `patron` VALUE (an address), both positively
 * (it is the master's) and negatively (it is not the displaced prime's). A
 * "defined" check or a label check would pass while the wrong address
 * previews, which is exactly the bug.
 */

const LEGACY_ADDRESS = "Ѻ.LEGACYPRIME";
const MASTER_ADDRESS = "Ѻ.HODLERMASTER";
const TARGET_ADDRESS = "Ѻ.TARGETACC";
const ROTATE_GUARD = "TS01-C1.DALOS|C_RotateGuard";

/** Index 0 — the displaced legacy prime. Keeps its `isPrime` provenance flag
 *  (settlement does not move it), which is also what makes the never-migrated
 *  case below land on this same row by BOTH surviving fallbacks. */
const LEGACY = ouroFx({ id: "acc-legacy", name: "CodexPrime", address: LEGACY_ADDRESS, isPrime: true });
/** Index 1 — the account the wizard settled as Codex Ouronet Master. */
const MASTER = ouroFx({ id: "acc-master", name: "AncientHodler", address: MASTER_ADDRESS });
/** Index 2 — the row whose Rotate Guard launcher is hovered. Its own account
 *  is the `executor`; the patron must be the master, never this row and never
 *  index 0. */
const TARGET = ouroFx({ id: "acc-target", name: "Target", address: TARGET_ADDRESS });

/** A real adapter snapshot — the same way `zbom-patron-settled-master.test.tsx`
 *  seeds a settled codex. `patronSelectionMode: "prime"` pins the mode under
 *  test (the default, "wealthiest", also seeds `prime`, but naming it here
 *  keeps the case from depending on that). */
async function tabAdapter(settled: boolean): Promise<MemoryCodexAdapter> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: [LEGACY, MASTER, TARGET],
    uiSettings: { ...DEFAULT_UI_SETTINGS, patronSelectionMode: "prime" },
    ...(settled
      ? {
          codexMasterSeed: {
            ouroAccountId: MASTER.id,
            chainwebSeedId: "cw-1",
            establishedAt: "2026-11-01T00:00:00.000Z",
          },
        }
      : {}),
  });
  return adapter;
}

/** Mount the tab over that snapshot and expand the TARGET row, returning every
 *  `C_RotateGuard` fill captured FOR THAT ROW (matched on `executor`, so a
 *  sibling row's launcher can never be mistaken for it). */
async function targetRowRotateGuardFills(settled: boolean): Promise<Array<Record<string, string> | undefined>> {
  Object.keys(capturedValues).forEach((k) => delete capturedValues[k]);
  render(
    <CodexProvider adapter={await tabAdapter(settled)}>
      <OuronetAccountsTab />
    </CodexProvider>,
  );
  const card = await waitFor(() => {
    const el = document.querySelector(`[data-account-id="${TARGET.id}"]`);
    expect(el, "the TARGET account row never rendered").toBeTruthy();
    return el as HTMLElement;
  });
  expandRow(card);
  return await waitFor(() => {
    const mine = (capturedValues[ROTATE_GUARD] ?? []).filter((v) => v?.executor === TARGET_ADDRESS);
    expect(mine.length, "C_RotateGuard was never rendered for the TARGET row").toBeGreaterThan(0);
    return mine;
  });
}

describe("<OuronetAccountsTab> — settled codex, the master is NOT at position 0", () => {
  it("previews the SETTLED MASTER's address as patron, not the displaced position-0 prime's", async () => {
    const fills = await targetRowRotateGuardFills(true);
    const last = fills[fills.length - 1];
    expect(last?.patron).toBe(MASTER_ADDRESS);
    expect(last?.patron).not.toBe(LEGACY_ADDRESS);
    // The row's own account still fills `executor` — the patron moving must
    // not drag the subject of the operation with it.
    expect(last?.executor).toBe(TARGET_ADDRESS);
  });

  it("never previews the displaced position-0 prime as patron on ANY row's launcher", async () => {
    await targetRowRotateGuardFills(true);
    const patrons = (capturedValues[ROTATE_GUARD] ?? []).map((v) => v?.patron);
    expect(patrons.length).toBeGreaterThan(0);
    expect(patrons).not.toContain(LEGACY_ADDRESS);
  });

  it("a NEVER-MIGRATED codex (no codexMasterSeed) still previews accounts[0] exactly as before", async () => {
    const fills = await targetRowRotateGuardFills(false);
    const last = fills[fills.length - 1];
    expect(last?.patron).toBe(LEGACY_ADDRESS);
    expect(last?.executor).toBe(TARGET_ADDRESS);
  });
});
