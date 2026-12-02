/**
 * LegacyPrimeMigrationWizard — the seed NAMES it puts on screen once the codex
 * has settled (and APPLIED) a Master Chainweb Seed.
 *
 * Three surfaces inside the wizard named seeds with the purely positional
 * `masterChainwebSeedName(index, seed.isPrime, seed.name)`:
 *
 *   1. the payment step's "ties" line — *"Held in this codex as <seed> - Key
 *      #N"*, the sentence that tells the owner WHICH seed their current
 *      payment key comes out of;
 *   2. the custom keyset editor's group headings and per-key labels — the
 *      picker whose selections become the account's GUARD, and become
 *      non-removable;
 *   3. the review step's consequences line, which additionally hardcoded
 *      `index 0` and indexed `allSeeds[0]` directly.
 *
 * `isPrime` is PROVENANCE — stamped on the seed that kickstarted the codex and
 * never cleared on this side — so on a codex that settled a DIFFERENT seed as
 * its master, every one of those read the displaced seed as "Master Chainweb
 * Seed" and the real master by its stored name. Inverted, while the user is
 * choosing which keys guard their master account.
 *
 * Why these assertions and not a snapshot of the whole screen: each one is a
 * STATEMENT ABOUT A SEED the user acts on — "this key comes from the master
 * seed", "these are the master seed's keys". A wrong one sends the owner's
 * attention, and their guard selection, to the wrong seed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within, cleanup } from "@testing-library/react";
import type { AccountSelectorData } from "@ouronet/ouronet-core/interactions/ouroTypes";

const WORDS = "river stone ember";
// The wizard derives its position-0/1 PREVIEW from the chosen account's
// decrypted words. Mocked exactly as `ui-step3-payment-and-guard.test.tsx` and
// `ui-migration-review-step.test.tsx` already do — a crypto primitive, never a
// chain executor or `pactRead`.
vi.mock("@stoachain/stoa-core/crypto", async (o) => ({
  ...(await o<Record<string, unknown>>()),
  smartDecrypt: async () => WORDS,
}));
const selectorRows = vi.fn<() => Promise<AccountSelectorData[]>>(async () => []);
vi.mock("../src/zbom/ouroSelectorReads.js", async (o) => ({
  ...(await o<Record<string, unknown>>()),
  getAccountSelectorDataLive: () => selectorRows(),
}));

import { CodexProvider, useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { LegacyPrimeMigrationWizard } from "../src/ui/internal/LegacyPrimeMigrationWizard.js";
import type { IOuroAccount, IStoaChainSeed } from "../src/types/entities.js";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
} from "@ancientpantheon/codex-core";
import type { CodexMasterSeed, MigrationProgress } from "@ancientpantheon/codex-core";

const ESTABLISHED_AT = "2026-11-17T00:00:00.000Z";
const APPLIED_AT = "2026-11-18T09:30:00.000Z";

const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: ESTABLISHED_AT,
  updatedAt: APPLIED_AT,
  appliedAt: APPLIED_AT,
};

const FINALIZED_UNSEALED: MigrationProgress = {
  stage: "executing",
  startedAt: ESTABLISHED_AT,
  updatedAt: "2026-11-17T10:00:00.000Z",
  pending: { finalizedAt: "2026-11-17T10:00:00.000Z", accountId: "current" },
};

/** Settled on the koala seed, displacing the kickstart ("legacy") one — the
 *  shape a wizard finalize leaves behind. */
const SETTLED_ON_KOALA: CodexMasterSeed = {
  ouroAccountId: "current",
  chainwebSeedId: "koala",
  establishedAt: ESTABLISHED_AT,
  formerChainwebSeedIds: ["legacy"],
};

/** Keys held at positions 0/1 of each seed. Distinct per seed so a ties line
 *  naming the wrong seed cannot accidentally read as correct. */
const LEGACY_KEY_0 = "1".repeat(64);
const LEGACY_KEY_1 = "2".repeat(64);
const KOALA_KEY_0 = "3".repeat(64);
const KOALA_KEY_1 = "4".repeat(64);

