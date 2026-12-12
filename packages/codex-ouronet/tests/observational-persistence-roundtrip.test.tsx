/**
 * observational-persistence-roundtrip.test.tsx — the STORE half of design
 * D1/D2's persistence claim (T11), and the one keyless-codex state `rekey`
 * documents as a must-never.
 *
 * `codex-core/tests/observational-account-roundtrip.test.ts` pins the codec,
 * `restoreSnapshot` and the permaweb envelope's field transform — everything
 * reachable from a package that must not import this one. Two claims cannot
 * be made there, because both need the live store:
 *
 *  1. **"A legacy `isObserved` fixture round-trips and arrives normalized."**
 *     codex-core deliberately carries the legacy key through untouched; the
 *     rewrite to `isObservational` is this package's LOAD-TIME job
 *     (`normalizeLegacyOuroAccounts`, run by `applyMigrations` on every
 *     `init` path). So the round trip only "arrives normalized" if the import
 *     path actually re-inits the store — which `useCodexBackup.importFromCloud`
 *     does (`saveAll` then `actions.init`). That is asserted here through the
 *     REAL export/import pair rather than by calling the normalizer directly
 *     (which `observational-account-flag.test.ts` already does): what is
 *     under test is that the normalizer is still ON the path a user's backup
 *     travels.
 *
 *  2. **`verifyCodexPassword` on an ALL-OBSERVATIONAL codex.** The design's
 *     own survey says such a codex makes it return `"indeterminate"`, "which
 *     is already documented as must never be treated as `wrong`"
 *     (`rekey/index.ts:138-146`). Before this feature a codex with accounts
 *     but NO secret anywhere was unreachable; add-by-address makes it a
 *     first-class state, and a `"wrong"` verdict there would lock an owner
 *     out of their own codex at the unlock screen — strictly worse than the
 *     typo this check exists to catch.
 *
 * Both cases carry a CONTROL in the same shape, because an assertion that
 * something survived (or that a verdict is `"indeterminate"`) is worthless if
 * the harness could not have produced the failure: the seed-derived sibling
 * must come back flagless from the same round trip, and the same snapshot
 * plus ONE real sealed secret must verdict `"wrong"`.
 *
 * HARNESS: `renderHook` + `<CodexProvider>` + `MemoryCodexAdapter`, the
 * convention `tests/hooks.test.tsx` uses for `useCodexBackup`.
 */

import * as React from "react";
import { describe, it, expect } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { encryptStringV2 } from "@stoachain/stoa-core/crypto";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter, emptySnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import type { CodexSnapshot } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useCodexBackup } from "@ancientpantheon/codex-ouronet/hooks";
import { verifyCodexPassword } from "@ancientpantheon/codex-ouronet/rekey";
import {
  OBSERVATIONAL_FLAG,
  LEGACY_OBSERVATIONAL_FLAG,
} from "@ancientpantheon/codex-ouronet/types";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

const T = { timeout: 120_000 };

function mkWrapper(adapter: MemoryCodexAdapter) {
  return ({ children }: { children: React.ReactNode }) => (
    <CodexProvider adapter={adapter}>{children}</CodexProvider>
  );
}

/** A seed-derived account as the store actually holds one: real (placeholder)
 *  ciphertext, and NO observational key of either name. */
const seedDerived: IOuroAccount = {
  id: "ouro-derived",
  name: "Prime Codex Seed",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.derivedAccountString",
  guard: { pred: "keys-all", keys: ["9H.aGuardPublicKeyHalf"] },
  stoaChainLedger: "k:" + "e".repeat(64),
  publicKey: "9H.aPublicKey",
  secret: "ct-ouro-secret",
  backup: "ct-ouro-backup",
  isPrime: true,
};

/** An observational row as `addObservationalOuroAccount` writes one. */
const observational: IOuroAccount = {
  id: "ouro-observed",
  name: "Ѻ.someoneE…",
  version: "1.0",
  isSmart: false,
  address: "Ѻ.someoneElsesAccountString",
  guard: null,
  stoaChainLedger: null,
  publicKey: "",
  secret: "",
  backup: "",
  isObservational: true,
};

/** A SMART observational row, so the kind that routes signing down the
 *  sovereign branch is in the round trip too (D6b). */
const observationalSmart: IOuroAccount = {
  ...observational,
  id: "ouro-observed-smart",
  name: "Σ.anotherOn…",
  address: "Σ.anotherOnesSmartAccount",
  isSmart: true,
};

async function adapterHolding(accounts: IOuroAccount[]): Promise<MemoryCodexAdapter> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({ ...emptySnapshot("dev"), ouroAccounts: accounts });
  return adapter;
}

function renderBackupHarness(adapter: MemoryCodexAdapter) {
  return renderHook(() => ({ backup: useCodexBackup(), codex: useCodex() }), {
    wrapper: mkWrapper(adapter),
  });
}

const rowById = (accounts: readonly IOuroAccount[], id: string): IOuroAccount => {
  const row = accounts.find((a) => a.id === id);
  expect(row).toBeDefined();
  return row!;
};

