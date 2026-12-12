/**
 * The add-by-address FORM — "Observe an account" (design D6/D6b of
 * `docs/work/observational-ouronet-accounts/design.md`).
 *
 * Three properties of this form are the whole reason it exists as its own
 * surface rather than a checkbox on the spawn flow, and each is pinned below:
 *
 *  1. IT NEVER ASKS WHETHER THE ACCOUNT IS SMART (D6b). `IOuroAccount.isSmart`
 *     is non-optional, and both the handoff and the consumer's own
 *     implementation wrote a placeholder `false` for a later chain sync to
 *     "repair" — a lie for the whole window before the first sync, and smart
 *     accounts are exactly where a wrong answer routes signing down the wrong
 *     branch. The ADDRESS already encodes it (`Σ.`/`Π.` are smart), so the
 *     form has no such control at all and the stored row is asserted to carry
 *     the answer the prefix gave.
 *  2. IT DOES NOT BLOCK ON A CHAIN READ (D6). Hydration arrives later on the
 *     ordinary account-selector sync. The specs run against a selector read
 *     that NEVER resolves, so a submit that awaited one would hang here
 *     instead of in a user's hands.
 *  3. IT SURFACES THE PACKAGE'S OWN SENTENCES VERBATIM. Both
 *     `parseOuronetAccountAddress`'s rejection `reason` and
 *     `CodexObservationalClobberError`'s message are complete, user-facing
 *     sentences already written for a user. They are compared against the
 *     real values produced by those modules rather than retyped here, so a
 *     paraphrase in the form — one rejection growing two spellings — fails.
 *
 * The clobber case is the one with teeth: an address the codex already holds
 * SEED-DERIVED must be REFUSED (hazard H1), because accepting it would mean a
 * keyless row standing where key material used to be.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`, so
 * every assertion here is a plain DOM check.
 */

import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";

// A selector read that NEVER settles — property 2 above. Any awaited chain
// read inside the submit path would deadlock these specs.
vi.mock("../src/zbom/ouroSelectorReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getAccountSelectorDataLive: () => new Promise(() => {}) };
});
vi.mock("../src/zbom/pythia/deployApiKey.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getApiKeySelectorData: async () => [] };
});

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useOuroAccounts } from "@ancientpantheon/codex-ouronet/hooks";
import { OuronetAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
import { CodexObservationalClobberError } from "@ancientpantheon/codex-ouronet/errors";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import {
  parseOuronetAccountAddress,
  parseObservableOuronetAccountAddress,
} from "../src/accounts/ouronetAddress.js";
import { isObservationalAccount } from "../src/types/entities.js";

afterEach(cleanup);

const ouroFx = (over: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: over.id ?? "o1",
  name: over.name ?? "My Account",
  version: "1.0.0",
  isSmart: over.isSmart ?? false,
  address: over.address ?? "Ѻ." + (over.id ?? "o1"),
  guard: over.guard ?? null,
  stoaChainLedger: null,
  publicKey: over.publicKey ?? "p".repeat(64),
  secret: "s",
  backup: "b",
  ...over,
});

/** Seeds the codex AND exposes the live account list, so a spec can assert
 *  what the store actually holds rather than what the list happens to paint. */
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

async function renderTab(accounts: IOuroAccount[]) {
  latestAccounts = [];
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <Seeder accounts={accounts} />
      <OuronetAccountsTab />
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByText("Codex Ouronet Master")).toBeTruthy());
  return utils;
}

/** Opens the add-by-address form from the panel's action cluster. */
async function openForm() {
  fireEvent.click(screen.getByRole("button", { name: /observe an account \(by address\)/i }));
  return await screen.findByTestId("add-observational-dialog");
}

const addressField = (dialog: HTMLElement) =>
  within(dialog).getByLabelText(/ouronet account address/i) as HTMLInputElement;

const submitBtn = (dialog: HTMLElement) =>
  within(dialog).getByRole("button", { name: /^observe account$/i }) as HTMLButtonElement;

