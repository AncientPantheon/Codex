/**
 * The observational SURFACE — the account row's kind badge, its capability
 * sentence, its own group in the list, and its group in the header picker
 * (`docs/work/observational-ouronet-accounts/design.md` D6c + D7).
 *
 * ## Why a badge spec at all
 *
 * An observational row is keyless: nothing in it can be signed for until the
 * chain sync lands a guard the codex satisfies. Rendered identically to a
 * seed-derived row, the user cannot tell which of their accounts they actually
 * own — hazard H1 arriving as a display defect instead of a data one. So the
 * provenance signal is asserted in BOTH branches of `AccountRow`'s `compact`
 * fork: the desktop text pill AND the mobile `IconBadge`. The APOLLO pill is
 * the precedent for why the mobile half matters — it was the ONE badge an
 * earlier icon-badge pass overlooked, and its absence was only found by a
 * user.
 *
 * ## The terminology collision is a test, not a comment (D6c)
 *
 * `OuronetAccountsTab` ALREADY renders the word "Observational" for APOLLO
 * accounts — an informal name for an experimental CURVE that has not been
 * deployed as a Pythia key, which a perfectly ordinary SEED-DERIVED account
 * can have. `isObservational` means one thing only: added by address, no
 * derivation. Hence two assertions that exist purely to keep the two apart:
 * the badge text is never the bare word, and an APOLLO seed-derived row keeps
 * its "APOLLO · observational" status text while getting NO new badge.
 * Conflating them would hand a seed-derived APOLLO account keyless semantics
 * it does not have.
 *
 * ## The sentence is rendered, never re-derived
 *
 * `describeAccountControl`'s `limitation` has FOUR possible sentences plus a
 * distinct one naming an unresolved keyset reference. The specs below compute
 * the expected string by CALLING that primitive rather than hardcoding one of
 * them, so a row that switches on its own three-way assumption fails here
 * instead of silently telling a user the wrong thing about what they can sign.
 *
 * NB: `@testing-library/jest-dom` is declared by this package but never
 * registered in `tests/setup.ts`, so its matchers throw `Invalid Chai
 * property`. Every assertion below is a plain DOM check, as in the sibling
 * tab suites.
 */

import * as React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";

// The tab reads live URC_0027 chain state through the package-LOCAL
// `getAccountSelectorDataLive`; in jsdom there is no node, so every render
// would fire a hanging read. Stubbed to no rows — the codex-only view these
// specs assert is exactly what the tab renders when chain data is absent.
vi.mock("../src/zbom/ouroSelectorReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getAccountSelectorDataLive: async () => [] };
});

// Same reasoning for the tab-level Pythia batch read (`P-UI-ONE.URC_01|ApiKeys`)
// the APOLLO spec below depends on: unmocked it is a real node request, and
// until it settles the APOLLO pill reads "APOLLO · …" rather than the
// "APOLLO · observational" status text this suite is here to protect.
vi.mock("../src/zbom/pythia/deployApiKey.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getApiKeySelectorData: async () => [] };
});

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useOuroAccounts, useActiveWallet } from "@ancientpantheon/codex-ouronet/hooks";
import { OuronetAccountsTab } from "@ancientpantheon/codex-ouronet/ui";
import { ActiveWalletPicker } from "@ancientpantheon/codex-ui";
import { CodexUiRoot } from "@ancientpantheon/codex-ui/ui";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import { describeAccountControl } from "../src/accounts/accountControl.js";

/** The one string the badge is allowed to say (D6c) — never the bare word,
 *  which the APOLLO pills already use for a different property. */
const BADGE = "Observational · added by address";

/** The labelled pool's heading, in the list and in the header picker (D7). */
const GROUP_LABEL = "Observational — added by address";

