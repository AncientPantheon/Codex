/**
 * <SigningZone> (zbom/cfm) — the optional `verify` prop ("Verify without
 * sending", facility #21 ported from OuronetUI's own SigningZone).
 *
 * `verify` is undefined for every one of the 12 real ZBOM modals that mount
 * this zone today — so the FIRST thing this file proves is that omitting it
 * leaves the zone's render completely untouched (no new DOM at all), and
 * only once that holds does it exercise the four `state` shapes a caller
 * that DOES supply `verify` can push through it.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex } from "@ancientpantheon/codex-ouronet/hooks";

import { SigningZone, type SigningZoneProps } from "../src/zbom/cfm/SigningZone.js";

function ReadyGate() {
  const { isReady } = useCodex();
  return <span data-testid="ready">{isReady ? "yes" : "no"}</span>;
}

async function renderZone(verify?: SigningZoneProps["verify"]) {
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <ReadyGate />
      <SigningZone patronAccount={null} accountAccount={null} verify={verify} />
    </CodexProvider>,
  );
  await waitFor(() => expect(screen.getByTestId("ready").textContent).toBe("yes"));
  return utils;
}

describe("<SigningZone> (zbom/cfm) — verify prop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders no 'Verify without sending' control anywhere when the verify prop is omitted", async () => {
    await renderZone(undefined);
    expect(screen.queryByText(/verify without sending/i)).toBeNull();
  });

  it("calls the injected onVerify exactly once when the button is clicked", async () => {
    const onVerify = vi.fn();
    await renderZone({ state: null, onVerify });

    const button = screen.getByRole("button", { name: /verify without sending/i });
    fireEvent.click(button);

    expect(onVerify).toHaveBeenCalledTimes(1);
  });

  it("shows a pending indicator and disables the button while state.phase is 'running'", async () => {
    const onVerify = vi.fn();
    await renderZone({ state: { phase: "running" }, onVerify });

    const button = screen.getByRole("button", { name: /verifying against the chain/i });
    expect((button as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(button);
    expect(onVerify).not.toHaveBeenCalled();
  });

  it("shows the error message when state.phase is 'error'", async () => {
    const onVerify = vi.fn();
    await renderZone({ state: { phase: "error", message: "node rejected the request" }, onVerify });

    expect(screen.getByText(/node rejected the request/i)).toBeTruthy();
  });

  it("shows the chain's acceptance, gas, and request key when state.phase is 'done' and outcome.ok is true", async () => {
    const onVerify = vi.fn();
    await renderZone({
      state: {
        phase: "done",
        outcome: { ok: true, gas: 1234, error: null, warnings: [], requestKey: "abcdef0123456789", realPreflight: true },
      },
      onVerify,
    });

    expect(screen.getByText(/accepts this transaction/i)).toBeTruthy();
    expect(screen.getByText(/1,234/)).toBeTruthy();
    // The test's own title claims "request key" coverage — back it with a
    // real assertion, not just the gas figure.
    expect(screen.getByText(/request key would be/i)).toBeTruthy();
    expect(screen.getByText(/abcdef012345/)).toBeTruthy();
    // A genuine preflight ran — the dirty-read caveat must not appear.
    expect(screen.queryByText(/dirty-read only/i)).toBeNull();
  });

  it("shows the chain's refusal, the real error text, and warnings — distinct from the guard-analysis rows above — when outcome.ok is false", async () => {
    const onVerify = vi.fn();
    await renderZone({
      state: {
        phase: "done",
        outcome: { ok: false, gas: null, error: "insufficient funds", warnings: ["low gas limit"], requestKey: "req-1", realPreflight: true },
      },
      onVerify,
    });

    expect(screen.getByText(/refuse this transaction/i)).toBeTruthy();
    expect(screen.getByText(/insufficient funds/i)).toBeTruthy();
    expect(screen.getByText(/low gas limit/i)).toBeTruthy();
    // A genuine preflight ran — the dirty-read caveat must not appear on
    // a verified refusal either.
    expect(screen.queryByText(/dirty-read only/i)).toBeNull();
  });

  it("shows the dirty-read caveat on a REFUSAL too, not just an acceptance — an unverified refusal overstates its own authority exactly as much as an unverified success would", async () => {
    const onVerify = vi.fn();
    await renderZone({
      state: {
        phase: "done",
        outcome: { ok: false, gas: null, error: "simulated business-logic refusal", warnings: [], requestKey: "req-downgraded-refusal", realPreflight: false },
      },
      onVerify,
    });

    expect(screen.getByText(/refuse this transaction/i)).toBeTruthy();
    expect(screen.getByText(/dirty-read only/i)).toBeTruthy();
  });

  it("shows a dirty-read caveat instead of an unqualified acceptance when the node silently downgraded the preflight (realPreflight: false)", async () => {
    const onVerify = vi.fn();
    await renderZone({
      state: {
        phase: "done",
        outcome: { ok: true, gas: 55, error: null, warnings: [], requestKey: "downgraded-req", realPreflight: false },
      },
      onVerify,
    });

    expect(screen.getByText(/accepts this transaction/i)).toBeTruthy();
    expect(screen.getByText(/dirty-read only/i)).toBeTruthy();
  });

  it("disables the button and shows the disabled reason when verify.disabled is a non-null string", async () => {
    const onVerify = vi.fn();
    await renderZone({ state: null, onVerify, disabled: "No key available to sign" });

    const button = screen.getByRole("button", { name: /no key available to sign/i });
    expect((button as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(button);
    expect(onVerify).not.toHaveBeenCalled();
  });
});
