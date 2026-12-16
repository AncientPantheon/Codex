/**
 * Settings info/account cards specs (Phase 15, T15.1):
 * <CodexInfoCard>, <ChangePasswordCard>, <DownloadCodexCard>.
 *
 * Token-styled, Redux-free ports of OuronetUI's CodexInfoSection + the
 * Change-Password / Download cards from settings.tsx. State flows strictly
 * through the package hooks over a mounted <CodexProvider> (Phase-14 harness:
 * wait for useCodex().isReady before seeding). Re-encryption (change-password)
 * and the actual download trigger are consumer-supplied seams — the cards
 * delegate, they do not own that logic.
 */

import { describe, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex } from "@ancientpantheon/codex-ouronet/hooks";
import { useCodexStore } from "@ancientpantheon/codex-ouronet/provider";
import { CODEX_PACKAGE_VERSION_OUTPUT } from "@ancientpantheon/codex-core";
import {
  CodexInfoCard,
  ChangePasswordCard,
  DownloadCodexCard,
} from "@ancientpantheon/codex-ouronet/ui";
import type { ICodexIdentity } from "@ancientpantheon/codex-ouronet/types";
import type { CodexStoreState } from "@ancientpantheon/codex-ouronet/state";
// Namespace import so `vi.spyOn(stoaCrypto, "smartDecrypt")` below can spy the
// real decrypt path without replacing it — same pattern already used in
// tests/codex-identity-dictionary-badges.test.ts.
import * as stoaCrypto from "@stoachain/stoa-core/crypto";

const PW = "a-throwaway-dev-password";

/** Minimal fresh-kickstart-shaped fixture: 1 prime seed/3 accounts, 1 prime
 *  ouro account, 1 prime arweave seed, zero pure keys, zero of everything
 *  else — mirrors classify-codex-inventory.test.ts's own `baseState()` so the
 *  card's barebone/enriched assertions are driven by real fixture shapes, not
 *  hand-waved placeholders. */
function barebonePrimeFixture(): Pick<
  CodexStoreState,
  | "kadenaSeeds"
  | "arweaveSeeds"
  | "foreignKeys"
  | "pureKeypairs"
  | "ouroAccounts"
  | "addressBook"
  | "watchList"
  | "consumerSettings"
> {
  return {
    kadenaSeeds: [
      {
        id: "seed-prime",
        seedType: "koala",
        version: "1",
        index: 0,
        secret: "ciphertext",
        main: "k:prime",
        createdAt: "2026-12-16T00:00:00.000Z",
        isPrime: true,
        accounts: [
          { index: 0, publicKey: "pub-0", derivationPath: "m/44'/626'/0'/0/0" },
          { index: 1, publicKey: "pub-1", derivationPath: "m/44'/626'/0'/0/1" },
          { index: 2, publicKey: "pub-2", derivationPath: "m/44'/626'/0'/0/2" },
        ],
      },
    ],
    arweaveSeeds: [
      {
        id: "arweave-seed-prime",
        secret: "ciphertext",
        createdAt: "2026-12-16T00:00:00.000Z",
        isPrime: true,
      },
    ],
    foreignKeys: [],
    pureKeypairs: [],
    ouroAccounts: [
      {
        id: "ouro-prime",
        version: "1",
        isSmart: false,
        address: "k:prime",
        guard: null,
        stoaChainLedger: "k:prime",
        publicKey: "pub-prime",
        secret: "ciphertext",
        backup: "ciphertext",
        isPrime: true,
      },
    ],
    addressBook: [],
    watchList: [],
    consumerSettings: {},
  };
}

const fullIdentity = (
  overrides: Partial<ICodexIdentity> = {},
): ICodexIdentity => ({
  formatted: "₱.STANDARD:Π.SMART",
  standardPublicKey: "STANDARD",
  smartPublicKey: "SMART",
  encryptedSeedWords: "enc-seed-words",
  encryptedStandardBitstring: "enc-std-bits",
  encryptedSmartBitstring: "enc-smart-bits",
  encryptedStandardBase10: "enc-std-b10",
  encryptedSmartBase10: "enc-smart-b10",
  encryptedStandardBase49: "enc-std-b49",
  encryptedSmartBase49: "enc-smart-b49",
  totalWordCount: 6,
  splitIndex: 3,
  createdAt: "2026-05-29T00:00:00.000Z",
  ...overrides,
});

function ReadyGate() {
  const { isReady } = useCodex();
  return <span data-testid="ready">{isReady ? "yes" : "no"}</span>;
}

