/**
 * `buildCodexPubSet` takes THREE arguments, and the third is the pure keypairs.
 *
 * Ten surfaces built the codex pub set as
 * `buildCodexPubSet(kadenaSeeds, stoaChainAccounts)` — two arguments —
 * although `pureKeypairs` sits beside the other two on the very `useWallet()`
 * they already destructure. `accounts/accountControl.ts` documents what that
 * costs: it "silently omits every pure keypair from the set, which reports a
 * fully controllable account as unreachable". The identical two-argument call
 * at `PatronSpend.tsx` was fixed as a real bug in this feature.
 *
 * ## Why this is user-visible, not tidying
 *
 * The account row badges an account whose guard key is a pure keypair with
 * "this codex holds its guard keys, so you can control it" — computed through
 * `describeAccountControl`, which passes all three. The modal opened from that
 * row then reported the SAME guard UNSATISFIED and asked the owner to paste a
 * private key the codex already holds. Two surfaces in one package
 * contradicting each other about one guard, and the one asking for the key is
 * the one that signs.
 *
 * `SigningZone` is the cheapest of the ten to mount and is where the
 * contradiction is loudest — it is the zone that collects the signing keys. So
 * the assertion is made there, on a guard whose ONLY key is held as a pure
 * keypair:
 *
 *   - the "Patron Guard" card counts the key as found (`1/1 needed`), which is
 *     `analyzeGuard(...).satisfied` reaching the signer list;
 *   - no `ManualKeyInput` appears, i.e. the owner is not asked for a key the
 *     codex holds.
 *
 * With the two-argument call the card reads `0/1 needed` and the manual-key
 * prompt is rendered, so each assertion fails for its own reason.
 *
 * NB: `@testing-library/jest-dom` is NOT registered in `tests/setup.ts`, so
 * plain `textContent` / attribute checks only.
 */

import * as React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";

import { CodexProvider } from "../src/provider/index.js";
import { MemoryCodexAdapter, emptySnapshot } from "../src/adapters/index.js";
import { DEFAULT_UI_SETTINGS } from "../src/types/entities.js";
import { useCodex } from "../src/hooks/index.js";
import type {
  IOuroAccount,
  IPureKeypair,
  IStoaChainSeed,
  SeedType,
} from "../src/types/entities.js";

import { SigningZone } from "../src/zbom/cfm/SigningZone.js";

afterEach(() => cleanup());

/** Held ONLY as a pure keypair — never derived from any seed, so it reaches
 *  the pub set through the THIRD argument alone. */
const PURE_PUB = "9e".repeat(32);
/** A seed key, so the codex is not empty of seeds and the zone's own
 *  gas-station selection has material to work with. */
const SEED_PUB = "1a".repeat(32);

const SEEDS: IStoaChainSeed[] = [
  {
    id: "cw-1",
    seedType: "bip44" as SeedType,
    version: "1",
    index: 0,
    secret: "s",
    main: "m",
    createdAt: "2026-01-01T00:00:00.000Z",
    isPrime: true,
    accounts: [{ index: 0, publicKey: SEED_PUB, derivationPath: "m/0" }],
  },
];

const PURE_KEYPAIRS: IPureKeypair[] = [
  {
    id: "pure-1",
    publicKey: PURE_PUB,
    encryptedPrivateKey: "ct-pure-private",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

/** The patron, guarded by the PURE keypair and nothing else. */
const PATRON: IOuroAccount = {
  id: "acc-patron",
  address: "Ѻ.PUREGUARDEDPATRON",
  name: "PureGuarded",
  version: "1.0",
  isSmart: false,
  guard: { pred: "keys-all", keys: [PURE_PUB] },
  stoaChainLedger: null,
  publicKey: "",
  secret: "",
  backup: "",
  isActive: true,
};

/** Mounts the zone only once the store carries BOTH slices of key material:
 *  an un-hydrated store has an empty pub set, which would fail the assertions
 *  for the wrong reason (and pass the negative one for the wrong reason). */
function Gate({ children }: { children: React.ReactNode }) {
  const { kadenaSeeds, pureKeypairs } = useCodex();
  const ready =
    (kadenaSeeds ?? []).length > 0 && (pureKeypairs ?? []).length > 0;
  return (
    <>
      <span data-testid="gate">{ready ? "ready" : "waiting"}</span>
      {ready ? children : null}
    </>
  );
}

async function mountSigningZone(): Promise<void> {
  const adapter = new MemoryCodexAdapter("dev");
  await adapter.saveAll({
    ...emptySnapshot("dev"),
    ouroAccounts: [PATRON],
    kadenaSeeds: SEEDS,
    pureKeypairs: PURE_KEYPAIRS,
    // Zone 3 is collapsed by default, and the signer cards live inside it.
    uiSettings: { ...DEFAULT_UI_SETTINGS, zbomZone3: true },
  });
  render(
    <CodexProvider adapter={adapter}>
      <Gate>
        <SigningZone patronAccount={PATRON} accountAccount={null} />
      </Gate>
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("gate").textContent).toBe("ready"),
  );
}

describe("SigningZone's codex pub set", () => {
  it("counts a guard key held only as a PURE KEYPAIR as found", async () => {
    await mountSigningZone();

    // `{found}/{threshold} needed ({total} total)` — the signer card's own
    // tally, straight off `analyzeGuard(patronAccount.guard, codexPubs)`.
    const tally = screen.getByText(
      (content) => content.trim() === "1/1 needed (1 total)",
    );
    expect(tally.textContent).toBe("1/1 needed (1 total)");
  });

  it("does not ask the owner to paste a private key the codex already holds", async () => {
    await mountSigningZone();

    expect(screen.queryByText(/more key.? needed/i)).toBe(null);
  });
});
