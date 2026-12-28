/**
 * `pickWealthiestWithSatisfiableGuard` — `PatronSpend.tsx`'s own "wealthiest account whose guard
 * the codex can actually satisfy" pick, extracted as a pure, directly-testable function.
 *
 * This file builds its pub set with THREE arguments (`buildCodexPubSet(kadenaSeeds,
 * stoaChainAccounts, pureKeypairs)` — see the file's own comment on why `stoaChainAccounts` must
 * not be omitted), unlike `usePatronAutoSelect.ts`'s sibling fix, which is why this is a separate
 * function rather than a shared one: `accounts/accountControl.ts`'s `AccountControlCodexKeys`
 * does not model a flat `stoaChainAccounts` slice. Both share the same underlying bug fix though:
 * `guardIsEvaluable` must gate `analyzeGuard(...).satisfied` before it is trusted.
 */
import { describe, it, expect } from "vitest";
import { buildCodexPubSet } from "@stoachain/stoa-core/guard";
import { pickWealthiestWithSatisfiableGuard } from "../src/zbom/cfm/PatronSpend.js";
import type { IOuroAccount, IStoaChainSeed } from "../src/types/entities.js";

const K1 = "a".repeat(64);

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

const acc = (address: string, guard: unknown): IOuroAccount =>
  ({ address, guard } as unknown as IOuroAccount);

const codexPubs = buildCodexPubSet([seedWith(K1)], [], []);

describe("pickWealthiestWithSatisfiableGuard", () => {
  it("picks the first (wealthiest-sorted) account whose guard the codex actually satisfies", () => {
    const balances = [
      { account: acc("rich-but-foreign", { pred: "keys-all", keys: ["f".repeat(64)] }) },
      { account: acc("poorer-but-ours", { pred: "keys-all", keys: [K1] }) },
    ];
    expect(pickWealthiestWithSatisfiableGuard(balances, codexPubs)?.address).toBe("poorer-but-ours");
  });

  it("SKIPS a richer account guarded by an unresolved keyset-ref — the exact bug this fixes", () => {
    const balances = [
      { account: acc("rich-unresolved-ref", { keysetref: { ns: "ouronet-ns", ksn: "k" } }) },
      { account: acc("poorer-but-ours", { pred: "keys-all", keys: [K1] }) },
    ];
    expect(pickWealthiestWithSatisfiableGuard(balances, codexPubs)?.address).toBe("poorer-but-ours");
  });

  it("skips an account with no guard at all", () => {
    const balances = [
      { account: acc("no-guard", null) },
      { account: acc("poorer-but-ours", { pred: "keys-all", keys: [K1] }) },
    ];
    expect(pickWealthiestWithSatisfiableGuard(balances, codexPubs)?.address).toBe("poorer-but-ours");
  });

  it("returns null when no candidate's guard is satisfiable", () => {
    const balances = [{ account: acc("foreign", { pred: "keys-all", keys: ["f".repeat(64)] }) }];
    expect(pickWealthiestWithSatisfiableGuard(balances, codexPubs)).toBeNull();
  });
});
