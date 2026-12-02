/**
 * The ZBOM patron zone must NAME the patron by identity, not by list position.
 *
 * `useMasterPatronAccount` already moved WHICH account fills the "Prime"
 * patron slot off `accounts[0]` and onto the codex's settled Codex Ouronet
 * Master, so on a migrated codex the right account now pays the IGNIS and
 * contributes the signing keys. But `<PatronZonePattern2>` still LABELLED that
 * account positionally — `codexAccounts.indexOf(patronAccount) === 0` — in two
 * places:
 *
 *   1. the patron address rectangle (`PATRON: <name>`), and
 *   2. the Custom dropdown's per-account option label.
 *
 * Which left the one surface that tells the owner who is about to pay for a
 * mainnet transaction reading `PATRON: AncientHodler` over the master's
 * address, while the displaced legacy prime at index 0 kept the golden
 * `Codex Ouronet Master` designation it no longer holds. Both halves of that
 * are a lie about who is spending, which is why this is asserted on the
 * RENDERED TEXT: an assertion that the patron is merely "defined", or that
 * only its address is right, passes while the label still misidentifies it.
 *
 * The rule itself is NOT re-expressed here — `masterOuronetAccountName` from
 * codex-core owns it, as it does for the nine CFM modals' `displayAccountName`
 * and the two ZBOM pickers. What this file pins is that the patron zone routes
 * through it (settled identity outranks position) AND that the zone keeps its
 * OWN no-name fallback (a truncated address), because the shared helper's
 * fallback is `"Account #N"`, which this surface has never shown.
 *
 * The never-migrated case is asserted too, and it is GREEN both before and
 * after the fix by design: a codex that never settled a master must read
 * exactly as it does today, so the fix cannot be what satisfies it.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`, so
 * plain `textContent` / `queryByText(...) === null` checks only.
 */

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import { DEFAULT_UI_SETTINGS } from "@ancientpantheon/codex-ouronet/types";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import { OURONET_CODEX_MASTER } from "@ancientpantheon/codex-core";

import { PatronZonePattern2 } from "../src/zbom/cfm/PatronSpend.js";
import { useSettledMasterAccountId } from "../src/zbom/patron/useMasterPatronAccount.js";

afterEach(() => cleanup());

// ── Fixture: a codex whose master is NOT at position 0 ──────────────────────

function acct(over: Partial<IOuroAccount> & { id: string; address: string }): IOuroAccount {
  return {
    name: undefined,
    version: "1.0",
    isSmart: false,
    guard: { pred: "keys-all", keys: [] },
    stoaChainLedger: null,
    publicKey: "",
    secret: "",
    backup: "",
    isActive: true,
    ...over,
  };
}

/** Index 0 — the DISPLACED legacy prime. Positional naming crowned this one. */
const LEGACY = acct({
  id: "acc-legacy",
  address: "Ѻ.LEGACYPRIME",
  name: "CodexPrime",
  isPrime: true,
});
/** Index 1 — the account the eligibility wizard settled as the master. */
const MASTER = acct({
  id: "acc-master",
  address: "Ѻ.HODLERMASTER",
  name: "AncientHodler",
});
/** Index 2 — an account that never had a stored name, so it exercises the
 *  patron zone's OWN fallback rather than the shared helper's "Account #N". */
const NAMELESS = acct({
  id: "acc-nameless",
  address: "Ѻ.NAMELESSACCT",
});

const ACCOUNTS: IOuroAccount[] = [LEGACY, MASTER, NAMELESS];

/** The zone's own no-name fallback, as it has always rendered it. */
const NAMELESS_FALLBACK = NAMELESS.address.slice(0, 8) + "…";

/** Mirror of `PatronSpend`'s `truncAddr` — the identifier line of a Custom
 *  dropdown option, used to reach each account's OWN option so a label
 *  assertion can never be satisfied by a different account. */
function truncAddr(addr: string): string {
  if (addr.length <= 10) return addr;
  return addr.slice(0, 4) + "…" + addr.slice(-4);
}

