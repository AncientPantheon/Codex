/**
 * The UI half of the password-change aftermath
 * (docs/work/password-change-skipped-secret-recovery/design.md).
 *
 * WHAT HAPPENED (owner-reported, 2026-12-14): a password change succeeded,
 * reported one skipped secret — `arweaveSeeds[].wordsSecret` — and told the
 * owner that "any operation that needs them (e.g. signing) will fail" and to
 * "contact support … rather than changing the password again". For that field
 * the signing claim is FALSE (verified against every consumer: only the "View
 * Seed (words)" display and the backup inventory read it; every Arweave key
 * derives from `secret`, the bitstring, which rekeyed fine), and "contact
 * support" is a dead end offered in place of two repairs that already exist.
 * The change itself also felt dead: ~2 PBKDF2-SHA512/600k derivations per
 * secret field with no visible progress at all.
 *
 * The engine half is specced in `state-change-password-recovery.test.ts` and
 * `rekey.test.ts`. THIS file pins what the owner actually sees:
 *   - the change reports determinate progress (the default seam must forward
 *     the card's reporter — it used to drop it on the floor);
 *   - a partial change renders the automatically-repaired list AND the
 *     still-sealed list, each with its REAL per-field consequence;
 *   - a candidate password can be tried in place, and a wrong one fails
 *     without changing anything;
 *   - an unrecoverable OPTIONAL field can be dropped, with the cost stated —
 *     and key material cannot.
 *
 * Fixture shape mirrors `state-change-password-recovery.test.ts`'s own
 * `damagedCodex` (MemoryCodexAdapter + emptySnapshot at
 * CURRENT_SCHEMA_VERSION, REAL ciphertext in every secret field — a
 * placeholder string would read as a stale secret and change what every
 * assertion here means), rendered through `<CodexProvider>` the way
 * `ui-structural-upgrade-outcomes.test.tsx` does, store captured so the test
 * can `authenticate()`.
 */

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react";
import { encryptStringV2, smartDecrypt } from "@stoachain/stoa-core/crypto";

import { CodexProvider, useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import { CURRENT_SCHEMA_VERSION } from "@ancientpantheon/codex-ouronet/state";
import { useCodex } from "@ancientpantheon/codex-ouronet/hooks";
import { CodexSettingsSection } from "@ancientpantheon/codex-ouronet/ui";
import type { IStoaChainSeed } from "@ancientpantheon/codex-ouronet/types";
import { CodexPasswordChangeIncompleteError } from "../src/errors/types.js";
import { SkippedSecretRecoveryPanel } from "../src/ui/settings/CodexSettingsSection.js";

afterEach(cleanup);

/** The owner's real pair: one trailing character apart. */
const CURRENT = "J@n@08071983.";
const NEW = "J@n@08071983";
/** A password nothing in the codex is sealed under. */
const LOST = "the-password-nobody-remembers";

const WORDS = "scaffold tincture ladder quartz";
const T = 180_000;

const seedRow = (id: string, secret: string, wordsSecret?: string): IStoaChainSeed =>
  ({
    id,
    name: `Seed ${id}`,
    seedType: "koala",
    version: "1.0.0",
    index: 0,
    secret,
    ...(wordsSecret ? { wordsSecret } : {}),
    main: "k:" + "0".repeat(64),
    createdAt: "2026-05-24T10:00:00.000Z",
    accounts: [],
  }) as unknown as IStoaChainSeed;

/**
 * The incident's exact damage: every secret healthy under `CURRENT` except
 * ONE `arweaveSeeds[].wordsSecret`, sealed under `strandedUnder`.
 *
 * TWO healthy fields, not one, deliberately: `resealStaleSecrets`' direction
 * guard refuses a repair that would re-seal more fields than already open
 * under the current password, so a one-healthy-field fixture would exercise
 * the guard instead of the repair.
 *
 * `alsoSealedUnderNew` adds a SECOND stranded field (a kadena seed's words
 * record) sealed under the password being changed TO — the case the new
 * password rescues automatically, so one change can produce both a repaired
 * and a still-sealed report.
 */
async function damagedAdapter(
  strandedUnder: string,
  alsoSealedUnderNew = false,
): Promise<{ adapter: MemoryCodexAdapter; stranded: string }> {
  const adapter = new MemoryCodexAdapter("dev");
  const stranded = await encryptStringV2(WORDS, strandedUnder);
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    kadenaSeeds: [
      seedRow(
        "ks1",
        await encryptStringV2("ks1-bitstring", CURRENT),
        alsoSealedUnderNew ? await encryptStringV2("ks1-words", NEW) : undefined,
      ),
    ],
    arweaveSeeds: [
      {
        id: "as1",
        name: "Prime Arweave Seed",
        secret: await encryptStringV2("1011".repeat(400), CURRENT),
        createdAt: "2026-10-28T10:00:00.000Z",
        isPrime: true,
        wordsSecret: stranded,
      },
    ],
  } as unknown as CodexSnapshot);
  return { adapter, stranded };
}

