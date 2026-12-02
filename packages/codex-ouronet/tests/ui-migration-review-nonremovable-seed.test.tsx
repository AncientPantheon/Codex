/**
 * The review step's CONSEQUENCES line — *which* seed it announces as becoming
 * non-removable, immediately before the one irreversible press in the wizard.
 *
 * The line used to take that seed from the codex-WIDE master resolution
 * (`resolveMasterChainwebSeed(allSeeds, sealed ? row.chainwebSeedId :
 * undefined)`). The review step runs BEFORE Apply, so `sealed` is false there
 * on every codex this wizard actually runs on ("this wizard runs ON such
 * codices most of the time, so that is the common path, not an edge case" —
 * the wizard's own note), and the resolution therefore fell back to the
 * POSITIONAL seed: whichever seed carries `isPrime`, else position 0.
 *
 * But the seed the run pairs — and makes non-removable — is the one
 * `ensurePrimeSeedAccountPairingAndPromote` returns for the CHOSEN ACCOUNT
 * (`state/store.ts`'s "Step 3", which afterwards becomes
 * `codexMasterSeed.chainwebSeedId`). On the owner's own codex the prime
 * account's payment key lives in a NON-prime koala seed, so the two are
 * different seeds and the screen named the wrong one.
 *
 * Why these assertions and not a snapshot: every one of them is a STATEMENT
 * ABOUT A SEED the user is about to lock forever. A wrong seed name here is
 * not cosmetic — it tells the owner a seed they could still delete is the one
 * being locked, and that the one actually being locked is still free.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within, cleanup } from "@testing-library/react";
import type { AccountSelectorData } from "@ouronet/ouronet-core/interactions/ouroTypes";

const WORDS = "river stone ember";
// The wizard derives its position-0/1 PREVIEW from the chosen account's
// decrypted words. Mocked exactly as `ui-migration-wizard-settled-master-seed
// .test.tsx` and `ui-migration-review-step.test.tsx` already do — a crypto
// primitive, never a chain executor or `pactRead` (those default to the REAL
// network, so a dropped mock would fail OPEN onto mainnet).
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
import { seedWordsToBitString } from "@ouronet/dalos-crypto/gen1";
import type { IOuroAccount, IStoaChainSeed } from "../src/types/entities.js";
import {
  MASTER_CHAINWEB_SEED,
  FORMER_MASTER_CHAINWEB_SEED,
  masterChainwebSeedName,
} from "@ancientpantheon/codex-core";
import type { CodexMasterSeed, MigrationProgress } from "@ancientpantheon/codex-core";

const ESTABLISHED_AT = "2026-11-17T00:00:00.000Z";
const APPLIED_AT = "2026-11-18T09:30:00.000Z";

/** Applied — `isMigrationSealed` reads `appliedAt`, and `sealMigration` only
 *  ever writes it AFTER `stampPrimeAlignmentAligned()`, so a sealed codex is
 *  an ALIGNED codex and `ensurePrimeSeedAccountPairingAndPromote` refuses on
 *  it outright. Nothing new can be paired; the settled master is the seed
 *  that is locked. */
const SEALED: MigrationProgress = {
  stage: "done",
  startedAt: ESTABLISHED_AT,
  updatedAt: APPLIED_AT,
  appliedAt: APPLIED_AT,
};

const SETTLED_ON_KOALA: CodexMasterSeed = {
  ouroAccountId: "current",
  chainwebSeedId: "koala",
  establishedAt: ESTABLISHED_AT,
  formerChainwebSeedIds: ["legacy"],
};

/** Keys held at positions 0/1 of each seed, distinct per seed so an announced
 *  seed that is the wrong one cannot accidentally read as right. */
const LEGACY_KEY_0 = "1".repeat(64);
const LEGACY_KEY_1 = "2".repeat(64);
const KOALA_KEY_0 = "3".repeat(64);
const KOALA_KEY_1 = "4".repeat(64);
/** Held by no seed and no pure keypair in this codex at all. */
const FOREIGN_KEY = "8".repeat(64);

const KOALA_STORED_NAME = "My Koala Seed";

/** The displaced kickstart seed FIRST (still carrying `isPrime`), the koala
 *  seed that actually holds the account's keys second — the codex the owner
 *  reported. */
