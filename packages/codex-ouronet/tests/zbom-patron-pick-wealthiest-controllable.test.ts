/**
 * `pickWealthiestControllable` — the "find wealthiest whose own guard the codex can actually
 * satisfy" half of `usePatronAutoSelect`'s wealthiest-fallback, extracted as its own pure,
 * directly-testable function (same pattern this file already uses for `isPatronEligible`).
 *
 * Bug fixed here: the inline version of this loop checked raw
 * `analyzeGuard(guard, codexPubs).satisfied`, which is `true` for a keyset-ref guard the codex
 * holds ZERO keys for (threshold 0 is satisfied by holding 0 keys — see
 * `guards/guardIsEvaluable.ts`). That admitted a richer-but-unsignable account as the wealthiest
 * patron, which then failed at submit with `Keyset failure`. This now goes through
 * `describeAccountControl(...).canControl`, which already folds in the evaluability check.
 */
import { describe, it, expect } from "vitest";
import { pickWealthiestControllable } from "../src/zbom/patron/usePatronAutoSelect.js";
import type { IOuroAccount, IStoaChainSeed } from "../src/types/entities.js";
import type { AccountControlCodexKeys } from "../src/accounts/accountControl.js";

const K1 = "a".repeat(64);

const acc = (address: string, guard: unknown): IOuroAccount =>
  ({ address, guard } as unknown as IOuroAccount);

/** A seed holding K1, in the nested `seeds[].accounts[]` shape `buildCodexPubSet` walks —
 *  same fixture shape as `tests/account-control.test.ts`'s own `seedWith`. */
const seedWith = (...publicKeys: string[]): IStoaChainSeed => ({
  id: "seed-1",
  seedType: "koala",
  version: "1.0",
  index: 0,
  secret: "ct-seed-secret",
  main: "k:" + publicKeys[0],
  createdAt: "2026-12-01T00:00:00.000Z",
  accounts: publicKeys.map((publicKey, index) => ({
    index,
    publicKey,
    derivationPath: `m/44'/626'/0'/0/${index}`,
  })),
});

const codexKeys: AccountControlCodexKeys = {
  kadenaSeeds: [seedWith(K1)],
  pureKeypairs: [],
};

describe("pickWealthiestControllable", () => {
  it("picks the first (wealthiest-sorted) account whose guard the codex actually satisfies", () => {
    const sorted = [
      { acc: acc("rich-but-foreign", { pred: "keys-all", keys: ["f".repeat(64)] }) },
      { acc: acc("poorer-but-ours", { pred: "keys-all", keys: [K1] }) },
    ];
    expect(pickWealthiestControllable(sorted, codexKeys)?.address).toBe("poorer-but-ours");
  });

  it("SKIPS a richer account guarded by an unresolved keyset-ref — the exact bug this fixes", () => {
    // Before the fix: raw `analyzeGuard(guard, codexPubs).satisfied` was `true` here (threshold 0,
    // satisfied by 0 keys held), so the richer-but-unsignable account won and failed at submit.
    const sorted = [
      { acc: acc("rich-unresolved-ref", { keysetref: { ns: "ouronet-ns", ksn: "k" } }) },
      { acc: acc("poorer-but-ours", { pred: "keys-all", keys: [K1] }) },
    ];
    expect(pickWealthiestControllable(sorted, codexKeys)?.address).toBe("poorer-but-ours");
  });

  it("returns null when no candidate's guard is satisfiable", () => {
    const sorted = [
      { acc: acc("foreign-1", { pred: "keys-all", keys: ["f".repeat(64)] }) },
      { acc: acc("foreign-2", { keysetref: { ns: "ouronet-ns", ksn: "k" } }) },
    ];
    expect(pickWealthiestControllable(sorted, codexKeys)).toBeNull();
  });

  it("returns null for an empty list", () => {
    expect(pickWealthiestControllable([], codexKeys)).toBeNull();
  });
});