/** The displaced kickstart seed FIRST (still carrying `isPrime`), the settled
 *  master second — the codex the owner reported. */
const seedsSettled = (): IStoaChainSeed[] => [
  {
    id: "legacy", name: "Initial Seed", seedType: "stoic", version: "1.0.0", index: 0,
    secret: "ct", main: "", createdAt: "2026-10-27T10:00:00.000Z", isPrime: true,
    accounts: [
      { index: 0, publicKey: LEGACY_KEY_0, derivationPath: "m/0" },
      { index: 1, publicKey: LEGACY_KEY_1, derivationPath: "m/1" },
    ],
  },
  {
    id: "koala", name: "My Koala Seed", seedType: "koala", version: "1.0.0", index: 0,
    secret: "ct", main: "", createdAt: "2026-10-28T10:00:00.000Z",
    accounts: [
      { index: 0, publicKey: KOALA_KEY_0, derivationPath: "m/0" },
      { index: 1, publicKey: KOALA_KEY_1, derivationPath: "m/1" },
    ],
  },
];

const account = (paymentKey: string): IOuroAccount => ({
  id: "current", name: "AncientHodler", version: "1.0", isSmart: false,
  address: "Ѻ.current", guard: null,
  // The account's OWN registered payment key, in the `k:` form
  // `state/store.ts` writes for a non-stoic seed — what the ties line is about.
  stoaChainLedger: `k:${paymentKey}`,
  publicKey: "pub", secret: "ct-current", backup: "ct", originSeedTab: "write-seed",
});

let store: ReturnType<typeof useCodexStore> | null = null;
function Grab() { store = useCodexStore(); return null; }

beforeEach(() => { selectorRows.mockReset(); });

/** Mounts the wizard and drives it to the PAYMENT page (3A), with the master
 *  row + the seal seeded straight onto the store — the same display-only
 *  seeding `ui-ouronet-accounts-tab.test.tsx` uses. */
async function openPaymentStep(opts: {
  paymentKey: string;
  seeds?: IStoaChainSeed[];
  masterSeed?: CodexMasterSeed;
  progress?: MigrationProgress;
}) {
  const current = account(opts.paymentKey);
  store = null;
  render(
    <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
      <Grab />
      <LegacyPrimeMigrationWizard
        open onClose={() => {}}
        currentPrimeAccount={current}
        allAccounts={[current]}
        allSeeds={opts.seeds ?? seedsSettled()}
      />
    </CodexProvider>,
  );
  await waitFor(() => expect(store!.getState().ready).toBe(true));
  act(() => {
    if (opts.masterSeed) store!.setState({ codexMasterSeed: opts.masterSeed });
    if (opts.progress) store!.setState({ migrationProgress: opts.progress });
    store!.getState().actions.authenticate("pw", 60);
  });
  fireEvent.click(screen.getByTestId("legacy-prime-migration-continue"));
  const keep = await screen.findByTestId("legacy-prime-migration-account-option-keep");
  fireEvent.click(within(keep).getByRole("button"));
  fireEvent.click(screen.getByTestId("legacy-prime-migration-continue"));
  await screen.findByTestId("legacy-prime-migration-payment-section");
}

/** Payment (3A) -> guard (3B), then into the custom keyset editor. */
async function openCustomKeysetEditor(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("legacy-prime-migration-continue"));
  await screen.findByTestId("legacy-prime-migration-guard-section");
  const custom = await screen.findByTestId("legacy-prime-migration-guard-option-custom");
  fireEvent.click(within(custom).getByRole("button"));
  return screen.findByTestId("legacy-prime-migration-guard-custom-editor");
}

/** The editor's group heading at `i` — its own "▾ <name>" chevron stripped. */
const groupHeading = (editor: HTMLElement, i: number): string =>
  (within(editor)
    .getByTestId(`legacy-prime-migration-guard-custom-group-${i}`)
    .querySelector("span")?.textContent ?? "")
    .replace(/^[▾▸]\s*/u, "")
    .trim();

const expandGroup = (editor: HTMLElement, i: number) =>
  fireEvent.click(within(editor).getByTestId(`legacy-prime-migration-guard-custom-group-${i}`));

