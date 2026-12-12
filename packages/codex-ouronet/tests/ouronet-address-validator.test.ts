/**
 * parseOuronetAccountAddress — the codex's FIRST canonical Ouronet
 * account-address validator (observational accounts, T2).
 *
 * Before this module the repo held five independent prefix-only checks
 * (`addressBookChain.ts`, `AddressBookTab.tsx`, `zbom/cfm/inputs.tsx`,
 * `useAccountChainData.ts`, `originCurve.ts`) plus a sixth copy of the prefix
 * list in `codex-identity/rebuildFullKey.ts`, and no length, character-set or
 * shape check anywhere. These specs pin the properties the add-by-address flow
 * actually depends on:
 *
 *   - `isSmart` / `originCurve` are read OFF THE ADDRESS (design D6b). The
 *     alternative — writing `isSmart: false` and letting the chain sync repair
 *     it — is a lie for the whole window before the first sync, and a wrong
 *     `isSmart` routes signing down the wrong branch (AuthPathZone /
 *     sovereign). So every one of the four prefixes is asserted, not just the
 *     DALOS standard one: a mapping hardcoded to `false` would still pass a
 *     spec that only exercised `Ѻ.`.
 *   - The canonical form is returned NFC-normalized and trimmed. The store's
 *     upsert guard (hazard H1) dedups observational accounts BY ADDRESS; a
 *     paste that arrives decomposed, or with a trailing newline, is
 *     byte-unequal to the stored row while naming the same account, so it
 *     would create the second keyless row that H1 exists to prevent.
 *   - Each rejection carries its OWN user-facing sentence. `reason` is
 *     rendered directly in the add form, so a single generic "invalid address"
 *     for an empty field, a missing prefix and a stray space tells the user
 *     nothing about what to fix.
 *   - The exported prefix tables stay in agreement with the parser. The three
 *     former copy sites now import them, and `curveOf` / `detectOriginCurve`
 *     decide key-material width from the result (1600 bits on DALOS Genesis,
 *     1024 on APOLLO) — dropping `Σ.` from the DALOS table would silently
 *     reclassify every smart DALOS account as APOLLO.
 */

import { describe, it, expect } from "vitest";
import {
  parseOuronetAccountAddress,
  parseObservableOuronetAccountAddress,
  OURONET_ADDRESS_PREFIXES,
  DALOS_ADDRESS_PREFIXES,
  APOLLO_ADDRESS_PREFIXES,
} from "../src/accounts/ouronetAddress.js";
import { detectOriginCurve } from "../src/ui/internal/originCurve.js";
import type { IOuroAccount } from "../src/types/entities.js";

/** A failure's sentence, or a loud marker when the parse unexpectedly passed. */
function reasonOf(input: string): string {
  const outcome = parseOuronetAccountAddress(input);
  return outcome.ok ? "<<PARSED>>" : outcome.reason;
}

describe("parseOuronetAccountAddress — the four prefixes", () => {
  it.each([
    ["Ѻ.alice", false, "dalos"],
    ["Σ.alice", true, "dalos"],
    ["₱.alice", false, "apollo"],
    ["Π.alice", true, "apollo"],
  ] as const)("reads %s as isSmart=%s / originCurve=%s", (input, isSmart, originCurve) => {
    expect(parseOuronetAccountAddress(input)).toEqual({
      ok: true,
      address: input,
      isSmart,
      originCurve,
    });
  });
});

describe("parseOuronetAccountAddress — rejections", () => {
  it.each(["Ѻ.", "", "   ", "k:abc", "nonsense", "Ѻ.a b"])(
    "rejects %j with a user-facing sentence",
    (input) => {
      const outcome = parseOuronetAccountAddress(input);
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.reason.length).toBeGreaterThan(0);
      // Rendered verbatim in the add form: a sentence, not a code or a key.
      expect(outcome.reason).toMatch(/^[A-Z].*[.?]$/s);
    },
  );

  it("gives the four failure modes four DISTINCT sentences", () => {
    const sentences = [
      reasonOf(""), // nothing entered
      reasonOf("nonsense"), // no recognised prefix
      reasonOf("Ѻ."), // prefix, no account name
      reasonOf("Ѻ.a b"), // internal whitespace
    ];
    expect(new Set(sentences).size).toBe(4);
    expect(sentences).not.toContain("<<PARSED>>");
  });

  it("treats a whitespace-only input as nothing entered, not as a bad prefix", () => {
    expect(reasonOf("   ")).toBe(reasonOf(""));
  });

  it("rejects internal whitespace anywhere in the body, including a tab or newline", () => {
    for (const input of ["Ѻ.a\tb", "Ѻ.a\nb", "Σ.a b c"]) {
      expect(parseOuronetAccountAddress(input).ok).toBe(false);
    }
  });
});

