// ============================================================================
// RED SPEC — the minimal mode-1 unlock screen (T10.6).
//
// The unlock screen drives the REAL unlock path (D-12): a masked password input
// + a submit that PRE-FLIGHTS the password against real ciphertext
// (`verifyCodexPassword`) and only then calls useCodexAuth().authenticate(
// password, ttl), which seeds passwordCache = {value, expiresAt}.
//
// THIS HEADER USED TO SPECIFY THE OPPOSITE — "It does NOT pre-validate...
// a wrong password surfaces at the NEXT decrypt", with a bullet reading "NOT
// swallow/short-circuit before authenticate (no bespoke pre-validation)".
// That WAS the behaviour, and it was the 2026-12-06 owner bug: a
// 12-character typo of a 13-character password "unlocked" the codex, and the
// structural migration run afterwards wrote a new secret field under the
// typo. Do not restore it. (Review finding: the stale header was a live
// hazard — an agent treating it as the spec would reintroduce the bug.)
//
// The screen must therefore:
//   - call authenticate WITH the entered password on submit, once it verifies,
//   - REFUSE to authenticate on a definitive "wrong" verdict, surfacing an alert,
//   - still authenticate on "indeterminate" (a fresh codex has nothing to check
//     against) and when the verifier itself throws — failing open here, because
//     locking an owner out of their own codex is worse than the typo,
//   - NOT call authenticate when the password is empty (the empty-guard branch),
//   - never leak the password to the console or to DOM text (N-06 secret hygiene) —
//     it lives ONLY in the masked <input type="password">.
//
// useCodexAuth is MOCKED here (an acceptable substitute per the acceptance — a
// fake OR a real store-backed provider) so the test is self-contained and pins
// the screen's OWN submit/guard/hygiene logic without a full store mount.
// ============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock the REAL hook module the screen imports. The screen calls the REAL
// authenticate(password, ttlMinutes?) signature (grep-confirmed at
// packages/codex-ui/src/hooks/useCodexAuth.ts:22, re-exported from
// @ancientpantheon/codex-ouronet/hooks) — we spy on it to assert the wiring.
const authenticate = vi.fn<(password: string, ttlMinutes?: number) => void>();

vi.mock("@ancientpantheon/codex-ouronet/hooks", () => ({
  useCodexAuth: () => ({
    isLocked: true,
    authenticate,
    lock: vi.fn(),
    getCurrentPassword: () => {
      throw new Error("locked");
    },
    passwordCacheExpiresAt: null,
  }),
}));

// The screen now pre-flights the password against the real keyring before
// caching it. Both seams are mocked so this file keeps pinning the SCREEN's
// own submit/guard/hygiene logic without paying for a 600k-iteration PBKDF2
// derivation per case — `verifyCodexPassword`'s own crypto behaviour is
// covered in `codex-ouronet/tests/verify-codex-password.test.ts`.
let verdict: "correct" | "wrong" | "indeterminate" = "correct";
let verifyThrows = false;

vi.mock("@ancientpantheon/codex-ouronet/provider", () => ({
  useCodexStore: () => ({ getState: () => ({}) }),
}));

vi.mock("@ancientpantheon/codex-ouronet/rekey", () => ({
  verifyCodexPassword: async () => {
    if (verifyThrows) throw new Error("verifier exploded");
    return verdict;
  },
}));

import { UnlockScreen } from "../src/UnlockScreen";

const SECRET = "throwaway-dev-password";

beforeEach(() => {
  authenticate.mockReset();
  verdict = "correct";
  verifyThrows = false;
});

afterEach(() => {
  cleanup();
});