const tiesText = () =>
  screen.getByTestId("legacy-prime-migration-payment-ties").textContent ?? "";

/** Payment -> guard -> review, picking the recommended guard on the way. */
async function reachReview(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("legacy-prime-migration-continue"));
  await screen.findByTestId("legacy-prime-migration-guard-section");
  const rec = await screen.findByTestId("legacy-prime-migration-guard-option-recommended");
  fireEvent.click(within(rec).getByRole("button"));
  await waitFor(() =>
    expect(
      (screen.getByTestId("legacy-prime-migration-continue") as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByTestId("legacy-prime-migration-continue"));
  return screen.findByTestId("legacy-prime-migration-review-consequences");
}

afterEach(() => cleanup());

describe("the wizard's payment-key TIES line names the seed by the settled master, not by isPrime", () => {
  it("reads the SETTLED master seed's own designation when the account's payment key lives there", async () => {
    // The owner's codex: the account's payment key is position 0 of the
    // settled master, which is NOT the seed carrying `isPrime`. The line used
    // to call it "My Koala Seed" and reserve the master designation for the
    // displaced seed above it.
    await openPaymentStep({
      paymentKey: KOALA_KEY_0,
      masterSeed: SETTLED_ON_KOALA,
      progress: SEALED,
    });

    expect(tiesText()).toBe(`Held in this codex as ${MASTER_CHAINWEB_SEED} - Key #0.`);
  });

  it("reads the DISPLACED seed as the FORMER master when the payment key lives there instead", async () => {
    // The same codex, the other way round: a payment key still held by the
    // displaced kickstart seed. Claiming that seed is the Master Chainweb Seed
    // — which is exactly what the positional rule did — tells the owner their
    // master's payment key is guarded by a seed that no longer holds the role.
    await openPaymentStep({
      paymentKey: LEGACY_KEY_0,
      masterSeed: SETTLED_ON_KOALA,
      progress: SEALED,
    });

    expect(tiesText()).toBe(`Held in this codex as ${FORMER_MASTER_CHAINWEB_SEED} - Key #0.`);
  });

  it("keeps the positional answer while the migration is finalized but NOT applied", async () => {
    // "The designation follows the SEAL, not the finalize": `codexMasterSeed`
    // is already written here, and must move nothing.
    await openPaymentStep({
      paymentKey: LEGACY_KEY_0,
      masterSeed: SETTLED_ON_KOALA,
      progress: FINALIZED_UNSEALED,
    });

    expect(tiesText()).toBe(`Held in this codex as ${MASTER_CHAINWEB_SEED} - Key #0.`);
  });

  it("never-migrated codex: the isPrime seed is still the master, byte-for-byte", async () => {
    await openPaymentStep({ paymentKey: LEGACY_KEY_0 });

    expect(tiesText()).toBe(`Held in this codex as ${MASTER_CHAINWEB_SEED} - Key #0.`);
  });
});

describe("the wizard's custom keyset editor groups keys under the settled master's designation", () => {
  it("heads the settled master's group with the master name and the displaced seed's with FORMER", async () => {
    // These labels are what the owner picks a GUARD from. Picking "Master
    // Chainweb Seed - Key #1" has to mean the master's position 1.
    await openPaymentStep({
      paymentKey: KOALA_KEY_0,
      masterSeed: SETTLED_ON_KOALA,
      progress: SEALED,
    });
    const editor = await openCustomKeysetEditor();

    expect(groupHeading(editor, 0)).toBe(FORMER_MASTER_CHAINWEB_SEED);
    expect(groupHeading(editor, 1)).toBe(MASTER_CHAINWEB_SEED);
  });

  it("labels the master's own key rows with the master designation, and only those", async () => {
    await openPaymentStep({
      paymentKey: KOALA_KEY_0,
      masterSeed: SETTLED_ON_KOALA,
      progress: SEALED,
    });
    const editor = await openCustomKeysetEditor();
    expandGroup(editor, 0);
    expandGroup(editor, 1);

    // The master's two positions, under the master's designation...
    const masterKey0 = within(editor).getByLabelText(`${MASTER_CHAINWEB_SEED} - Key #0`);
    expect((masterKey0 as HTMLInputElement).type).toBe("checkbox");
    expect(within(editor).getByLabelText(`${MASTER_CHAINWEB_SEED} - Key #1`)).toBeTruthy();
    // ...and the displaced seed's two under its own, never the master's.
    expect(
      within(editor).getByLabelText(`${FORMER_MASTER_CHAINWEB_SEED} - Key #0`),
    ).toBeTruthy();
    expect(
      within(editor).queryAllByLabelText(new RegExp(`^${MASTER_CHAINWEB_SEED} - Key`, "u")),
    ).toHaveLength(2);
  });

  it("never-migrated codex: the isPrime seed's group keeps the master designation", async () => {
    await openPaymentStep({ paymentKey: LEGACY_KEY_0 });
    const editor = await openCustomKeysetEditor();

    expect(groupHeading(editor, 0)).toBe(MASTER_CHAINWEB_SEED);
    expect(groupHeading(editor, 1)).toBe("My Koala Seed");
    expandGroup(editor, 0);
    expect(within(editor).getByLabelText(`${MASTER_CHAINWEB_SEED} - Key #0`)).toBeTruthy();
  });
});

describe("the wizard's review step names the LIVE master seed in its consequences line", () => {
  it("names the settled master's ROW, never the displaced holder", async () => {
    // Regression guard for the fix itself: this line used to be built from
    // `masterChainwebSeedName(0, allSeeds[0].isPrime, allSeeds[0].name)` — a
    // hardcoded index 0 over `allSeeds[0]`, which the positional rule always
    // names the master, so it read correctly for the WRONG ROW. Threading the
    // settled identity into that same expression, without resolving WHICH row
    // the master is, would make it announce "Former Master Chainweb Seed"
    // becoming non-removable.
    //
    // ASSERTION CORRECTED TWICE, and the second correction is the honest one.
    //
    // Originally it expected the STRING `MASTER_CHAINWEB_SEED`, which was
    // being produced for the DISPLACED row — the trap described above. It was
    // then rewritten to expect koala's STORED name plus the ABSENCE of that
    // designation, which matched a measured fact at the time but was itself a
    // consequence of a SECOND defect: reaching the review step completes the
    // selection, and `recordMigrationSelection` rebuilt `migrationProgress`
    // as `{stage: "selection"}` with no `appliedAt` and PERSISTED it, so a
    // sealed codex silently un-sealed itself on disk and the positional
    // fallback came back. That is now fixed in `state/store.ts`.
    //
    // So this test spent both of its earlier lives green over a broken
    // invariant. It now asserts what the line actually owes the user — the
    // ROW, by identity: koala is this codex's settled master and the seed
    // holding the chosen account's keys, so with the seal intact it wears the
    // golden designation and its stored name is gone.
    await openPaymentStep({
      paymentKey: KOALA_KEY_0,
      masterSeed: SETTLED_ON_KOALA,
      progress: SEALED,
    });
    const box = await reachReview();

    // The seal survives the navigation that used to erase it.
    expect(store!.getState().migrationProgress?.appliedAt).toBe(APPLIED_AT);
    expect(box.textContent).toMatch(
      new RegExp(`${MASTER_CHAINWEB_SEED}, and the key positions`, "u"),
    );
    // Closes the substring trap — "Former Master Chainweb Seed, and the key
    // positions …" would satisfy the assertion above on its own.
    expect(box.textContent).not.toMatch(new RegExp(FORMER_MASTER_CHAINWEB_SEED, "u"));
    expect(box.textContent).not.toMatch(/My Koala Seed/u);
  });

  it("never-migrated codex: still names the master seed, byte-for-byte", async () => {
    await openPaymentStep({ paymentKey: LEGACY_KEY_0 });
    const box = await reachReview();

    expect(box.textContent).toMatch(
      new RegExp(`${MASTER_CHAINWEB_SEED}, and the key positions`, "u"),
    );
  });
});