class FakeResizeObserver {
  callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    this.callback(
      [{ contentRect: { width: FakeResizeObserver.nextWidth } } as unknown as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
    void target;
  }
  unobserve() {}
  disconnect() {}
  static nextWidth = 1024;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

/** An account added BY ADDRESS: the canonical flag, and the empty-string key
 *  fields design D5 fixes (never absent — most readers guard with `if
 *  (!secret)`). Written through `addAccount` rather than
 *  `addObservationalAccount` so each spec controls the exact row shape it is
 *  about (a chain-hydrated guard, a keyset REFERENCE, an Arweave lock). */
const observationalFx = (over: Partial<IOuroAccount> = {}): IOuroAccount =>
  ouroFx({ secret: "", backup: "", publicKey: "", isObservational: true, ...over });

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

/** Surfaces the runtime-only active selection so a click can be measured. */
function ActiveProbe() {
  const { activeOuroAccountId } = useActiveWallet();
  return <span data-testid="active-ouro">{activeOuroAccountId ?? "—"}</span>;
}

async function renderTab(accounts: IOuroAccount[], { mobile = false }: { mobile?: boolean } = {}) {
  FakeResizeObserver.nextWidth = mobile ? 390 : 1024;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <Seeder accounts={accounts} />
      <ActiveProbe />
      {mobile ? (
        <CodexUiRoot>
          <OuronetAccountsTab />
        </CodexUiRoot>
      ) : (
        <OuronetAccountsTab />
      )}
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByText("Codex Ouronet Master")).toBeTruthy());
  return utils;
}

/** The row's header badge strip — the flex container the title span lives in,
 *  whose child ORDER is the documented contract. */
function badgeStrip(accountId: string): HTMLElement {
  const title =
    document.querySelector(`[data-testid="account-name-${accountId}"]`) ??
    document.querySelector(`[data-testid="account-designation-${accountId}"]`);
  return (title as HTMLElement).parentElement as HTMLElement;
}

const childIndexOf = (strip: HTMLElement, el: Element): number =>
  Array.from(strip.children).indexOf(el);

describe("the observational kind badge", () => {
  it("renders 'Observational · added by address' on an added-by-address row and NOTHING on a seed-derived one", async () => {
    await renderTab([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" }),
    ]);

    const badge = screen.getByTestId("account-observational-watched");
    expect(badge.textContent).toBe(BADGE);
    // The provenance signal must not leak onto an account the codex derived.
    expect(screen.queryByTestId("account-observational-mine")).toBeNull();
  });

  it("renders the badge in the COMPACT (mobile) branch too, carrying the same sentence as its label", async () => {
    await renderTab(
      [
        ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
        observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" }),
      ],
      { mobile: true },
    );

    const badge = screen.getByTestId("account-observational-watched");
    // An icon badge carries its text via title/aria-label, not as children —
    // the `IconBadge` contract the mobile deck's MEASURED chunk sizes depend
    // on (an extra badge costs width, never height).
    expect(badge.getAttribute("aria-label")).toBe(BADGE);
    expect(badge.textContent).not.toContain("added by address");
    expect(screen.queryByTestId("account-observational-mine")).toBeNull();
  });

  it("sits AFTER the identity signals (title, Locked medallion) and BEFORE the Standard/Smart pill", async () => {
    // The badge strip's order is a documented contract. An Arweave-locked
    // observational row is the case that exercises all three positions at
    // once: the medallion is an IDENTITY signal (who this row is and whether
    // the store will let it go) and must keep its place ahead of every pill
    // describing the account's chain shape.
    await renderTab([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      observationalFx({
        id: "watched",
        name: "Watched",
        address: "Ѻ.watched",
        hasEncryptedArweaveUpload: true,
      }),
    ]);

    const strip = badgeStrip("watched");
    const title = screen.getByTestId("account-name-watched");
    const medallion = screen.getByTestId("account-locked-watched");
    const badge = screen.getByTestId("account-observational-watched");
    const kindPill = within(strip).getByText("Standard");

    expect(childIndexOf(strip, title)).toBeLessThan(childIndexOf(strip, medallion));
    expect(childIndexOf(strip, medallion)).toBeLessThan(childIndexOf(strip, badge));
    expect(childIndexOf(strip, badge)).toBeLessThan(childIndexOf(strip, kindPill));
  });

  // D6c, the whole reason the badge text is not the bare word: APOLLO
  // accounts have read "observational" in this tab since long before this
  // flag existed, meaning an experimental curve that is not deployed as a
  // Pythia key — a property a SEED-DERIVED account can perfectly well have.
  it("leaves an APOLLO SEED-DERIVED row's existing 'APOLLO · observational' status text alone and gives it no badge", async () => {
    await renderTab([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      ouroFx({ id: "apollo", name: "Apollo Half", address: "₱.apollo" }),
    ]);

    const row = document.querySelector('[data-account-id="apollo"]') as HTMLElement;
    // The pill's text is two JSX children ("APOLLO · " + the status word), so
    // it is matched on the element's own concatenated text.
    expect(
      await within(row).findByText((_t, el) => el?.textContent === "APOLLO · observational"),
    ).toBeTruthy();
    expect(screen.queryByTestId("account-observational-apollo")).toBeNull();
  });
});

