/**
 * `governorSerialize.ts`'s keyset-ref handling — previously untested, and previously broken for
 * a foreign/unnamespaced keyset-ref (bare-string `keysetref`, not `{ns, ksn}`), the same shape
 * gap found in `GuardTree.tsx`'s `detectGuardKind` (see `ui-guard-tree.test.ts`). This module
 * reverse-renders a resolved on-chain governor back into Pact source to pre-fill the
 * Rotate-Governor editor, so a mishandled shape here does not just mis-DISPLAY something — it
 * would pre-fill the editor with malformed Pact source (e.g. a literal "undefined.undefined"
 * keyset-ref name) for a real governor-rotation transaction.
 *
 * The keyset-ref branch only runs on a NESTED guard (inside a composite's member list) —
 * `serializeGovernorToInput`'s top-level switch only recognises "user"/"capability" governors
 * directly, so a composite governor containing a keyset-ref member is the way to reach it through
 * the one exported entry point.
 */
import { describe, it, expect } from "vitest";
import { serializeGovernorToInput } from "../src/zbom/cfm/governorSerialize.js";

describe("serializeGovernorToInput — keyset-ref member inside a composite governor", () => {
  it("renders a namespaced keyset-ref member correctly", () => {
    const governor = {
      fun: "ouronet-ns.U|G.UEV_GuardOfAny",
      args: [[{ keysetref: { ns: "ouronet-ns", ksn: "dh_sc_dhvault-keyset" } }]],
    };
    const { body } = serializeGovernorToInput(governor);
    expect(body).toContain('(keyset-ref-guard "ouronet-ns.dh_sc_dhvault-keyset")');
  });

  it("renders a foreign/unnamespaced keyset-ref member correctly — no 'undefined.undefined'", () => {
    const governor = {
      fun: "ouronet-ns.U|G.UEV_GuardOfAny",
      args: [[{ keysetref: "stoa-foundation-keyset" }]],
    };
    const { body } = serializeGovernorToInput(governor);
    expect(body).toContain('(keyset-ref-guard "stoa-foundation-keyset")');
    expect(body).not.toContain("undefined");
  });
});
