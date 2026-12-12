/**
 * `useAccountControl` — the ONE capability answer, read off the live store
 * (design D3's hook half).
 *
 * The hook exists so that NO consumer rebuilds the codex pub set. Rebuilding
 * it is the trap this whole primitive was extracted to close:
 * `buildCodexPubSet`'s THIRD argument (`pureKeypairs`) is silently droppable,
 * and dropping it reports a fully controllable account as unreachable — the
 * same under-selection that shipped in `PatronSpend.tsx:559` and handed the
 * patron slot to a poorer account.
 *
 * So the specs below pin three things, each against a regression that has a
 * concrete, user-visible failure:
 *
 *  1. IDENTICAL ANSWER — the hook returns exactly what
 *     `describeAccountControl(account, { kadenaSeeds, pureKeypairs })` returns
 *     for the same inputs, measured with the guard key held ONLY as a pure
 *     keypair. A hook that forwards two arguments instead of three passes a
 *     deep-equality check against its own mistake, so `canControl` is
 *     asserted `true` outright as well.
 *  2. STABLE IDENTITY — the same answer object survives a re-render that
 *     changed nothing it depends on. An unmemoized hook returns a fresh
 *     object every render, which turns any consumer `useEffect([control])`
 *     (the obvious way to react to "this account became spendable") into an
 *     infinite loop.
 *  3. RECOMPUTED ON NEW KEY MATERIAL — adding the guard key to the codex
 *     flips `canControl` on the NEXT render. A `useMemo` with the wrong deps
 *     freezes the first answer, which is precisely the "reports unreachable
 *     forever" flicker-in-reverse `guardKnown` exists to avoid.
 *
 * Plus the export-surface block: every name this feature asks a consumer to
 * branch on must be reachable from a PUBLISHED entrypoint, imported here
 * through the `@ancientpantheon/codex-ouronet/<subpath>` specifier (the
 * package-boundary idiom the other surface specs use) rather than by relative
 * path. `@ancientpantheon/codex`'s own entries are flat `export *`
 * reconstitutions of these subpaths, so reachability here is reachability
 * there.
 *
 * HARNESS: `<CodexProvider>` + `MemoryCodexAdapter` with a `StoreGrabber`,
 * the same convention as `tests/hooks-needs-structural-upgrade.test.tsx`.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";

import {
  CodexProvider,
  useCodexStore,
} from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useAccountControl } from "@ancientpantheon/codex-ouronet/hooks";
import {
  describeAccountControl,
  canProveOwnership,
  parseOuronetAccountAddress,
  isObservationalAccount,
  OBSERVATIONAL_FLAG,
  LEGACY_OBSERVATIONAL_FLAG,
} from "@ancientpantheon/codex-ouronet/types";
import type {
  AccountControl,
  AccountControlCodexKeys,
  OuronetAddressOutcome,
  OuronetAddressParsed,
  OuronetAddressRejected,
  IOuroAccount,
  IPureKeypair,
} from "@ancientpantheon/codex-ouronet/types";
import type { AddObservationalOuroAccountArgs } from "@ancientpantheon/codex-ouronet/state";
import {
  CodexObservationalClobberError,
  CodexInvalidAddressError,
} from "@ancientpantheon/codex-ouronet/errors";

// ── Key material (public halves only) ───────────────────────────────────────
const GUARD_PUB = "a".repeat(63) + "1";
const PAYMENT_PUB = "b".repeat(63) + "2";

const pureKeypairWith = (publicKey: string): IPureKeypair => ({
  id: `pure-${publicKey.slice(0, 4)}`,
  publicKey,
  encryptedPrivateKey: "ct-pure-private",
  createdAt: "2026-12-01T00:00:00.000Z",
});

/** An account added by address whose chain read HAS landed: a guard the codex
 *  may or may not hold, and a payment key it does not. */
const OBSERVED_ACCOUNT: IOuroAccount = {
  id: "ouro-observed",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.AbCdEf",
  guard: { pred: "keys-all", keys: [GUARD_PUB] },
  stoaChainLedger: "k:" + PAYMENT_PUB,
  publicKey: "",
  secret: "",
  backup: "",
  isObservational: true,
};

// ── Harness ─────────────────────────────────────────────────────────────────
let capturedStore: ReturnType<typeof useCodexStore> | null = null;
function StoreGrabber() {
  capturedStore = useCodexStore();
  return null;
}

function ReadyGate() {
  const { isReady } = useCodex();
  return <span data-testid="ready">{isReady ? "yes" : "no"}</span>;
}

/** Every answer object the probe has rendered, newest last — so a spec can
 *  assert REFERENTIAL stability across renders, not just value equality. */
let answers: AccountControl[] = [];

function ControlProbe({ account }: { account: IOuroAccount | null }) {
  const control = useAccountControl(account);
  answers.push(control);
  return <span data-testid="control">{JSON.stringify(control)}</span>;
}

function renderedControl(): AccountControl {
  return JSON.parse(screen.getByTestId("control").textContent!) as AccountControl;
}

