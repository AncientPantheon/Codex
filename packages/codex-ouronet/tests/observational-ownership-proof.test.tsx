/**
 * Ownership proofs, reveal modals and the seed pickers against a KEYLESS
 * account (design H4 + H6, plan T7).
 *
 * The one defect behind every case here: `smartDecrypt("")` THROWS, and what
 * it throws is a crypto-library error that every surface downstream renders
 * as "wrong password" or "could not decrypt the secret". Both are alarming
 * and neither is true — an observational account was added by address and
 * never had a secret to begin with. So the rule is not "handle the error
 * better", it is NEVER REACH THE DECRYPT: each surface asks
 * `canProveOwnership` first.
 *
 * That is why the proof specs assert on the `smartDecrypt` SPY's call count
 * rather than only on the rendered sentence. A surface that decrypted,
 * caught the throw and printed the right words would satisfy a
 * message-only assertion while still being the bug: it would still be
 * deriving a 600k-iteration PBKDF2 key for an empty string, and the sentence
 * would be a rescue rather than a refusal.
 */

import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

/** The REAL `smartDecrypt`, behind a spy. Partial-mocked (everything else in
 *  the crypto module stays real: the store, the modals and the fixtures here
 *  all encrypt for real) so a "never called" assertion is measurable without
 *  weakening any other path. */
const { decryptSpy } = vi.hoisted(() => ({ decryptSpy: vi.fn() }));
vi.mock("@stoachain/stoa-core/crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("@stoachain/stoa-core/crypto")>();
  decryptSpy.mockImplementation(real.smartDecrypt);
  return { ...real, smartDecrypt: decryptSpy };
});

import { Apollo } from "@ouronet/dalos-crypto/registry";
import { encryptStringV2 } from "@stoachain/stoa-core/crypto";
import {
  autoSignApolloChallenge,
  buildApolloOwnershipMessage,
} from "@ancientpantheon/codex-ouronet/apollo-verify";
import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useOuroAccounts } from "@ancientpantheon/codex-ouronet/hooks";
import { canProveOwnership } from "../src/accounts/accountControl.js";
import { AccountSeedRevealModal } from "../src/ui/internal/AccountSeedRevealModal.js";
import { ViewSeedModal } from "../src/ui/internal/ViewSeedModal.js";
import { ApolloVerifyView } from "../src/apollo-verify/ApolloVerifyView.js";
import { CreateStoaChainSeedModal } from "../src/ui/internal/CreateStoaChainSeedModal.js";
import { classifyDecryptFailure, describeAbsentSecret } from "../src/ui/internal/decryptFailure.js";
import type { IOuroAccount } from "../src/types/entities.js";

const PASSWORD = "observational-ownership-proof-test-pw";
/** Real PBKDF2-600k derivations (an encrypt plus a decrypt per case) run past
 *  vitest's 5s default — same convention as `ui-seed-reveal-modal`. */
const CRYPTO_TIMEOUT = 60_000;
const APOLLO_WORDS = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"];
const NONCE = "observational-proof-nonce";
const RP = "pythia.ancientholdings.eu";

/** A seed-derived DALOS account. `secret` is REAL ciphertext unless a case
 *  deliberately empties it. */
function seedDerived(over: Partial<IOuroAccount> & { id: string }): IOuroAccount {
  return {
    name: "Derived Account",
    version: "1.0",
    isSmart: false,
    address: "Ѻ.derived-address",
    guard: null,
    stoaChainLedger: null,
    publicKey: "p".repeat(64),
    secret: "ciphertext",
    backup: "backup-ciphertext",
    ...over,
  };
}

/** An account as the add-by-address flow persists it (design D5: the three
 *  secret-bearing fields are EMPTY STRINGS, not absent). */
function observational(over: Partial<IOuroAccount> & { id: string }): IOuroAccount {
  return {
    ...seedDerived({ ...over, id: over.id }),
    name: over.name ?? "Observed Account",
    address: over.address ?? "Ѻ.observed-address",
    secret: "",
    backup: "",
    publicKey: "",
    isObservational: true,
    ...over,
  };
}

/** A REAL Apollo account whose `secret` decrypts to the bitstring
 *  `signApolloOwnership` re-derives from — the same fixture shape
 *  `apollo-verify-auto-sign.test.ts` builds, so the proof is verified against
 *  the curve rather than against our own assumptions. */
async function apolloAccount(
  id: string,
  words: string[],
): Promise<{ account: IOuroAccount; publicKey: string }> {
  const full = Apollo.generateFromSeedWords(words);
  return {
    account: {
      ...seedDerived({ id }),
      name: "Provable Apollo",
      address: full.standardAddress,
      publicKey: full.keyPair.publ,
      secret: await encryptStringV2(full.privateKey.bitString, PASSWORD),
      originMode: "bitString",
      originCurve: "apollo",
    },
    publicKey: full.keyPair.publ,
  };
}