describe("the capability sentence on the row", () => {
  it("renders describeAccountControl's own sentence verbatim for a not-yet-synced row", async () => {
    const watched = observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" });
    await renderTab([ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }), watched]);

    const row = document.querySelector('[data-account-id="watched"]') as HTMLElement;
    fireEvent.click(row.querySelector('[role="button"]') as HTMLElement);

    const expected = describeAccountControl(watched, { kadenaSeeds: [], pureKeypairs: [] }).limitation;
    expect(expected).toBeTruthy();
    expect((await within(row).findByTestId("account-limitation-watched")).textContent).toBe(expected);
  });

  // `limitation` has FOUR sentences plus this distinct fifth one. A row that
  // switched on its own three-way assumption would render the generic
  // still-reading sentence here and never name the outstanding read.
  it("names the UNRESOLVED KEYSET REFERENCE when that is the answer, not the generic still-reading sentence", async () => {
    const watched = observationalFx({
      id: "watched",
      name: "Watched",
      address: "Ѻ.watched",
      guard: { pred: "keys-all", keys: [], keysetRef: "ouronet-ns.watched-keyset" },
    });
    await renderTab([ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }), watched]);

    const row = document.querySelector('[data-account-id="watched"]') as HTMLElement;
    fireEvent.click(row.querySelector('[role="button"]') as HTMLElement);

    const expected = describeAccountControl(watched, { kadenaSeeds: [], pureKeypairs: [] }).limitation;
    expect(expected).toContain("ouronet-ns.watched-keyset");
    expect((await within(row).findByTestId("account-limitation-watched")).textContent).toBe(expected);
  });

  it("says nothing at all on a seed-derived row (limitation is null — no provenance commentary)", async () => {
    await renderTab([ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine", isActive: true })]);

    const row = document.querySelector('[data-account-id="mine"]') as HTMLElement;
    fireEvent.click(row.querySelector('[role="button"]') as HTMLElement);
    await within(row).findByText(/Ouronet Account/i);
    expect(within(row).queryByTestId("account-limitation-mine")).toBeNull();
  });
});