const seedsFixture = (): IStoaChainSeed[] => [
  {
    id: "legacy", name: "Initial Seed", seedType: "stoic", version: "1.0.0", index: 0,
    secret: "ct", main: "", createdAt: "2026-10-27T10:00:00.000Z", isPrime: true,
    accounts: [
      { index: 0, publicKey: LEGACY_KEY_0, derivationPath: "m/0" },
      { index: 1, publicKey: LEGACY_KEY_1, derivationPath: "m/1" },
    ],
  },
  {
    id: "koala", name: KOALA_STORED_NAME, seedType: "koala", version: "1.0.0", index: 0,
    secret: "ct", main: "", createdAt: "2026-10-28T10:00:00.000Z",
    accounts: [
      { index: 0, publicKey: KOALA_KEY_0, derivationPath: "m/0" },
      { index: 1, publicKey: KOALA_KEY_1, derivationPath: "m/1" },
    ],
  },
];

/** A THIRD seed, so that "the seed holding the chosen account's keys", "the
 *  settled master" and "the positional seed" can be three DIFFERENT rows with
 *  three different names — the only fixture shape in which the screen's
 *  answer identifies which rule produced it. */
const BACKUP_KEY_0 = "5".repeat(64);
const BACKUP_STORED_NAME = "Old Backup Seed";
const backupSeed = (): IStoaChainSeed => ({
  id: "backup", name: BACKUP_STORED_NAME, seedType: "koala", version: "1.0.0", index: 0,
  secret: "ct", main: "", createdAt: "2026-10-29T10:00:00.000Z",
  accounts: [
    { index: 0, publicKey: BACKUP_KEY_0, derivationPath: "m/0" },
    { index: 1, publicKey: "6".repeat(64), derivationPath: "m/1" },
  ],
});

/** `paymentKey: null` is a legacy account with NO registered payment key at
 *  all — the shape `kickstartCodex` itself persists (`stoaChainLedger:
 *  null`), so it is not a hypothetical. */
const account = (paymentKey: string | null, extra: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: "current", name: "AncientHodler", version: "1.0", isSmart: false,
  address: "Ѻ.current", guard: null,
  // The account's OWN registered payment key, in the `k:` form
  // `state/store.ts` writes for a non-stoic seed.
  stoaChainLedger: paymentKey === null ? null : `k:${paymentKey}`,
  publicKey: "pub", secret: "ct-current", backup: "ct", originSeedTab: "write-seed",
  ...extra,
});

let store: ReturnType<typeof useCodexStore> | null = null;
function Grab() { store = useCodexStore(); return null; }

beforeEach(() => { selectorRows.mockReset(); });
afterEach(() => cleanup());

/** Mounts the wizard and drives it to the PAYMENT page (3A) with "keep the
 *  current account" chosen — so the CHOSEN account is `current`, whose own
 *  payment key decides which seed the run pairs. Any master row / seal is
 *  seeded straight onto the store, the same display-only seeding
 *  `ui-migration-wizard-settled-master-seed.test.tsx` uses. */