async function renderProbe(account: IOuroAccount | null): Promise<void> {
  const adapter = new MemoryCodexAdapter("dev");
  render(
    <CodexProvider adapter={adapter}>
      <ReadyGate />
      <StoreGrabber />
      <ControlProbe account={account} />
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("ready").textContent).toBe("yes"),
  );
}

beforeEach(() => {
  answers = [];
  capturedStore = null;
});

describe("useAccountControl — the store-fed capability answer", () => {
  it("returns exactly what describeAccountControl returns for the codex's own key material", async () => {
    await renderProbe(OBSERVED_ACCOUNT);

    // The guard key lives ONLY in `pureKeypairs` — the slice
    // `buildCodexPubSet`'s droppable THIRD argument carries.
    const pureKeypairs = [pureKeypairWith(GUARD_PUB)];
    await act(async () => {
      capturedStore!.setState({ kadenaSeeds: [], pureKeypairs });
    });

    const keys: AccountControlCodexKeys = { kadenaSeeds: [], pureKeypairs };
    expect(renderedControl()).toEqual(
      describeAccountControl(OBSERVED_ACCOUNT, keys),
    );
    // Asserted outright, not only via the comparison above: a hook that
    // forwarded two arguments instead of three would agree with its own
    // mistake if the expectation were the only check.
    expect(renderedControl().canControl).toBe(true);
    expect(renderedControl().canSpend).toBe(false);
  });

  it("keeps ONE answer object across a re-render that changed nothing it depends on", async () => {
    await renderProbe(OBSERVED_ACCOUNT);
    const before = answers.length;

    // `lastUpdatedAt` is a slice `useCodex()` subscribes to and the capability
    // answer does not depend on — so this re-renders the probe without
    // touching `account`, `kadenaSeeds` or `pureKeypairs`.
    await act(async () => {
      capturedStore!.setState({ lastUpdatedAt: "2026-12-12T00:00:00.000Z" });
    });

    expect(answers.length).toBeGreaterThan(before);
    expect(answers[answers.length - 1]).toBe(answers[before - 1]);
  });

  it("recomputes once the codex gains the guard key (a stale memo would stay unreachable)", async () => {
    await renderProbe(OBSERVED_ACCOUNT);
    expect(renderedControl().canControl).toBe(false);

    await act(async () => {
      capturedStore!.setState({ pureKeypairs: [pureKeypairWith(GUARD_PUB)] });
    });

    expect(renderedControl().canControl).toBe(true);
  });

  it("answers all-false for a null account instead of throwing (the patron prime slot calls through)", async () => {
    await renderProbe(null);

    const control = renderedControl();
    expect(control.canControl).toBe(false);
    expect(control.canSpend).toBe(false);
    expect(control.observational).toBe(false);
    expect(control.limitation).toBeNull();
  });
});

describe("export surface — every new name is reachable from a published entrypoint", () => {
  it("exposes the capability primitive + the ownership-proof predicate", () => {
    expect(typeof describeAccountControl).toBe("function");
    expect(typeof canProveOwnership).toBe("function");
    // Not merely callable: wired to the real implementation. A barrel line
    // pointing at the wrong module would still be `typeof "function"`.
    expect(canProveOwnership(OBSERVED_ACCOUNT)).toBe(false);
    expect(canProveOwnership({ secret: "ct-secret" })).toBe(true);
  });

  it("exposes the address validator", () => {
    expect(typeof parseOuronetAccountAddress).toBe("function");
    expect(parseOuronetAccountAddress("Σ.AbCd")).toEqual({
      ok: true,
      address: "Σ.AbCd",
      isSmart: true,
      originCurve: "dalos",
    });
  });

  it("exposes the observational predicate and BOTH flag names (so no consumer hardcodes the string)", () => {
    expect(typeof isObservationalAccount).toBe("function");
    expect(OBSERVATIONAL_FLAG).toBe("isObservational");
    expect(LEGACY_OBSERVATIONAL_FLAG).toBe("isObserved");
    expect(isObservationalAccount({ [LEGACY_OBSERVATIONAL_FLAG]: true })).toBe(
      true,
    );
  });

  it("exposes the hook itself", () => {
    expect(typeof useAccountControl).toBe("function");
  });

  it("exposes the two typed errors a UI has to catch", () => {
    expect(new CodexObservationalClobberError("Ѻ.AbCdEf")).toBeInstanceOf(Error);
    expect(new CodexInvalidAddressError("nope")).toBeInstanceOf(Error);
  });

  it("references every contracted TYPE export so a dropped one fails the TS transform", () => {
    // Types erase at runtime; a typed noop is the only lock for them.
    const acceptType = <T,>(_value?: T): void => {};

    acceptType<AccountControl>();
    acceptType<AccountControlCodexKeys>();
    acceptType<OuronetAddressOutcome>();
    acceptType<OuronetAddressParsed>();
    acceptType<OuronetAddressRejected>();
    acceptType<AddObservationalOuroAccountArgs>();

    expect(acceptType).toBeInstanceOf(Function);
  });
});