/** Puts accounts in the real store, the way the sibling modal specs do —
 *  these surfaces read `useOuroAccounts()`, not props. */
function Seeder({ accounts }: { accounts: IOuroAccount[] }): null {
  const { addAccount } = useOuroAccounts();
  const { isReady } = useCodex();
  React.useEffect(() => {
    if (!isReady) return;
    accounts.forEach((a) => void addAccount(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);
  return null;
}

beforeEach(() => {
  // `mockClear`, never `mockReset`: the real implementation installed in the
  // module factory must survive between cases.
  decryptSpy.mockClear();
});

describe("canProveOwnership", () => {
  // The primitive's whole job: answer before anyone decrypts.
  it("is false for an observational account and true for a seed-derived one", () => {
    expect(canProveOwnership(observational({ id: "obs" }))).toBe(false);
    expect(canProveOwnership(seedDerived({ id: "own" }))).toBe(true);
  });

  // The flag DOMINATES. An observational row that somehow carries bytes in
  // `secret` (a hand-edited codex, a consumer that wrote its own add-by-
  // address flow) must still not be offered as provable: those bytes were
  // never derived from this account's key material, so a "proof" built from
  // them would be a false claim of ownership, not a decrypt failure.
  it("stays false for an observational account even when its secret is non-empty", () => {
    expect(canProveOwnership(observational({ id: "obs", secret: "leftover-ciphertext" }))).toBe(false);
  });

  // The legacy key is the SAME hazard arriving through the other door (D2):
  // the consumer app shipped `isObserved` before the package had a flag, so
  // codices in the wild carry it and no `isObservational` at all.
  it("is false for a legacy isObserved: true entry", () => {
    expect(canProveOwnership({ ...seedDerived({ id: "legacy" }), isObserved: true })).toBe(false);
  });

  // Not only observational accounts are keyless: a seed-derived account can
  // legitimately have an empty `secret` (a row written before the secret was
  // sealed, a stripped export). `smartDecrypt("")` throws there too, so the
  // answer must be driven by the secret as well as the flag.
  it("is false for a seed-derived account with an empty secret", () => {
    expect(canProveOwnership(seedDerived({ id: "stripped", secret: "" }))).toBe(false);
  });

  // Every caller resolves its account with `.find(…)`, which yields
  // `undefined`; the active account is `null` until one is selected. A throw
  // here would take the calling surface down instead of refusing.
  it("answers false — never throws — for a null or undefined account", () => {
    expect(canProveOwnership(null)).toBe(false);
    expect(canProveOwnership(undefined)).toBe(false);
  });
});

/**
 * The SIXTH category in `decryptFailure.ts`'s taxonomy. The five existing
 * ones all describe something that went WRONG with a decrypt; this one
 * describes a decrypt that must never be attempted, and it exists so the two
 * reveal modals stop rendering a password failure for an account that never
 * had a secret.
 */
describe("describeAbsentSecret — the by-design sixth category", () => {
  const SUBJECT = "This account's secret";

  // The user-visible lie this whole category exists to stop: an
  // observational account's reveal rendering "wrong password" (
  // `AccountSeedRevealModal`) or "Could not decrypt the secret."
  // (`ViewSeedModal`). Both send the user hunting for a password that cannot
  // exist.
  it("names the by-design cause for an observational account and never implicates the password", () => {
    const failure = describeAbsentSecret(observational({ id: "obs" }), SUBJECT);

    expect(failure?.kind).toBe("no-secret");
    expect(failure?.message).toMatch(/added by address/i);
    expect(failure?.message).not.toMatch(/wrong password|incorrect password|different password/i);
    expect(failure?.message).not.toMatch(/could not be decrypted|could not decrypt/i);
  });

  // The honest wording for the OTHER keyless shape. A seed-derived account
  // with a stripped `secret` is equally undecryptable, but telling its owner
  // it "was added by address" is a second false claim — the row came from a
  // seed, and the missing bytes are a real (if unactionable) absence.
  it("does not claim an empty-secret seed-derived account was added by address", () => {
    const failure = describeAbsentSecret(seedDerived({ id: "stripped", secret: "" }), SUBJECT);

    expect(failure?.kind).toBe("no-secret");
    expect(failure?.message).not.toMatch(/added by address/i);
    expect(failure?.message).toMatch(/nothing stored|no secret/i);
  });

  // The five-way taxonomy must keep working: a surface that rendered the
  // by-design sentence unconditionally would bury every REAL wrong-password
  // failure behind "this account has no secret", which is the §5 defect
  // again with the opposite sign.
  it("answers null for an account that does have a secret, so the ordinary classifier still runs", () => {
    expect(describeAbsentSecret(seedDerived({ id: "own" }), SUBJECT)).toBeNull();
    // And the five existing kinds are untouched.
    expect(classifyDecryptFailure(new Error("boom"), SUBJECT).kind).toBe("unknown");
  });
});

/**
 * The two reveal modals. Both used to run `smartDecrypt(account.secret, …)`
 * unconditionally, so an observational account produced a crypto throw and
 * then — in `AccountSeedRevealModal` — the inline "the password this codex
 * currently holds could not decrypt this account" prompt, or — in
 * `ViewSeedModal` — "Could not decrypt the secret." A user looking at an
 * account they deliberately added by address was told their password or
 * their data was bad.
 */
describe("reveal modals on an account with no secret by design", () => {
  it("AccountSeedRevealModal says why there is nothing to reveal, never the wrong-password prompt, and never decrypts", async () => {
    render(
      <AccountSeedRevealModal
        open
        onClose={() => {}}
        account={observational({ id: "obs", name: "Observed Account" })}
        getPassword={() => PASSWORD}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/added by address/i)).toBeTruthy();
    });
    // The two states this replaces: the inline unlock prompt (whose "wrong"
    // message blames the password) and a rendered reveal.
    expect(screen.queryByTestId("wizard-unlock-prompt")).toBeNull();
    expect(screen.queryByText("BitString")).toBeNull();
    // The load-bearing assertion: refused BEFORE the decrypt. Asserting only
    // on the sentence would pass for an implementation that still threw a
    // PBKDF2 derivation at an empty string and caught it.
    expect(decryptSpy).toHaveBeenCalledTimes(0);
  });

  it("ViewSeedModal says why there is nothing to reveal, never \"Could not decrypt the secret.\", and never decrypts", async () => {
    render(
      <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
        <ViewSeedModal
          isOpen
          onClose={() => {}}
          account={observational({ id: "obs", name: "Observed Account" })}
          name="Observed Account"
        />
      </CodexProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/added by address/i)).toBeTruthy();
    });
    expect(document.body.textContent).not.toContain("Could not decrypt the secret.");
    // Nor the locked prompt: a password would not help, so asking for one is
    // its own false promise.
    expect(document.body.textContent).not.toMatch(/enter your password to reveal/i);
    expect(decryptSpy).toHaveBeenCalledTimes(0);
  });
});

