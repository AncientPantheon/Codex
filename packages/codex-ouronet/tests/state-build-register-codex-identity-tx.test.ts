/**
 * Store action tests — buildRegisterCodexIdentityTx.
 *
 * The action is a PURE READ + builder: it reads the codex's double-Apollo
 * identity and the active CodexGuard public key, then constructs an unsigned
 * Pact tx envelope targeting the confirmed-live-on-mainnet
 * ouronet-ns.CODEX.A_RegisterCodexIdentity function. It does NOT mutate
 * state, call the adapter, or touch the network.
 *
 * The 7-arg shape (patron, executor, codex-id, standard pubkey, smart
 * pubkey, CodexGuard keyset, registered-by) is the confirmed-live mainnet
 * signature (docs/work/codex-identity-onchain-tracking/design.md's "Fixed,
 * unambiguously" section) — a real Pact call has no optional trailing
 * argument, so `registeredBy` is always present, and `patron`/`executor`
 * are caller-supplied (Mnemosyne's job to fill in, this app has no
 * legitimate way to know them). What remains genuinely unresolved per that
 * same design doc: whether `identity.standardPublicKey`/`smartPublicKey`
 * (the 160-glyph DALOS encodings) are the exact representation the
 * contract's "Canonical Standard/Smart Apollo pubkey material" wants — an
 * owner call this topic carries forward rather than guesses at.
 *
 * Covers:
 *   - happy path: a fully-formed codexIdentity + an active CodexGuard yields
 *     the correctly-targeted 7-arg envelope (function name, composite
 *     codex-id, identity pubkeys, guard keyset, patron/executor/registeredBy
 *     all present and positioned per the confirmed signature).
 *   - missing-identity rejection: no codexIdentity throws CodexIdentityError
 *     with reason "missing-codex-identity".
 *   - missing-CodexGuard rejection: a codexIdentity but no active CodexGuard
 *     throws CodexGuardError with reason "missing-codex-guard".
 */

import { describe, it, expect } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import {
  MemoryCodexAdapter,
  emptySnapshot,
} from "@ancientpantheon/codex-ouronet/adapters";
import {
  CodexIdentityError,
  CodexGuardError,
} from "@ancientpantheon/codex-ouronet/errors";
import type {
  ICodexIdentity,
  IPureKeypair,
} from "@ancientpantheon/codex-ouronet/types";

const STANDARD_PUB = "STANDARD-160-glyph-payload";
const SMART_PUB = "SMART-160-glyph-payload";
const GUARD_PUB = "g".repeat(64);
const PATRON = "k:patron-account";
const EXECUTOR = "k:executor-account";
const REGISTERED_BY = "alice";

const fullIdentity = (): ICodexIdentity => ({
  formatted: `₱.${STANDARD_PUB}:Π.${SMART_PUB}`,
  standardPublicKey: STANDARD_PUB,
  smartPublicKey: SMART_PUB,
  encryptedSeedWords: "enc-seed-words",
  encryptedStandardBitstring: "enc-std-bits",
  encryptedSmartBitstring: "enc-smart-bits",
  encryptedStandardBase10: "enc-std-b10",
  encryptedSmartBase10: "enc-smart-b10",
  encryptedStandardBase49: "enc-std-b49",
  encryptedSmartBase49: "enc-smart-b49",
  totalWordCount: 6,
  splitIndex: 3,
  createdAt: "2026-05-29T00:00:00.000Z",
});

const activeGuard = (): IPureKeypair => ({
  id: "guard-1",
  label: "CodexGuard",
  publicKey: GUARD_PUB,
  encryptedPrivateKey: "guard-enc-priv",
  createdAt: "2026-05-29T00:00:00.000Z",
  isCodexGuard: true,
});

async function storeWith(opts: {
  codexIdentity?: ICodexIdentity;
  pureKeypairs?: IPureKeypair[];
}) {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    pureKeypairs: opts.pureKeypairs ?? [],
    codexIdentity: opts.codexIdentity,
  });
  const store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
  return store;
}

describe("buildRegisterCodexIdentityTx", () => {
  it("builds the 7-arg envelope targeting ouronet-ns.CODEX.A_RegisterCodexIdentity with the composite codex-id, identity pubkeys, guard keyset, and caller-supplied patron/executor/registeredBy", async () => {
    const store = await storeWith({
      codexIdentity: fullIdentity(),
      pureKeypairs: [activeGuard()],
    });

    const tx = store.getState().actions.buildRegisterCodexIdentityTx({
      patron: PATRON,
      executor: EXECUTOR,
      registeredBy: REGISTERED_BY,
    });

    // Module + function pin the real deployed on-chain target (confirmed
    // live on mainnet by direct probe, not the old placeholder name).
    expect(tx.module).toBe("ouronet-ns.CODEX");
    expect(tx.function).toBe("A_RegisterCodexIdentity");

    // Exactly 7 positional args — a real Pact call has no optional trailing
    // argument.
    expect(tx.args).toEqual([
      PATRON,
      EXECUTOR,
      fullIdentity().formatted,
      STANDARD_PUB,
      SMART_PUB,
      { keys: [GUARD_PUB], pred: "keys-all" },
      REGISTERED_BY,
    ]);
  });

  it("always includes registeredBy — never conditionally omitted", async () => {
    const store = await storeWith({
      codexIdentity: fullIdentity(),
      pureKeypairs: [activeGuard()],
    });

    const tx = store.getState().actions.buildRegisterCodexIdentityTx({
      patron: PATRON,
      executor: EXECUTOR,
      registeredBy: REGISTERED_BY,
    });

    // 7 positional args every time, registeredBy as the trailing one — no
    // "default" that would otherwise produce an arity error on-chain.
    expect(tx.args.length).toBe(7);
    expect(tx.args[tx.args.length - 1]).toBe(REGISTERED_BY);
  });

  it("throws CodexIdentityError('missing-codex-identity') when the codex has no identity", async () => {
    const store = await storeWith({
      codexIdentity: undefined,
      pureKeypairs: [activeGuard()],
    });
    const actions = store.getState().actions;
    const opts = { patron: PATRON, executor: EXECUTOR, registeredBy: REGISTERED_BY };

    expect(() => actions.buildRegisterCodexIdentityTx(opts)).toThrow(
      CodexIdentityError
    );
    try {
      actions.buildRegisterCodexIdentityTx(opts);
      expect.unreachable("should have thrown");
    } catch (e) {
      expect((e as CodexIdentityError).reason).toBe("missing-codex-identity");
    }
  });

  it("throws CodexGuardError('missing-codex-guard') when the codex has an identity but no active CodexGuard", async () => {
    const store = await storeWith({
      codexIdentity: fullIdentity(),
      // identity present, but no entry carries isCodexGuard: true
      pureKeypairs: [
        {
          ...activeGuard(),
          id: "not-a-guard",
          isCodexGuard: false,
        },
      ],
    });
    const actions = store.getState().actions;
    const opts = { patron: PATRON, executor: EXECUTOR, registeredBy: REGISTERED_BY };

    expect(() => actions.buildRegisterCodexIdentityTx(opts)).toThrow(
      CodexGuardError
    );
    try {
      actions.buildRegisterCodexIdentityTx(opts);
      expect.unreachable("should have thrown");
    } catch (e) {
      expect((e as CodexGuardError).reason).toBe("missing-codex-guard");
    }
  });
});