describe("export → import through the REAL backup hook", () => {
  it("brings an observational account back tagged, and its seed-derived sibling back flagless, with the envelope still at 1.3", async () => {
    const adapter = await adapterHolding([seedDerived, observational, observationalSmart]);
    const { result } = renderBackupHarness(adapter);
    await waitFor(() => expect(result.current.codex.isReady).toBe(true));

    let json = "";
    await act(async () => {
      json = await result.current.backup.exportForCloud();
    });

    // No codec version change — D1's claim, and the half with teeth: a bumped
    // envelope is a backup every already-shipped reader refuses.
    expect(JSON.parse(json).version).toBe("1.3");

    await act(async () => {
      await result.current.backup.importFromCloud(json);
    });

    const accounts = result.current.codex.ouroAccounts;
    expect(accounts).toHaveLength(3);
    expect(rowById(accounts, observational.id).isObservational).toBe(true);
    expect(rowById(accounts, observationalSmart.id).isObservational).toBe(true);
    // Read off the ADDRESS at creation (D6b) and never re-asked, so it has to
    // survive the round trip or a smart account comes back as standard and
    // signing routes down the wrong authorization branch.
    expect(rowById(accounts, observationalSmart.id).isSmart).toBe(true);

    // THE CONTROL: the same round trip must not invent the flag. If it did,
    // every assertion above would pass while the codex quietly declared the
    // user's own seed-derived account keyless.
    const mine = rowById(accounts, seedDerived.id);
    expect(OBSERVATIONAL_FLAG in mine).toBe(false);
    expect(LEGACY_OBSERVATIONAL_FLAG in mine).toBe(false);
    expect(mine.secret).toBe(seedDerived.secret);
  }, T.timeout);

  it("normalizes a legacy `isObserved` row on import while RETAINING the legacy key", async () => {
    // The fixture is what the CONSUMER (OuronetUI) exported: the legacy key
    // only, with no `isObservational` anywhere — so nothing but the import
    // path's own normalization can produce the canonical name here.
    const legacyRow = {
      id: "ouro-legacy-observed",
      name: "Watched (legacy)",
      version: "1.0",
      isSmart: false,
      address: "Ѻ.legacyWatchedAccount",
      guard: null,
      stoaChainLedger: null,
      publicKey: "",
      secret: "",
      backup: "",
      isObserved: true,
    };
    const legacyExport = JSON.stringify({
      version: "1.3",
      exportedAt: "2026-12-01T00:00:00.000Z",
      kadenaWallets: [],
      ouronetWallets: [legacyRow, seedDerived],
      addressBook: [],
      uiSettings: {},
    });

    const { result } = renderBackupHarness(new MemoryCodexAdapter("dev"));
    await waitFor(() => expect(result.current.codex.isReady).toBe(true));

    await act(async () => {
      await result.current.backup.importFromCloud(legacyExport);
    });

    const imported = rowById(result.current.codex.ouroAccounts, legacyRow.id);
    expect(imported.isObservational).toBe(true);
    // SKIP-NOT-DROP (the discipline `kadenaLedger` established in the same
    // file): clearing the legacy key would strand an older build of the
    // consumer reading the same codex — it knows only `isObserved`, and would
    // see this keyless row as one of the user's own.
    expect(imported.isObserved).toBe(true);
    // And the control again: the seed-derived row in the SAME import is not
    // given either key.
    expect(OBSERVATIONAL_FLAG in rowById(result.current.codex.ouroAccounts, seedDerived.id)).toBe(
      false,
    );
  }, T.timeout);
});

describe("verifyCodexPassword on an ALL-OBSERVATIONAL codex", () => {
  const RIGHT = "J-the-real-password-13";
  const WRONG = "J-the-real-password-1"; // one character short, like the report

  const snapshotWith = (accounts: IOuroAccount[]): CodexSnapshot => ({
    ...emptySnapshot("dev"),
    ouroAccounts: accounts,
  });

  it("returns 'indeterminate', never 'wrong' — a watch-only codex must still unlock", async () => {
    const snapshot = snapshotWith([observational, observationalSmart]);
    // Not the already-covered empty-codex case: this codex HAS accounts. It
    // simply has no secret anywhere, which add-by-address makes reachable for
    // the first time.
    expect(snapshot.ouroAccounts).toHaveLength(2);

    const probed: string[] = [];
    const verdict = await verifyCodexPassword(snapshot, WRONG, {
      onProbe: (path) => probed.push(path),
    });

    expect(verdict).toBe("indeterminate");
    // WHY the probe log matters: `"indeterminate"` is the right answer for
    // two different reasons — nothing to probe, or every probe corrupt. Only
    // the first is correct here, and an empty log is what says the keyless
    // rows were SKIPPED rather than handed to `decrypt("")`, which throws and
    // would have come back as a corrupt-codex-shaped failure.
    expect(probed).toEqual([]);
  }, T.timeout);

  it("still answers 'wrong' once ONE seed-derived secret is present — the control", async () => {
    // Without this, the case above would pass against a function that could
    // never say "wrong" at all.
    const sealed: IOuroAccount = {
      ...seedDerived,
      secret: await encryptStringV2("dalos-secret-words", RIGHT),
      backup: "",
    };
    const snapshot = snapshotWith([observational, sealed]);

    expect(await verifyCodexPassword(snapshot, WRONG)).toBe("wrong");
    expect(await verifyCodexPassword(snapshot, RIGHT)).toBe("correct");
  }, T.timeout);
});