describe("the add-by-address form", () => {
  it("is reachable from the accounts panel alongside the spawn actions", async () => {
    await renderTab([ouroFx({ id: "mine", address: "Ѻ.mine" })]);
    // The two existing create paths are untouched — this is a THIRD action,
    // not a replacement for either.
    expect(screen.getByRole("button", { name: "Spawn Standard Account" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Spawn Smart Account" })).toBeTruthy();
    const dialog = await openForm();
    expect(within(dialog).getByRole("heading", { name: /observe an account/i })).toBeTruthy();
  });

  // D6b: the kind is READ, never asked. A control here would be the defect.
  it("asks for an address and an optional name and NOTHING else — no smart/standard control of any kind", async () => {
    await renderTab([ouroFx({ id: "mine", address: "Ѻ.mine" })]);
    const dialog = await openForm();

    expect(within(dialog).queryAllByRole("checkbox")).toHaveLength(0);
    expect(within(dialog).queryAllByRole("radio")).toHaveLength(0);
    expect(within(dialog).queryAllByRole("combobox")).toHaveLength(0);
    // Exactly two text inputs: the address and the optional label.
    expect(dialog.querySelectorAll("input")).toHaveLength(2);
    expect(addressField(dialog)).toBeTruthy();
    expect(within(dialog).getByLabelText(/name \(optional\)/i)).toBeTruthy();
  });

  it("rejects a malformed paste LIVE with the validator's own sentence, verbatim, and keeps submit disabled", async () => {
    await renderTab([ouroFx({ id: "mine", address: "Ѻ.mine" })]);
    const dialog = await openForm();

    // Nothing typed yet: no scolding before the user has done anything.
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(submitBtn(dialog).disabled).toBe(true);

    fireEvent.change(addressField(dialog), { target: { value: "k:not-an-ouronet-address" } });

    const parsed = parseOuronetAccountAddress("k:not-an-ouronet-address");
    expect(parsed.ok).toBe(false);
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      parsed.ok ? "" : parsed.reason,
    );
    expect(submitBtn(dialog).disabled).toBe(true);
  });

  it("clears the live rejection and enables submit once the paste parses", async () => {
    await renderTab([ouroFx({ id: "mine", address: "Ѻ.mine" })]);
    const dialog = await openForm();

    fireEvent.change(addressField(dialog), { target: { value: "Ѻ." } });
    expect(await within(dialog).findByRole("alert")).toBeTruthy();

    fireEvent.change(addressField(dialog), { target: { value: "Ѻ.watched" } });
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
    expect(submitBtn(dialog).disabled).toBe(false);
  });

  it("persists a SMART account as smart — read off the Σ. prefix, with no chain read awaited", async () => {
    await renderTab([ouroFx({ id: "mine", address: "Ѻ.mine" })]);
    const dialog = await openForm();

    fireEvent.change(addressField(dialog), { target: { value: "  Σ.watched-smart  " } });
    fireEvent.change(within(dialog).getByLabelText(/name \(optional\)/i), {
      target: { value: "Watched Smart" },
    });
    fireEvent.click(submitBtn(dialog));

    await waitFor(() => expect(latestAccounts).toHaveLength(2));
    const added = latestAccounts.find((a) => a.address === "Σ.watched-smart");
    expect(added).toBeTruthy();
    expect(isObservationalAccount(added)).toBe(true);
    // Read off the prefix, not a placeholder for a later sync to repair.
    expect(added?.isSmart).toBe(true);
    expect(added?.originCurve).toBe("dalos");
    expect(added?.name).toBe("Watched Smart");
    // Never claimed active by this code — the sync decides.
    expect(added?.isActive).toBeUndefined();
    // And the form closes itself on success.
    await waitFor(() => expect(screen.queryByTestId("add-observational-dialog")).toBeNull());
  });

  it("persists a STANDARD account as standard, defaulting its label when none is typed", async () => {
    await renderTab([ouroFx({ id: "mine", address: "Ѻ.mine" })]);
    const dialog = await openForm();

    fireEvent.change(addressField(dialog), { target: { value: "Ѻ.watched" } });
    fireEvent.click(submitBtn(dialog));

    await waitFor(() => expect(latestAccounts).toHaveLength(2));
    const added = latestAccounts.find((a) => a.address === "Ѻ.watched");
    expect(added?.isSmart).toBe(false);
    expect(isObservationalAccount(added)).toBe(true);
    expect(added?.name).toBeTruthy();
  });

  /**
   * APOLLO is refused HERE too, and the form stops advertising it (review
   * finding, 2026-12-12).
   *
   * The form used to say "Will be observed as a STANDARD account on the
   * APOLLO curve" and let the submit through. The resulting row was
   * permanently unhydratable — `useAccountChainData` filters the
   * account-selector read to DALOS prefixes, deliberately — so it reported
   * "still reading from chain — not settled yet" forever, was never
   * patron-eligible, and could not even be selected (`canSelect =
   * !isApollo`). The policy is one shared function, so the form's live read
   * and the store's refusal cannot disagree.
   */
  it.each(["₱.watched-apollo", "Π.watched-apollo-smart"])(
    "refuses the APOLLO paste %j live, with the policy sentence, and keeps submit disabled",
    async (address) => {
      await renderTab([ouroFx({ id: "mine", address: "Ѻ.mine" })]);
      const dialog = await openForm();

      fireEvent.change(addressField(dialog), { target: { value: address } });

      const outcome = parseObservableOuronetAccountAddress(address);
      expect(outcome.ok).toBe(false);
      expect((await within(dialog).findByRole("alert")).textContent).toBe(
        outcome.ok ? "" : outcome.reason,
      );
      expect(submitBtn(dialog).disabled).toBe(true);
      // And it is not quietly described as addable while being refused.
      expect(within(dialog).queryByText(/will be observed as/i)).toBeNull();

      // A click on the disabled button must write nothing either.
      fireEvent.click(submitBtn(dialog));
      expect(latestAccounts).toHaveLength(1);
    },
  );

  // Hazard H1, the case with teeth: accepting this would leave a keyless row
  // where key material used to be.
  it("REFUSES an address the codex already holds seed-derived, shows the clobber sentence verbatim, and adds nothing", async () => {
    await renderTab([ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" })]);
    const dialog = await openForm();

    fireEvent.change(addressField(dialog), { target: { value: "Ѻ.mine" } });
    fireEvent.click(submitBtn(dialog));

    const expected = new CodexObservationalClobberError("Ѻ.mine").message;
    expect((await within(dialog).findByRole("alert")).textContent).toBe(expected);
    // Still ONE account, and it still has its key material.
    expect(latestAccounts).toHaveLength(1);
    expect(latestAccounts[0].secret).toBe("s");
    expect(isObservationalAccount(latestAccounts[0])).toBe(false);
    // The form stays open on a refusal — the user has something to correct.
    expect(screen.getByTestId("add-observational-dialog")).toBeTruthy();
  });
});
