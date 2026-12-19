/**
 * RotateGuardModal (zbom CFM modal) — guard-resolution regression test.
 *
 * WHY THIS FILE IS SEPARATE FROM `rotation-modals.test.tsx`: that file's own
 * `<RotateGuardModal>` describe block imports the HEADLESS component at
 * `src/components/RotateGuardModal.tsx` (a differently-shaped, unrelated
 * component that happens to share the same display name and sits behind the
 * `@ancientpantheon/codex-ouronet/components` barrel). The modal fixed here is
 * the CFM/ZBOM modal at `src/zbom/modals/RotateGuardModal.tsx` — a distinct
 * file with a distinct props API (`open`/`account`/`accounts`/`kadenaSeeds`/
 * `stoaChainAccounts`, no `isOpen`/`render`). Extending the existing describe
 * block would silently test the wrong component; a new file with its own
 * mocks also avoids `vi.mock` collisions (file-scoped/hoisted) with any
 * parallel work touching the sibling `RotatePaymentKeyModal` fix in that file.
 *
 * Bug under test (root-caused, see docs/work for the sibling
 * RotatePaymentKeyModal investigation): `RotateGuardModal` fed the LOCAL,
 * UNRESOLVED `IOuroAccount.guard` field (an opaque keyset-reference object in
 * this app's local account state, not the real `{pred,keys}` shape) directly
 * into `analyzeGuard()` for both the patron and the target account, and into
 * the signing-key collection in `handleExecute`. `computeThreshold` treats a
 * guard with no `.keys` array as threshold-0/trivially-satisfied, so the
 * button was clickable but `collectKeys` gathered ZERO real signing keys —
 * the built tx carried no real ownership signer and on-chain `enforce-guard`
 * (which reads the REAL guard fresh from chain) rejected it.
 *
 * This test deliberately asserts submit-side signer data (the `rotateGuard`
 * call args) — a deviation from `rotation-modals.test.tsx`'s own stated
 * convention of not asserting submit-side mechanics — because that mechanism
 * (empty vs. real signing keys reaching the execute call) IS the bug; a
 * render/gating-only assertion could not distinguish fixed from broken.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";

import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter } from "../src/adapters/index.js";
import type { IOuroAccount, IStoaChainSeed } from "../src/types/entities.js";

// ── Fixtures ─────────────────────────────────────────────────────────────────

const PATRON_RESOLVED_KEY = "1".repeat(64);
const ACCOUNT_RESOLVED_KEY = "2".repeat(64);
const NEW_GUARD_KEY = "3".repeat(64);
// A codex key NOT used by either guard — leaves `selectCapsSigningKey` a free
// key for the Gas Station CAPS signer (otherwise every codex key is consumed
// by pure guard signing and `gasStationPub` comes back `null`).
const GAS_STATION_KEY = "4".repeat(64);

// Deliberately unresolved/malformed local `.guard` shape — an opaque
// keyset-reference, NOT the real `{pred, keys}` shape `analyzeGuard` expects.
// This is exactly what the local account store carries before resolution.
const RAW_UNRESOLVED_GUARD = { keysetref: { ns: "ouronet-ns", ksn: "some-keyset" } } as any;

const patronAccountFx: IOuroAccount = {
  id: "patron-1",
  version: "1.0.0",
  isSmart: false,
  address: "Ѻ.PATRON-TEST",
  guard: RAW_UNRESOLVED_GUARD,
  stoaChainLedger: null,
  publicKey: "p".repeat(64),
  secret: "s",
  backup: "b",
};

const targetAccountFx: IOuroAccount = {
  id: "account-1",
  version: "1.0.0",
  isSmart: false,
  address: "Ѻ.ACCOUNT-TEST",
  guard: RAW_UNRESOLVED_GUARD,
  stoaChainLedger: null,
  publicKey: "a".repeat(64),
  secret: "s",
  backup: "b",
};

// Codex-local seed carrying the SAME public keys the mocked on-chain guards
// resolve to, so `buildCodexPubSet` classifies them as codex (not foreign)
// keys and `analyzeGuard`'s `satisfied` gate can pass once resolution wires
// in the real guard.
const kadenaSeedsFx: IStoaChainSeed[] = [
  {
    id: "seed-1",
    seedType: "bip44" as IStoaChainSeed["seedType"],
    version: "1",
    index: 0,
    secret: "enc-secret",
    main: "m",
    createdAt: "2026-01-01T00:00:00.000Z",
    accounts: [
      { index: 0, publicKey: PATRON_RESOLVED_KEY, derivationPath: "m/0" },
      { index: 1, publicKey: ACCOUNT_RESOLVED_KEY, derivationPath: "m/1" },
      { index: 2, publicKey: GAS_STATION_KEY, derivationPath: "m/2" },
      // The new guard's key must also sign (chain proves new-owner consent)
      // — in the realistic case the user is rotating to a key they already
      // hold in this same Codex.
      { index: 3, publicKey: NEW_GUARD_KEY, derivationPath: "m/3" },
    ],
  },
];

// ── Mocks ────────────────────────────────────────────────────────────────────

const getStoaChainAccountGuardMock = vi.fn(async (address: string) => {
  if (address === patronAccountFx.address) return { pred: "keys-all", keys: [PATRON_RESOLVED_KEY] };
  if (address === targetAccountFx.address) return { pred: "keys-all", keys: [ACCOUNT_RESOLVED_KEY] };
  return null;
});
const getIgnisBalanceMock = vi.fn(async (_address: string) => "1000");

vi.mock("../src/zbom/debouncer/monitoredReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getIgnisBalance: (address: string) => getIgnisBalanceMock(address),
    getStoaChainAccountGuard: (address: string) => getStoaChainAccountGuardMock(address),
  };
});

vi.mock("../src/zbom/ouroSelectorReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getRotateGuardInfoLive: vi.fn(async () => ({ ignis: { "ignis-need": "0" } })),
  };
});

const rotateGuardMock = vi.fn(async (_opts: unknown) => ({ requestKey: "req-test-123" }));
vi.mock("@ouronet/ouronet-core/interactions/guardFunctions", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    rotateGuard: (opts: unknown) => rotateGuardMock(opts),
  };
});

vi.mock("../src/hooks/index.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useGetKeypair: () => (publicKey: string) =>
      Promise.resolve({ publicKey, privateKey: `priv-${publicKey}` }),
  };
});

vi.mock("../src/zbom/hooks/useEnsureCodexUnlocked.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useEnsureCodexUnlocked: () => () => Promise.resolve(true),
  };
});

vi.mock("../src/zbom/patron/usePatronSelectionDefaults.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    usePatronSelectionDefaults: () => ({
      initialPatronMode: "prime",
      autoSelectBestPatron: false,
      setting: "prime",
    }),
  };
});

// Imported AFTER the mocks above so the mocked modules are in effect.
const { default: RotateGuardModal } = await import("../src/zbom/modals/RotateGuardModal.js");

function renderModal(
  initialGuard?: { keys: string[]; pred: string } | null,
  initialComposite?: { members: Array<{ kind: "keyset-ref"; ref: string } | { kind: "keyset"; keys: string[]; pred: string }>; combinator: "any" | "all" } | null,
) {
  const adapter = new MemoryCodexAdapter("dev");
  return render(
    <CodexProvider adapter={adapter}>
      <RotateGuardModal
        open
        onClose={() => {}}
        account={targetAccountFx}
        accounts={[patronAccountFx, targetAccountFx]}
        kadenaSeeds={kadenaSeedsFx}
        stoaChainAccounts={[]}
        initialGuard={initialGuard ?? null}
        initialComposite={initialComposite ?? null}
      />
    </CodexProvider>,
  );
}

describe("<RotateGuardModal> (zbom CFM modal) — guard resolution", () => {
  beforeEach(() => {
    getStoaChainAccountGuardMock.mockClear();
    getIgnisBalanceMock.mockClear();
    rotateGuardMock.mockClear();
  });

  it("calls rotateGuard with the RESOLVED patron/account guard keys, not the raw unresolved guard", async () => {
    renderModal();

    // Drive Zone 2's GuardEntryInput into "define" mode with a single valid
    // 64-hex key — the minimal input needed to make `guardValid` true.
    const keyInput = await screen.findByPlaceholderText(/public key hex \(64 chars\)/i);
    fireEvent.change(keyInput, { target: { value: NEW_GUARD_KEY } });

    // Wait for the guard resolution effects (getStoaChainAccountGuard for
    // both patron + account) to have been called and for the Execute button
    // to become clickable.
    await waitFor(() => {
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(patronAccountFx.address);
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(targetAccountFx.address);
    });

    const executeButton = await screen.findByRole("button", { name: /rotate guard/i });
    await waitFor(() => expect((executeButton as HTMLButtonElement).disabled).toBe(false));

    await act(async () => {
      fireEvent.click(executeButton);
    });

    await waitFor(() => expect(rotateGuardMock).toHaveBeenCalledTimes(1));
    const call = rotateGuardMock.mock.calls[0][0] as {
      patronGuardKeys: Array<{ publicKey: string }>;
      accountGuardKeys: Array<{ publicKey: string }>;
    };

    // The RESOLVED guard's real key must be the one that reached the execute
    // call — not an empty array (what the raw unresolved `{keysetref}` guard
    // trivially-satisfies-with-zero-keys bug produces).
    expect(call.patronGuardKeys.map((k) => k.publicKey)).toEqual([PATRON_RESOLVED_KEY]);
    expect(call.accountGuardKeys.map((k) => k.publicKey)).toEqual([ACCOUNT_RESOLVED_KEY]);
  });
});

/**
 * `initialGuard` prefill — ouronet-master-custody review round.
 *
 * Found during review (correctness lens + two independent validators, both CONFIRMED): the
 * `initialGuard` prop this modal added for the Ouronet Master Admin custody feature
 * (`OuronetAccountsTab.tsx`'s "Add/Remove Ouronet Master Custody" button) was a no-op as far as
 * the rendered editor was concerned, for TWO independent reasons:
 *
 *   1. `GuardEntryInput` (`zbom/cfm/inputs.tsx`) had no prop to seed its OWN internal `keys`/
 *      `pred` state from anything — it always initialized to `[""]`/`"keys-all"` regardless of
 *      what the parent mirrored in `guardValue`. Fixed by adding `initialKeys`/`initialPred`.
 *   2. Even with (1) fixed, this modal's own `useEffect(() => { if (open) { ...; setGuardValue(null); ... } }, [open])`
 *      ran on the FIRST commit too (there is no "previous open" to diff against on mount), and the
 *      custody caller always mounts this component fresh with `open` hardcoded `true` — so the
 *      effect immediately wiped the seeded `guardValue` right back to `null` on every single open.
 *
 * Both had to be fixed together: fixing only (1) would still have the parent's `guardValue`
 * mirror (and therefore `guardValid`/`canExecute`) wiped to null even though the key INPUT
 * visually showed the right value: the Execute button would look broken, then. Fixing only (2)
 * would resurrect the *mirrored state* correctly but the key input field itself would still
 * render as blank at (1)'s default.
 */
