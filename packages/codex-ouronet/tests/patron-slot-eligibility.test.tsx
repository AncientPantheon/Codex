/**
 * The PRIME and RESIDENT patron slots in the nine CFM modals require the
 * PAYMENT key for an observational account (design H3, acceptance criterion 7).
 *
 * `isPatronEligible` landed in `usePatronAutoSelect` and in `PatronSpend`'s two
 * pools — and `useMasterPatronAccount`'s own header states that the nine modals
 * do NOT share `usePatronAutoSelect` ("it has no production consumer in this
 * package"). The nine modals ARE the production patron path: each resolves
 *
 *     if (patronMode === "prime")    return primeAccount;
 *     if (patronMode === "resident") return account;
 *     return selectedCustomAccount ?? primeAccount;
 *
 * with no eligibility test of any kind, and `patronAccount` is what pays the
 * IGNIS and contributes the signing keys.
 *
 * ## Both doors, and why RESIDENT is the worse one
 *
 * An observational account is selectable as the active account, the Resident
 * slot IS the active account, and `usePatronSelectionDefaults` makes
 * `"resident"` the MOUNT-TIME default whenever `patronSelectionMode ===
 * "resident"` — so no deliberate act is needed to arrive here. The Prime slot
 * is reachable too, through a settled `codexMasterSeed.ouroAccountId` (or an
 * explicit `isPrime`) on an observational entry.
 *
 * Failure mode either way: the fee is collected from the patron's `k:` konto
 * inside the module, whose `keys-all` guard is enforced BARE, so the
 * transaction builds, submits and dies on mainnet with
 * `Keyset failure ( keys-all )` AFTER the owner has committed. That is the
 * 1.9.1 failure `isPatronEligible` exists to prevent.
 *
 * ## What is asserted
 *
 * `<patron:string>` — Zone 2's autonomous rendering of the pact call's own
 * `patron` argument, straight off `patronAccount.address`, with the FULL
 * untruncated value in its `title`. That is the string that reaches the chain,
 * so it is the only honest subject for this assertion; a label would not do.
 * Empty means no patron was handed over, which is what every consumer already
 * renders ("—" / `noViablePatron`) instead of submitting.
 *
 * Every observational account below is given a guard the codex DOES satisfy,
 * so the pre-existing guard analysis cannot be what excludes it — the payment
 * key has to be.
 *
 * ## The scope limit is a test, not a comment
 *
 * A SEED-DERIVED account whose payment key the codex lacks must REMAIN the
 * patron (design D4/H3; backlogged separately, and pinned at the predicate
 * level by `patron-observational-eligibility.test.tsx`). It is asserted here
 * too, at the modal layer, because that is where a widening of the rule would
 * land.
 *
 * NO `vi.mock` — nothing on the chain edge is stubbed, exactly as in
 * `zbom-patron-settled-master.test.tsx`: with no configured connection the
 * INFO read and the on-chain guard resolution never produce data and each
 * modal falls back to the LOCAL `IOuroAccount.guard` it was handed, which is
 * the deterministic state these assertions need.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`, so
 * plain `textContent` / attribute checks only.
 */

import * as React from "react";
import { describe, it, expect, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  renderHook,
  waitFor,
} from "@testing-library/react";

import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";
import { useCodex, useActiveWallet } from "../src/hooks/index.js";
import type {
  IOuroAccount,
  IStoaChainSeed,
  PatronSelectionMode,
  SeedType,
} from "../src/types/entities.js";

import RotateGuardModal from "../src/zbom/modals/RotateGuardModal.js";
import RotatePaymentKeyModal from "../src/zbom/modals/RotatePaymentKeyModal.js";
import RotateSovereignModal from "../src/zbom/modals/RotateSovereignModal.js";
import RotateGovernorModal from "../src/zbom/modals/RotateGovernorModal.js";
import RegisterStoicTagModal from "../src/zbom/modals/RegisterStoicTagModal.js";
import ReleaseStoicTagModal from "../src/zbom/modals/ReleaseStoicTagModal.js";
import RevokeDualLinkModal from "../src/zbom/modals/RevokeDualLinkModal.js";
import RenameDualLaneModal from "../src/zbom/modals/RenameDualLaneModal.js";
import ActivateApolloPythiaKeyModal from "../src/zbom/modals/ActivateApolloPythiaKeyModal.js";
import { PatronZonePattern2 } from "../src/zbom/cfm/PatronSpend.js";
import { usePatronAutoSelect } from "../src/zbom/patron/usePatronAutoSelect.js";