describe("UnlockScreen — the minimal mode-1 unlock path", () => {
  it("seeds the cache by calling the REAL authenticate with the entered password on submit", async () => {
    const user = userEvent.setup();
    render(<UnlockScreen />);

    const input = screen.getByLabelText(/^password$/i);
    expect(input).toHaveAttribute("type", "password"); // masked, not plaintext

    await user.type(input, SECRET);
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    // The screen wires the entered password straight into authenticate — WITH
    // the actual value, not just "called". If this drifts, the unlock seam breaks.
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(authenticate).toHaveBeenCalledWith(SECRET, expect.anything());
  });

  // REPLACES the former "does NOT pre-validate" spec, which locked in exactly
  // the behaviour that caused the 2026-12-06 owner report: a 12-character
  // mistype of a 13-character password unlocked the codex anyway, and the
  // mistake only surfaced much later as a bare `AES-GCM auth-tag failure`
  // thrown inside the Arweave backup pipeline — an error that reads like key
  // corruption. The old spec's premise ("it has no encrypted secret to check")
  // was simply untrue: the store holds the whole keyring, and
  // `collectCodexPasswordSecrets` already enumerates it.
  it("REJECTS a wrong password at the prompt and never seeds the cache with it", async () => {
    verdict = "wrong";
    const user = userEvent.setup();
    render(<UnlockScreen />);

    await user.type(screen.getByLabelText(/^password$/i), "definitely-the-wrong-password");
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    await screen.findByRole("alert");
    expect(authenticate).not.toHaveBeenCalled();
  });

  it("tells the user to look for a missing character — the actual owner-reported typo", async () => {
    verdict = "wrong";
    const user = userEvent.setup();
    render(<UnlockScreen />);

    await user.type(screen.getByLabelText(/^password$/i), "J@n@08071983");
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent ?? "").toMatch(/incorrect password/i);
    // The specific hint that would have saved the owner hours.
    expect(alert.textContent ?? "").toMatch(/missing or extra character/i);
    // Secret hygiene survives the new error path: the typed value is never
    // echoed back into the message.
    expect(alert.textContent ?? "").not.toContain("J@n@08071983");
  });

  it("STILL unlocks when the verdict is indeterminate, so a fresh codex is never locked out", async () => {
    // A brand-new codex has no secrets to verify against. Treating that as
    // "wrong" would make it impossible to unlock — strictly worse than the
    // bug being fixed.
    verdict = "indeterminate";
    const user = userEvent.setup();
    render(<UnlockScreen />);

    await user.type(screen.getByLabelText(/^password$/i), SECRET);
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    await vi.waitFor(() => expect(authenticate).toHaveBeenCalledTimes(1));
    expect(authenticate).toHaveBeenCalledWith(SECRET, expect.anything());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("STILL unlocks when the verifier itself throws — a broken check must not lock the owner out", async () => {
    verifyThrows = true;
    const user = userEvent.setup();
    render(<UnlockScreen />);

    await user.type(screen.getByLabelText(/^password$/i), SECRET);
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    await vi.waitFor(() => expect(authenticate).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does NOT call authenticate when the password is empty (the empty-guard branch)", async () => {
    const user = userEvent.setup();
    render(<UnlockScreen />);

    // Submit with an empty input — the guard must short-circuit before caching.
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    expect(authenticate).not.toHaveBeenCalled();
  });

  it("does NOT leak the password to the console or to DOM text (N-06 secret hygiene)", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});

    const user = userEvent.setup();
    const { container } = render(<UnlockScreen />);

    await user.type(screen.getByLabelText(/^password$/i), SECRET);
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    // The password must never appear in any console channel...
    for (const spy of [logSpy, errorSpy, warnSpy, debugSpy]) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(SECRET);
      }
    }
    // ...nor be echoed anywhere in the rendered DOM TEXT (it lives only in the
    // masked input's value, which textContent does not expose).
    expect(container.textContent ?? "").not.toContain(SECRET);

    logSpy.mockRestore();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
    debugSpy.mockRestore();
  });
});

/**
 * Owner-reported, 2026-12-07: "if i dont type the password properly it hangs
 * at checking and i cannot unhang it". The root cause was an unbounded probe
 * walk in `verifyCodexPassword` (fixed there, with a probe cap). These cases
 * pin the SCREEN's half: it must never strand the user with a disabled
 * button and no way back, whatever the verifier does.
 */
describe("UnlockScreen — a wrong password must not strand the user", () => {
  it("re-enables the submit button after a 'wrong' verdict", async () => {
    verdict = "wrong";
    const user = userEvent.setup();
    render(<UnlockScreen />);

    await user.type(screen.getByLabelText(/^password$/i), "nope");
    const button = screen.getByRole("button", { name: /unlock/i });
    await user.click(button);

    await screen.findByRole("alert");
    // The exact symptom: a permanently disabled button with no way out.
    expect(screen.getByRole("button", { name: /unlock/i })).not.toBeDisabled();
  });

  it("re-enables it after the verifier THROWS too", async () => {
    verifyThrows = true;
    const user = userEvent.setup();
    render(<UnlockScreen />);

    await user.type(screen.getByLabelText(/^password$/i), "whatever");
    await user.click(screen.getByRole("button", { name: /unlock/i }));

    await vi.waitFor(() => expect(authenticate).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: /unlock/i })).not.toBeDisabled();
  });

  it("lets the user keep typing while a check is in flight", async () => {
    // Being unable to correct a typo without reloading is the same trap in a
    // different shape.
    const user = userEvent.setup();
    render(<UnlockScreen />);
    const input = screen.getByLabelText(/^password$/i);
    await user.type(input, "a");
    expect(input).not.toBeDisabled();
  });
});
