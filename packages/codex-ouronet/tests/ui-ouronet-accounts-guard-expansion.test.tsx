/**
 * The bug report this closes: a Payment Key guarded by a FOREIGN (unnamespaced) keyset-ref —
 * `{"keysetref":"stoa-foundation-keyset"}`, no "ns." prefix — showed "unknown guard shape" and a
 * raw JSON dump instead of resolving, while the account's own namespaced Guard right next to it
 * resolved fine as a flat `keyset-ref (name)` pill with no expanded keys shown either.
 *
 * Two things fixed together, both exercised here: (1) `detectGuardKind`/`qualifiedKeysetRefName`
 * now recognise the bare-string keysetref shape at all (`ui-guard-tree.test.ts` pins the pure
 * function; this file proves the real component path), and (2) a resolved keyset-ref now EXPANDS
 * into its real keys (not just a flat ref-name pill) via `resolveKeysetRefForDisplay`, reusing
 * the same `resolvedKeysets` chain-read cache `readCustody`'s expanded view already populates —
 * now broadened to also scan the Payment-Key Guard and Governor, not just the account Guard.
 *
 * Harness mirrors `tests/ui-ouronet-accounts-custody.test.tsx`'s conventions exactly (same
 * `ouroFx`/`Seeder`/`renderTab`/`expandRow` helpers, same `describeKeyset` mock idiom).
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, cleanup } from "@testing-library/react";

vi.mock("../src/zbom/ouroSelectorReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getAccountSelectorDataLive: async () => [] };
});

const describeKeysetMock = vi.fn();
vi.mock("@ouronet/ouronet-core/interactions/guardFunctions", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, describeKeyset: (...args: unknown[]) => describeKeysetMock(...args) };
});

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useOuroAccounts } from "@ancientpantheon/codex-ouronet/hooks";
import { OuronetAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

const FOREIGN_KEY = "c".repeat(64);
const OWN_KEY = "d".repeat(64);

const ouroFx = (over: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: over.id ?? "o1",
  name: over.name ?? "My Account",
  version: "1.0.0",
  isSmart: over.isSmart ?? false,
  address: over.address ?? "Ѻ.my-account",
  guard: over.guard ?? null,
  stoaChainLedger: null,
  publicKey: over.publicKey ?? "p".repeat(64),
  secret: "s",
  backup: "b",
  ...over,
});

function Seeder({ accounts }: { accounts: IOuroAccount[] }) {
  const { addAccount } = useOuroAccounts();
  const { isReady } = useCodex();
  React.useEffect(() => {
    if (!isReady) return;
    accounts.forEach((a) => void addAccount(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);
  return null;
}

async function renderTab(accounts: IOuroAccount[]) {
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <Seeder accounts={accounts} />
      <OuronetAccountsTab />
    </CodexProvider>,
  );
  await screen.findByText(accounts.length === 1 ? "Codex Ouronet Master" : (accounts[1].name as string));
  return utils;
}

function expandRow(card: HTMLElement) {
  const header = card.querySelector('[role="button"]') as HTMLElement;
  fireEvent.click(header);
}

describe("Payment-Key Guard — a foreign/unnamespaced keyset-ref resolves and expands", () => {
  beforeEach(() => { describeKeysetMock.mockReset(); });
  afterEach(cleanup);

  it("shows the real resolved keys (foreign-labeled) instead of 'unknown guard shape'", async () => {
    describeKeysetMock.mockImplementation(async (name: string) =>
      name === "stoa-foundation-keyset"
        ? { keys: [FOREIGN_KEY], pred: "keys-any" }
        : Promise.reject(new Error("unexpected name")),
    );

    await renderTab([
      ouroFx({
        id: "prime",
        name: "Prime",
        isActive: true,
        stoaChainLedger: "Ѻ.payment-address",
        paymentKeyGuard: { keysetref: "stoa-foundation-keyset" } as unknown,
        guard: { keys: [OWN_KEY], pred: "keys-any" } as unknown as IOuroAccount["guard"],
      }),
    ]);

    const card = screen.getByText("Prime").closest("div[style*='border-radius']") as HTMLElement;
    expandRow(card);

    await waitFor(() => {
      expect(within(card).queryByText("unknown guard shape")).toBeNull();
      expect(within(card).getByText(FOREIGN_KEY)).toBeTruthy();
    });
    // "Foreign Key" legitimately appears twice here: once for the Payment Key address itself
    // (also unrecognised), once for the expanded guard's own foreign member key.
    expect(within(card).getAllByText("Foreign Key").length).toBeGreaterThan(0);
    expect(describeKeysetMock).toHaveBeenCalledWith("stoa-foundation-keyset");
  });

  it("still shows the unresolved ref pill (not a crash) while the read is in flight", async () => {
    let resolveRead!: (v: { keys: string[]; pred: string }) => void;
    describeKeysetMock.mockImplementation(() => new Promise((res) => { resolveRead = res; }));

    await renderTab([
      ouroFx({
        id: "prime",
        name: "Prime",
        isActive: true,
        stoaChainLedger: "Ѻ.payment-address",
        paymentKeyGuard: { keysetref: "stoa-foundation-keyset" } as unknown,
      }),
    ]);

    const card = screen.getByText("Prime").closest("div[style*='border-radius']") as HTMLElement;
    expandRow(card);

    await waitFor(() => {
      expect(within(card).getByText("stoa-foundation-keyset")).toBeTruthy();
    });
    expect(within(card).queryByText("unknown guard shape")).toBeNull();

    resolveRead({ keys: [FOREIGN_KEY], pred: "keys-any" });
    await waitFor(() => expect(within(card).getByText(FOREIGN_KEY)).toBeTruthy());
  });
});