function ReadyGate() {
  const { isReady } = useCodex();
  return <span data-testid="ready">{isReady ? "yes" : "no"}</span>;
}

let capturedStore: ReturnType<typeof useCodexStore> | null = null;
function StoreGrabber() {
  capturedStore = useCodexStore();
  return null;
}

async function mount(adapter: MemoryCodexAdapter, children: React.ReactNode) {
  render(
    <CodexProvider adapter={adapter}>
      <ReadyGate />
      <StoreGrabber />
      {children}
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByTestId("ready").textContent).toBe("yes"));
  act(() => {
    capturedStore!.getState().actions.authenticate(CURRENT, 60);
  });
}

/** Fill + submit the open change-password form. */
function submitChange(from: string, to: string) {
  fireEvent.change(screen.getByLabelText("Current password"), { target: { value: from } });
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: to } });
  fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: to } });
  fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
}

const label = (slice: string, id: string, field: string) => `${slice}[${id}].${field}`;

const skip = (slice: string, id: string, field: string) => ({
  slice,
  id,
  field,
  reason: "wrong password",
});

describe("CodexSettingsSection — the change reports progress", () => {
  it(
    "forwards the card's progress reporter to changeCodexPassword, so a determinate bar renders",
    async () => {
      // The defect: `defaultChangePassword` accepted the card's `onProgress`
      // and called `changeCodexPassword(old, new)` with two arguments — the
      // reporter was dropped on the floor, so the owner watched a motionless
      // "Submitting…" for minutes and reported "nothing happens".
      const { adapter } = await damagedAdapter(LOST);
      await mount(adapter, <CodexSettingsSection initialTab="security" />);

      fireEvent.click(screen.getByRole("button", { name: /change password/i }));
      submitChange(CURRENT, NEW);

      const bar = await screen.findByRole("progressbar", {}, { timeout: 30_000 });
      // A real denominator, fixed before the walk — not an indeterminate
      // text line dressed up as a bar.
      expect(Number(bar.getAttribute("aria-valuemax"))).toBeGreaterThan(0);
      // And a field PATH as the stage, never a secret value.
      await waitFor(() =>
        expect(screen.getByTestId("change-password-progress").textContent).toMatch(/\./),
      );
      expect(screen.getByTestId("change-password-progress").textContent).not.toContain(
        "scaffold tincture",
      );
      await waitFor(
        () => expect(screen.getByTestId("skipped-secret-recovery")).toBeTruthy(),
        { timeout: 60_000 },
      );
    },
    T,
  );
});