async function seededAdapter(settledOuroAccountId?: string): Promise<MemoryCodexAdapter> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: ACCOUNTS,
    uiSettings: { ...DEFAULT_UI_SETTINGS, zbomZone1: true, patronSelectionMode: "prime" },
    codexMasterSeed: settledOuroAccountId
      ? {
          ouroAccountId: settledOuroAccountId,
          chainwebSeedId: "cw-1",
          establishedAt: "2026-11-01T00:00:00.000Z",
        }
      : undefined,
  });
  return adapter;
}

/** Renders the settled master id the store has hydrated, so every case can
 *  wait for hydration INDEPENDENTLY of the label it is about to assert. */
function HydrationProbe() {
  const id = useSettledMasterAccountId();
  return <span data-testid="settled-id">{id ?? "none"}</span>;
}

interface MountOpts {
  /** `codexMasterSeed.ouroAccountId`, or omitted for a never-migrated codex. */
  readonly settled?: string;
  readonly patronMode: "prime" | "resident" | "custom";
  /** The account filling the selected slot (what the fixed modals now pass). */
  readonly patron: IOuroAccount | null;
}

async function mountPatronZone({ settled, patronMode, patron }: MountOpts): Promise<void> {
  render(
    <CodexProvider adapter={await seededAdapter(settled)}>
      <HydrationProbe />
      <PatronZonePattern2
        patronMode={patronMode}
        onPatronModeChange={() => {}}
        primeAccount={patronMode === "prime" ? patron : LEGACY}
        residentAccount={patronMode === "resident" ? patron : null}
        codexAccounts={ACCOUNTS}
        selectedCustomAccount={patronMode === "custom" ? patron : null}
        onSelectCustomAccount={() => {}}
        ignisCost={10}
        virtualToggleActive
        patronIgnisBalance={100}
        // Dependency-injected OFF: the auto-selector reads live IGNIS balances
        // off the network, and patron NAMING has nothing to do with it.
        autoSelectBestPatron={false}
      />
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("settled-id").textContent).toBe(settled ?? "none"),
  );
}

// ── Readers ─────────────────────────────────────────────────────────────────

/** The patron rectangle's label line, verbatim (`PATRON: <name>`). */
function patronLabel(): string {
  return screen.getByText(/^PATRON:/).textContent ?? "";
}

/** The FULL address the patron rectangle is rendering, reassembled from its
 *  coloured spans (the elision marker is the component's own, not the
 *  address's). Pairs the label with the account it is a label FOR. */
function patronAddress(): string {
  const addrLine = screen.getByText(/^PATRON:/).nextElementSibling as HTMLElement;
  return (addrLine.textContent ?? "").replace("·······", "");
}

/** The Custom-mode trigger field (only mounted in `patronMode: "custom"`).
 *  Reached through the 3-way toggle it sits under, because the trigger's own
 *  text is the selected patron's NAME — i.e. the very thing under test. */
function customTrigger(): HTMLElement {
  const toggleRow = screen.getByText("Custom").parentElement!;
  return toggleRow.nextElementSibling as HTMLElement;
}

/** Open the Custom dropdown. */
function openCustomDropdown(): void {
  fireEvent.click(customTrigger());
}

/** What the COLLAPSED trigger field reads for the already-selected custom
 *  patron, with the dropdown shut — the third label site in this zone. */
function customTriggerLabel(): string {
  return customTrigger().children[0].textContent ?? "";
}

/** The NAME line of `acc`'s own option in the Custom dropdown, reached via its
 *  address line so it cannot be confused with another account's option. */
function dropdownOptionName(acc: IOuroAccount): string {
  const option = screen.getByText(truncAddr(acc.address)).parentElement!;
  expect(option.childElementCount).toBe(2);
  return option.children[0].textContent ?? "";
}

// ── A SETTLED codex: identity outranks position ─────────────────────────────

