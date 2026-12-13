/**
 * `useCodexLifecycle` — the public surface for codex creation, now including
 * `resetCodex` (Gap 3 of the 2026-12-13 incident).
 *
 * `LocalStorageCodexAdapter.clearAll()` wipes all 19 persisted codex keys but
 * had NO production caller in any repo — tests only. The consumer app that
 * shipped the incident built a "new" codex by hand precisely because the
 * package exported no way to say "clear this device's codex first", so the
 * previous codex's pure keypairs (`BunnyRabit`, `WetWeasel`) and its
 * `uiSettings.observationalCodexId` toggle survived into it.
 *
 * What this would catch: the store action existing but never reaching the
 * package's public hook surface — the only thing a consumer can call. The
 * store's own behaviour (which slices empty, what the adapter holds
 * afterwards) is pinned in codex-ouronet's `state-reset-codex.test.ts`; this
 * spec is about the wiring, so it runs against an INJECTED fake store through
 * the provider's `createStore` seam rather than the real one — codex-ui holds
 * no store of its own, and a dist-built dependency would make the wiring
 * assertion depend on a build artifact.
 */

import * as React from "react";
import { describe, it, expect } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { create } from "zustand";

import { CodexProvider } from "../src/provider/index.js";
import type { CodexStore } from "../src/provider/index.js";
import { useCodexLifecycle, usePureKeypairs } from "../src/hooks/index.js";

/**
 * The narrowest store the provider + these two hooks actually touch. Its
 * `resetCodex` does what the real one does to the slice under observation —
 * empties it — so the spec asserts a consumer-visible effect rather than
 * merely that a function was handed along.
 */
function makeFakeStore() {
  return create(() => ({
    // Provider init-effect surface.
    schemaVersion: 1,
    dirty: false,
    // The slice under observation: the previous codex's residue.
    pureKeypairs: [
      {
        id: "bunny",
        label: "BunnyRabit",
        publicKey: "b".repeat(64),
        encryptedPrivateKey: "legacy-bunny-ciphertext",
        createdAt: "t",
      },
    ],
    actions: {
      init: async () => {},
      updateUiSettings: async () => {},
      clearDirty: () => {},
      addPureKeypair: async () => {},
      deletePureKeypair: async () => {},
      kickstartCodex: async () => ({}),
      recoverCodexFromMnemonic: async () => ({}),
      resetCodex: async () => {
        store.setState({ pureKeypairs: [] });
      },
    },
  }));
}

let store: ReturnType<typeof makeFakeStore>;

function mkWrapper() {
  return ({ children }: { children: React.ReactNode }) => (
    <CodexProvider
      createStore={() => store as unknown as CodexStore}
      adapter={{ name: "fake" } as never}
    >
      {children}
    </CodexProvider>
  );
}

describe("useCodexLifecycle — resetCodex", () => {
  it("exposes resetCodex, and calling it clears the codex the consumer is rendering", async () => {
    store = makeFakeStore();
    const wrapper = mkWrapper();
    const { result } = renderHook(
      () => ({ lifecycle: useCodexLifecycle(), pure: usePureKeypairs() }),
      { wrapper },
    );

    // The residue really is being rendered — the case is not vacuous.
    expect(result.current.pure.keypairs.map((k) => k.label)).toEqual(["BunnyRabit"]);
    expect(typeof result.current.lifecycle.resetCodex).toBe("function");

    await act(async () => {
      await result.current.lifecycle.resetCodex();
    });

    await waitFor(() => expect(result.current.pure.keypairs).toEqual([]));
  });
});
