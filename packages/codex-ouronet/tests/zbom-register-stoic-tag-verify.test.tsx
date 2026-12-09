/**
 * RegisterStoicTagModal — verify-without-sending (docs/work/zbom-verify-without-sending/).
 *
 * Why a NEW file rather than extending one of the five existing
 * `RegisterStoicTagModal` specs (`zbom-stoa-cost-honest-state.test.tsx`/
 * `zbom-stoa-cost-rename.test.tsx`/`zbom-ignis-cost-honest-state.test.tsx`/
 * `zbom-patron-settled-master.test.tsx`/`tx-gas-meta-surface.test.ts`): none
 * of them drive the real Execute/signing path at all — they only assert on
 * the honest-state cost rendering and the blocker reason. This topic's own
 * behavior (real guard analysis/caps/signing, then a real node preflight, no
 * broadcast) has no home in any of them, and `rotate-guard-modal-zbom.test.tsx`
 * already documents why a signing-flow spec lives in its OWN file: avoiding
 * `vi.mock` collisions (file-scoped/hoisted) with the other specs.
 *
 * WHY REAL CRYPTO (no `useGetKeypair`/`InternalCodexResolver` mock), mirroring
 * `resolver-internal.test.ts`'s own reasoning: `CodexSigningStrategy.execute()`
 * resolves every guard/caps signer through its OWN `InternalCodexResolver`
 * instance (constructed inside `resolverProvider.ts`'s `createSigningStrategy`,
 * independent of any hooks-level mock) — there is no seam to intercept that
 * resolution short of real seed material. So this spec builds ONE real koala
 * seed (real mnemonic, real `smartEncrypt`/`smartDecrypt`) with two derived
 * accounts: index 0 is the shared patron+account guard key (the "resident"
 * patron mode makes the SAME account play both roles, so the signer-count
 * stays low), index 1 is the payment/GAS_PAYER key — kept DISTINCT from the
 * guard key, or `selectCapsSigningKey` would find the payment key "already
 * required for guard signing" and `execute()` would throw "No GAS_PAYER key
 * available" (see `guardUtils.js`'s `selectCapsSigningKey`).
 *
 * `preflightSigned` is mocked at the MODULE level (`../src/zbom/execute/preflight.js`)
 * — the one real network call this whole path would otherwise make — so no
 * real POST ever leaves the test process. `dirtyRead`/`submit` are plain
 * `vi.fn()`s on an injected `signingClient` (the fake `PactClient` the real
 * `createOuronetResolverProvider`'s batch-aware wrap applies to identically
 * to a real client — confirmed in `resolver-provider-verify-batch.test.ts`),
 * so `CodexSigningStrategy`'s own simulate→sign→submit pipeline runs for
 * real, and the only thing this spec fakes is "what the chain node answers".
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent, act } from "@testing-library/react";
import { useEffect } from "react";
import { KadenaWalletBuilder as StoaChainWalletBuilder } from "@stoachain/stoa-core/wallet";
import { smartEncrypt } from "@stoachain/stoa-core/crypto";

import { CodexProvider, useCodexStore } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";
import type { IOuroAccount, IStoaChainSeed, SeedType } from "../src/types/entities.js";
import { isCollecting, abandonBatch, openBatch, captureSigned, closeBatch } from "../src/zbom/execute/signedBatch.js";

// ── Mocks — the read-side plumbing (guard/ignis/payment-key/INFO), never the
//    signing/resolver path itself. ────────────────────────────────────────────

const getStoaChainAccountGuardMock = vi.fn();
const getIgnisBalanceMock = vi.fn(async (_address: string) => "0");
vi.mock("../src/zbom/debouncer/monitoredReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getIgnisBalance: (address: string) => getIgnisBalanceMock(address),
    getStoaChainAccountGuard: (address: string) => getStoaChainAccountGuardMock(address),
  };
});

const getWrapperPaymentKeyMock = vi.fn();
const getRegisterStoicTagInfoLiveMock = vi.fn();
vi.mock("../src/zbom/ouroSelectorReads.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getWrapperPaymentKeyLive: (address: string) => getWrapperPaymentKeyMock(address),
    getRegisterStoicTagInfoLive: (...args: unknown[]) => getRegisterStoicTagInfoLiveMock(...args),
  };
});

const getPaymentKeyBalanceMock = vi.fn(async (_pk: string) => 1000);
vi.mock("@ouronet/ouronet-core/interactions/wrapFunctions", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, getPaymentKeyBalance: (pk: string) => getPaymentKeyBalanceMock(pk) };
});

// The ONE real-network call this path would otherwise make. Mocked at the
// module level (per the task's own instructions) so the specs below never
// reach a real Pact node.
const preflightSignedMock = vi.fn();
vi.mock("../src/zbom/execute/preflight.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    preflightSigned: (signed: unknown, chainId?: string) => preflightSignedMock(signed, chainId),
  };
});

// Defaults to a real-feeling unlock (resolves `true`) for every existing
// test's real guard/caps/signing path — only the review-fix regression test
// below overrides it to `false`, simulating a cancelled/failed password
// prompt. Not a stand-in for "WHY REAL CRYPTO" above: that's about
// guard/caps/signer resolution, never the unlock gate itself.
const ensureCodexUnlockedMock = vi.fn(async () => true);
vi.mock("../src/zbom/hooks/useEnsureCodexUnlocked.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useEnsureCodexUnlocked: () => ensureCodexUnlockedMock,
  };
});

// Imported AFTER the mocks above so the mocked modules are in effect.
const { default: RegisterStoicTagModal } = await import("../src/zbom/modals/RegisterStoicTagModal.js");

// ── Real crypto fixture — ONE koala seed, two derived accounts. ─────────────

const PASSWORD = "verify-without-sending-test-password";

const mnemonic = await StoaChainWalletBuilder.generateMnemonic(24);
const { publicKey: KEY_GUARD } = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
  PASSWORD,
  mnemonic,
  0,
  "koala",
);
const { publicKey: KEY_PAYMENT } = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
  PASSWORD,
  mnemonic,
  1,
  "koala",
);
// A THIRD key, and it is load-bearing: the guard key and the payment key are
// both pure (bare) signers now — the payment key by way of the `guards:`
// array — so `selectCapsSigningKey` must find some OTHER Codex key to carry
// GAS_PAYER. With only two keys it correctly refuses ("No GAS_PAYER key
// available"), which is a real codex state but not the one under test here.
const { publicKey: KEY_CAPS } = await StoaChainWalletBuilder.createWalletPairFromMnemonic(
  PASSWORD,
  mnemonic,
  2,
  "koala",
);
const encryptedMnemonic = await smartEncrypt(mnemonic, PASSWORD, "1.0");

const SEED: IStoaChainSeed = {
  id: "seed-verify-1",
  name: "Verify Seed",
  seedType: "koala" as SeedType,
  version: "1.0.0",
  index: 0,
  secret: encryptedMnemonic,
  main: `k:${KEY_GUARD}`,
  createdAt: "2026-01-01T00:00:00.000Z",
  accounts: [
    { index: 0, publicKey: KEY_GUARD, derivationPath: "m/44'/626'/0'/0/0" },
    { index: 1, publicKey: KEY_PAYMENT, derivationPath: "m/44'/626'/0'/0/1" },
    { index: 2, publicKey: KEY_CAPS, derivationPath: "m/44'/626'/0'/0/2" },
  ],
};

const ACCOUNT: IOuroAccount = {
  id: "acct-verify-1",
  name: "VerifyAccount",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.VERIFY-ACCOUNT",
  isActive: true,
  guard: { pred: "keys-all", keys: [] },
  stoaChainLedger: null,
  publicKey: "",
  secret: "",
  backup: "",
};

const RECEIVERS = ["k:" + "9".repeat(64)];
const READABLE_INFO = {
  "pre-text": [] as string[],
  "post-text": [] as string[],
  ignis: { "ignis-discount": 0, "ignis-full": 0, "ignis-need": 0, "ignis-text": "" },
  stoa: {
    "stoa-discount": 0,
    "stoa-full": 0,
    "stoa-need": 0,
    "stoa-split": [0],
    "stoa-targets": RECEIVERS,
    "stoa-text": "",
  },
  output: [] as unknown[],
};

// ── Harness — real `CodexProvider`, a real seed in the store, and a real
//    unlock (no `useEnsureCodexUnlocked` mock) so the ACTUAL guard/caps/
//    signing path runs end to end. ──────────────────────────────────────────

function AutoUnlock({ password }: { password: string }) {
  const store = useCodexStore();
  const ready = store((s) => s.ready);
  useEffect(() => {
    if (ready) store.getState().actions.authenticate(password, 60);
  }, [ready, store, password]);
  return null;
}

interface FakeClient {
  dirtyRead: ReturnType<typeof vi.fn>;
  submit: ReturnType<typeof vi.fn>;
}

async function mount(signingClient: FakeClient, onClose: () => void = () => {}) {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: [ACCOUNT],
    kadenaSeeds: [SEED],
    uiSettings: { ...DEFAULT_UI_SETTINGS, patronSelectionMode: "resident" },
  });
  return render(
    <CodexProvider adapter={adapter} signingClient={signingClient as never}>
      <AutoUnlock password={PASSWORD} />
      <RegisterStoicTagModal
        open
        onClose={onClose}
        account={ACCOUNT}
        accounts={[ACCOUNT]}
        kadenaSeeds={[SEED]}
        stoaChainAccounts={[]}
      />
    </CodexProvider>,
  );
}

/** See the sibling cost-rename specs: `ZbomLayout` mounts a mobile AND a
 *  desktop copy of each Zone 2 input — fire the change on all of them. */