describe("the ZBOM patron zone on a settled codex", () => {
  it("labels the patron rectangle with the golden designation over the MASTER's address", async () => {
    await mountPatronZone({ settled: MASTER.id, patronMode: "prime", patron: MASTER });

    expect(patronLabel()).toBe(`PATRON: ${OURONET_CODEX_MASTER}`);
    // The label belongs to the account whose address is right underneath it.
    expect(patronAddress()).toBe(MASTER.address);
  });

  it("does NOT read the displaced index-0 prime as the master", async () => {
    await mountPatronZone({ settled: MASTER.id, patronMode: "custom", patron: LEGACY });

    expect(patronLabel()).toBe(`PATRON: ${LEGACY.name}`);
    expect(patronAddress()).toBe(LEGACY.address);
  });

  it("names the master and the displaced prime by identity in the Custom dropdown", async () => {
    await mountPatronZone({ settled: MASTER.id, patronMode: "custom", patron: null });
    openCustomDropdown();

    expect(dropdownOptionName(MASTER)).toBe(OURONET_CODEX_MASTER);
    expect(dropdownOptionName(LEGACY)).toBe(LEGACY.name);
  });

  it("names the settled master in the COLLAPSED Custom trigger, not by its former name", async () => {
    // The closed field has to AGREE with the dropdown row the user picked it
    // from: picking a row that reads "Codex Ouronet Master" and then being
    // shown "AncientHodler" is the same account reading under two names on one
    // control. The trigger is not a rename draft — it writes nothing — so it
    // takes the derived designation like every other display surface.
    await mountPatronZone({ settled: MASTER.id, patronMode: "custom", patron: MASTER });

    expect(customTriggerLabel()).toBe(OURONET_CODEX_MASTER);
  });

  it("leaves the displaced index-0 prime its own name in the COLLAPSED Custom trigger", async () => {
    await mountPatronZone({ settled: MASTER.id, patronMode: "custom", patron: LEGACY });

    expect(customTriggerLabel()).toBe(LEGACY.name);
  });

  it("keeps the zone's OWN truncated-address fallback for an unnamed non-master", async () => {
    // `masterOuronetAccountName`'s fallback is "Account #3"; this surface has
    // always shown a truncated address, and adopting the shared rule must not
    // drag the shared fallback in with it.
    await mountPatronZone({ settled: MASTER.id, patronMode: "custom", patron: NAMELESS });

    expect(patronLabel()).toBe(`PATRON: ${NAMELESS_FALLBACK}`);
    openCustomDropdown();
    expect(dropdownOptionName(NAMELESS)).toBe(NAMELESS_FALLBACK);
  });

  it("uses that SAME fallback in the COLLAPSED Custom trigger, ellipsis included", async () => {
    // The trigger's own fallback was `address.slice(0, 8)` with no trailing
    // "…", so the one unnamed account read as two different strings on two
    // controls of the same zone. One helper, one fallback.
    await mountPatronZone({ settled: MASTER.id, patronMode: "custom", patron: NAMELESS });

    expect(customTriggerLabel()).toBe(NAMELESS_FALLBACK);
  });
});

// ── A NEVER-MIGRATED codex: unchanged, before and after the fix ─────────────

describe("the ZBOM patron zone on a codex that never settled a master", () => {
  it("still reads index 0 as the master in the rectangle and the dropdown", async () => {
    await mountPatronZone({ patronMode: "prime", patron: LEGACY });

    expect(patronLabel()).toBe(`PATRON: ${OURONET_CODEX_MASTER}`);
    expect(patronAddress()).toBe(LEGACY.address);
  });

  it("still leaves every other account its own stored name", async () => {
    await mountPatronZone({ patronMode: "custom", patron: null });
    openCustomDropdown();

    expect(dropdownOptionName(LEGACY)).toBe(OURONET_CODEX_MASTER);
    expect(dropdownOptionName(MASTER)).toBe(MASTER.name);
    expect(dropdownOptionName(NAMELESS)).toBe(NAMELESS_FALLBACK);
  });

  it("reads index 0 as the master in the COLLAPSED Custom trigger too", async () => {
    // A DELIBERATE CHANGE from the trigger's previous behaviour, which showed
    // the raw STORED name ("CodexPrime") while the dropdown row the account was
    // picked from already read "Codex Ouronet Master" — the divergence was
    // already present on a never-migrated codex, between two controls of the
    // same dropdown. The two-name model says a display surface shows the
    // DERIVED designation and preserves the stored name underneath; only a
    // RENAME DRAFT must prefill the stored name, and this field is not one.
    await mountPatronZone({ patronMode: "custom", patron: LEGACY });

    expect(customTriggerLabel()).toBe(OURONET_CODEX_MASTER);
    // The stored name is displaced and silent here, exactly as it already is
    // in the dropdown row above.
    expect(customTriggerLabel()).not.toBe(LEGACY.name);
  });
});
