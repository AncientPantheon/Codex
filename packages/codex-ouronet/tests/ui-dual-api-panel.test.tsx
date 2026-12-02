/**
 * <DualApiPanel> — canon rule 7 proof: the Rename/Revoke launchers'
 * `patron`+`executor` fill actually reaches `PreZbomHint`'s own `values=`
 * prop with REAL account addresses (the Standard half's owner for
 * `executor`, the prime account for `patron`), not a hand-reconstructed
 * stand-in — closes the same test-coverage gap `ui-single-api-panel.test.tsx`
 * closes for the Link launcher.
 */
import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import type { IOuroAccount } from "../src/types/entities.js";
import type { ApiKeyRow, DualLinkRow } from "../src/zbom/pythia/deployApiKey.js";

const capturedValues: Record<string, Array<Record<string, string> | undefined>> = {};
vi.mock("../src/zbom/cfm/PreZbomHint.js", () => ({
  default: ({ entrypoint, values, children }: { entrypoint: string | readonly string[]; values?: Record<string, string>; children: React.ReactNode }) => {
    // `Array.isArray`'s type predicate is `arg is any[]`, and a `readonly
    // string[]` is not assignable to `any[]` (readonly -> mutable is
    // blocked), so TS can't narrow the false branch back to plain `string`
    // — the ternary's result stays `string | readonly string[]` without an
    // explicit annotation here, which then fails to index `capturedValues`.
    const key: string = Array.isArray(entrypoint) ? entrypoint.join(",") : (entrypoint as string);
    (capturedValues[key] ??= []).push(values);
    return <>{children}</>;
  },
}));

const getDualApiKeySelectorDataMock = vi.fn();
vi.mock("../src/zbom/pythia/deployApiKey.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getDualApiKeySelectorData: (...args: unknown[]) => getDualApiKeySelectorDataMock(...args),
    getPythiaPrices: async () => null,
  };
});

vi.mock("../src/zbom/modals/RenameDualLaneModal.js", () => ({ default: () => null }));
vi.mock("../src/zbom/modals/RevokeDualLinkModal.js", () => ({ default: () => null }));

import { DualApiPanel } from "../src/ui/tabs/DualApiPanel.js";
import { RENAME_DUAL_LANE_KEY, REVOKE_DUAL_LINK_KEY } from "../src/zbom/pythia/dualLinkOps.js";
import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";

afterEach(() => cleanup());

/** The panel's patron is resolved by IDENTITY off the codex's settled master
 *  (`useMasterPatronAccount`), so it is mounted the way production mounts it:
 *  inside a `<CodexProvider>`. `settledMasterId` undefined is the
 *  NEVER-MIGRATED codex — no `codexMasterSeed` row at all. */
async function panelAdapter(settledMasterId?: string): Promise<MemoryCodexAdapter> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    uiSettings: { ...DEFAULT_UI_SETTINGS, patronSelectionMode: "prime" },
    ...(settledMasterId
      ? {
          codexMasterSeed: {
            ouroAccountId: settledMasterId,
            chainwebSeedId: "cw-1",
            establishedAt: "2026-11-01T00:00:00.000Z",
          },
        }
      : {}),
  });
  return adapter;
}

function acct(overrides: Partial<IOuroAccount>): IOuroAccount {
  return {
    id: overrides.address ?? "id",
    version: "1",
    isSmart: false,
    address: "Σ.default",
    guard: null,
    stoaChainLedger: null,
    publicKey: "pub",
    secret: "secret",
    backup: "backup",
    ...overrides,
  } as IOuroAccount;
}

const STD_ADDR = "₱.standardhalf";
const STD_OWNER = "Σ.standardowner";
const SMT_ADDR = "Π.smarthalf";
const PRIME_ADDR = "Σ.primeaccount";
const composite = `${STD_ADDR}|${SMT_ADDR}`;

/** The DISPLACED legacy prime: list position 0 on a settled codex, still
 *  carrying its `isPrime` provenance flag (settlement never moves it). */
const LEGACY_ADDR = "Ѻ.legacyprime";
const LEGACY_ID = "acc-legacy";
/** The account the eligibility wizard settled as Codex Ouronet Master — the
 *  account that actually pays the IGNIS and signs, at position 1. */
const MASTER_ADDR = "Ѻ.hodlermaster";
const MASTER_ID = "acc-master";

/** Mount the panel over one dual-link row, inside a provider whose codex is
 *  settled (or not) on `settledMasterId`. Returns once the row has rendered. */