afterEach(() => cleanup());

// ── Key material (public halves only) ───────────────────────────────────────

const GUARD_PUB = "1a".repeat(32);
const PAYMENT_PUB = "2b".repeat(32);
const FOREIGN_PAYMENT_PUB = "3c".repeat(32);
const SPARE_PUB = "4d".repeat(32);

/** One Chainweb seed carrying the guard key and the payment key the codex
 *  holds — never `FOREIGN_PAYMENT_PUB`. */
const SEEDS: IStoaChainSeed[] = [
  {
    id: "cw-1",
    seedType: "bip44" as SeedType,
    version: "1",
    index: 0,
    secret: "s",
    main: "m",
    createdAt: "2026-01-01T00:00:00.000Z",
    isPrime: true,
    accounts: [
      { index: 0, publicKey: GUARD_PUB, derivationPath: "m/0" },
      { index: 1, publicKey: PAYMENT_PUB, derivationPath: "m/1" },
      { index: 2, publicKey: SPARE_PUB, derivationPath: "m/2" },
    ],
  },
];

// ── Accounts ────────────────────────────────────────────────────────────────

function acct(
  over: Partial<IOuroAccount> & { id: string; address: string },
): IOuroAccount {
  return {
    name: undefined,
    version: "1.0",
    isSmart: false,
    // Satisfiable by the codex, in EVERY fixture: the guard may never be what
    // excludes an account here.
    guard: { pred: "keys-all", keys: [GUARD_PUB] },
    stoaChainLedger: "k:" + PAYMENT_PUB,
    publicKey: "",
    secret: "",
    backup: "",
    isActive: true,
    ...over,
  };
}

/** Seed-derived, both keys held — the eligible master in every case where the
 *  slot under test is the RESIDENT one. */
const PRIME = acct({
  id: "acc-prime",
  address: "Ѻ.PRIMESEEDDERIVED",
  name: "CodexPrime",
  isPrime: true,
});

/** Seed-derived, guard held, payment key SOMEONE ELSE'S. Must stay eligible —
 *  the out-of-scope case (design D4/H3). */
const SEED_NO_PAY = acct({
  id: "acc-seed-no-pay",
  address: "Ѻ.SEEDNOPAYMENTKEY",
  name: "SeedNoPay",
  stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
});

/** Added by address, guard satisfiable, payment key foreign → must never pay. */
const OBS_STD = acct({
  id: "acc-obs-std",
  address: "Ѻ.WATCHEDSTANDARD",
  name: "WatchedStd",
  stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
  isObservational: true,
});

/** As above, carrying a StoicTag — the subject `ReleaseStoicTagModal` needs. */
const OBS_TAGGED = acct({
  id: "acc-obs-tagged",
  address: "Ѻ.WATCHEDTAGGED",
  name: "WatchedTagged",
  stoicTag: "watchedtag",
  stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
  isObservational: true,
});

/** As above, SMART — the subject the two sovereign/governor modals need. */
const OBS_SMART = acct({
  id: "acc-obs-smart",
  address: "Σ.WATCHEDSMART",
  name: "WatchedSmart",
  isSmart: true,
  stoaChainLedger: "k:" + FOREIGN_PAYMENT_PUB,
  isObservational: true,
});

/** Added by address, and the codex HOLDS its payment key → eligible. The gate
 *  is capability, never provenance. */
const OBS_OWN_PAY = acct({
  id: "acc-obs-own-pay",
  address: "Ѻ.WATCHEDOWNPAYKEY",
  name: "WatchedOwnPay",
  isObservational: true,
});

