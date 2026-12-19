/**
 * ouronet-master-custody review round — the activation-time custody toggle must not silently
 * demolish a manually-composed multi-key/threshold guard to `keys-any`.
 *
 * Found during review (security lens CRITICAL + correctness lens HIGH, both independently
 * CONFIRMED by adversarial validation): `ActivateStandardAccountModal`'s "Allow Access to the
 * Ouronet Master Admin" toggle used to unconditionally rewrite the submitted guard's predicate
 * to `"keys-any"` the instant it was ticked, with no check on how many keys/what predicate the
 * user had actually composed in the "Define Keyset" editor. A user who typed 2 real keys under
 * the default `keys-all` predicate — a genuine 2-signature guard — and also ticked custody would
 * have deployed an account where ANY ONE of those 2 keys alone opens it, not the 2-of-2 the
 * editor showed them composing. `planCustodyChange` (masterCustody.ts) already refuses this exact
 * demolition for an EXISTING account's rotation; this pins the equivalent refusal for a NEW
 * account's guard at activation time.
 *
 * Conventions followed: `uiSettings.zbomZone2: true` pre-expands Zone 2 (same seeding trick
 * `zbom-activate-master-chainweb-seed.test.tsx` uses) so no click-to-expand choreography is
 * needed; `role="switch"` drives the Auto toggle (Radix `Switch`, confirmed in
 * `src/zbom/ui/Switch.tsx`); no `vi.mock` — the real chain-edge modules load with no connection,
 * which is fine since this file never drives `canExecute` to true (it asserts on the toggle's
 * own gating, not a submitted transaction).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";
import type { IOuroAccount } from "../src/types/entities.js";

import ActivateStandardAccountModal from "../src/zbom/modals/ActivateStandardAccountModal.js";

afterEach(() => cleanup());

const KEY_A = "1a".repeat(32);
const KEY_B = "2b".repeat(32);

const NEW_STANDARD: IOuroAccount = {
  id: "acc-new-standard",
  name: "Fresh",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.NEWACCOUNT",
  guard: { pred: "keys-all", keys: [] },
  stoaChainLedger: null,
  publicKey: "",
  secret: "",
  backup: "",
  isActive: false,
};

async function mount(): Promise<void> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: [NEW_STANDARD],
    uiSettings: { ...DEFAULT_UI_SETTINGS, zbomZone0: true, zbomZone1: true, zbomZone2: true, zbomZone3: true },
  });
  render(
    <CodexProvider adapter={adapter}>
      <ActivateStandardAccountModal
        open onClose={() => {}} ouroAccount={NEW_STANDARD}
        accounts={[NEW_STANDARD]} kadenaSeeds={[]} stoaChainAccounts={[]}
      />
    </CodexProvider>,
  );
  await screen.findByTestId("custody-toggle");
}

function enterManualMode(): void {
  fireEvent.click(screen.getByRole("switch"));
}

function keyInputs(): HTMLInputElement[] {
  return screen.getAllByPlaceholderText(/public key hex \(64 chars\)/i) as HTMLInputElement[];
}

describe("<ActivateStandardAccountModal> — custody toggle vs. a manually-composed threshold", () => {
  it("offers custody normally for a single-key manual guard (keys-all over 1 key)", async () => {
    await mount();
    enterManualMode();

    const [first] = keyInputs();
    fireEvent.change(first, { target: { value: KEY_A } });

    const toggle = (await screen.findByTestId("custody-toggle")) as HTMLInputElement;
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(screen.queryByTestId("custody-ineligible-reason")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(await screen.findByTestId("custody-disclaimer")).toBeTruthy();
  });

  it("refuses custody for a manually-composed 2-key keys-all guard, and says why", async () => {
    await mount();
    enterManualMode();

    const [first] = keyInputs();
    fireEvent.change(first, { target: { value: KEY_A } });
    // Add a second key slot and fill it — `keys-all` over 2 keys needs BOTH
    // signatures; `minimumSignersFor("keys-all", 2) === 2`, not 1.
    fireEvent.click(screen.getByText("Add Key"));
    const [, second] = keyInputs();
    fireEvent.change(second, { target: { value: KEY_B } });

    const toggle = (await screen.findByTestId("custody-toggle")) as HTMLInputElement;
    await waitFor(() => expect(toggle.disabled).toBe(true));
    const reason = screen.getByTestId("custody-ineligible-reason");
    expect(reason.textContent).toMatch(/keys-all over 2 key/);
    expect(reason.textContent).toMatch(/not offered/i);

    // A disabled checkbox cannot be ticked by a real click in a real browser;
    // confirm the guarded state holds even if something fires a change event.
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
  });

  it("auto-unticks custody when a single-key guard it was granted under grows into a threshold", async () => {
    await mount();
    enterManualMode();

    const [first] = keyInputs();
    fireEvent.change(first, { target: { value: KEY_A } });
    const toggle = (await screen.findByTestId("custody-toggle")) as HTMLInputElement;
    await waitFor(() => expect(toggle.disabled).toBe(false));
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);

    // Now widen the guard under the ticked box's feet.
    fireEvent.click(screen.getByText("Add Key"));
    const [, second] = keyInputs();
    fireEvent.change(second, { target: { value: KEY_B } });

    await waitFor(() => expect((screen.getByTestId("custody-toggle") as HTMLInputElement).checked).toBe(false));
    expect(screen.queryByTestId("custody-disclaimer")).toBeNull();
  });
});
