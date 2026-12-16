/**
 * <CodexInfoPanel> — observational-account split (T3, codex-info-barebone-
 * enriched).
 *
 * Both `CodexInfoPanel` (codex-ui, here) and `CodexInfoCard` (codex-ouronet)
 * used to fold observational (added-by-address, keyless) Ouronet accounts
 * into one blended headline count, so "accounts: 7" could mean "4 owned + 3
 * watched" with no way to tell which from the number alone. This file pins
 * the fix on this panel's side: `ouroAccountsOwnedCount` /
 * `ouroAccountsObservationalCount` partition the accounts correctly, the
 * existing `ouroAccountsCount` total is untouched (additive, not a rename),
 * and the default markup surfaces both counts as separate rows.
 *
 * codex-ui cannot import codex-ouronet's own `isObservationalAccount`
 * predicate (the dependency only runs one way — see design.md's Approach),
 * so the component carries a small local, file-scoped copy of the same
 * two-line check instead of sharing a function across that boundary. These
 * tests exercise the component's observable behaviour, not that local copy
 * directly.
 */

import * as React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { renderHook, act } from "@testing-library/react";

import { CodexProvider, useCodexStore } from "../src/provider/index.js";
import { CodexInfoPanel } from "../src/components/CodexInfoPanel.js";
import type { CodexInfoRenderArgs } from "../src/components/CodexInfoPanel.js";

// Value imports here are TEST-only (tests/ is not scanned by the graph
// guard) — mirrors the exact seam-injection pattern `tests/hooks.test.tsx`
// already uses for this package's other component/hook tests.
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

afterEach(cleanup);

function mkWrapper(adapter: MemoryCodexAdapter) {
  return ({ children }: { children: React.ReactNode }) => (
    <CodexProvider createStore={createCodexStore} adapter={adapter}>
      {children}
    </CodexProvider>
  );
}

// Same fixture shape as `tests/hooks.test.tsx`'s `ouroFx`.
const ouroFx = (
  id: string,
  overrides: Partial<IOuroAccount> = {}
): IOuroAccount => ({
  id,
  name: "Test Ouro",
  version: "1.0.0",
  isSmart: false,
  address: "Ѻ." + id,
  guard: null,
  stoaChainLedger: null,
  publicKey: "pk-" + id,
  secret: "secret-" + id,
  backup: "backup-" + id,
  ...overrides,
});

/** Seeds 4 owned + 3 `isObservational: true` accounts directly on the store,
 *  bypassing `useOuroAccounts().addAccount`'s auto-`isPrime` behaviour (not
 *  relevant here — these tests only care about the observational split). */
async function seedMixedAccounts(adapter: MemoryCodexAdapter) {
  const { result } = renderHook(() => useCodexStore(), {
    wrapper: mkWrapper(adapter),
  });
  await waitFor(() => expect(result.current.getState().ready).toBe(true));
  await act(async () => {
    const { actions } = result.current.getState();
    for (let i = 0; i < 4; i++) {
      await actions.addOuroAccount(ouroFx(`owned-${i}`));
    }
    for (let i = 0; i < 3; i++) {
      await actions.addOuroAccount(
        ouroFx(`obs-${i}`, { isObservational: true })
      );
    }
  });
  return result;
}

describe("CodexInfoPanel — observational account split", () => {
  it("render prop: partitions 4 owned + 3 observational accounts into ouroAccountsOwnedCount/ouroAccountsObservationalCount, while ouroAccountsCount keeps reporting the unchanged total of 7", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    await seedMixedAccounts(adapter);

    let captured: CodexInfoRenderArgs | undefined;
    render(
      <CodexProvider createStore={createCodexStore} adapter={adapter}>
        <CodexInfoPanel
          render={(args) => {
            captured = args;
            return null;
          }}
        />
      </CodexProvider>
    );

    await waitFor(() => expect(captured?.isReady).toBe(true));
    expect(captured?.ouroAccountsOwnedCount).toBe(4);
    expect(captured?.ouroAccountsObservationalCount).toBe(3);
    // Additive: the pre-existing total field is unaffected by the new split.
    expect(captured?.ouroAccountsCount).toBe(7);
  });

  it("default markup: renders the owned count and observational count as two separate <dd> rows", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    await seedMixedAccounts(adapter);

    render(
      <CodexProvider createStore={createCodexStore} adapter={adapter}>
        <CodexInfoPanel />
      </CodexProvider>
    );

    await waitFor(() => expect(screen.getByText("4")).toBeInTheDocument());
    expect(screen.getByText("Ouro accounts")).toBeInTheDocument();
    expect(screen.getByText("Observational Ouro accounts")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("a legacy entry carrying only isObserved: true (no isObservational) is still counted as observational, not owned", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    const { result } = renderHook(() => useCodexStore(), {
      wrapper: mkWrapper(adapter),
    });
    await waitFor(() => expect(result.current.getState().ready).toBe(true));
    await act(async () => {
      const { actions } = result.current.getState();
      await actions.addOuroAccount(ouroFx("owned-0"));
      await actions.addOuroAccount(
        ouroFx("legacy-observed-0", { isObserved: true })
      );
    });

    let captured: CodexInfoRenderArgs | undefined;
    render(
      <CodexProvider createStore={createCodexStore} adapter={adapter}>
        <CodexInfoPanel
          render={(args) => {
            captured = args;
            return null;
          }}
        />
      </CodexProvider>
    );

    await waitFor(() => expect(captured?.isReady).toBe(true));
    expect(captured?.ouroAccountsOwnedCount).toBe(1);
    expect(captured?.ouroAccountsObservationalCount).toBe(1);
    expect(captured?.ouroAccountsCount).toBe(2);
  });
});