/** The unrelated subject for the modals whose resident slot is the ACTIVE
 *  account rather than their subject prop. */
const TARGET = acct({
  id: "acc-target",
  address: "Ѻ.TARGETACCOUNT",
  name: "Target",
  stoicTag: "targettag",
});
const SMART = acct({
  id: "acc-smart",
  address: "Σ.SMARTACCOUNT",
  name: "Smarty",
  isSmart: true,
});
const APOLLO = acct({
  id: "acc-apollo",
  address: "₱.APOLLOACCOUNT",
  name: "Apollo",
});

const ACCOUNTS: IOuroAccount[] = [
  PRIME,
  SEED_NO_PAY,
  OBS_STD,
  OBS_TAGGED,
  OBS_SMART,
  OBS_OWN_PAY,
  TARGET,
  SMART,
  APOLLO,
];

// ── Harness ─────────────────────────────────────────────────────────────────

interface SnapOpts {
  /** `codexMasterSeed.ouroAccountId` — the SETTLED master, which is what the
   *  Prime slot resolves to and what `store.init()` also makes active. */
  readonly settled: string;
  readonly setting: PatronSelectionMode;
}

async function seededAdapter({
  settled,
  setting,
}: SnapOpts): Promise<MemoryCodexAdapter> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: ACCOUNTS,
    kadenaSeeds: SEEDS,
    uiSettings: {
      ...DEFAULT_UI_SETTINGS,
      zbomZone0: true,
      zbomZone1: true,
      zbomZone2: true,
      zbomZone3: true,
      patronSelectionMode: setting,
    },
    codexMasterSeed: {
      ouroAccountId: settled,
      chainwebSeedId: "cw-1",
      establishedAt: "2026-11-01T00:00:00.000Z",
    },
  });
  return adapter;
}

/**
 * Mounts its children only once the store carries the codex's key material AND
 * the patron setting under test, and optionally switches the ACTIVE account
 * first.
 *
 * Both halves are load-bearing. An un-hydrated store has no seeds, so EVERY
 * account is unspendable — which would green the exclusion assertions for
 * entirely the wrong reason. And a modal captures `initialPatronMode` in
 * `useState` at FIRST render ("intentionally captured per-open"), so mounting
 * it before `uiSettings` arrive leaves it in `"prime"` and the resident cases
 * would silently test the prime slot instead.
 */
function Gate({
  setting,
  activeAccountId,
  children,
}: {
  setting: PatronSelectionMode;
  activeAccountId?: string;
  children: React.ReactNode;
}) {
  const { kadenaSeeds, uiSettings } = useCodex();
  const { activeOuroAccountId, setActiveOuroAccount } = useActiveWallet();
  const seeded =
    (kadenaSeeds ?? []).length > 0 &&
    uiSettings?.patronSelectionMode === setting;
  const activeReady =
    activeAccountId === undefined || activeOuroAccountId === activeAccountId;

  React.useEffect(() => {
    if (seeded && activeAccountId !== undefined && !activeReady) {
      setActiveOuroAccount(activeAccountId);
    }
  }, [seeded, activeAccountId, activeReady, setActiveOuroAccount]);

  const ready = seeded && activeReady;
  return (
    <>
      <span data-testid="gate">{ready ? "ready" : "waiting"}</span>
      {ready ? children : null}
    </>
  );
}

async function mount(
  node: React.ReactElement,
  opts: SnapOpts & { activeAccountId?: string },
): Promise<void> {
  render(
    <CodexProvider adapter={await seededAdapter(opts)}>
      <Gate setting={opts.setting} activeAccountId={opts.activeAccountId}>
        {node}
      </Gate>
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("gate").textContent).toBe("ready"),
  );
  await waitFor(() => expect(screen.queryByText("<patron:string>")).not.toBeNull());
}

/** The Zone 2 input block whose type annotation is `varLabel`
 *  (e.g. `<patron:string>`): label span → header row → block. */