/**
 * The headless Automaton proof. It reads a whole snapshot's `ouroAccounts`
 * and resolves ONE row by address — so a keyless row in that array is both a
 * skip case and (when it shares an address) an identity-SHADOWING bug the
 * design records as real today, not hypothetical: `.find(a => a.address ===
 * …)` returns whichever sorts first, and the keyless twin breaks a proof
 * that has real key material one row down.
 */
describe("autoSignApolloChallenge with keyless rows in the snapshot", () => {
  it("still returns the seed-derived proof when a keyless account sits beside it", { timeout: CRYPTO_TIMEOUT }, async () => {
    const { account, publicKey } = await apolloAccount("provable", APOLLO_WORDS);
    const snapshot = {
      ouroAccounts: [observational({ id: "obs", address: "Ѻ.watched-elsewhere" }), account],
    };

    const proof = await autoSignApolloChallenge(snapshot, PASSWORD, account.address, NONCE, RP);

    expect(proof.apollo).toBe(account.address);
    expect(
      Apollo.verify?.(proof.sig, buildApolloOwnershipMessage(account.address, NONCE, RP), publicKey),
    ).toBe(true);
  });

  // The shadowing bug, measured: the keyless twin is at index 0, so today's
  // `.find` picks it and `smartDecrypt("")` throws — losing a proof the
  // codex can perfectly well produce from the row below.
  it("resolves the PROVABLE row when a keyless twin of the same address sorts first", { timeout: CRYPTO_TIMEOUT }, async () => {
    const { account, publicKey } = await apolloAccount("provable", APOLLO_WORDS);
    const snapshot = {
      ouroAccounts: [observational({ id: "obs-twin", address: account.address }), account],
    };

    const proof = await autoSignApolloChallenge(snapshot, PASSWORD, account.address, NONCE, RP);

    expect(
      Apollo.verify?.(proof.sig, buildApolloOwnershipMessage(account.address, NONCE, RP), publicKey),
    ).toBe(true);
  });

  // When the ONLY row for the requested address is keyless there is no proof
  // to give, and the Automaton operator must be able to tell this apart from
  // a bad machine password — which is exactly what `smartDecrypt("")`'s
  // `WrongPasswordError` would have told them.
  it("rejects with a sentence naming the account, and never decrypts, when every row for the address is keyless", async () => {
    const snapshot = { ouroAccounts: [observational({ id: "obs", address: "₱.observed-apollo" })] };

    await expect(
      autoSignApolloChallenge(snapshot, PASSWORD, "₱.observed-apollo", NONCE, RP),
    ).rejects.toThrow(/₱\.observed-apollo/);
    await expect(
      autoSignApolloChallenge(snapshot, PASSWORD, "₱.observed-apollo", NONCE, RP),
    ).rejects.toThrow(/added by address/i);
    expect(decryptSpy).toHaveBeenCalledTimes(0);
  });
});

