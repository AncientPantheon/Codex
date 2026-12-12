/**
 * add-observational-account.test.ts — `addObservationalOuroAccount`, the
 * add-by-address store action (design D6 / D6b of
 * `docs/work/observational-ouronet-accounts/design.md`).
 *
 * The action is deliberately THIN: it validates the pasted string through
 * `parseOuronetAccountAddress`, builds the keyless row, and hands it to
 * `addOuroAccount`. These cases pin the three things that cannot be read off
 * that description:
 *
 *  1. **What the row says about the account.** `isSmart` is non-optional on
 *     `IOuroAccount`, and `hydrate()` (`OuronetAccountsTab.tsx:98-124`) never
 *     writes it — so a placeholder `false` on a `Σ.` account is never repaired
 *     by a chain sync and routes signing down the wrong authorization branch
 *     permanently. It is read off the PREFIX (D6b). `isActive`, by contrast,
 *     must be ABSENT: the chain is the authority on activation and this code
 *     has never asked it.
 *
 *  2. **That it goes THROUGH `addOuroAccount`.** The address guard (H1) and the
 *     auto-prime/auto-activate suppression (H5) live in that action. An action
 *     that built the row and wrote `ouroAccounts` itself would silently lose
 *     both, so the clobber refusal and the non-prime/non-active outcome are
 *     asserted here as well — not as duplicates of
 *     `observational-upsert-guard.test.ts`, but as proof of the delegation.
 *
 *  3. **That a rejection writes nothing.** An invalid paste is a form-level
 *     typo, by far the most common input; it must leave the codex and the
 *     adapter untouched and carry the validator's own sentence verbatim, which
 *     the add form renders.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createCodexStore } from "@ancientpantheon/codex-ouronet/state";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import {
  CodexError,
  CodexInvalidAddressError,
  CodexObservationalClobberError,
} from "@ancientpantheon/codex-ouronet/errors";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";
import {
  parseOuronetAccountAddress,
  parseObservableOuronetAccountAddress,
} from "../src/accounts/ouronetAddress.js";

const STANDARD = "Ѻ.watched";
const SMART = "Σ.watchedsmart";
const APOLLO_STANDARD = "₱.watchedapollo";
const APOLLO_SMART = "Π.watchedapollosmart";

/** A seed-derived account for the same address — real key material, and no
 *  observational flag at all (absence, never `false`). */
const derived = (overrides: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: "mine",
  name: "Derived",
  version: "2",
  isSmart: false,
  address: STANDARD,
  guard: null,
  stoaChainLedger: null,
  publicKey: "pk-mine",
  secret: "ciphertext-mine",
  backup: "backup-mine",
  ...overrides,
});