async function type(placeholder: string, value: string): Promise<void> {
  const selector = `input[placeholder="${placeholder}"]`;
  await waitFor(() => {
    if (!document.querySelector(selector)) throw new Error(`no input with placeholder "${placeholder}"`);
  });
  for (const el of Array.from(document.querySelectorAll(selector)) as HTMLInputElement[]) {
    await act(async () => { fireEvent.change(el, { target: { value } }); });
  }
}

beforeEach(() => {
  getStoaChainAccountGuardMock.mockReset();
  getStoaChainAccountGuardMock.mockResolvedValue({ pred: "keys-all", keys: [KEY_GUARD] });
  getIgnisBalanceMock.mockClear();
  getWrapperPaymentKeyMock.mockReset();
  getWrapperPaymentKeyMock.mockResolvedValue(`k:${KEY_PAYMENT}`);
  getRegisterStoicTagInfoLiveMock.mockReset();
  getRegisterStoicTagInfoLiveMock.mockResolvedValue({ info: READABLE_INFO, receivers: RECEIVERS });
  getPaymentKeyBalanceMock.mockClear();
  preflightSignedMock.mockReset();
  ensureCodexUnlockedMock.mockReset();
  ensureCodexUnlockedMock.mockResolvedValue(true);
  // `signedBatch` is a module-level singleton — a leftover open batch from a
  // prior test (or file) must never bleed into the next one's assertions.
  abandonBatch();
});

