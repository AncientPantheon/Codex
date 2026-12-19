/**
 * ouronet-master-custody/plan.md T1 — the keyset-ref resolver wired into the EXPANDED account
 * view. `guards-master-custody.test.ts`/`guards-custody-wiring.test.ts` (this same `tests/`
 * directory — moved here from a one-off `src/guards/__tests__/` during review, to match this
 * package's established flat-hyphenated test-location convention) already pin the
 * pure functions and grep the component source for the right strings; this file is the one that
 * actually mounts `<OuronetAccountsTab>`, drives a real expand, and watches a keyset-ref-guarded
 * account go from "control state unreadable" to a real Add/Remove button once `describeKeyset`
 * resolves — the exact gap `design.md` names (the owner's own screenshot account,
 * `CustodiansVault`, is guarded this way).
 *
 * Harness mirrors `tests/ui-ouronet-accounts-tab.test.tsx`'s `ouroFx`/`Seeder`/`renderTab`/
 * `expandRow` helpers (same conventions, re-declared locally per this package's one-file-per-
 * surface pattern) plus the sibling-module `vi.mock` idiom `tests/ui-stake-urstoa-modal.test.tsx`
 * already uses for a different `@ouronet/ouronet-core/interactions/*` entrypoint.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, cleanup } from "@testing-library/react";

// Same reason `ui-ouronet-accounts-tab.test.tsx` stubs this: the tab reads live
// URC_0027 chain state via a package-local chain read that would otherwise hang
// in jsdom (no real Stoa node). Stubbed to return no rows.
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
import type { IOuroAccount, IKeyset } from "@ancientpantheon/codex-ouronet/types";
import { OURONET_MASTER_ADMIN_KEY } from "../src/guards/masterCustody.js";

const USER_KEY = "aaaa1111bbbb2222cccc3333dddd4444eeee5555ffff6666aaaa7777bbbb8888";
const M = OURONET_MASTER_ADMIN_KEY;

/** `CustodiansVault`'s real shape, per the owner's own screenshot (design.md). */
const CUSTODIANS_REF = { keysetref: { ns: "ouronet-ns", ksn: "dh_sc_custodians-keyset" } } as unknown as IKeyset;
const CUSTODIANS_QUALIFIED = "ouronet-ns.dh_sc_custodians-keyset";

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

/** Expand a collapsed account row by clicking its header button — same helper as the sibling
 *  suite, re-declared because this file doesn't import across test files. */
function expandRow(card: HTMLElement) {
  const header = card.querySelector('[role="button"]') as HTMLElement;
  fireEvent.click(header);
}