describe("the observational pool in the account list (D7)", () => {
  it("groups the added-by-address rows under their own label, leaving the seed-derived rows above it", async () => {
    await renderTab([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      ouroFx({ id: "alsomine", name: "Also Mine", address: "Ѻ.also-mine" }),
      observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" }),
    ]);

    const label = screen.getByText(GROUP_LABEL);
    const derived = document.querySelector('[data-account-id="alsomine"]') as HTMLElement;
    const watched = document.querySelector('[data-account-id="watched"]') as HTMLElement;

    // DOCUMENT_POSITION_FOLLOWING === 4.
    expect(label.compareDocumentPosition(derived) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(label.compareDocumentPosition(watched) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("does not print the group label when the codex holds no observational account", async () => {
    await renderTab([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      ouroFx({ id: "alsomine", name: "Also Mine", address: "Ѻ.also-mine" }),
    ]);
    expect(screen.queryByText(GROUP_LABEL)).toBeNull();
  });

  it("keeps an observational row SELECTABLE — its Atom button sets activeOuroAccountId", async () => {
    await renderTab([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" }),
    ]);

    // H5: adding a keyless row never auto-activates it, so the seed-derived
    // account holds the slot until the user says otherwise.
    expect(screen.getByTestId("active-ouro").textContent).toBe("mine");

    const row = document.querySelector('[data-account-id="watched"]') as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: /Select this Ouronet account/i }));
    await waitFor(() => expect(screen.getByTestId("active-ouro").textContent).toBe("watched"));
  });
});

describe("<ActiveWalletPicker> — the observational pool in the header selector (D7)", () => {
  async function renderPicker(accounts: IOuroAccount[]) {
    const adapter = new MemoryCodexAdapter("dev");
    const utils = render(
      <CodexProvider adapter={adapter}>
        <Seeder accounts={accounts} />
        <ActiveProbe />
        <ActiveWalletPicker />
      </CodexProvider>,
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Ouro account").querySelectorAll("option").length).toBe(
        accounts.length + 1,
      ),
    );
    return utils;
  }

  it("puts the added-by-address accounts in their own <optgroup>, still SELECTABLE", async () => {
    await renderPicker([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" }),
    ]);

    const select = screen.getByLabelText("Ouro account") as HTMLSelectElement;
    const groups = Array.from(select.querySelectorAll("optgroup"));
    expect(groups.map((g) => g.getAttribute("label"))).toEqual([
      "Derived in this codex",
      GROUP_LABEL,
    ]);

    const watched = Array.from(groups[1].querySelectorAll("option"));
    expect(watched.map((o) => o.getAttribute("value"))).toEqual(["watched"]);
    // Grouped, never disabled: selecting one behaves exactly like selecting a
    // seed-derived account — the capability answer decides what is OFFERED,
    // and the chain decides what succeeds.
    expect(watched[0].hasAttribute("disabled")).toBe(false);

    fireEvent.change(select, { target: { value: "watched" } });
    await waitFor(() => expect(screen.getByTestId("active-ouro").textContent).toBe("watched"));
  });

  it("stays FLAT — no <optgroup> at all — for a codex with no observational account", async () => {
    await renderPicker([
      ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
      ouroFx({ id: "alsomine", name: "Also Mine", address: "Ѻ.also-mine" }),
    ]);
    const select = screen.getByLabelText("Ouro account") as HTMLSelectElement;
    expect(select.querySelectorAll("optgroup").length).toBe(0);
    expect(select.querySelectorAll("option").length).toBe(3);
  });

  it("routes the renderOuroAccountOption seam through the groups instead of bypassing them", async () => {
    const adapter = new MemoryCodexAdapter("dev");
    render(
      <CodexProvider adapter={adapter}>
        <Seeder
          accounts={[
            ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
            observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" }),
          ]}
        />
        <ActiveWalletPicker
          renderOuroAccountOption={(acc) => (
            <option value={acc.id}>custom:{acc.id}</option>
          )}
        />
      </CodexProvider>,
    );

    const select = await waitFor(() => {
      const el = screen.getByLabelText("Ouro account") as HTMLSelectElement;
      expect(el.querySelectorAll("option").length).toBe(3);
      return el;
    });
    const groups = Array.from(select.querySelectorAll("optgroup"));
    expect(groups.length).toBe(2);
    expect(Array.from(groups[1].querySelectorAll("option")).map((o) => o.textContent)).toEqual([
      "custom:watched",
    ]);
  });
});
