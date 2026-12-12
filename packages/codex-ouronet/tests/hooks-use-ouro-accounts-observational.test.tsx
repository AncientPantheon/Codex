/**
 * `useOuroAccounts().addObservationalAccount` — the hook seam the add-by-
 * address form actually calls (design D6).
 *
 * The action itself is specced in `tests/add-observational-account.test.ts`,
 * driven off `createCodexStore()` directly. What has NO runtime coverage is
 * the wiring: `useOuroAccounts` exposes the store action under a DIFFERENT
 * name (`addObservationalAccount` → `actions.addObservationalOuroAccount`),
 * and that rename was verified by typecheck alone — which cannot catch it
 * being pointed at the wrong action, because `addOuroAccount`'s and
 * `addObservationalOuroAccount`'s argument types are both objects carrying an
 * `address`. A mis-wire to `addOuroAccount` would compile, "succeed", and
 * persist a row with no `isObservational`, no prefix-derived `isSmart`, and no
 * validation — i.e. the clobber and the wrong-signing-branch hazards both,
 * arriving through the one call site the UI uses.
 *
 * So the cases below assert things ONLY the real action can produce:
 *
 *   - `isSmart: true` read off a `Σ.` prefix (D6b) — `addOuroAccount` would
 *     have taken whatever the caller passed, and the form passes nothing;
 *   - the row reaching the ADAPTER, not just React state — the form's success
 *     path closes the modal, so a write that never persisted would be
 *     invisible until the next load;
 *   - a typed refusal on a malformed paste, with nothing written.
 *
 * HARNESS: `renderHook` + `<CodexProvider>` + `MemoryCodexAdapter`, the
 * convention `tests/hooks.test.tsx` uses for every other CRUD hook.
 */

import * as React from "react";
import { describe, it, expect } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import {
  useOuroAccounts,
  useActiveWallet,
  useCodex,
} from "@ancientpantheon/codex-ouronet/hooks";
import { CodexInvalidAddressError } from "@ancientpantheon/codex-ouronet/errors";

const SMART = "Σ.watchedSmartAccountString";

function mkWrapper(adapter: MemoryCodexAdapter) {
  return ({ children }: { children: React.ReactNode }) => (
    <CodexProvider adapter={adapter}>{children}</CodexProvider>
  );
}

function renderAccountsHook(adapter: MemoryCodexAdapter) {
  return renderHook(
    () => ({
      ouro: useOuroAccounts(),
      active: useActiveWallet(),
      codex: useCodex(),
    }),
    { wrapper: mkWrapper(adapter) },
  );
}

describe("useOuroAccounts().addObservationalAccount", () => {
  it("reaches the real store action — the row is tagged, reads isSmart off the prefix, and lands in the adapter", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    const { result } = renderAccountsHook(adapter);
    await waitFor(() => expect(result.current.codex.isReady).toBe(true));

    await act(async () => {
      await result.current.ouro.addObservationalAccount({ address: SMART });
    });

    // The hook's OWN view updates — this is what the accounts list renders.
    const accounts = result.current.ouro.accounts;
    expect(accounts).toHaveLength(1);
    const row = accounts[0]!;
    expect(row.isObservational).toBe(true);
    // Derived from the `Σ.` prefix by the action (D6b). A mis-wire to
    // `addOuroAccount` cannot produce this: the caller passed no `isSmart` at
    // all, and a wrong answer here routes signing down the wrong
    // authorization branch for the whole window before the first chain sync.
    expect(row.isSmart).toBe(true);
    expect(row.originCurve).toBe("dalos");
    expect(row.secret).toBe("");
    // Never asserted at creation — the chain is the authority on activation
    // (D6/acceptance 11).
    expect("isActive" in row).toBe(false);

    // PERSISTED, not merely in state: the form closes on success, so a write
    // that stopped at React state would look identical until the next load.
    const persisted = (await adapter.loadAll()).ouroAccounts;
    expect(persisted.map((a) => a.id)).toEqual([row.id]);
    expect(persisted[0]!.isObservational).toBe(true);
    expect(persisted[0]!.address).toBe(SMART);

    // H5 through the hook: the first account in an empty codex normally
    // auto-primes AND auto-activates, which on a keyless row would anchor the
    // whole codex to an account it may hold no key for — and make it
    // undeletable.
    expect(row.isPrime).toBeFalsy();
    expect(result.current.active.activeOuroAccountId).toBeNull();
  });

  it("rejects a malformed paste with CodexInvalidAddressError and writes nothing", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    const { result } = renderAccountsHook(adapter);
    await waitFor(() => expect(result.current.codex.isReady).toBe(true));

    // The REJECTION has to reach the caller: the form renders the error's own
    // sentence inline, so a hook that swallowed or re-wrapped it would leave
    // a silent dead button on the most common input of all — a typo.
    await expect(
      result.current.ouro.addObservationalAccount({ address: "k:not-an-ouronet-address" }),
    ).rejects.toBeInstanceOf(CodexInvalidAddressError);

    expect(result.current.ouro.accounts).toEqual([]);
    expect((await adapter.loadAll()).ouroAccounts).toEqual([]);
  });
});