afterEach(() => cleanup());

// ── Specs ─────────────────────────────────────────────────────────────────────

describe("<RegisterStoicTagModal> — Verify without sending (docs/work/zbom-verify-without-sending/)", () => {
  it(
    "runs the REAL guard analysis/caps/signing path, never reaches the real broadcast, and ends with a real preflightSigned-shaped outcome shown in the zone",
    async () => {
      preflightSignedMock.mockResolvedValue({
        ok: true,
        gas: 543,
        data: null,
        error: null,
        warnings: [],
        requestKey: "verify-req-key",
        realPreflight: true,
      });
      const dirtyReadMock = vi.fn(async () => ({ result: { status: "success" }, gas: 500 }));
      const submitMock = vi.fn(async () => ({ requestKey: "real-broadcast-key" }));

      await mount({ dirtyRead: dirtyReadMock, submit: submitMock });
      await type("type your StoicTag…", "Verified");

      const verifyButton = await screen.findByRole("button", { name: /verify without sending/i });
      await waitFor(() => expect((verifyButton as HTMLButtonElement).disabled).toBe(false), {
        timeout: 20000,
      });

      await act(async () => {
        fireEvent.click(verifyButton);
      });

      await waitFor(() => expect(preflightSignedMock).toHaveBeenCalledTimes(1), { timeout: 20000 });

      // The real guard/caps/signing path ran (dirtyRead was invoked by the
      // real CodexSigningStrategy's own simulate step)...
      expect(dirtyReadMock).toHaveBeenCalledTimes(1);
      // ...but the real broadcast was NEVER reached — the signed command was
      // captured, not sent.
      expect(submitMock).not.toHaveBeenCalled();

      await waitFor(() =>
        expect(screen.getByText(/the chain accepts this transaction/i)).toBeTruthy(),
      );
      expect(screen.getByText(/543/)).toBeTruthy();
      // The mocked outcome's requestKey ("verify-req-key") must actually
      // reach the zone's own render, not just sit unused in the fixture.
      expect(screen.getByText(/verify-req-k/)).toBeTruthy();

      // Nothing left collecting once the verify is done.
      expect(isCollecting()).toBe(false);
    },
    40000,
  );

  it(
    "leaves no open batch after a verify that throws mid-execute — isCollecting() is false afterward, and an immediately-following REAL Execute still reaches the real broadcast",
    async () => {
      const dirtyReadMock = vi
        .fn()
        .mockRejectedValueOnce(new Error("simulated dirtyRead failure"))
        .mockResolvedValue({ result: { status: "success" }, gas: 500 });
      const submitMock = vi.fn(async () => ({ requestKey: "real-broadcast-key" }));

      await mount({ dirtyRead: dirtyReadMock, submit: submitMock });
      await type("type your StoicTag…", "Verified");

      const verifyButton = await screen.findByRole("button", { name: /verify without sending/i });
      await waitFor(() => expect((verifyButton as HTMLButtonElement).disabled).toBe(false), {
        timeout: 20000,
      });

      await act(async () => {
        fireEvent.click(verifyButton);
      });

      await waitFor(() => expect(screen.getByText(/could not verify/i)).toBeTruthy(), {
        timeout: 20000,
      });

      // The thrown verify must not have left a batch open...
      expect(isCollecting()).toBe(false);
      // ...and must never have reached the real broadcast either.
      expect(submitMock).not.toHaveBeenCalled();

      // A REAL Execute, right after — proving the batch was not left stuck
      // open (which would silently capture this send instead of broadcasting
      // it): the fake client's `submit` must actually be reached this time.
      const executeButton = await screen.findByRole("button", { name: /register stoictag/i });
      await waitFor(() => expect((executeButton as HTMLButtonElement).disabled).toBe(false), {
        timeout: 20000,
      });

      await act(async () => {
        fireEvent.click(executeButton);
      });

      await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1), { timeout: 20000 });
    },
    40000,
  );

  // Review finding (zbom-verify-without-sending, security+correctness+
  // conventions lenses, merged): this modal's own openBatch() sits INSIDE
  // its try block, so when it throws (because the module-singleton batch
  // is already held open by a DIFFERENT, legitimately in-flight caller
  // elsewhere — e.g. ForeignChainsWiring's own createRecordArweaveUpload,
  // or another mounted ZBOM modal), the throw used to be swallowed by this
  // modal's own catch, and its finally ran `abandonBatch()`
  // UNCONDITIONALLY for every verifyOnly attempt — wiping out that OTHER
  // caller's still-open batch. The fix tracks whether THIS call's own
  // openBatch() actually succeeded (`openedBatch`) and gates abandon on
  // that, not on `verifyOnly` alone.
  it(
    "a failed openBatch() (another caller already owns the module-singleton batch) must not abandon that OTHER caller's legitimately open batch",
    async () => {
      const dirtyReadMock = vi.fn(async () => ({ result: { status: "success" }, gas: 500 }));
      const submitMock = vi.fn(async () => ({ requestKey: "real-broadcast-key" }));

      await mount({ dirtyRead: dirtyReadMock, submit: submitMock });
      await type("type your StoicTag…", "Verified");

      // Stand-in for a DIFFERENT, already in-flight verify/upload elsewhere
      // in the app that already owns the shared batch and has already
      // captured one signed command of its own.
      openBatch();
      const otherSigned = { hash: "other-callers-hash", cmd: "(+ 1 1)", sigs: [{ sig: "deadbeef" }] } as any;
      const otherKey = captureSigned(otherSigned);

      const verifyButton = await screen.findByRole("button", { name: /verify without sending/i });
      await waitFor(() => expect((verifyButton as HTMLButtonElement).disabled).toBe(false), {
        timeout: 20000,
      });

      await act(async () => {
        fireEvent.click(verifyButton);
      });

      // This modal's OWN openBatch() must have thrown (the batch is already
      // held by the "other caller" above) — surfaced as its own verify
      // error, never a crash and never a silent success.
      await waitFor(() => expect(screen.getByText(/could not verify/i)).toBeTruthy(), {
        timeout: 20000,
      });
      // The message appears twice (the zone's own error line AND the toast)
      // — both are the real thrown message, not a paraphrase.
      expect(screen.getAllByText(/already being constructed/i).length).toBeGreaterThan(0);

      // The critical assertion: the OTHER caller's batch survived this
      // modal's failed attempt, untouched — exactly what breaks under the
      // historical bug.
      expect(isCollecting()).toBe(true);
      expect(otherKey).toBe("other-callers-hash");
      expect(closeBatch()).toEqual([{ signed: otherSigned, requestKey: "other-callers-hash" }]);

      // Never reached the real broadcast either.
      expect(submitMock).not.toHaveBeenCalled();
    },
    40000,
  );

  // Review finding (round 3, correctness lens): `ensureCodexUnlocked()`
  // failing is a plain `return`, not a `throw` — it used to bypass the
  // `catch` block (the only place `verifyState` was reset to `"error"`),
  // leaving `verifyState` stuck at `{phase:"running"}` forever. Since
  // `SigningZone` disables the Verify button and shows "Verifying against
  // the chain…" for that exact phase, a cancelled/failed password prompt
  // during a verify used to permanently brick the Verify control until the
  // whole modal was closed and reopened.
  it(
    "a cancelled/failed unlock during verify shows an honest error, never gets stuck on 'Verifying against the chain…'",
    async () => {
      const dirtyReadMock = vi.fn(async () => ({ result: { status: "success" }, gas: 500 }));
      const submitMock = vi.fn(async () => ({ requestKey: "real-broadcast-key" }));

      await mount({ dirtyRead: dirtyReadMock, submit: submitMock });
      await type("type your StoicTag…", "Verified");

      const verifyButton = await screen.findByRole("button", { name: /verify without sending/i });
      await waitFor(() => expect((verifyButton as HTMLButtonElement).disabled).toBe(false), {
        timeout: 20000,
      });

      ensureCodexUnlockedMock.mockResolvedValueOnce(false);

      await act(async () => {
        fireEvent.click(verifyButton);
      });

      // The critical assertion: this must resolve to an honest error state,
      // not hang on "Verifying against the chain…" forever.
      await waitFor(() => expect(screen.getByText(/could not verify/i)).toBeTruthy(), {
        timeout: 20000,
      });
      // At least TWO independent elements: SigningZone's own error line AND
      // the toast (`_tx.fail("Authentication required")`). A bound of >0
      // would already be satisfied by the SigningZone line alone and would
      // not catch a dropped/removed toast call.
      expect(screen.getAllByText(/authentication required/i).length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByText(/verifying against the chain/i)).toBeNull();

      // The real guard/caps/signing path never even started.
      expect(dirtyReadMock).not.toHaveBeenCalled();
      expect(submitMock).not.toHaveBeenCalled();

      // The Verify button must be usable again, not permanently disabled.
      const verifyButtonAfter = await screen.findByRole("button", { name: /verify without sending/i });
      expect((verifyButtonAfter as HTMLButtonElement).disabled).toBe(false);
    },
    40000,
  );
});