describe("CodexSettingsSection — a partial change opens the recovery panel", () => {
  it(
    "renders the automatically-repaired list AND the still-sealed list",
    async () => {
      const { adapter } = await damagedAdapter(LOST, true);
      await mount(adapter, <CodexSettingsSection initialTab="security" />);

      fireEvent.click(screen.getByRole("button", { name: /change password/i }));
      submitChange(CURRENT, NEW);

      const panel = await screen.findByTestId("skipped-secret-recovery", {}, { timeout: 60_000 });
      // The new password opened the kadena words record on its own — reported
      // as repaired, not as damage (design D1).
      // `textContent` rather than `toHaveTextContent`: this package's specs
      // do not load jest-dom (see `tests/setup.ts` — no matcher extension).
      expect(screen.getByTestId("recovery-repaired").textContent ?? "").toContain(
        label("kadenaSeeds", "ks1", "wordsSecret"),
      );
      // The field sealed under a third password is still sealed, and says so.
      expect(
        screen.getByTestId(`recovery-sealed-${label("arweaveSeeds", "as1", "wordsSecret")}`),
      ).toBeTruthy();
      expect(panel.textContent ?? "").toMatch(/password you think/i);
    },
    T,
  );
});

describe("SkippedSecretRecoveryPanel — what a skipped field actually costs", () => {
  it(
    "never claims signing breaks for a words record, and never says contact support",
    async () => {
      // D1/D4: the shipped message's most alarming claim was false for the
      // one field that triggered it, and its only instruction was a dead end.
      const { adapter } = await damagedAdapter(LOST);
      const error = new CodexPasswordChangeIncompleteError([
        skip("arweaveSeeds", "as1", "wordsSecret"),
      ]);
      await mount(adapter, <SkippedSecretRecoveryPanel error={error} />);

      const text = screen.getByTestId("skipped-secret-recovery").textContent ?? "";
      expect(text).not.toMatch(/contact support/i);
      expect(text).not.toMatch(/signing.{0,40}will fail/i);
      // What it says instead: the seed and its keys are untouched.
      expect(text).toMatch(/unaffected/i);
      // And the error's own message — which is what the card prints above the
      // panel — carries the same corrected claim.
      expect(error.message).not.toMatch(/contact support/i);
      expect(error.message).not.toMatch(/e\.g\. signing\) will fail/i);
      expect(error.message).toMatch(/could not be moved to the new password/i);
    },
    T,
  );

  it(
    "states the three-valued signing consequence for KEY MATERIAL as broken, not as unknown",
    async () => {
      // `affectsSigning` is `true | false | "unknown"`. A bitstring every
      // RSA-4096 key derives from is the `true` case and must read that way.
      const { adapter } = await damagedAdapter(LOST);
      await mount(
        adapter,
        <SkippedSecretRecoveryPanel
          error={new CodexPasswordChangeIncompleteError([skip("arweaveSeeds", "as1", "secret")])}
        />,
      );
      const entry = screen.getByTestId(`recovery-sealed-${label("arweaveSeeds", "as1", "secret")}`);
      expect(entry.textContent ?? "").toMatch(/signing/i);
      expect(entry.textContent).not.toMatch(/unknown/i);
    },
    T,
  );
});