/**
 * The interactive single-proof surface. A relying party deep-links with the
 * accounts it wants proven; the view signs whichever of them this codex
 * holds. An observational account IS held — it is in `ouroAccounts` and
 * shows in the selector — so it reached `smartDecrypt(acct.secret, password)`
 * at `ApolloVerifyView.tsx:80` and failed with a corruption error AFTER
 * prompting the user for their password.
 */
describe("ApolloVerifyView on an observational account", () => {
  const OBSERVED = "₱.observed-apollo";

  it("refuses with a sentence and never decrypts", async () => {
    render(
      <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
        <Seeder accounts={[observational({ id: "obs", address: OBSERVED })]} />
        <ApolloVerifyView search={`?accounts=${encodeURIComponent(OBSERVED)}&challenge=n1&rp=rp.example`} />
      </CodexProvider>,
    );

    // The view must recognise it as held first — otherwise this would pass
    // for the unrelated "not in this Codex" path.
    const signButton = await screen.findByRole("button", { name: /sign & verify \(1\)/i });
    // The refusal is stated up front, before the user commits to anything.
    expect(screen.getByText(/added by address/i)).toBeTruthy();

    fireEvent.click(signButton);

    // A REFUSAL, not a rescue: the error state the click produces names what
    // did not happen, which the up-front notice does not say.
    await waitFor(() => {
      expect(screen.getByText(/nothing was signed/i)).toBeTruthy();
    });
    // Refused BEFORE the decrypt: the sentence must be a refusal, not a
    // rescue of a thrown crypto error.
    expect(decryptSpy).toHaveBeenCalledTimes(0);
    // And the crypto library's own wording never reaches the page.
    expect(document.body.textContent).not.toMatch(/envelope|auth.?tag|AES/i);
  });
});

/**
 * The seed/encryption pickers (design H6). All three filter on
 * `(account.originMode ?? "seedWords") === "seedWords"`, so a MISSING
 * `originMode` reads as "has seed words" — which is right for a genuine
 * pre-stamp account and wrong for an observational one, which has no
 * `originMode` because it has no origin at all. Each picker then ran
 * `smartDecrypt(account.secret, …)` on `""` for whatever the user selected.
 *
 * Only `CreateStoaChainSeedModal` lives in this package; `ArweaveSeedsArea`
 * (codex-arweave) and `ForeignChainsWiring` (codex-playground) carry the
 * same predicate and are covered by their own packages' suites.
 */
describe("CreateStoaChainSeedModal's existing-account picker", () => {
  it("excludes an observational account while still offering a pre-stamp account that has no originMode", async () => {
    const stamped = seedDerived({
      id: "stamped",
      name: "Stamped Account",
      address: "Ѻ.stamped",
      originCurve: "dalos",
      originMode: "seedWords",
    });
    // The account the `?? "seedWords"` default exists FOR: written before
    // `originMode` was stamped, with real words behind its secret. It must
    // keep its place in the picker — excluding it would be a regression in
    // the opposite direction.
    const preStamp = seedDerived({
      id: "pre-stamp",
      name: "Pre-Stamp Account",
      address: "Ѻ.pre-stamp",
      originCurve: "dalos",
    });
    const observed = observational({ id: "obs", name: "Observed Account", address: "Ѻ.observed" });

    render(
      <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
        <Seeder accounts={[stamped, preStamp, observed]} />
        <CreateStoaChainSeedModal onClose={() => {}} />
      </CodexProvider>,
    );
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /stoa dalos/i }));
    fireEvent.click(screen.getByRole("button", { name: /use existing ouronet seed/i }));
    const listbox = await screen.findByRole("listbox", { name: /ouronet account/i });

    await waitFor(() => {
      expect(within(listbox).getByText("Stamped Account")).toBeTruthy();
    });
    expect(within(listbox).getByText("Pre-Stamp Account")).toBeTruthy();
    expect(within(listbox).queryByText("Observed Account")).toBeNull();
  });
});