/**
 * REGRESSION — the patron's payment key must sign UNSCOPED.
 *
 * Owner-reported 2026-12-08: "Register StoicTag — Keyset failure ( keys-all ):
 * 35d9be77f2…". Reproduced verbatim against the live `stoa` network
 * (node1.stoachain.com, `/local?signatureVerification=false`, which is exactly
 * what `CodexSigningStrategy`'s own `dirtyRead` simulate step calls, and where
 * the message is raised):
 *
 *   payment key scoped to coin.TRANSFER only  -> Keyset failure ( keys-all ): 35d9be77f2...
 *   payment key scoped AND unscoped           -> SUCCESS
 *   payment key unscoped, no TRANSFER caps    -> SUCCESS
 *
 * Why: the STOA fee is not a top-level `coin.transfer`. The chain reaches it
 * through `TS01-C4 CODEX|C_RegisterStoicTag` -> `XB_CollectStoaDiscountedFrom`
 * -> `XB_CollectStoaFull` -> `XB_CollectDalosFuel`, which resolves the sender
 * as `(DALOS.UR_AccountStoa patron)` — the patron's `kadena-konto`, a `k:`
 * account whose guard is precisely `keys-all` over that one key, which is why
 * the error names the payment key and that predicate — and then calls
 * `(ref-coin::transfer …)` on `stoa-ns.fungible-v1`. That enforce is satisfied
 * only by a BARE signature; a signature scoped to a capability list never
 * satisfies it, however exactly the `coin.TRANSFER` args match (verified: the
 * INFO split and the collector's split are identical, and `OI|UR_StoaTargets`
 * is deliberately ordered so `targets[i]` pairs with `split[i]`).
 *
 * The clist cannot simply be augmented: `patchCommand` MERGES a second
 * `addSigner` for a pubkey already present by concatenating clists, so a
 * follow-up bare `addSigner(pub)` leaves the signature scoped. Scoped or
 * unscoped are the only two reachable shapes, and only unscoped works.
 */