// Exposes the per-mount store so a test can seed slices directly (the cards
// read counts/secrets from the store; there is no add-seed form here).
let capturedStore: ReturnType<typeof useCodexStore> | null = null;
function StoreGrabber() {
  capturedStore = useCodexStore();
  return null;
}

async function renderUnder(node: React.ReactNode) {
  const adapter = new MemoryCodexAdapter("dev");
  const utils = render(
    <CodexProvider adapter={adapter}>
      <ReadyGate />
      <StoreGrabber />
      {node}
    </CodexProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId("ready").textContent).toBe("yes"),
  );
  return utils;
}

describe("<CodexInfoCard>", () => {
  it("renders live counts derived from the codex state so a seeded codex shows its seed/account totals", async () => {
    await renderUnder(<CodexInfoCard />);

    // Seed one kadena seed + two address-book entries (one ouronet, one stoa).
    await act(async () => {
      capturedStore!.setState({
        kadenaSeeds: [
          {
            id: "s1",
            seedType: "koala",
            version: "1",
            index: 0,
            secret: "enc-secret",
            main: "k:abc",
            createdAt: new Date().toISOString(),
            accounts: [],
          },
        ],
        addressBook: [
          {
            id: "a1",
            name: "Ouro",
            address: "Ѻ.x",
            type: "ouronet",
            createdAt: "t",
            updatedAt: "t",
          },
          {
            id: "a2",
            name: "Stoa",
            address: "k:y",
            type: "stoa",
            createdAt: "t",
            updatedAt: "t",
          },
        ],
      });
    });

    // Count rows are keyed by their label; the value cell carries a stable
    // testid so the assertion pins the number, not incidental copy.
    // "info-seeds" (the old total-kadenaSeeds row) and "info-ab-stoa" (the
    // old inline-filtered Address Book/Stoa row) no longer exist — T4
    // replaced the inline counting with `classifyCodexInventory`'s
    // breakdown; the Chainweb Address Book count now lives under
    // "info-ab-chainweb" (renamed, same underlying `type === "stoa"` filter,
    // now sourced from the classifier).
    expect(screen.getByTestId("info-ab-ouronet").textContent).toBe("1");
    expect(screen.getByTestId("info-ab-chainweb").textContent).toBe("1");
  });

  it("shows the device variant from the codex so the user can tell which device last wrote", async () => {
    await renderUnder(<CodexInfoCard />);
    // MemoryCodexAdapter("dev") → lastUpdatedDevice is "dev".
    expect(screen.getByTestId("info-device").textContent).toBe("dev");
  });

  it("shows the Codex Form product version, SEPARATE from the raw Schema Version counter (owner ruling, 2026-09-26)", async () => {
    await renderUnder(<CodexInfoCard />);
    // "Codex Form" is CODEX_PACKAGE_VERSION_OUTPUT (a new, cosmetic, additive
    // constant) — NOT a repurposing of schemaVersion, which stays whatever
    // the adapter's real migration counter says (0 for a fresh
    // MemoryCodexAdapter codex — see state/migrations.ts's own doc comment
    // for why these two rows are deliberately different fields).
    expect(screen.getByTestId("info-form-version").textContent).toBe("1.0.0");
    expect(screen.getByTestId("info-schema").textContent).toBe("0");
  });

  // docs/work/codex-shape-version-stamp (Topic 1, T4): "Codex Form" is now
  // TWO distinct rows — "Codex Shape" (the REAL per-codex
  // `Codex_Shape_Version`, driven by the migration engine, per codex
  // instance) and "Codex Package" (the renamed, still-global,
  // never-per-codex build constant). Before this change both questions
  // were answered by one row, which is exactly how the owner ended up
  // seeing "v1.0.0" on every codex regardless of its real age — these two
  // tests pin that the rows are sourced independently so a future
  // divergence between the two values (the whole point of the field) is
  // actually caught, not silently papered over because both happen to read
  // "1.0.0" today.
  it("shows Codex Shape (the real per-codex value) and Codex Package (the build constant) as two independently-sourced rows", async () => {
    await renderUnder(<CodexInfoCard />);
    await act(async () => {
      capturedStore!.setState({ Codex_Shape_Version: "1.0.0" });
    });

    expect(screen.getByText("Codex Shape")).toBeTruthy();
    expect(screen.getByTestId("info-shape-version").textContent).toBe(
      "v1.0.0",
    );

    expect(screen.getByText("Codex Package")).toBeTruthy();
    expect(screen.getByTestId("info-form-version").textContent).toBe(
      CODEX_PACKAGE_VERSION_OUTPUT,
    );
  });

  it("shows Codex Shape as Unversioned for a codex with no Codex_Shape_Version, while Codex Package keeps showing the real build constant unaffected", async () => {
    await renderUnder(<CodexInfoCard />);
    // A fresh MemoryCodexAdapter("dev") with no kickstartCodex run leaves
    // Codex_Shape_Version at its default `undefined` — the "legacy/imported
    // codex" case this field's whole design exists to detect honestly,
    // never silently stamped as current.
    expect(screen.getByTestId("info-shape-version").textContent).toBe(
      "Unversioned",
    );
    expect(screen.getByTestId("info-form-version").textContent).toBe(
      CODEX_PACKAGE_VERSION_OUTPUT,
    );
  });

  it("breaks down the 3 supported blockchains (owner ruling, 2026-09-26: Arweave, Stoa-Chainweb, Kadena-Chainweb)", async () => {
    await renderUnder(<CodexInfoCard />);
    expect(screen.getByTestId("info-chains-count").textContent).toBe("3");
    expect(screen.getByTestId("info-chain-arweave").textContent).toBe("Supported");
    expect(screen.getByTestId("info-chain-stoa-chainweb").textContent).toBe("Supported");
    expect(screen.getByTestId("info-chain-kadena-chainweb").textContent).toBe("Supported");
  });

  // docs/work/codex-info-barebone-enriched (T4): the card now renders from
  // `classifyCodexInventory` instead of counting inline, so a freshly
  // kickstarted codex (system-created material only) must read "Barebone"
  // and show the explicit "nothing extra" state — catches a regression where
  // the Enriched paragraph's empty-state collapsing logic drifts from the
  // classifier's own `classification` field.
  it("shows Barebone with the explicit 'nothing extra' row for a fresh system-created-only fixture", async () => {
    await renderUnder(<CodexInfoCard />);
    await act(async () => {
      capturedStore!.setState(barebonePrimeFixture());
    });

    expect(screen.getByTestId("info-classification").textContent).toBe(
      "Barebone",
    );
    expect(screen.getByTestId("info-enriched-empty")).toBeTruthy();
    expect(screen.queryByTestId("info-enriched-pure-keys")).toBeNull();

    // The three barebone rows, pinned to `barebonePrimeFixture()`'s real
    // shape (1 prime ouro account, the prime seed's 3 accounts, zero
    // Arweave foreign-key entries) — these testids had zero assertions
    // anywhere in this file, letting the barebone counts silently drift
    // from classifyCodexInventory's own arithmetic.
    expect(screen.getByTestId("info-barebone-ouronet").textContent).toBe("1");
    expect(screen.getByTestId("info-barebone-chainweb-keys").textContent).toBe(
      "3",
    );
    expect(screen.getByTestId("info-barebone-arweave").textContent).toBe("0");
  });

  // The owner's own complaint about the pre-chaptered layout: "so many
  // fields, one under the other, it's easy to lose track." Each named
  // section must render its own header, in order, so the General/
  // Classification/Barebone/Enriched/Watched/Address Book/App Data/
  // Blockchains Supported groups are visually distinguishable rather than
  // one undifferentiated list of rows.
  it("chapters the card into named sections with their own headers, in order", async () => {
    await renderUnder(<CodexInfoCard />);
    await act(async () => {
      capturedStore!.setState(barebonePrimeFixture());
    });

    const sections = [
      ["info-section-general", "General"],
      ["info-section-classification", "Classification"],
      ["info-section-barebone", "Barebone"],
      ["info-section-enriched", "Enriched"],
      ["info-section-watched", "Watched"],
      ["info-section-address-book", "Address Book"],
      ["info-section-app-data", "App Data"],
      ["info-section-blockchains", "Blockchains Supported"],
    ] as const;

    for (const [testId, label] of sections) {
      expect(screen.getByTestId(testId).textContent).toBe(label);
    }

    // Order matters as much as presence — a reader scans top to bottom.
    const root = screen.getByTestId("info-section-general").parentElement!;
    const headerTestIds = Array.from(
      root.querySelectorAll('[data-testid^="info-section-"]'),
    ).map((el) => el.getAttribute("data-testid"));
    expect(headerTestIds).toEqual(sections.map(([testId]) => testId));
  });

  // Catches a regression where user-added material (anything beyond the
  // system-created baseline) fails to flip the headline label, or where the
  // "nothing extra" row keeps showing alongside real non-zero enriched rows.
  it("flips to Enriched and swaps the 'nothing extra' row for real rows when a non-structural pure key is added", async () => {
    await renderUnder(<CodexInfoCard />);
    const fixture = barebonePrimeFixture();
    await act(async () => {
      capturedStore!.setState({
        ...fixture,
        pureKeypairs: [
          {
            id: "pure-1",
            publicKey: "a".repeat(64),
            encryptedPrivateKey: "ciphertext",
            createdAt: "2026-12-16T00:00:00.000Z",
          },
        ],
      });
    });

    expect(screen.getByTestId("info-classification").textContent).toBe(
      "Enriched",
    );
    expect(screen.queryByTestId("info-enriched-empty")).toBeNull();
    expect(screen.getByTestId("info-enriched-pure-keys").textContent).toBe(
      "1",
    );
  });

  // Catches a regression where any of these six "extra" enriched rows (an
  // owned-extra Ouronet account, an observational Ouronet account, an extra
  // Chainweb seed + its own seed-based keys, an extra Arweave seed, and an
  // extra, non-prime-provenanced Arweave foreign-key entry) fails to render
  // its real classifyCodexInventory count — these testids had zero
  // assertions anywhere in this file before this test.
  it("renders the real enriched counts for an extra owned/observational Ouronet account, an extra chainweb seed and its keys, an extra arweave seed, and an extra arweave account", async () => {
    await renderUnder(<CodexInfoCard />);
    const fixture = barebonePrimeFixture();
    await act(async () => {
      capturedStore!.setState({
        ...fixture,
        kadenaSeeds: [
          ...fixture.kadenaSeeds,
          {
            id: "seed-extra",
            seedType: "koala",
            version: "1",
            index: 1,
            secret: "ciphertext",
            main: "k:extra",
            createdAt: "2026-12-16T00:00:00.000Z",
            isPrime: false,
            accounts: [
              { index: 0, publicKey: "extra-pub-0", derivationPath: "m/44'/626'/1'/0/0" },
              { index: 1, publicKey: "extra-pub-1", derivationPath: "m/44'/626'/1'/0/1" },
            ],
          },
        ],
        arweaveSeeds: [
          ...fixture.arweaveSeeds,
          {
            id: "arweave-seed-extra",
            secret: "ciphertext",
            createdAt: "2026-12-16T00:00:00.000Z",
            isPrime: false,
          },
        ],
        foreignKeys: [
          {
            id: "fk-extra",
            chainId: "arweave:mainnet",
            encryptedKeyfile: "ciphertext",
            seedId: "arweave-seed-extra",
            index: 0,
          },
        ],
        ouroAccounts: [
          ...fixture.ouroAccounts,
          {
            id: "ouro-extra-owned",
            version: "1",
            isSmart: false,
            address: "k:extra-owned",
            guard: null,
            stoaChainLedger: "k:extra-owned",
            publicKey: "pub-extra-owned",
            secret: "ciphertext",
            backup: "ciphertext",
            isPrime: false,
          },
          {
            id: "ouro-extra-observational",
            version: "1",
            isSmart: false,
            address: "k:watched",
            guard: null,
            stoaChainLedger: null,
            publicKey: "pub-watched",
            secret: "",
            backup: "",
            isObservational: true,
          },
        ],
      });
    });

    expect(screen.getByTestId("info-classification").textContent).toBe(
      "Enriched",
    );
    expect(screen.getByTestId("info-enriched-ouronet-extra").textContent).toBe(
      "1",
    );
    expect(
      screen.getByTestId("info-enriched-ouronet-observational").textContent,
    ).toBe("1");
    expect(
      screen.getByTestId("info-enriched-chainweb-seeds").textContent,
    ).toBe("1");
    expect(
      screen.getByTestId("info-enriched-arweave-seeds").textContent,
    ).toBe("1");
    // The extra seed's own 2 accounts (seed-based chainweb keys beyond the
    // prime seed's 3, which stay under `info-barebone-chainweb-keys`).
    expect(
      screen.getByTestId("info-enriched-chainweb-keys").textContent,
    ).toBe("2");
    expect(
      screen.getByTestId("info-enriched-arweave-accounts").textContent,
    ).toBe("1");
  });

  // Dictionary badges (T1) are a cached field, never re-decrypted on render —
  // this is the whole point of caching them. A regression here would mean
  // every mount of the Codex Info card silently re-decrypts the Master Seed.
  it("renders a cached Koala badge (no Chainweaver badge) from codexIdentity.masterSeedDictionaries without decrypting again", async () => {
    await renderUnder(<CodexInfoCard />);
    const decryptSpy = vi.spyOn(stoaCrypto, "smartDecrypt");
    decryptSpy.mockClear();

    await act(async () => {
      capturedStore!.getState().actions.authenticate(PW);
      capturedStore!.setState({
        codexIdentity: fullIdentity({
          masterSeedDictionaries: { koala: true, chainweaver: false },
        }),
      });
    });

    expect(screen.getByTestId("info-master-seed-badges").textContent).toContain(
      "Koala",
    );
    expect(
      screen.getByTestId("info-master-seed-badges").textContent,
    ).not.toContain("Chainweaver");
    expect(decryptSpy).not.toHaveBeenCalled();

    decryptSpy.mockRestore();
  });

  // The badge-computing action decrypts the Master Seed, which requires the
  // cached password. A regression that fires it while locked would either
  // throw or silently decrypt with no password — this pins that it simply
  // never gets called while `isLocked`.
  it("never calls ensureMasterSeedDictionaryBadge while the codex is locked", async () => {
    await renderUnder(<CodexInfoCard />);
    expect(capturedStore!.getState().locked).toBe(true);

    const badgeSpy = vi.spyOn(
      capturedStore!.getState().actions,
      "ensureMasterSeedDictionaryBadge",
    );

    await act(async () => {
      capturedStore!.setState({
        codexIdentity: fullIdentity(),
      });
    });

    expect(badgeSpy).not.toHaveBeenCalled();
    badgeSpy.mockRestore();
  });

  // Regression for the badge-fetch effect's dependency array: `identity` is
  // read in the effect body but (before this fix) was missing from the deps
  // list. Unlock FIRST (identity still absent — the effect runs but the
  // `identity` guard blocks it), THEN let `identity` newly appear while
  // `isLocked`/`masterSeedDictionaries` stay at the values they already
  // settled on (false / undefined, both unchanged by this second update).
  // With `identity` missing from the deps array neither listed dependency
  // changes on this second update, so the effect would never re-run and the
  // badge would never be fetched until the next lock/unlock cycle.
  it("re-fires the badge-fetch effect when identity newly appears after the codex is already unlocked", async () => {
    await renderUnder(<CodexInfoCard />);

    await act(async () => {
      capturedStore!.getState().actions.authenticate(PW);
    });
    expect(capturedStore!.getState().locked).toBe(false);

    const badgeSpy = vi.spyOn(
      capturedStore!.getState().actions,
      "ensureMasterSeedDictionaryBadge",
    );

    await act(async () => {
      // `fullIdentity()` carries no `masterSeedDictionaries` — it stays
      // `undefined` both before and after this update, so only `identity`
      // itself transitions (undefined -> object).
      capturedStore!.setState({ codexIdentity: fullIdentity() });
    });

    expect(badgeSpy).toHaveBeenCalled();
    badgeSpy.mockRestore();
  });

  // Address Book has four distinct entry types but the pre-T4 card only ever
  // showed two of them, blended; Watched similarly only showed one combined
  // total. This pins all seven real per-type counts so a regression that
  // merges or drops a type is caught immediately.
  it("renders exact per-type counts for all four Address Book rows and all three Watched rows", async () => {
    await renderUnder(<CodexInfoCard />);
    await act(async () => {
      capturedStore!.setState({
        addressBook: [
          { id: "ab1", name: "a", address: "addr1", type: "ouronet", createdAt: "t", updatedAt: "t" },
          { id: "ab2", name: "b", address: "addr2", type: "ouronet", createdAt: "t", updatedAt: "t" },
          { id: "ab3", name: "c", address: "tag", type: "stoic-tag", createdAt: "t", updatedAt: "t" },
          { id: "ab4", name: "d", address: "addr4", type: "stoa", createdAt: "t", updatedAt: "t" },
          { id: "ab5", name: "e", address: "addr5", type: "arweave", createdAt: "t", updatedAt: "t" },
          { id: "ab6", name: "f", address: "addr6", type: "arweave", createdAt: "t", updatedAt: "t" },
          { id: "ab7", name: "g", address: "addr7", type: "arweave", createdAt: "t", updatedAt: "t" },
        ],
        watchList: [
          { id: "w1", label: "a", address: "addr1", type: "ouronet", createdAt: "t" },
          { id: "w2", label: "b", address: "addr2", type: "stoa", createdAt: "t" },
          { id: "w3", label: "c", address: "addr3", type: "arweave", createdAt: "t" },
        ],
      });
    });

    expect(screen.getByTestId("info-ab-ouronet").textContent).toBe("2");
    expect(screen.getByTestId("info-ab-stoic-tags").textContent).toBe("1");
    expect(screen.getByTestId("info-ab-chainweb").textContent).toBe("1");
    expect(screen.getByTestId("info-ab-arweave").textContent).toBe("3");

    expect(screen.getByTestId("info-watched-ouronet").textContent).toBe("1");
    expect(screen.getByTestId("info-watched-chainweb").textContent).toBe("1");
    expect(screen.getByTestId("info-watched-arweave").textContent).toBe("1");
  });

  // `consumerSettings` is real, per-app-keyed data that was invisible in the
  // UI before this topic (design.md's problem statement) — this pins that
  // the count is read live off the store, not hardcoded.
  it("shows the App Data row as 'N Apps data stored' for two consumerSettings keys", async () => {
    await renderUnder(<CodexInfoCard />);
    await act(async () => {
      capturedStore!.setState({
        consumerSettings: {
          OuronetUI: {
            consumerName: "OuronetUI",
            consumerVersion: "1.0.0",
            schemaVersion: 1,
            settings: {},
            lastUpdatedAt: "t",
          },
          AncientHoldings: {
            consumerName: "AncientHoldings",
            consumerVersion: "2.0.0",
            schemaVersion: 1,
            settings: {},
            lastUpdatedAt: "t",
          },
        },
      });
    });

    expect(screen.getByTestId("info-app-data").textContent).toBe(
      "2 Apps data stored",
    );
  });
});

