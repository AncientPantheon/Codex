/**
 * Page 2 of the prime-identity wizard must not decrypt an account that was
 * added by address (design H4, through a door H4's own fix did not cover).
 *
 * THE DEFECT, reproduced here rather than described:
 * `computeExistingAccountCandidates` excluded Smart and APOLLO accounts but
 * not OBSERVATIONAL ones, and every candidate it returns is then decrypted
 * unconditionally by `probeWithPassword` (`probeDecrypt(account.secret,
 * password)`). An observational account's `secret` is `""` by design (D5),
 * `smartDecrypt("")` throws `CorruptEnvelopeError`, and the wizard's local
 * `classifyDecryptError` maps that to "This account's stored secret is
 * corrupted/malformed — no password will fix this", rendered inline on the
 * row as `No known words · corrupted secret`. So merely OPENING page 2 — the
 * page that decides the codex's prime identity — told a user with one
 * observed account that their codex holds a corrupted secret, which is
 * false, and burned a full 600k-iteration PBKDF2 per observational row to
 * say it. Selecting that row then dead-ended in `runFinalize`'s
 * `passwordProblem: "wrong"` re-prompt, which no password can ever satisfy.
 *
 * WHAT IS ASSERTED, and why it is the call count and not the message: a fix
 * that caught the throw and rewrote the sentence would still pay the PBKDF2
 * and would still leave an unselectable-but-offered row on the page that
 * decides prime identity, so the lock is that the DECRYPT NEVER HAPPENS for
 * an observational candidate. The seed-derived sibling in the same codex is
 * probed in the same pass, which keeps the zero-call assertion honest (a
 * broken spy wiring or a probe that never ran would otherwise "pass" it) and
 * pins that the exclusion is not over-broad.
 *
 * NO `vi.mock` ANYWHERE IN THIS FILE, deliberately — the harness and that
 * rule are both lifted from `ui-legacy-prime-migration-probe-stall.test.tsx`
 * (this file's nearest neighbour): the decrypt seam is the component's real
 * `probeDecrypt` prop, and the non-DALOS-prefixed addresses keep
 * `useAccountChainData`'s `Ѻ.`/`Σ.` filter from reaching the network.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { CorruptEnvelopeError } from "@stoachain/stoa-core/crypto";

import { CodexProvider, useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { LegacyPrimeMigrationWizard } from "../src/ui/internal/LegacyPrimeMigrationWizard.js";
import type { IOuroAccount } from "../src/types/entities.js";

const PASSWORD = "observational-candidate-test-pw";

/** Non-`Ѻ.`/`Σ.` addresses on purpose — see this file's header. */
function makeAccount(overrides: Partial<IOuroAccount> & { id: string }): IOuroAccount {
  return {
    version: "1.0",
    isSmart: false,
    address: `local-${overrides.id}-address`,
    guard: null,
    stoaChainLedger: null,
    publicKey: "pub",
    secret: `ciphertext-for-${overrides.id}`,
    backup: "ciphertext",
    ...overrides,
  };
}

/** The real shape of an added-by-address row (T8): empty `secret`/`backup`/
 *  `publicKey`, `guard: null`, no `originMode`, no `isActive`. */
function makeObservationalAccount(
  overrides: Partial<IOuroAccount> & { id: string },
): IOuroAccount {
  return makeAccount({
    isObservational: true,
    secret: "",
    backup: "",
    publicKey: "",
    ...overrides,
  });
}

let store: ReturnType<typeof useCodexStore> | null = null;
function StoreGrabber() {
  store = useCodexStore();
  return null;
}

async function openAccountStep(args: {
  current: IOuroAccount;
  candidates: readonly IOuroAccount[];
  probeDecrypt: (secret: string, password: string) => Promise<string>;
}): Promise<void> {
  store = null;
  render(
    <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
      <StoreGrabber />
      <LegacyPrimeMigrationWizard
        open
        onClose={() => {}}
        currentPrimeAccount={args.current}
        allAccounts={[args.current, ...args.candidates]}
        probeDecrypt={args.probeDecrypt}
      />
    </CodexProvider>,
  );
  await waitFor(() => expect(store!.getState().ready).toBe(true));
  act(() => {
    store!.getState().actions.authenticate(PASSWORD, 60);
  });
  fireEvent.click(screen.getByTestId("legacy-prime-migration-continue"));
}

const row = (id: string) =>
  screen.queryByTestId(`legacy-prime-migration-account-existing-item-${id}`);

describe("LegacyPrimeMigrationWizard — page 2 and accounts added by address (H4)", () => {
  /** The three accounts every case here uses: the prime being migrated, one
   *  observational row, one LEGACY-flagged (`isObserved`) observational row —
   *  the shape a real pre-flag codex carries, which `isObservationalAccount`
   *  is contracted to read identically — and one genuine seed-derived
   *  candidate that MUST still be probed and listed. */
  const current = makeAccount({ id: "prime", name: "CurrentPrime" });
  const observed = makeObservationalAccount({ id: "observed", name: "WatchedAccount" });
  const legacyObserved = makeObservationalAccount({
    id: "legacy-observed",
    name: "LegacyWatchedAccount",
    isObservational: undefined,
    isObserved: true,
  });
  const derived = makeAccount({
    id: "derived",
    name: "RealSeedAccount",
    originSeedTab: "write-seed",
  });

  /** Mirrors the production decrypt exactly where it matters: the real
   *  `smartDecrypt("")` throws `CorruptEnvelopeError`, which is the throw
   *  that became the false "corrupted secret" claim. */
  let decryptedSecrets: string[] = [];
  const probeDecrypt = async (secret: string): Promise<string> => {
    decryptedSecrets.push(secret);
    if (secret.length === 0) throw new CorruptEnvelopeError("empty envelope");
    return "koala pangolin wombat echidna";
  };

  beforeEach(() => {
    store = null;
    decryptedSecrets = [];
  });

  it("never decrypts an observational account's empty secret — not once, not per row", async () => {
    await openAccountStep({
      current,
      candidates: [observed, legacyObserved, derived],
      probeDecrypt,
    });

    // The pass has to have RUN for a zero-call claim to mean anything: the
    // seed-derived candidate is the proof that it did.
    await waitFor(() => expect(decryptedSecrets).toContain(derived.secret));

    expect(decryptedSecrets).not.toContain(observed.secret);
    expect(decryptedSecrets).not.toContain("");
    expect(decryptedSecrets).toEqual([derived.secret]);
  });

  it("does not offer an observational account as a prime candidate, and never calls its codex corrupted", async () => {
    await openAccountStep({
      current,
      candidates: [observed, legacyObserved, derived],
      probeDecrypt,
    });

    // Option 2 renders at all because the seed-derived candidate is there —
    // so an absent observational row is an EXCLUSION, not an empty page.
    await screen.findByTestId("legacy-prime-migration-account-option-existing");
    await waitFor(() => expect(row(derived.id)).not.toBeNull());

    expect(row(observed.id)).toBeNull();
    expect(row(legacyObserved.id)).toBeNull();

    // The user-visible half of the defect: the words the wizard put on
    // screen about a codex that is in perfect order.
    const step = screen.getByTestId("legacy-prime-migration-account-option-existing");
    expect(step.textContent).not.toMatch(/corrupt/i);
    expect(step.textContent).not.toMatch(/WatchedAccount/);
  });
});