describe("parseOuronetAccountAddress — canonical form", () => {
  it("trims surrounding whitespace off a paste", () => {
    const outcome = parseOuronetAccountAddress("  \nѺ.alice\t ");
    expect(outcome).toEqual({
      ok: true,
      address: "Ѻ.alice",
      isSmart: false,
      originCurve: "dalos",
    });
  });

  it("normalizes a decomposed (NFD) paste to its NFC form", () => {
    const nfc = "Ѻ.josé-acct".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    // Precondition: the two really are byte-different, so the spec is not vacuous.
    expect(nfd).not.toBe(nfc);

    const outcome = parseOuronetAccountAddress(nfd);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.address).toBe(nfc);
    expect(outcome.address).not.toBe(nfd);
  });
});

describe("the shared prefix tables", () => {
  it("maps exactly the four known prefixes", () => {
    expect(OURONET_ADDRESS_PREFIXES.map((e) => e.prefix)).toEqual([
      "Ѻ.",
      "Σ.",
      "₱.",
      "Π.",
    ]);
    expect(DALOS_ADDRESS_PREFIXES).toEqual(["Ѻ.", "Σ."]);
    expect(APOLLO_ADDRESS_PREFIXES).toEqual(["₱.", "Π."]);
  });

  it("keeps the per-curve tables in agreement with what the parser answers", () => {
    for (const prefix of DALOS_ADDRESS_PREFIXES) {
      const outcome = parseOuronetAccountAddress(`${prefix}acct`);
      expect(outcome.ok && outcome.originCurve).toBe("dalos");
    }
    for (const prefix of APOLLO_ADDRESS_PREFIXES) {
      const outcome = parseOuronetAccountAddress(`${prefix}acct`);
      expect(outcome.ok && outcome.originCurve).toBe("apollo");
    }
  });

  it("leaves detectOriginCurve's prefix sniffing unchanged on all four", () => {
    const curveOfAddress = (address: string) =>
      detectOriginCurve({ address } as IOuroAccount);
    expect(curveOfAddress("Ѻ.acct")).toBe("dalos");
    expect(curveOfAddress("Σ.acct")).toBe("dalos");
    expect(curveOfAddress("₱.acct")).toBe("apollo");
    expect(curveOfAddress("Π.acct")).toBe("apollo");
  });
});

/**
 * `parseObservableOuronetAccountAddress` — the ADD-BY-ADDRESS policy gate, on
 * top of the general parser.
 *
 * An APOLLO (`₱.`/`Π.`) address parses perfectly well and must keep doing so:
 * the general parser is shared with `detectOriginCurve` (which decides
 * key-material WIDTH), `rebuildFullKey` and the chain-read prefix gate. But an
 * APOLLO account cannot be OBSERVED: `useAccountChainData` filters the
 * account-selector read to DALOS prefixes only — deliberately, because one
 * unrecognised address fails the whole batch — so an observed APOLLO row can
 * never resolve a guard or a payment key. It would sit in the codex telling the
 * user "still reading from chain" forever, and `OuronetAccountsTab`'s
 * `canSelect = !isApollo` means it could not even be selected.
 *
 * Hence TWO entry points: the general one stays general, and the policy lives
 * in the one the add-by-address flow (store action + form) calls.
 */
describe("parseObservableOuronetAccountAddress — the add-by-address policy", () => {
  it.each([
    ["Ѻ.alice", false],
    ["Σ.alice", true],
  ] as const)("accepts the DALOS address %s with the same answer as the general parser", (input, isSmart) => {
    expect(parseObservableOuronetAccountAddress(input)).toEqual({
      ok: true,
      address: input,
      isSmart,
      originCurve: "dalos",
    });
    expect(parseObservableOuronetAccountAddress(input)).toEqual(
      parseOuronetAccountAddress(input),
    );
  });

  it.each(["₱.alice", "Π.alice"])("refuses the APOLLO address %j, naming the seed as the way in", (input) => {
    const outcome = parseObservableOuronetAccountAddress(input);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    // The sentence has to say WHY, not just "no": the user is holding an
    // address the codex displays elsewhere, and "add it from its seed" is the
    // only actionable next step.
    expect(outcome.reason).toMatch(/APOLLO/);
    expect(outcome.reason).toMatch(/seed/i);
    expect(outcome.reason).toMatch(/^[A-Z].*[.?]$/s);
  });

  it("leaves the GENERAL parser accepting APOLLO — the shared prefix gate must not narrow", () => {
    // `detectOriginCurve`, `rebuildFullKey` and `useAccountChainData` all read
    // this table; refusing APOLLO here would reclassify real seed-derived
    // APOLLO accounts, which are perfectly legitimate.
    for (const input of ["₱.alice", "Π.alice"]) {
      const outcome = parseOuronetAccountAddress(input);
      expect(outcome.ok).toBe(true);
      expect(outcome.ok && outcome.originCurve).toBe("apollo");
    }
  });

  it("passes a malformed paste through with the general parser's own sentence", () => {
    // One rejection, one spelling: the gate adds a rule, it does not reword
    // the four sentences the general parser already owns.
    for (const input of ["", "   ", "k:abc", "nonsense", "Ѻ.", "Ѻ.a b"]) {
      expect(parseObservableOuronetAccountAddress(input)).toEqual(
        parseOuronetAccountAddress(input),
      );
    }
  });
});