function inputBlock(varLabel: string): HTMLElement {
  const label = screen.getByText(varLabel);
  const block = label.parentElement?.parentElement;
  if (!block) throw new Error(`no Zone 2 input block for ${varLabel}`);
  return block as HTMLElement;
}

/**
 * The FULL value an autonomous (SYSTEM) Zone 2 input is carrying — i.e. the
 * untruncated string the pact call receives.
 *
 * The ghost field is the block's second child, and it carries the value in its
 * `title` ONLY when `inputs.tsx`'s `isAccountAddress` recognises it (`Ѻ.` or
 * `k:` — a `Σ.` smart address is NOT recognised, which is pre-existing and out
 * of scope here). So the title is preferred when present and the rendered text
 * is read otherwise; `AddressHighlight`'s em-dash placeholder for an empty
 * value is normalised back to the empty string it stands for.
 */
function patronArgument(): string {
  const field = inputBlock("<patron:string>").children[1] as HTMLElement | undefined;
  if (!field) throw new Error("no value field inside <patron:string>");
  const title = field.getAttribute("title");
  if (title !== null) return title;
  const text = field.firstElementChild?.textContent?.trim() ?? "";
  return text === "—" ? "" : text;
}

// ── The nine modals, per slot ───────────────────────────────────────────────

interface ModalCase {
  readonly name: string;
  /** The modal, parameterised by the account its RESIDENT slot resolves to:
   *  its subject prop for six of them, the ACTIVE account for the other
   *  three. */
  readonly node: (resident: IOuroAccount) => React.ReactElement;
  /** Set when the resident slot is the codex's ACTIVE account rather than the
   *  modal's own subject prop. */
  readonly residentIsActiveAccount?: true;
  /** A subject the modal accepts when the resident slot is the active
   *  account — only meaningful together with the flag above. */
  readonly smartResident?: true;
}

