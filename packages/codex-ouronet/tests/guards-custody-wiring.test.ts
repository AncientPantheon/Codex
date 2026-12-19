/**
 * THE CUSTODY FEATURE AS WIRED — the three surfaces, and the trap in the middle one.
 *
 * Owner, 2026-12-18: a toggle at activation, a tag in the accounts list, and a button in the
 * guard category that *"would detect if the current guard has the key"* and flip accordingly.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CUSTODY_DISCLAIMER, CUSTODY_DISCLAIMER_SHORT, CUSTODY_STATE_COPY } from "../src/guards/custodyCopy.js";

const TAB = readFileSync("src/ui/tabs/OuronetAccountsTab.tsx", "utf8");
const ACTIVATE = readFileSync("src/zbom/modals/ActivateStandardAccountModal.tsx", "utf8");
const ROTATE = readFileSync("src/zbom/modals/RotateGuardModal.tsx", "utf8");

describe("the disclaimer says the true thing", () => {
  /**
   * THE OWNER'S DRAFT WAS RIGHT ABOUT THE PAYMENT KEY AND INCOMPLETE ABOUT THE CONSEQUENCE.
   * Wrapping is barred (`coin`'s DEBIT enforces the payment key's own keyset); unwrapping is
   * not; and `C_RotateStoa` is gated by the SAME Ouronet guard, so a custodian can change where
   * unwraps land. A disclaimer that overstates the protection is worse than none.
   */
  it("states the wrap/unwrap asymmetry in both directions", () => {
    const all = CUSTODY_DISCLAIMER.join(" ");
    expect(all).toMatch(/cannot spend the native STOA held by your Payment Key/i);
    expect(all).toMatch(/cannot WRAP/i);
    expect(all, "the other direction is permitted and must be said").toMatch(/can unwrap/i);
    expect(all, "and the payout address can be changed").toMatch(/change which address/i);
    expect(all, "it must not claim STOA is unreachable")
      .not.toMatch(/cannot touch your STOA/i);
  });

  it("names what custody actually permits, and that it is revocable", () => {
    const all = CUSTODY_DISCLAIMER.join(" ");
    for (const act of ["stake", "forge", "claim", "Move your"]) expect(all).toContain(act);
    expect(all).toMatch(/revoke this at any time/i);
    expect(all).toMatch(/no spending cap/i);
    expect(CUSTODY_DISCLAIMER_SHORT).toMatch(/without asking/i);
  });

  /** `unknown` is not `none`, and the copy must not let a reader round it down. */
  it("refuses to present an unreadable guard as a clean one", () => {
    expect(CUSTODY_STATE_COPY.unknown).toMatch(/NOT the\s+\/\/?\s*|NOT the/);
    expect(CUSTODY_STATE_COPY.unknown).toMatch(/unanswered/i);
  });
});