describe("addObservationalOuroAccount", () => {
  let adapter: MemoryCodexAdapter;
  let store: ReturnType<typeof createCodexStore>;

  beforeEach(async () => {
    adapter = new MemoryCodexAdapter("dev");
    store = createCodexStore();
    await store.getState().actions.init(adapter, "dev");
  });

  const add = (address: string, name?: string) =>
    store.getState().actions.addObservationalOuroAccount({ address, name });

  const onlyRow = (): IOuroAccount => {
    const accounts = store.getState().ouroAccounts;
    expect(accounts).toHaveLength(1);
    return accounts[0]!;
  };

  describe("reads isSmart and originCurve off the prefix (D6b)", () => {
    it("stamps a Σ. address as SMART", async () => {
      await add(SMART);
      const row = onlyRow();
      expect(row.isSmart).toBe(true);
      expect(row.originCurve).toBe("dalos");
    });

    it("stamps a Ѻ. address as standard", async () => {
      await add(STANDARD);
      const row = onlyRow();
      expect(row.isSmart).toBe(false);
      expect(row.originCurve).toBe("dalos");
    });

  });

  /**
   * APOLLO is REFUSED, not stamped (review finding, 2026-12-12).
   *
   * The prefix table parses `₱.`/`Π.` and must keep doing so — it is shared
   * with `detectOriginCurve`, `rebuildFullKey` and the chain-read gate. But an
   * OBSERVED APOLLO row is a row that lies forever: `useAccountChainData`
   * filters the account-selector read to DALOS prefixes only (deliberately —
   * one unrecognised address fails the whole batch), so its `guard` and
   * `stoaChainLedger` have no source at all. The row would report "still
   * reading from chain — not settled yet" permanently, never become
   * controllable or patron-eligible, and could not even be selected
   * (`OuronetAccountsTab`'s `canSelect = !isApollo`).
   *
   * These two cases previously asserted the opposite — that the row was
   * stamped `originCurve: "apollo"` and stored. They encoded the defect.
   */
  describe("refuses an APOLLO address", () => {
    it.each([APOLLO_STANDARD, APOLLO_SMART])(
      "refuses %j with the policy sentence and writes nothing",
      async (address) => {
        const error = await add(address).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(CodexInvalidAddressError);
        const outcome = parseObservableOuronetAccountAddress(address);
        expect(outcome.ok).toBe(false);
        // Verbatim, so the form and the store cannot grow two spellings.
        expect((error as CodexInvalidAddressError).reason).toBe(
          outcome.ok ? "" : outcome.reason,
        );
        expect(store.getState().ouroAccounts).toEqual([]);
        expect((await adapter.loadAll()).ouroAccounts).toEqual([]);
      },
    );

    it("still accepts a DALOS address — the refusal is scoped to the curve", async () => {
      await add(STANDARD);
      expect(onlyRow().originCurve).toBe("dalos");
    });
  });

  describe("the stored row", () => {
    it("leaves isActive ABSENT — the chain is the authority, not this code", async () => {
      await add(STANDARD);
      // Absent, not `false`: `false` is a claim about the chain nobody made,
      // and the account-selector sync is what fills this in.
      expect("isActive" in onlyRow()).toBe(false);
    });

    it("carries no key material and no derivation provenance", async () => {
      await add(STANDARD);
      const row = onlyRow();
      expect(row.isObservational).toBe(true);
      expect(row.guard).toBeNull();
      expect(row.stoaChainLedger).toBeNull();
      // Empty strings, NOT absent (design D5): every reader of these three
      // fields types them as required and guards with `if (!secret)`.
      expect(row.secret).toBe("");
      expect(row.backup).toBe("");
      expect(row.publicKey).toBe("");
      expect(row.parentSeedId).toBeUndefined();
      expect(row.originMode).toBeUndefined();
      expect(row.version).toBeTruthy();
    });

    it("stores the address in the store's own canonical (NFC + trimmed) form", async () => {
      // The paste arrives decomposed and padded; the guard in `addOuroAccount`
      // dedups on the NFC form, so storing the raw string would let the same
      // account in twice (hazard H1).
      await add("  Ѻ.josé  ");
      expect(onlyRow().address).toBe("Ѻ.josé");
    });

    it("names the account after a truncated address when no name is given", async () => {
      const long = `Ѻ.${"ѺΦĞ".repeat(20)}`;
      await add(long);
      const name = onlyRow().name!;
      // An Ouronet account is a 162-glyph string: an untruncated default name
      // is unreadable in every selector that renders it.
      expect(name.length).toBeLessThan(long.length);
      expect(long.startsWith(name.replace(/…$/, ""))).toBe(true);
    });

    it("keeps the name the user typed", async () => {
      await add(STANDARD, "  Alice's cold account  ");
      expect(onlyRow().name).toBe("Alice's cold account");
    });
  });

  describe("invalid addresses", () => {
    it("throws CodexInvalidAddressError carrying the validator's sentence verbatim", async () => {
      const bad = "k:deadbeef";
      const parsed = parseOuronetAccountAddress(bad);
      expect(parsed.ok).toBe(false);

      const error = await add(bad).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CodexInvalidAddressError);
      expect(error).toBeInstanceOf(CodexError);
      // Surfaced verbatim by the add form — rewording it here would produce
      // two different sentences for one rejection.
      const reason = parsed.ok ? "" : parsed.reason;
      expect((error as CodexInvalidAddressError).reason).toBe(reason);
      expect((error as CodexInvalidAddressError).message).toBe(reason);
    });

    it("rejects an empty paste with the validator's own prompt", async () => {
      const error = await add("   ").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CodexInvalidAddressError);
      expect((error as CodexInvalidAddressError).reason).toBe(
        "Enter an Ouronet account address.",
      );
    });

    it("writes NOTHING on a rejection — not in state, not in the adapter", async () => {
      await add(STANDARD);
      await expect(add("Ѻ.")).rejects.toBeInstanceOf(CodexInvalidAddressError);

      expect(store.getState().ouroAccounts).toHaveLength(1);
      expect(store.getState().ouroAccounts[0]?.address).toBe(STANDARD);
      const snap = await adapter.loadAll();
      expect(snap.ouroAccounts).toHaveLength(1);
    });
  });

  describe("persistence", () => {
    it("survives a save/load cycle through the adapter with its prefix-derived fields intact", async () => {
      await add(SMART, "Watched smart");

      const reloaded = createCodexStore();
      await reloaded.getState().actions.init(adapter, "dev");
      const rows = reloaded.getState().ouroAccounts;
      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row.address).toBe(SMART);
      expect(row.isSmart).toBe(true);
      expect(row.isObservational).toBe(true);
      expect(row.secret).toBe("");
      // Still unasserted after the round trip: a persisted `false` would be
      // indistinguishable from a chain answer.
      expect("isActive" in row).toBe(false);
    });
  });

  describe("delegation to addOuroAccount", () => {
    it("propagates the clobber refusal over a seed-derived address (H1)", async () => {
      await store.getState().actions.addOuroAccount(derived());

      await expect(add(STANDARD)).rejects.toBeInstanceOf(
        CodexObservationalClobberError,
      );
      // The key material the refusal exists to protect is byte-identical.
      const row = onlyRow();
      expect(row.id).toBe("mine");
      expect(row.secret).toBe("ciphertext-mine");
    });

    it("is never auto-primed and never auto-activated, even on an empty codex (H5)", async () => {
      await add(STANDARD);
      const row = onlyRow();
      // `isPrime` would make this keyless row the codex master AND undeletable
      // (`ouronetAccountLock`), with no UI path out.
      expect(row.isPrime).toBeFalsy();
      expect(store.getState().activeOuroAccountId).toBeNull();
    });

    it("refreshes an existing observational row in place rather than duplicating it", async () => {
      await add(STANDARD, "First label");
      const firstId = onlyRow().id;

      await add(STANDARD, "Second label");
      const row = onlyRow();
      // Same row id: `activeOuroAccountId` / `codexMasterSeed.ouroAccountId`
      // must not be orphaned by what the user experiences as a re-add.
      expect(row.id).toBe(firstId);
      expect(row.name).toBe("Second label");
    });
  });
});