describe("<OuronetAccountsTab> — custody's keyset-ref resolver (ouronet-master-custody T1)", () => {
  beforeEach(() => {
    describeKeysetMock.mockReset();
  });

  // The "clicking Remove..." test below mounts the REAL `RotateGuardModal`, which fires its own
  // unmocked chain-read effects (`getIgnisBalance`, `getStoaChainAccountGuard`, etc. — this file
  // has no reason to mock them, since every other test never opens that modal). Without an
  // explicit unmount between tests those effects can still be in flight when the next test's
  // `render()` runs, surfacing as stray unhandled-rejection noise unrelated to any assertion.
  // Matches the `afterEach(() => cleanup())` convention this package's other modal-mounting
  // suites already use (`rotate-guard-modal-zbom.test.tsx`, `zbom-activate-master-chainweb-seed.test.tsx`).
  afterEach(() => cleanup());

  it("shows 'control state unreadable' before the chain read resolves", async () => {
    // Never resolves within this test — proves the pre-resolution state, not a race.
    describeKeysetMock.mockImplementation(() => new Promise(() => {}));
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card);
    expect(await within(card).findByTestId("custody-unreadable")).toBeTruthy();
    expect(within(card).queryByText(/Ouronet Master Custody/)).toBeNull();
  });

  /**
   * THE REAL EFFECT OF RESOLUTION, measured precisely. A bare keyset-ref IS the account's own
   * primary guard here. Pre-2026-12-19, `planCustodyChange`'s `keyset-ref` branch always answered
   * `needs-composite` for it, in BOTH directions — the test this comment used to describe
   * asserted that only the TEXT changed on resolution, never a button, "regardless of whether
   * the reference resolved."
   *
   * The `u:`-admission ruling changed exactly the ADD half of that: resolved AND holding no
   * custody today (this test's own fixture, `{keys:[USER_KEY], pred:"keys-all"}`, no master key)
   * now gets a real, clickable "Add Ouronet Master Custody" button — see the sibling test below
   * ("offers a real composite grant button…") for that case. This test covers the OTHER half,
   * which the ruling did NOT touch: a keyset-ref that ALREADY grants the admin sole access
   * directly (not via a composite grant this app made) still has no safe remove path — rotating
   * the named keyset's own governance is not something this account's guard rotation can do —
   * so the button area still only flips its TEXT, unresolved → resolved, exactly as before.
   */
  it("resolving the named keyset flips the blocked-reason text from generic to accurate", async () => {
    describeKeysetMock.mockResolvedValue({ keys: [USER_KEY, M], pred: "keys-any" });
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card);
    // No real button ever appears for a bare keyset-ref guard — confirmed absent throughout.
    expect(within(card).queryByText(/Ouronet Master Custody/)).toBeNull();
    await waitFor(() =>
      expect(within(card).getByTestId("custody-blocked").textContent).toBe(
        "custody cannot be removed automatically",
      ),
    );
    expect(describeKeysetMock).toHaveBeenCalledWith(CUSTODIANS_QUALIFIED);
    // NOTE: `planCustodyChange`'s full reason string ("this account points at the named keyset
    // ouronet-ns.dh_sc_custodians-keyset...") IS resolver-backed too (confirmed by reading the
    // component's own computed values directly during this test's development), but it is not
    // assertable via the DOM here: this span sits inside `<PreZbomHint>`, which deliberately
    // strips any wrapped child's native `title` attribute (`withoutNativeTitle`,
    // `zbom/cfm/PreZbomHint.tsx`) to avoid a double-tooltip bug it already fixed once. The
    // text-content flip asserted above is the part that actually reaches the user.
    expect(within(card).queryByText(/Ouronet Master Custody/)).toBeNull();
  });

  it("offers a real composite grant button when the resolved keyset does NOT carry the master key", async () => {
    describeKeysetMock.mockResolvedValue({ keys: [USER_KEY], pred: "keys-all" });
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card);
    await waitFor(() => expect(describeKeysetMock).toHaveBeenCalled());
    // `expandedCustody.state` resolves to "none" here (no master key present) — a keyset-ref
    // "add" plan, which the 2026-12-18/19 u:-admission ruling unblocked: instead of the old
    // "custody needs a composite guard here" dead-end, `planCustodyChange` now returns a real
    // `"composite"` plan (wrap the account's own keyset-ref alongside the admin's), and the
    // button area shows a genuine, clickable button rather than a blocked message.
    await waitFor(() =>
      expect(within(card).getByText("Add Ouronet Master Custody")).toBeTruthy(),
    );
    expect(within(card).queryByTestId("custody-blocked")).toBeNull();
  });

  it("reads the chain exactly once, even across expand/collapse/re-expand", async () => {
    describeKeysetMock.mockResolvedValue({ keys: [USER_KEY, M], pred: "keys-any" });
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card); // expand
    await waitFor(() =>
      expect(within(card).getByTestId("custody-blocked").textContent).toBe(
        "custody cannot be removed automatically",
      ),
    );
    expandRow(card); // collapse
    expandRow(card); // re-expand
    await waitFor(() =>
      expect(within(card).getByTestId("custody-blocked").textContent).toBe(
        "custody cannot be removed automatically",
      ),
    );
    expect(describeKeysetMock).toHaveBeenCalledTimes(1);
  });

  it("never reads the chain for a COLLAPSED row, and shows no custody badge there either", async () => {
    describeKeysetMock.mockResolvedValue({ keys: [USER_KEY, M], pred: "keys-any" });
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    // Deliberately never expanded.
    await waitFor(() => expect(describeKeysetMock).not.toHaveBeenCalled());
    expect(within(card).queryByTestId("custody-badge")).toBeNull();
  });

  /**
   * Strengthens the test above: proves the collapsed-row badge stays absent REGARDLESS OF
   * RESOLUTION, not merely absent because resolution never had a chance to run. Found during
   * review (tests lens MEDIUM, CONFIRMED): the prior version never expanded the row at all, so
   * "regardless of resolution" was an unverified claim — a future change wiring the collapsed
   * badge to the resolved cache would have passed that test unnoticed.
   */
  it("the collapsed badge stays absent even AFTER resolution has already happened once", async () => {
    describeKeysetMock.mockResolvedValue({ keys: [USER_KEY, M], pred: "keys-any" });
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card); // expand — this is what actually populates resolvedKeysets
    await waitFor(() => expect(describeKeysetMock).toHaveBeenCalledTimes(1));
    expandRow(card); // collapse again
    expect(within(card).queryByTestId("custody-badge")).toBeNull();
  });

  /**
   * THE ACTUAL BUTTON, end to end. Found during review (tests lens HIGH, CONFIRMED): every other
   * test in this file seeds a bare keyset-ref guard, for which `planCustodyChange` ALWAYS answers
   * `needs-composite` — so none of them ever reach the real `expandedCustodyPlan?.kind ===
   * "keyset"` branch that renders an actual clickable button. A PLAIN `keys-any [user, master]`
   * guard (no ref, needs no resolution at all — the migration's own real shape) is what reaches
   * it. This is also the regression test for a real bug the review caught one layer down
   * (`RotateGuardModal`'s `initialGuard` prefill was being wiped by its own reset-on-open effect,
   * and `GuardEntryInput` had no prop to seed its internal state from `initialGuard` at all):
   * clicking Remove must open `RotateGuardModal` with the planned guard ALREADY showing in the
   * editor, not a blank one the user has to recompose by hand.
   */
  it("clicking Remove on a real keys-any guard opens RotateGuardModal with the guard genuinely prefilled", async () => {
    await renderTab([
      ouroFx({ id: "prime", name: "Prime", isActive: true, guard: { keys: [USER_KEY, M], pred: "keys-any" } as unknown as IKeyset }),
    ]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card);

    const removeBtn = await within(card).findByRole("button", { name: /remove ouronet master custody/i });
    fireEvent.click(removeBtn);
    // A plain keyset guard needs no chain read at all — confirms the resolver isn't
    // incidentally required for the case that matters most in production (the migration shape).
    expect(describeKeysetMock).not.toHaveBeenCalled();

    expect(await screen.findByText(/you are about to revoke ouronet master admin custody/i)).toBeTruthy();
    // The planned guard (the user's own key, keys-all, master removed) must already be IN the
    // editor — not a blank field the user has to retype `planCustodyChange` computed for them.
    const keyInput = (await screen.findByPlaceholderText(/public key hex \(64 chars\)/i)) as HTMLInputElement;
    expect(keyInput.value).toBe(USER_KEY);
  });

  /**
   * FOUND DURING ADVERSARIAL REVIEW (CONFIRMED HIGH): every other composite-grant test either
   * exercises `planCustodyChange`'s pure output directly (`guards-master-custody.test.ts`) or
   * mounts `RotateGuardModal` with a HAND-WRITTEN `initialComposite` literal
   * (`rotate-guard-modal-zbom.test.tsx`) — never the real production glue: a genuine click,
   * through `setActiveOpId("custody-add")`, into `OuronetAccountsTab`'s own
   * `initialComposite={{ members: expandedCustodyPlan.members, combinator:
   * expandedCustodyPlan.combinator }}` prop construction. A field-name typo, an inverted `kind`
   * check, or a swapped `members`/`combinator` argument order would have passed every other test
   * in this suite and only surfaced on a real mainnet custody-grant transaction. This test closes
   * that gap: mirrors "clicking Remove…" above exactly, but for the composite ADD path.
   */
  it("clicking Add on a real keyset-ref guard opens RotateGuardModal with the REAL composite plan, not a hand-built one", async () => {
    describeKeysetMock.mockResolvedValue({ keys: [USER_KEY], pred: "keys-all" }); // no master key
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card);
    await waitFor(() => expect(describeKeysetMock).toHaveBeenCalled());

    const addBtn = await within(card).findByRole("button", { name: /add ouronet master custody/i });
    fireEvent.click(addBtn);

    expect(await screen.findByText(/you are about to grant ouronet master admin custody/i)).toBeTruthy();
    // The REAL plan's two branches — the admin's own named keyset, and THIS account's own
    // keyset-ref, preserved unchanged — must both appear in the modal's read-only summary.
    // (planCustodyChange's real output, not a literal some other test hand-wrote.)
    const summary = await screen.findByTestId("rotate-guard-composite-summary");
    expect(within(summary).getByText(/ouronet-ns\.dh_master-keyset/)).toBeTruthy();
    expect(within(summary).getByText(new RegExp(CUSTODIANS_QUALIFIED.replace(/\./g, "\\.")))).toBeTruthy();
  });

  it("a rejected read leaves the account unknown, never defaulting to none or held", async () => {
    describeKeysetMock.mockRejectedValue(new Error("node unreachable"));
    await renderTab([ouroFx({ id: "prime", name: "Prime", isActive: true, guard: CUSTODIANS_REF })]);
    const card = (await screen.findByText("Codex Ouronet Master")).closest("[data-account-id]") as HTMLElement;
    expandRow(card);
    await waitFor(() => expect(describeKeysetMock).toHaveBeenCalled());
    // Give the rejected promise's .catch a tick to settle before asserting the steady state.
    await new Promise((r) => setTimeout(r, 0));
    expect(within(card).queryByTestId("custody-unreadable")).toBeTruthy();
    expect(within(card).queryByText(/Ouronet Master Custody/)).toBeNull();
  });
});