async function mountPanel(accounts: IOuroAccount[], settledMasterId?: string): Promise<void> {
  Object.keys(capturedValues).forEach((k) => delete capturedValues[k]);
  getDualApiKeySelectorDataMock.mockResolvedValue([
    { "standard-apollo": STD_ADDR, "smart-apollo": SMT_ADDR, "consumer-lane": "SomeLane", "iz-active": true, "is-registered": true } satisfies DualLinkRow,
  ]);
  const apiKeyMap = new Map<string, ApiKeyRow>([
    [STD_ADDR, { public: STD_ADDR, counterpart: SMT_ADDR, "owner-account": STD_OWNER, "registered-at": 0, "updated-at": 0, "apollo-account": STD_ADDR, "is-registered": true }],
  ]);
  render(
    <CodexProvider adapter={await panelAdapter(settledMasterId)}>
      <DualApiPanel
        standardApollo={[acct({ address: STD_ADDR })]}
        smartApollo={[acct({ address: SMT_ADDR, isSmart: true })]}
        apiKeyMap={apiKeyMap}
        accounts={accounts}
      />
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByText("Dual API Key")).toBeTruthy());
}

/** The LAST `values=` each launcher rendered with — the fill the user would be
 *  looking at once the codex has finished hydrating. */
function lastFill(key: string): Record<string, string> | undefined {
  const calls = capturedValues[key];
  expect(calls, `${key} was never rendered`).toBeTruthy();
  return calls[calls.length - 1];
}

describe("<DualApiPanel> — Rename/Revoke launchers' patron+executor fill", () => {
  it("fills executor with the pair's real Standard-half owner and patron with the prime account (accounts[0]) — never a placeholder or a wrong-context guess", async () => {
    // A NEVER-MIGRATED codex: no `codexMasterSeed` row at all, so the patron
    // must stay exactly what it is today — list position 0. This case is the
    // backwards-compatibility guard and must hold both before and after the
    // identity resolution lands.
    await mountPanel([acct({ address: PRIME_ADDR }), acct({ address: STD_OWNER })]);

    for (const key of [RENAME_DUAL_LANE_KEY, REVOKE_DUAL_LINK_KEY]) {
      const last = lastFill(key);
      expect(last?.executor, `${key}.executor`).toBe(STD_OWNER);
      expect(last?.patron, `${key}.patron`).toBe(PRIME_ADDR);
      expect(last?.["dual-link-key"], `${key}["dual-link-key"]`).toBe(composite);
    }
  });
});

/**
 * On a SETTLED codex the patron preview must name the account the modal will
 * ACTUALLY use. `RevokeDualLinkModal`/`RenameDualLaneModal` resolve their
 * "Prime" patron slot through `useMasterPatronAccount` (by identity), and this
 * panel's own comment promises its hover fill matches that resolution — so a
 * preview still reading `accounts[0]` names an account that will neither pay
 * the IGNIS nor sign, which the user can only discover by pressing.
 *
 * The address is asserted both ways round (it IS the master's, it is NOT the
 * displaced position-0 account's): a "defined" or label-shaped check would
 * pass while the wrong payer previewed.
 */
describe("<DualApiPanel> — settled codex, the master is NOT at position 0", () => {
  it("previews the settled master as patron, not the displaced position-0 prime", async () => {
    await mountPanel(
      [
        acct({ id: LEGACY_ID, address: LEGACY_ADDR, isPrime: true }),
        acct({ id: MASTER_ID, address: MASTER_ADDR }),
        acct({ address: STD_OWNER }),
      ],
      MASTER_ID,
    );

    for (const key of [RENAME_DUAL_LANE_KEY, REVOKE_DUAL_LINK_KEY]) {
      // `waitFor`: `codexMasterSeed` only reaches the store once the adapter
      // snapshot has hydrated, so the FIRST render legitimately still shows
      // the fallback. What must be true is where it SETTLES.
      await waitFor(() => {
        const last = lastFill(key);
        expect(last?.patron, `${key}.patron`).toBe(MASTER_ADDR);
      });
      const last = lastFill(key);
      expect(last?.patron, `${key}.patron must not be the displaced prime`).not.toBe(LEGACY_ADDR);
      // The executor is a different value with different semantics (the pair's
      // Standard-half owner) and must not move with the patron.
      expect(last?.executor, `${key}.executor`).toBe(STD_OWNER);
    }
  });
});