describe("the accounts-list tag", () => {
  it("is derived from the guard already hydrated, not a new chain field", () => {
    expect(TAB).toContain("const custody = readCustody(account.guard)");
    /* ASSERTED AGAINST A FIELD ACCESS, not the bare word: the file explains in a COMMENT why
       there is deliberately no such column, and a naive match flagged that explanation as the
       violation it warns against. */
    expect(TAB, "no server-side custody flag may be read")
      .not.toMatch(/\[["']master-custody["']\]/);
    expect(TAB).not.toMatch(/masterCustody:/);
  });

  it("badges only the two states worth a badge, and honours the compact rule", () => {
    const block = TAB.slice(TAB.indexOf("{custody.openToAnyone ?"), TAB.indexOf("{compact ? ("));
    expect(block).toContain("custody-badge");
    expect(block).toContain("open-to-anyone-badge");
    expect(block, "the row's house rule is a compact branch for every badge")
      .toMatch(/compact \? \([\s\S]*IconBadge/);
    expect(block, "`none` must not badge every ordinary account").not.toMatch(/=== "none"/);
  });

  /** An open guard is strictly more urgent than custody: nobody at all is identifiable. */
  it("ranks open-to-anyone ahead of custody", () => {
    /* SCOPED TO THE BADGE BLOCK. Searched across the whole file, `custody.state === "held"`
       first matches the PLAN computed hundreds of lines earlier, so the comparison was between
       two unrelated lines and would have passed or failed for no reason either way. */
    const block = TAB.slice(TAB.indexOf("{custody.openToAnyone ?"), TAB.indexOf("{compact ? ("));
    const openAt = block.indexOf("custody.openToAnyone ?");
    const heldAt = block.indexOf('custody.state === "held" ?');
    expect(openAt).toBeGreaterThan(-1);
    expect(heldAt).toBeGreaterThan(-1);
    expect(openAt, "the more urgent warning is tested first").toBeLessThan(heldAt);
  });
});

describe("the guard-section button", () => {
  it("flips its label on the detected state", () => {
    expect(TAB).toContain('"Remove Ouronet Master Custody" : "Add Ouronet Master Custody"');
  });

  /**
   * Neither verb is honest on a guard we could not read, so neither is offered. The Guard
   * section reads `expandedCustody` — the resolver-backed reading (§5.1's fix) — not the row
   * badge's resolver-less `custody`, so a keyset-ref guard that HAS since resolved is not stuck
   * here forever; this assertion only pins that the "could not read" branch still exists at all.
   */
  it("offers nothing when the state is unknown", () => {
    expect(TAB).toContain("custody-unreadable");
    const block = TAB.slice(TAB.indexOf('expandedCustody.state === "unknown" ?'));
    expect(block.slice(0, 500)).toContain("control state unreadable");
  });

  /**
   * THE THRESHOLD CASE IS REPORTED, NOT GUESSED. The planner returns `needs-composite` and the
   * screen shows the reason where the button would be — rather than silently appending a key to
   * a `4-of-7` (satisfiable by nobody afterwards) or silently rewriting the predicate to
   * `keys-any` (four signatures reduced to one).
   */
  it("shows the reason instead of a button it cannot honour", () => {
    expect(TAB).toContain("custody-blocked");
    expect(TAB).toMatch(/expandedCustodyPlan\?\.kind === "keyset" \?/);
  });

  it("reuses the rotate-guard signing path rather than a second one", () => {
    const mount = TAB.slice(TAB.indexOf('activeOpId === "custody-add" || activeOpId === "custody-remove"'));
    expect(mount.slice(0, 1400)).toContain("<RotateGuardModal");
    expect(mount.slice(0, 1400)).toContain("initialGuard=");
    expect(mount.slice(0, 1400), "the disclaimer travels with the grant").toContain("CUSTODY_DISCLAIMER");
  });

  it("the rotate modal seeds from initialGuard without locking it", () => {
    expect(ROTATE).toMatch(/initialGuard \? \{ mode: "define", keys: initialGuard\.keys, pred: initialGuard\.pred \} : null/);
    expect(ROTATE, "the user still edits and still signs it").toContain("onChange={setGuardValue}");
  });
});

describe("the activation toggle — and the two-guard trap", () => {
  it("defaults to OFF", () => {
    expect(ACTIVATE).toContain("const [grantCustody, setGrantCustody] = useState(false)");
  });

  /**
   * THE TRAP. `newAccountGuard` is used BOTH as transaction data and in `guards:`, which the
   * signing layer flattens into the set of signatures it demands. The data must carry the admin
   * key; the signer set must NOT, because this codex does not hold it and a signature nobody
   * present can produce fails the activation outright.
   */
  it("widens the DATA keyset but never the SIGNER set", () => {
    expect(ACTIVATE).toMatch(/const submittedGuard = grantCustody/);
    expect(ACTIVATE).toContain('.addData("ks", submittedGuard)');
    expect(ACTIVATE, "the signer guard stays the user's own")
      .toMatch(/guards: \[newAccountGuard,/);
    const ng = ACTIVATE.slice(ACTIVATE.indexOf("const newAccountGuard = {"),
                              ACTIVATE.indexOf("const newAccountGuard = {") + 200);
    expect(ng, "newAccountGuard must NOT contain the admin key")
      .not.toContain("OURONET_MASTER_ADMIN_KEY");
  });

  /** `keys-any` is forced: custody means either party can act WITHOUT the other. */
  it("grants under keys-any", () => {
    const blk = ACTIVATE.slice(ACTIVATE.indexOf("const submittedGuard = grantCustody"),
                               ACTIVATE.indexOf("const newAccountGuard = {"));
    expect(blk).toContain("OURONET_MASTER_ADMIN_KEY");
    expect(blk).toContain('pred: "keys-any"');
  });

  /**
   * NEVER demolish a manually-composed threshold. Found during review (security + correctness
   * lenses, both CONFIRMED): this toggle used to widen ANY guard to `keys-any` unconditionally —
   * a real `keys-2-of-3` the user composed would be reduced to "any ONE of the 3 keys alone."
   * `custodyEligible` mirrors `planCustodyChange`'s own `min !== 1` refusal (masterCustody.ts)
   * for a brand-new account's guard, and gates both the checkbox and the actual submission.
   */
  it("refuses custody on a guard it would have to demolish", () => {
    expect(ACTIVATE).toMatch(/const custodyEligible =\s*\n?\s*effectiveGuardKeys\.length === 0 \|\| minimumSignersFor\(effectiveGuardPred, effectiveGuardKeys\.length\) === 1/);
    expect(ACTIVATE, "the checkbox itself must be disabled, not just silently ignored")
      .toMatch(/disabled=\{!custodyEligible\}/);
    expect(ACTIVATE, "a stale tick must auto-untick once the guard outgrows it")
      .toMatch(/if \(grantCustody && !custodyEligible\) setGrantCustody\(false\)/);
    expect(ACTIVATE, "canExecute itself must refuse the ineligible combination too")
      .toMatch(/if \(grantCustody && !custodyEligible\) return false;/);
  });

  /**
   * THE STALE-CLOSURE TRAP. Found during review (correctness lens CRITICAL, CONFIRMED by
   * adversarial validation with a concrete repro): `canExecute`'s own BOOLEAN VALUE does not
   * change when the custody checkbox is toggled while the guard stays eligible (the term guarding
   * it, `grantCustody && !custodyEligible`, is `false` both before and after), so if
   * `grantCustody`/`custodyEligible` were only reachable THROUGH `canExecute` in
   * `handleExecute`'s own `useCallback` dependency array, React's shallow comparison would see no
   * change and keep a STALE closure — one that could submit `submittedGuard` built from whatever
   * `grantCustody` held the last time the callback actually rebuilt, disagreeing with what the
   * checkbox currently shows (tick it, finish the form, untick it, click Activate: the stale
   * closure still grants custody). Listed explicitly so this can never regress silently.
   */
  it("handleExecute's own deps list grantCustody and custodyEligible explicitly, not just through canExecute", () => {
    // Anchored on the deps array's own distinctive opening (`}, [canExecute, primeKey0, ...`),
    // not the callback's opening brace — the function BODY contains unrelated `]);` sequences
    // (e.g. the pact builder's `.addSigner(capsKeyPub, (w) => [...]);`) that would otherwise be
    // mistaken for the deps array's own close.
    const depsStart = ACTIVATE.indexOf("}, [canExecute, primeKey0, guardValue");
    expect(depsStart, "handleExecute's dependency array not found where expected").toBeGreaterThan(-1);
    const depsArray = ACTIVATE.slice(depsStart, ACTIVATE.indexOf("]);", depsStart) + 3);
    expect(depsArray).toMatch(/\bgrantCustody\b/);
    expect(depsArray).toMatch(/\bcustodyEligible\b/);
  });

  it("shows the full disclaimer only once the box is ticked", () => {
    expect(ACTIVATE).toContain("custody-toggle");
    expect(ACTIVATE).toMatch(/\{grantCustody && \(\s*\n\s*<div data-testid="custody-disclaimer"/);
  });
});