async function openPaymentStep(opts: {
  paymentKey: string | null;
  accountExtra?: Partial<IOuroAccount>;
  seeds?: IStoaChainSeed[];
  masterSeed?: CodexMasterSeed;
  progress?: MigrationProgress;
}) {
  const current = account(opts.paymentKey, opts.accountExtra);
  store = null;
  render(
    <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
      <Grab />
      <LegacyPrimeMigrationWizard
        open onClose={() => {}}
        currentPrimeAccount={current}
        allAccounts={[current]}
        allSeeds={opts.seeds ?? seedsFixture()}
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

/** Payment -> guard -> review, taking the recommended guard on the way. */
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

const tiesText = () =>
  screen.getByTestId("legacy-prime-migration-payment-ties").textContent ?? "";

/** The announced sentence, for a seed the screen could name. */
const lockedSentence = (seedName: string) =>
  `${seedName}, and the key positions your master ends up using, become non-removable from this codex.`;

describe("the review step announces the seed the CHOSEN ACCOUNT's keys live in, not the positional master", () => {
  it("names the koala seed that holds the chosen account's payment key, never the isPrime seed above it", async () => {
    // The owner's codex, UNSEALED (the common path): the chosen account's
    // payment key is position 0 of the koala seed, while `isPrime` still sits
    // on the displaced kickstart seed. The run pairs koala and locks it; the
    // line used to announce the kickstart seed — "Master Chainweb Seed" —
    // which is a seed this run leaves perfectly removable.
    await openPaymentStep({ paymentKey: KOALA_KEY_0 });
    const box = await reachReview();

    expect(box.textContent).toContain(lockedSentence(KOALA_STORED_NAME));
    expect(box.textContent).not.toContain(MASTER_CHAINWEB_SEED);
  });

  it("names the SAME seed the payment step's own ties line says holds those keys", async () => {
    // Two sentences, one codex, one question ("which seed holds this
    // account's key"). They are both rendered from `findKeyTies` precisely so
    // they cannot answer it differently — this test is what keeps that true,
    // without hardcoding the answer on either side.
    await openPaymentStep({ paymentKey: KOALA_KEY_0 });
    const tied = /Held in this codex as (.+) - Key #/u.exec(tiesText())?.[1];
    expect(tied).toBe(KOALA_STORED_NAME); // guards the regex itself, not the fix
    const box = await reachReview();

    expect(box.textContent).toContain(lockedSentence(tied!));
  });

  it("keeps today's wording byte-for-byte when that seed IS the positional master", async () => {
    // The already-aligned codex: the chosen account's payment key is held by
    // the very seed the positional rule names. Nothing about this screen may
    // move — this case stays green through the whole change.
    await openPaymentStep({ paymentKey: LEGACY_KEY_0 });
    const box = await reachReview();

    expect(box.textContent).toContain(lockedSentence(MASTER_CHAINWEB_SEED));
  });
});

describe("the review step says plainly when it cannot determine the chosen account's seed", () => {
  it("names no seed when the chosen account's payment key is held nowhere in this codex", async () => {
    // The payment step already states this fact ("This key is not held
    // anywhere in this codex."). Naming a plausible seed anyway, one press
    // before an irreversible action, is exactly the fake-but-confident UI the
    // project's standing owner rule forbids (`docs/work/codex-id-page/
    // design.md`: "No fake/dead buttons without honest state").
    await openPaymentStep({ paymentKey: FOREIGN_KEY });
    const box = await reachReview();

    expect(box.textContent).toContain("cannot tell which seed that will be");
    expect(box.textContent).toContain("non-removable from this codex");
    expect(box.textContent).not.toContain(MASTER_CHAINWEB_SEED);
  });

  it("names no seed when the chosen account has no registered payment key at all", async () => {
    // `stoaChainLedger: null` — the shape `kickstartCodex` persists for a
    // CodexPrime that never registered a Chainweb key.
    await openPaymentStep({ paymentKey: null });
    const box = await reachReview();

    expect(box.textContent).toContain("cannot tell which seed that will be");
    expect(box.textContent).not.toContain(MASTER_CHAINWEB_SEED);
  });
});

describe("the SEALED codex, whose seal this screen may or may not still see", () => {
  it("keeps its seal through the wizard's own selection write, and names the settled master's row", async () => {
    // Regression guard for a real defect, since fixed. Reaching the review
    // step requires a COMPLETE selection (account + payment + guard), which
    // fires `recordSelectionIfComplete` -> `recordMigrationSelection`. That
    // action used to REBUILD the row as `{stage: "selection", …}` with no
    // `appliedAt` and PERSIST it, so ordinary navigation silently un-sealed a
    // sealed codex ON DISK. Two consequences made it severe: every
    // seal-gated designation reverted to the positional fallback, and the
    // owner's stated invariant — *"displacements can only happen once,
    // because only once we can apply the pending settings"* — was broken,
    // since an erased seal re-offers Apply. `recordMigrationSelection` now
    // leaves a sealed row alone (`state/store.ts`).
    //
    // Asserted by ROW IDENTITY, never by stored name. koala IS this codex's
    // settled master AND where the chosen account's keys live, so with the
    // seal intact it must wear the golden designation. An earlier version of
    // this test expected koala's STORED name here and asserted
    // `appliedAt` was `undefined` — both of which were only true BECAUSE of
    // the defect, which is how it stayed green over a broken invariant.
    await openPaymentStep({
      paymentKey: KOALA_KEY_0,
      masterSeed: SETTLED_ON_KOALA,
      progress: SEALED,
    });
    expect(tiesText()).toBe(`Held in this codex as ${MASTER_CHAINWEB_SEED} - Key #0.`);
    const box = await reachReview();

    // The half that WAS the defect: the seal survives the navigation, in the
    // store and therefore in what gets persisted.
    expect(store!.getState().migrationProgress?.appliedAt).toBe(APPLIED_AT);
    expect(store!.getState().migrationProgress?.stage).toBe("done");
    expect(box.textContent).toContain(lockedSentence(MASTER_CHAINWEB_SEED));
    // Never the DISPLACED holder. This also closes the substring trap: the
    // assertion above would be satisfied by "Former Master Chainweb Seed,
    // and the key positions …", so the live designation is only proven
    // alongside this.
    expect(box.textContent).not.toContain(FORMER_MASTER_CHAINWEB_SEED);
    // The designation REPLACES the stored name on the seed face, so koala's
    // own name must not appear on a sealed codex.
    expect(box.textContent).not.toContain(KOALA_STORED_NAME);
  });

  it("follows the settled master the moment a seal LANDS while the review step is open", async () => {
    // The reachable settled path, and the owner-relevant one: an Apply
    // landing elsewhere while this wizard sits on the review step (the store
    // reads here are SUBSCRIBED precisely so that re-names rather than
    // leaving a stale designation on a page the user is still on).
    //
    // Once sealed, the codex is ALIGNED (`sealMigration` stamps alignment
    // before it writes `appliedAt`) and `ensurePrimeSeedAccountPairingAndPromote`
    // REFUSES on an aligned codex — so this run can pair nothing further and
    // the seed that is non-removable is the one the codex already settled on,
    // whatever the chosen account's keys happen to be. Here the chosen
    // account's keys sit in a THIRD seed — neither the settled master nor the
    // positional one — so "the seed holding the chosen account's keys" and
    // "the settled master" are different rows with different NAMES, and only
    // one of the two answers can be read off the screen.
    await openPaymentStep({
      paymentKey: BACKUP_KEY_0,
      seeds: [...seedsFixture(), backupSeed()],
      masterSeed: SETTLED_ON_KOALA,
    });
    const box = await reachReview();
    expect(box.textContent).toContain(lockedSentence(BACKUP_STORED_NAME)); // unsealed: the ties seed

    act(() => { store!.setState({ migrationProgress: SEALED }); });

    await waitFor(() =>
      expect(box.textContent).toContain(lockedSentence(MASTER_CHAINWEB_SEED)),
    );
    // The settled master (koala) under its own designation — never the third
    // seed the chosen account's keys live in, and never the displaced holder.
    expect(box.textContent).not.toContain(BACKUP_STORED_NAME);
    expect(box.textContent).not.toContain(FORMER_MASTER_CHAINWEB_SEED);
  });
});

describe("the announced seed is the seed the pairing action really pairs", () => {
  it("matches `ensurePrimeSeedAccountPairingAndPromote`'s own returned seed, run for real", async () => {
    // The anti-drift tie. The pairing action is the REAL store action — not
    // `vi.mock`ed and not faked: it is codex-local (derive, link, promote,
    // persist through `MemoryCodexAdapter`) with no chain executor and no
    // `pactRead` anywhere in it, so running it here touches no network.
    //
    // It is called DIRECTLY on the store rather than through the wizard's
    // Finalize press, which would also run the on-chain write path. The
    // announced text is captured BEFORE the call, because pairing promotes
    // koala to `isPrime` and would re-name every seed on screen.
    const seeds = seedsFixture();
    const current = account(KOALA_KEY_0, { parentSeedId: "koala" });
    await openPaymentStep({ paymentKey: KOALA_KEY_0, accountExtra: { parentSeedId: "koala" }, seeds });
    const announced = (await reachReview()).textContent ?? "";

    act(() => {
      store!.setState({ kadenaSeeds: seeds, ouroAccounts: [current] });
    });
    const { seedId } = await store!.getState().actions.ensurePrimeSeedAccountPairingAndPromote(
      "current",
      { bitString: seedWordsToBitString(WORDS.split(" ")), method: "stoic-dalos" },
    );

    const pairedIndex = seeds.findIndex((s) => s.id === seedId);
    expect(pairedIndex).toBeGreaterThanOrEqual(0);
    // Named by the codex's own namer at the moment the review step rendered
    // (unsealed, so `masterChainwebSeedName`'s positional branch), never by a
    // literal — the point is that the ANNOUNCED seed and the PAIRED seed are
    // the same row, not that either has a particular name.
    const pairedName = masterChainwebSeedName(
      pairedIndex,
      seeds[pairedIndex]!.isPrime,
      seeds[pairedIndex]!.name,
    );
    expect(announced).toContain(lockedSentence(pairedName));
  });
});