describe("<RegisterStoicTagModal> — the STOA payment key signs unscoped", () => {
  it(
    "declares the patron's payment key as a BARE signer, not one scoped to coin.TRANSFER",
    async () => {
      let simCmd: Record<string, unknown> | null = null;
      const dirtyReadMock = vi.fn(async (tx: { cmd: string }) => {
        simCmd = JSON.parse(tx.cmd) as Record<string, unknown>;
        return { result: { status: "success" }, gas: 500 };
      });
      const submitMock = vi.fn(async () => ({ requestKey: "real-broadcast-key" }));
      preflightSignedMock.mockResolvedValue({
        ok: true, gas: 1, data: null, error: null, warnings: [],
        requestKey: "unscoped-req-key", realPreflight: true,
      });

      await mount({ dirtyRead: dirtyReadMock, submit: submitMock });
      await type("type your StoicTag…", "Unscoped");

      // The verify path runs the modal's OWN build closure unchanged — the
      // same guards/paymentKey/extraSigners construction as a real Execute
      // (see RegisterStoicTagModal's note at the `openBatch()` call) — so the
      // signer shape asserted below is exactly what a real send would carry.
      const verifyButton = await screen.findByRole("button", { name: /verify without sending/i });
      await waitFor(() => expect((verifyButton as HTMLButtonElement).disabled).toBe(false), {
        timeout: 20000,
      });
      await act(async () => {
        fireEvent.click(verifyButton);
      });

      await waitFor(() => expect(dirtyReadMock).toHaveBeenCalledTimes(1), { timeout: 20000 });
      expect(simCmd).not.toBeNull();

      const signers = (simCmd as unknown as {
        signers: { pubKey: string; clist?: { name: string }[] }[];
      }).signers;

      // (1) EXACTLY ONE entry per pubkey. A second entry for a pubkey that
      //     already has a clist does not add a bare signature — the builder
      //     merges by pubkey and concatenates clists — and a bare entry
      //     alongside a clisted one for the same key fails on chain too
      //     (verified). A count-only assertion passes throughout this entire
      //     bug, so the shape is what is asserted here.
      const pubKeys = signers.map((s) => s.pubKey);
      expect(pubKeys.length).toBe(new Set(pubKeys).size);

      // (2) The payment key must be present and BARE. Any clist — even one
      //     holding nothing but GAS_PAYER — makes the chain's bare
      //     enforce-guard on `k:<payment key>` reject it.
      const paymentSigner = signers.find((s) => s.pubKey === KEY_PAYMENT);
      expect(paymentSigner).toBeDefined();
      expect(paymentSigner?.clist ?? []).toEqual([]);

      // (3) GAS_PAYER must STILL be declared, on some other key. Dropping it
      //     entirely passes plain /local and then fails `preflight=true` with
      //     "Failed to buy gas: Capability not acquired" — a bare signature
      //     satisfies enforce-guard but does not acquire the gas station's
      //     capability guard.
      const gasSigner = signers.find((s) =>
        (s.clist ?? []).some((c) => c.name.endsWith("DALOS.GAS_PAYER")),
      );
      expect(gasSigner).toBeDefined();
      expect(gasSigner?.pubKey).not.toBe(KEY_PAYMENT);
    },
    40000,
  );
});