describe("<RotateGuardModal> — initialGuard prefill (ouronet-master-custody)", () => {
  beforeEach(() => {
    getStoaChainAccountGuardMock.mockClear();
    getIgnisBalanceMock.mockClear();
    rotateGuardMock.mockClear();
  });

  it("shows the prefilled key in the editor immediately, and it is NOT wiped back to blank after mount", async () => {
    renderModal({ keys: [NEW_GUARD_KEY], pred: "keys-all" });

    const keyInput = (await screen.findByPlaceholderText(/public key hex \(64 chars\)/i)) as HTMLInputElement;
    // Confirmed red against the pre-fix code: this failed with keyInput.value === ""
    // (both without the GuardEntryInput seed, and — once that alone was added — because
    // the reset-on-open effect still fired after it and nulled the mirrored state).
    expect(keyInput.value).toBe(NEW_GUARD_KEY);

    // Give any further post-mount effects a tick to run, then assert the value STILL
    // holds — not merely true for one instant mid-render before a later effect clobbers it.
    await new Promise((r) => setTimeout(r, 50));
    expect(keyInput.value).toBe(NEW_GUARD_KEY);
  });

  it("the prefilled guard reaches rotateGuard without the user re-typing anything", async () => {
    renderModal({ keys: [NEW_GUARD_KEY], pred: "keys-all" });

    await waitFor(() => {
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(patronAccountFx.address);
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(targetAccountFx.address);
    });

    // No fireEvent.change on the key input anywhere in this test — the whole point.
    const executeButton = await screen.findByRole("button", { name: /rotate guard/i });
    await waitFor(() => expect((executeButton as HTMLButtonElement).disabled).toBe(false));

    await act(async () => {
      fireEvent.click(executeButton);
    });

    await waitFor(() => expect(rotateGuardMock).toHaveBeenCalledTimes(1));
    const call = rotateGuardMock.mock.calls[0][0] as {
      newKeys: string[];
      newPred: string;
      newGuardKeys: Array<{ publicKey: string }>;
    };
    expect(call.newKeys).toEqual([NEW_GUARD_KEY]);
    expect(call.newPred).toBe("keys-all");
    expect(call.newGuardKeys.map((k) => k.publicKey)).toEqual([NEW_GUARD_KEY]);
  });

  it("a caller with no initialGuard still gets today's blank editor (unchanged default)", async () => {
    renderModal(null);
    const keyInput = (await screen.findByPlaceholderText(/public key hex \(64 chars\)/i)) as HTMLInputElement;
    expect(keyInput.value).toBe("");
  });

  /**
   * Found during review (correctness lens HIGH, CONFIRMED): `Zone2Wrapper` renders exactly ONE
   * of `children` or `collapsedContent` at a time, and this modal has a `GuardEntryInput` in
   * BOTH — the seed only reached the `collapsedContent` copy (the one that mounts by default,
   * since `DEFAULT_UI_SETTINGS.zbomZone2` is `false`). Expanding Zone 2 swapped in the OTHER,
   * unseeded `GuardEntryInput`, whose own mount effect fired `onChange(null)` and wiped the
   * prefilled guard the user had just been looking at.
   */
  it("expanding Zone 2 does not wipe the prefilled guard (both GuardEntryInput mounts must agree)", async () => {
    renderModal({ keys: [NEW_GUARD_KEY], pred: "keys-all" });

    const firstKeyInput = (await screen.findByPlaceholderText(/public key hex \(64 chars\)/i)) as HTMLInputElement;
    expect(firstKeyInput.value).toBe(NEW_GUARD_KEY);

    fireEvent.click(screen.getByText("Zone 2 — INPUTS"));

    const expandedKeyInput = (await screen.findByPlaceholderText(/public key hex \(64 chars\)/i)) as HTMLInputElement;
    expect(expandedKeyInput.value).toBe(NEW_GUARD_KEY);
  });
});