describe("SkippedSecretRecoveryPanel — the candidate password (design D2)", () => {
  it(
    "repairs the field when the candidate opens it, and clears it from the panel",
    async () => {
      const { adapter, stranded } = await damagedAdapter(LOST);
      await mount(
        adapter,
        <SkippedSecretRecoveryPanel
          error={
            new CodexPasswordChangeIncompleteError([skip("arweaveSeeds", "as1", "wordsSecret")])
          }
        />,
      );

      fireEvent.change(screen.getByLabelText(/password you think/i), {
        target: { value: LOST },
      });
      fireEvent.click(screen.getByRole("button", { name: /try this password/i }));

      await waitFor(
        () =>
          expect(
            screen.queryByTestId(`recovery-sealed-${label("arweaveSeeds", "as1", "wordsSecret")}`),
          ).toBeNull(),
        { timeout: 120_000 },
      );
      // Re-sealed under the codex's CURRENT password, not left as it was.
      const now = capturedStore!.getState().arweaveSeeds[0]!.wordsSecret!;
      expect(now).not.toBe(stranded);
      expect(await smartDecrypt(now, CURRENT)).toBe(WORDS);
    },
    T,
  );

  it(
    "surfaces a failure and changes nothing when the candidate is wrong",
    async () => {
      const { adapter, stranded } = await damagedAdapter(LOST);
      await mount(
        adapter,
        <SkippedSecretRecoveryPanel
          error={
            new CodexPasswordChangeIncompleteError([skip("arweaveSeeds", "as1", "wordsSecret")])
          }
        />,
      );

      fireEvent.change(screen.getByLabelText(/password you think/i), {
        target: { value: "not-the-password-either" },
      });
      fireEvent.click(screen.getByRole("button", { name: /try this password/i }));

      await waitFor(
        () =>
          expect(screen.getByTestId("recovery-outcome").textContent ?? "").toMatch(
            /did not open/i,
          ),
        { timeout: 120_000 },
      );
      // Still listed, still byte-identical — a failed repair writes nothing.
      expect(
        screen.getByTestId(`recovery-sealed-${label("arweaveSeeds", "as1", "wordsSecret")}`),
      ).toBeTruthy();
      expect(capturedStore!.getState().arweaveSeeds[0]!.wordsSecret).toBe(stranded);
      expect((await adapter.loadAll()).arweaveSeeds![0]!.wordsSecret).toBe(stranded);
    },
    T,
  );
});

describe("SkippedSecretRecoveryPanel — dropping the unrecoverable (design D3)", () => {
  it(
    "offers the drop only for a droppable field, never for key material",
    async () => {
      const { adapter } = await damagedAdapter(LOST);
      await mount(
        adapter,
        <SkippedSecretRecoveryPanel
          error={
            new CodexPasswordChangeIncompleteError([
              skip("arweaveSeeds", "as1", "wordsSecret"),
              skip("arweaveSeeds", "as1", "secret"),
            ])
          }
        />,
      );

      expect(
        screen.getByTestId(`recovery-drop-${label("arweaveSeeds", "as1", "wordsSecret")}`),
      ).toBeTruthy();
      expect(
        screen.queryByTestId(`recovery-drop-${label("arweaveSeeds", "as1", "secret")}`),
      ).toBeNull();
      // And it says what dropping costs, and that the words cannot be rebuilt
      // from the seed — words → bitstring is one-way (design D3).
      const text = screen.getByTestId("skipped-secret-recovery").textContent ?? "";
      expect(text).toMatch(/one-way/i);
      expect(text).toMatch(/bitstring/i);
    },
    T,
  );

  it(
    "clears the field when the owner chooses the drop, and removes it from the panel",
    async () => {
      const { adapter } = await damagedAdapter(LOST);
      await mount(
        adapter,
        <SkippedSecretRecoveryPanel
          error={
            new CodexPasswordChangeIncompleteError([skip("arweaveSeeds", "as1", "wordsSecret")])
          }
        />,
      );

      fireEvent.click(
        screen.getByTestId(`recovery-drop-${label("arweaveSeeds", "as1", "wordsSecret")}`),
      );

      await waitFor(
        () =>
          expect(
            screen.queryByTestId(`recovery-sealed-${label("arweaveSeeds", "as1", "wordsSecret")}`),
          ).toBeNull(),
        { timeout: 120_000 },
      );
      expect(capturedStore!.getState().arweaveSeeds[0]!.wordsSecret).toBeUndefined();
      // The seed itself — and therefore every key under it — is untouched.
      expect(await smartDecrypt(capturedStore!.getState().arweaveSeeds[0]!.secret, CURRENT)).toBe(
        "1011".repeat(400),
      );
    },
    T,
  );
});
