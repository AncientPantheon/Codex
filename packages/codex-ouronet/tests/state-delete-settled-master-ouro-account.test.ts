/**
 * `deleteOuroAccount` and the settled Codex Ouronet Master — the SAME hole
 * `deleteStoaChainSeed` had on the Chainweb face, on the account face.
 *
 * The action guards two things, `isPrime` and `hasEncryptedArweaveUpload`
 * (store.ts:2661-2683), and neither is the codex's settled identity:
 *
 *  - `isPrime` only lands on the master because the migration's Write 1
 *    (`ensurePrimeSeedAccountPairingAndPromote`) promotes it — and that
 *    action REFUSES to run on a codex whose `primeAlignment` is already
 *    `"aligned"` (store.ts:2702). On such a codex the flag stays with the
 *    legacy account, so `codexMasterSeed.ouroAccountId` names an account
 *    carrying no flag at all;
 *  - `hasEncryptedArweaveUpload` is about ArWeave ciphertext, not identity.
 *
 * `OuronetAccountsTab` already hides the control (it reads
 * `ouronetAccountLock`, which DOES know the settled id), so this was reachable
 * only through the action — which is exactly how a published package is
 * consumed by a hub.
 *
 * ## This closes a widening that was recorded, not accidental
 *
 * `state-locked-entities-parity.test.ts` listed `settled-master-account` as a
 * UI-level widening *"so that closing one of them later is a deliberate edit
 * to this table and not a silent surprise"*. This is that deliberate edit:
 * the table entry moves from `null` to `CodexPrimeProtectedError` and the
 * case that asserted the account was deleted now asserts it survives.
 *
 * Deleting the master account is not recoverable by re-deriving it either:
 * `codexMasterSeed.ouroAccountId` keeps naming it while
 * `describeCodexMasterSeed` reports that face established, which is the same
 * dangling-row failure `deleteArweaveSeed`'s guard was written for.
 */

import { describe, it, expect } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexAdapter, CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import {
  CodexArweaveEncryptionProtectedError,
  CodexPrimeProtectedError,
} from "@ancientpantheon/codex-ouronet/errors";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

const ouro = (id: string, overrides: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id,
  name: "Ouro " + id,
  version: "1.0.0",
  isSmart: false,
  address: "Ѻ." + id,
  guard: null,
  stoaChainLedger: null,
  publicKey: "pk-" + id,
  secret: "secret-" + id,
  backup: "backup-" + id,
  ...overrides,
});

async function storeWith(overrides: Partial<CodexSnapshot>) {
  const snap: CodexSnapshot = { ...emptySnapshot("dev"), schemaVersion: 1, ...overrides };
  const adapter: CodexAdapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll(snap);
  const store = createCodexStore();
  await store.getState().actions.init(adapter, "dev");
  return { store, adapter };
}

async function attemptDelete(built: Awaited<ReturnType<typeof storeWith>>, id: string) {
  const { store, adapter } = built;
  let error: Error | null = null;
  try {
    await store.getState().actions.deleteOuroAccount(id);
  } catch (e) {
    error = e as Error;
  }
  const persisted = await adapter.loadAll();
  return {
    error,
    survived: store.getState().ouroAccounts.some((a) => a.id === id),
    persistedSurvived: (persisted.ouroAccounts ?? []).some((a) => a.id === id),
  };
}

const MASTER_ROW = {
  ouroAccountId: "ouro-master",
  chainwebSeedId: "kseed-master",
  establishedAt: "2026-11-01T09:00:00.000Z",
  legacyPrimeOuroAccountId: "ouro-legacy",
} as const;

describe("deleteOuroAccount and the settled Codex Ouronet Master", () => {
  const SETTLED: Partial<CodexSnapshot> = {
    // The legacy account keeps `isPrime` (no promotion ran), so the master
    // carries no flag — the owner-reported arrangement.
    ouroAccounts: [ouro("ouro-legacy", { isPrime: true }), ouro("ouro-master"), ouro("ouro-plain")],
    codexMasterSeed: MASTER_ROW,
  };

  it("refuses the settled master account, in memory and on disk", async () => {
    const built = await storeWith(SETTLED);
    expect(built.store.getState().ouroAccounts.find((a) => a.id === "ouro-master")?.isPrime)
      .toBeUndefined();

    const out = await attemptDelete(built, "ouro-master");

    expect(out.error).toBeInstanceOf(CodexPrimeProtectedError);
    expect(out.survived).toBe(true);
    expect(out.persistedSurvived).toBe(true);
  });

  it("still refuses the displaced legacy prime — the UNION again", async () => {
    const out = await attemptDelete(await storeWith(SETTLED), "ouro-legacy");
    expect(out.error).toBeInstanceOf(CodexPrimeProtectedError);
    expect(out.survived).toBe(true);
  });

  it("still deletes an ordinary account on a settled codex", async () => {
    // Not a blanket refusal: the settled id protects ONE account by identity.
    const out = await attemptDelete(await storeWith(SETTLED), "ouro-plain");
    expect(out.error).toBeNull();
    expect(out.survived).toBe(false);
    expect(out.persistedSurvived).toBe(false);
  });

  it("reports the ArWeave refusal first when both apply", async () => {
    // `deleteOuroAccount`'s order is the one `ouronetAccountLock` mirrors:
    // the encryption rule names a consequence (orphaned on-chain ciphertext)
    // that the identity rule does not, and it is the one the medallion
    // already reports for this combination.
    const out = await attemptDelete(
      await storeWith({
        ouroAccounts: [
          ouro("ouro-legacy", { isPrime: true }),
          ouro("ouro-master", { hasEncryptedArweaveUpload: true }),
        ],
        codexMasterSeed: MASTER_ROW,
      }),
      "ouro-master",
    );
    expect(out.error).toBeInstanceOf(CodexArweaveEncryptionProtectedError);
    expect(out.survived).toBe(true);
  });

  it("is byte-identical on a never-migrated codex", async () => {
    // No `codexMasterSeed` row at all, so the new branch cannot fire: the
    // prime account is refused, everything else deletes.
    const built = await storeWith({
      ouroAccounts: [ouro("a1", { isPrime: true }), ouro("a2")],
    });
    const prime = await attemptDelete(built, "a1");
    expect(prime.error).toBeInstanceOf(CodexPrimeProtectedError);
    expect(prime.survived).toBe(true);

    const plain = await attemptDelete(built, "a2");
    expect(plain.error).toBeNull();
    expect(plain.survived).toBe(false);
    expect(plain.persistedSurvived).toBe(false);
  });
});