/**
 * `initialComposite` — the 2026-12-18/19 u:-admission ruling's composite-grant path
 * (ouronet-master-custody plan.md T6). UNLIKE `initialGuard`, there is no editable input at all
 * here: the plan is already fully determined (two fixed branches, a fixed combinator), so
 * `guardValid` must be true immediately and `rotateGuard` must be called with `mode: "composite"`
 * and the exact members/combinator handed in — with NO additional signers beyond the account's
 * own current-guard keys (see `RotateGuardModal.tsx`'s `initialComposite` doc comment for why:
 * the non-admin branch, for a GRANT, is byte-identical to the account's current guard, so
 * whatever already satisfies `accountAnalysis` already satisfies that branch).
 */
describe("<RotateGuardModal> — initialComposite (Ouronet Master Admin custody, u: ruling)", () => {
  const COMPOSITE = {
    members: [
      { kind: "keyset-ref" as const, ref: "ouronet-ns.dh_master-keyset" },
      { kind: "keyset-ref" as const, ref: "ouronet-ns.dh_sc_dispenser-keyset" },
    ],
    combinator: "any" as const,
  };

  beforeEach(() => {
    getStoaChainAccountGuardMock.mockClear();
    getIgnisBalanceMock.mockClear();
    rotateGuardMock.mockClear();
  });

  it("renders a read-only summary of both branches, never an editable key input", async () => {
    renderModal(null, COMPOSITE);
    expect(await screen.findByTestId("rotate-guard-composite-summary")).toBeTruthy();
    expect(screen.queryByPlaceholderText(/public key hex \(64 chars\)/i)).toBeNull();
    expect(screen.getByText(/ouronet-ns\.dh_master-keyset/)).toBeTruthy();
    expect(screen.getByText(/ouronet-ns\.dh_sc_dispenser-keyset/)).toBeTruthy();
  });

  it("becomes executable with NO user input — the plan is already fully determined", async () => {
    renderModal(null, COMPOSITE);
    await waitFor(() => {
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(patronAccountFx.address);
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(targetAccountFx.address);
    });
    const executeButton = await screen.findByRole("button", { name: /rotate guard/i });
    await waitFor(() => expect((executeButton as HTMLButtonElement).disabled).toBe(false));
  });

  it("calls rotateGuard with mode: composite, the exact members/combinator, safe: true, and no extra signers", async () => {
    renderModal(null, COMPOSITE);
    await waitFor(() => {
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(patronAccountFx.address);
      expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(targetAccountFx.address);
    });
    const executeButton = await screen.findByRole("button", { name: /rotate guard/i });
    await waitFor(() => expect((executeButton as HTMLButtonElement).disabled).toBe(false));

    await act(async () => {
      fireEvent.click(executeButton);
    });

    await waitFor(() => expect(rotateGuardMock).toHaveBeenCalledTimes(1));
    const call = rotateGuardMock.mock.calls[0][0] as {
      mode: string;
      compositeMembers: unknown;
      compositeCombinator: string;
      safe: boolean;
      accountGuardKeys: Array<{ publicKey: string }>;
      newGuardKeys: Array<{ publicKey: string }>;
    };
    expect(call.mode).toBe("composite");
    expect(call.compositeMembers).toEqual(COMPOSITE.members);
    expect(call.compositeCombinator).toBe("any");
    expect(call.safe).toBe(true);
    // The account's OWN current-guard signer is what proves ownership — no separate
    // "new guard" signer set, since the non-admin branch IS the current guard, unchanged.
    expect(call.accountGuardKeys.map((k) => k.publicKey)).toEqual([ACCOUNT_RESOLVED_KEY]);
    expect(call.newGuardKeys).toEqual([]);
  });

  /**
   * FOUND DURING ADVERSARIAL REVIEW (CONFIRMED HIGH): the composite plan's inline `"keyset"`
   * member is a SNAPSHOT of `account.guard` taken whenever `OuronetAccountsTab` last hydrated
   * (on mount, or when a transaction confirms) — NOT re-read at custody-button-click time. This
   * modal independently re-reads the account's REAL current guard fresh, every time it opens
   * (`getStoaChainAccountGuard`), and collects signers against THAT — never cross-checked
   * against what `initialComposite` already contains. If the two ever disagree (the account's
   * real guard changed since the tab's last hydration), the composite submitted would embed the
   * STALE keys/pred as the "preserved" branch while being signed against the NEW guard — in the
   * worst case, silently reverting a legitimate guard change the user made since. This only
   * affects an inline `"keyset"` member (a threshold/plain-keyset original branch) — a
   * `"keyset-ref"` member re-resolves fresh on-chain at submission, so is unaffected (see the
   * tests above, which only use keyset-ref members).
   */
  describe("inline 'keyset' composite member — re-validated against the modal's own fresh guard read", () => {
    it("becomes executable when the inline member's keys/pred MATCH the fresh on-chain read exactly", async () => {
      renderModal(null, {
        members: [
          { kind: "keyset-ref" as const, ref: "ouronet-ns.dh_master-keyset" },
          { kind: "keyset" as const, keys: [ACCOUNT_RESOLVED_KEY], pred: "keys-all" },
        ],
        combinator: "any" as const,
      });
      await waitFor(() => expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(targetAccountFx.address));
      const executeButton = await screen.findByRole("button", { name: /rotate guard/i });
      await waitFor(() => expect((executeButton as HTMLButtonElement).disabled).toBe(false));
    });

    it("NEVER becomes executable when the inline member's keys are STALE — disagrees with the fresh on-chain read", async () => {
      renderModal(null, {
        members: [
          { kind: "keyset-ref" as const, ref: "ouronet-ns.dh_master-keyset" },
          // The mock always resolves the target account to `{pred:"keys-all", keys:[ACCOUNT_RESOLVED_KEY]}`
          // (see getStoaChainAccountGuardMock above) — this embeds a DIFFERENT key list, simulating
          // a guard that changed on-chain since the tab last hydrated.
          { kind: "keyset" as const, keys: [ACCOUNT_RESOLVED_KEY, "stale-extra-key-not-on-chain"], pred: "keys-all" },
        ],
        combinator: "any" as const,
      });
      await waitFor(() => expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(targetAccountFx.address));
      const executeButton = await screen.findByTestId("zbom-execute-button");
      // Give every resolution effect a tick to fully settle, then assert the button STAYS
      // disabled — not merely disabled for one instant before a later effect enables it.
      await new Promise((r) => setTimeout(r, 50));
      expect((executeButton as HTMLButtonElement).disabled).toBe(true);
      expect(executeButton.textContent).toMatch(/guard changed/i);
      expect(rotateGuardMock).not.toHaveBeenCalled();
    });

    it("NEVER becomes executable when the inline member's PREDICATE disagrees, even with identical keys", async () => {
      renderModal(null, {
        members: [
          { kind: "keyset-ref" as const, ref: "ouronet-ns.dh_master-keyset" },
          { kind: "keyset" as const, keys: [ACCOUNT_RESOLVED_KEY], pred: "keys-any" },
        ],
        combinator: "any" as const,
      });
      await waitFor(() => expect(getStoaChainAccountGuardMock).toHaveBeenCalledWith(targetAccountFx.address));
      const executeButton = await screen.findByTestId("zbom-execute-button");
      await new Promise((r) => setTimeout(r, 50));
      expect((executeButton as HTMLButtonElement).disabled).toBe(true);
      expect(rotateGuardMock).not.toHaveBeenCalled();
    });
  });
});