describe("<ChangePasswordCard>", () => {
  it("delegates the new password to onChangePassword only after current/new/confirm validate", async () => {
    const onChangePassword = vi.fn().mockResolvedValue(undefined);
    await renderUnder(
      <ChangePasswordCard onChangePassword={onChangePassword} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /change password/i }));

    // Exact strings, not regexes: `ChangePasswordCard` (2026-10-15, FIX
    // password-visibility-toggle) now also renders a per-field show/hide
    // toggle button whose OWN aria-label ("Show current password" etc.)
    // substring-matches these same broad `/current password/i`-style
    // regexes, making the lookup ambiguous. The field's own aria-label is
    // the exact string "Current password" — pin to that instead.
    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "old-pass-1" },
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "brand-new-pass" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "brand-new-pass" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^submit/i }));

    // The card hands the exact pair to the consumer seam — it does NOT
    // re-encrypt itself. `ChangePasswordCard` (2026-10-15, FIX
    // progress-reporting) now always passes a second `onProgress` callback
    // argument alongside the payload — this seam doesn't use it, but the
    // mock call now has 2 arguments instead of 1.
    await waitFor(() =>
      expect(onChangePassword).toHaveBeenCalledWith(
        {
          currentPassword: "old-pass-1",
          newPassword: "brand-new-pass",
        },
        expect.any(Function),
      ),
    );
  });

  it("blocks submit when the confirmation does not match so a typo never reaches the seam", async () => {
    const onChangePassword = vi.fn().mockResolvedValue(undefined);
    await renderUnder(
      <ChangePasswordCard onChangePassword={onChangePassword} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /change password/i }));
    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "old" },
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "aaaaaaaa" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "bbbbbbbb" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^submit/i }));

    expect(onChangePassword).not.toHaveBeenCalled();
    expect(screen.getByText(/do not match/i)).toBeTruthy();
  });
});

describe("<DownloadCodexCard>", () => {
  it("invokes useCodexBackup().downloadAsJson when the user clicks Download", async () => {
    // jsdom lacks URL.createObjectURL; stub it so the real hook path runs.
    const createObjectURL = vi.fn(() => "blob:codex");
    const revokeObjectURL = vi.fn();
    window.URL.createObjectURL =
      createObjectURL as unknown as typeof window.URL.createObjectURL;
    window.URL.revokeObjectURL =
      revokeObjectURL as unknown as typeof window.URL.revokeObjectURL;

    await renderUnder(<DownloadCodexCard />);
    fireEvent.click(screen.getByRole("button", { name: /download/i }));

    // The blob URL is only created when downloadAsJson actually runs — proves
    // the card is wired to the backup hook, not a no-op.
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  });
});