const MODALS: readonly ModalCase[] = [
  {
    name: "RotateGuardModal",
    node: (resident) => (
      <RotateGuardModal open onClose={() => {}} account={resident}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RotatePaymentKeyModal",
    node: (resident) => (
      <RotatePaymentKeyModal open onClose={() => {}} account={resident}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RotateSovereignModal",
    smartResident: true,
    node: (resident) => (
      <RotateSovereignModal open onClose={() => {}} account={resident}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RotateGovernorModal",
    smartResident: true,
    node: (resident) => (
      <RotateGovernorModal open onClose={() => {}} account={resident}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RegisterStoicTagModal",
    node: (resident) => (
      <RegisterStoicTagModal open onClose={() => {}} account={resident}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "ReleaseStoicTagModal",
    node: (resident) => (
      <ReleaseStoicTagModal open onClose={() => {}} account={resident}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
  {
    name: "RevokeDualLinkModal",
    residentIsActiveAccount: true,
    node: () => (
      <RevokeDualLinkModal open onClose={() => {}} dualLinkKey="dl-1"
        standardOwner={TARGET.address} smartOwner={SMART.address}
        accounts={ACCOUNTS} />
    ),
  },
  {
    name: "RenameDualLaneModal",
    residentIsActiveAccount: true,
    node: () => (
      <RenameDualLaneModal open onClose={() => {}} dualLinkKey="dl-1"
        standardOwner={TARGET.address} smartOwner={SMART.address}
        accounts={ACCOUNTS} />
    ),
  },
  {
    name: "ActivateApolloPythiaKeyModal",
    residentIsActiveAccount: true,
    node: () => (
      <ActivateApolloPythiaKeyModal open onClose={() => {}} account={APOLLO}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />
    ),
  },
];

/** The observational account each modal's resident slot can actually hold:
 *  the smart one for the two Σ.-only modals, the tagged one for Release, the
 *  plain standard one everywhere else. */
function residentFor(c: ModalCase): IOuroAccount {
  if (c.smartResident) return OBS_SMART;
  if (c.name === "ReleaseStoicTagModal") return OBS_TAGGED;
  return OBS_STD;
}

describe("the PRIME patron slot in the nine CFM modals", () => {
  for (const c of MODALS) {
    it(`${c.name} refuses to pay with an observational master whose payment key the codex lacks`, async () => {
      // The subject is a seed-derived account throughout — only the SETTLED
      // MASTER (and so the Prime slot) is the watched one.
      await mount(c.node(c.smartResident ? SMART : TARGET), {
        settled: OBS_STD.id,
        setting: "prime",
      });
      expect(patronArgument()).toBe("");
    });
  }

  it("still pays with an observational master whose payment key the codex HOLDS", async () => {
    await mount(
      <RotateGuardModal open onClose={() => {}} account={TARGET}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />,
      { settled: OBS_OWN_PAY.id, setting: "prime" },
    );
    expect(patronArgument()).toBe(OBS_OWN_PAY.address);
  });

  it("still pays with a SEED-DERIVED master whose payment key the codex lacks", async () => {
    // The scope guard (design D4/H3): the identical defect on a seed-derived
    // account is logged in the backlog and must NOT change behaviour here.
    await mount(
      <RotateGuardModal open onClose={() => {}} account={TARGET}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />,
      { settled: SEED_NO_PAY.id, setting: "prime" },
    );
    expect(patronArgument()).toBe(SEED_NO_PAY.address);
  });
});

describe("the RESIDENT patron slot in the nine CFM modals", () => {
  for (const c of MODALS) {
    const resident = residentFor(c);
    it(`${c.name} refuses to pay with an observational resident whose payment key the codex lacks`, async () => {
      await mount(c.node(resident), {
        settled: PRIME.id,
        setting: "resident",
        ...(c.residentIsActiveAccount ? { activeAccountId: resident.id } : {}),
      });
      expect(patronArgument()).toBe("");
    });
  }

  it("still pays with an observational resident whose payment key the codex HOLDS", async () => {
    await mount(
      <RotateGuardModal open onClose={() => {}} account={OBS_OWN_PAY}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />,
      { settled: PRIME.id, setting: "resident" },
    );
    expect(patronArgument()).toBe(OBS_OWN_PAY.address);
  });

  it("still pays with a SEED-DERIVED resident whose payment key the codex lacks", async () => {
    await mount(
      <RotateGuardModal open onClose={() => {}} account={SEED_NO_PAY}
        accounts={ACCOUNTS} kadenaSeeds={SEEDS} stoaChainAccounts={[]} />,
      { settled: PRIME.id, setting: "resident" },
    );
    expect(patronArgument()).toBe(SEED_NO_PAY.address);
  });
});

// ── The zone that OFFERS the slots ─────────────────────────────────────────

/**
 * `PatronZonePattern2` renders its three-way toggle from a static `MODES`
 * array, so the Resident (and Prime) button was offered unconditionally — and
 * its own patron rectangle named whatever account the slot held. A zone that
 * invites the owner to pick an account the modal will then refuse to pay with
 * is the same contradiction from the other side.
 */
async function mountZone(opts: {
  readonly residentAccount: IOuroAccount | null;
  readonly primeAccount?: IOuroAccount | null;
  readonly patronMode?: "prime" | "resident" | "custom";
  readonly onPatronModeChange?: (m: "prime" | "resident" | "custom") => void;
}): Promise<void> {
  render(
    <CodexProvider adapter={await seededAdapter({ settled: PRIME.id, setting: "resident" })}>
      <Gate setting="resident">
        <PatronZonePattern2
          patronMode={opts.patronMode ?? "prime"}
          onPatronModeChange={opts.onPatronModeChange ?? (() => {})}
          primeAccount={opts.primeAccount ?? PRIME}
          residentAccount={opts.residentAccount}
          codexAccounts={ACCOUNTS}
          selectedCustomAccount={null}
          onSelectCustomAccount={() => {}}
          ignisCost={10}
          virtualToggleActive
          patronIgnisBalance={100}
          autoSelectBestPatron={false}
        />
      </Gate>
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("gate").textContent).toBe("ready"),
  );
}

function residentButton(): HTMLButtonElement {
  return screen.getByText("Resident") as HTMLButtonElement;
}

describe("PatronZonePattern2's Resident button", () => {
  it("is not offered when the resident account is observational and unspendable", async () => {
    const modes: string[] = [];
    await mountZone({
      residentAccount: OBS_STD,
      onPatronModeChange: (m) => modes.push(m),
    });

    expect(residentButton().disabled).toBe(true);
    fireEvent.click(residentButton());
    expect(modes).toEqual([]);
  });

  it("is offered when the resident account is observational and the codex holds its payment key", async () => {
    const modes: string[] = [];
    await mountZone({
      residentAccount: OBS_OWN_PAY,
      onPatronModeChange: (m) => modes.push(m),
    });

    expect(residentButton().disabled).toBe(false);
    fireEvent.click(residentButton());
    expect(modes).toEqual(["resident"]);
  });

  it("is offered for a seed-derived resident whose payment key the codex lacks", async () => {
    // The scope guard again, at the one surface that OFFERS the slot.
    const modes: string[] = [];
    await mountZone({
      residentAccount: SEED_NO_PAY,
      onPatronModeChange: (m) => modes.push(m),
    });

    expect(residentButton().disabled).toBe(false);
    fireEvent.click(residentButton());
    expect(modes).toEqual(["resident"]);
  });
});

/** The patron rectangle's own label — `PATRON: <name>`, the one line that
 *  tells the owner who is about to pay for a mainnet transaction. */
function patronRectangleLabel(): string {
  return screen.getByText(/^PATRON: /).textContent ?? "";
}

describe("PatronZonePattern2's patron rectangle", () => {
  it("names no patron while the slot holds an unspendable observational account", async () => {
    // Otherwise the zone tells the owner this account is paying while the
    // modal beside it hands over nothing — two surfaces in one modal
    // contradicting each other about who pays.
    await mountZone({ residentAccount: OBS_STD, patronMode: "resident" });
    expect(patronRectangleLabel()).toBe("PATRON: —");
  });

  it("names an observational patron whose payment key the codex holds", async () => {
    await mountZone({ residentAccount: OBS_OWN_PAY, patronMode: "resident" });
    expect(patronRectangleLabel()).toBe(`PATRON: ${OBS_OWN_PAY.name}`);
  });
});

// ── usePatronAutoSelect's own Resident slot ────────────────────────────────

/**
 * The hook's `"resident"` branch returned the active account unconditionally,
 * exactly as the nine modals did. It has no production consumer inside this
 * package, but it IS exported — a consumer wiring its own patron zone through
 * it reaches the same bare `k:` konto guard and the same
 * `Keyset failure ( keys-all )`. Its Prime slot is pinned by
 * `patron-observational-eligibility.test.tsx`; this is the other door.
 */
describe("usePatronAutoSelect's Resident slot", () => {
  async function autoSelect(activeAccountId: string) {
    const adapter = await seededAdapter({ settled: PRIME.id, setting: "resident" });
    const getIgnisBalance = async (address: string) =>
      address === PRIME.address ? "500" : "1000";
    const { result } = renderHook(
      () => usePatronAutoSelect({ getIgnisBalance }),
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <CodexProvider adapter={adapter}>
            <Gate setting="resident" activeAccountId={activeAccountId}>
              {children}
            </Gate>
          </CodexProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current?.isReady).toBe(true));
    await waitFor(() => expect(result.current?.patronMode).toBe("resident"));
    return result;
  }

  it("hands back nothing for an observational resident whose payment key the codex lacks", async () => {
    const result = await autoSelect(OBS_STD.id);
    expect(result.current.patronAccount).toBe(null);
  });

  it("hands back an observational resident whose payment key the codex HOLDS", async () => {
    const result = await autoSelect(OBS_OWN_PAY.id);
    expect(result.current.patronAccount?.address).toBe(OBS_OWN_PAY.address);
  });

  it("still hands back a SEED-DERIVED resident whose payment key the codex lacks", async () => {
    const result = await autoSelect(SEED_NO_PAY.id);
    expect(result.current.patronAccount?.address).toBe(SEED_NO_PAY.address);
  });
});
