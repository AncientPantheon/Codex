/**
 * `<ActiveWalletPicker>` must be reachable from the surface a CONSUMER can
 * actually import — not only from the private member package it is defined
 * in.
 *
 * ## The regression this exists for
 *
 * D7's header-selector grouping (observational accounts in their own
 * labelled `<optgroup>`) shipped inside
 * `codex-ui/src/components/ActiveWalletPicker.tsx` with a full green suite,
 * and was UNREACHABLE in the published artefact. `@ancientpantheon/codex-ui`
 * is `"private": true` and is bundled INTO `@ancientpantheon/codex`'s dist by
 * tsup, and the aggregator's exports map carries no `./components` subpath,
 * so no import path existed for it. Every render site in the repo was a test
 * importing `@ancientpantheon/codex-ui` directly — the one specifier a
 * consumer cannot use. Acceptance criterion 12's header-picker half was
 * therefore satisfied only inside vitest, while the real consumer
 * (OuronetUI, which installs `@ancientpantheon/codex`) kept listing
 * observational accounts flat and unlabelled: the exact state D7 exists to
 * fix.
 *
 * ## Why the import specifier IS the assertion
 *
 * `@ancientpantheon/codex/ui` is `export * from
 * "@ancientpantheon/codex-ouronet/ui"` (plus `CodexTabsWired`) — that barrel
 * is the single place the full public UI name set is reassembled, and the
 * aggregator adds nothing to it. So importing through THIS specifier, and
 * never through `@ancientpantheon/codex-ui`, is what proves the component
 * travels the published route: vitest resolves it to codex-ouronet's own
 * `src/ui/index.ts` (see `vitest.config.ts`'s self-referencing aliases), the
 * one file the aggregator re-exports. The PUBLISHED half of the same claim —
 * the built bytes a consumer resolves — is pinned separately, against
 * `dist/`, by `packages/codex/tests/published-ui-component-reach.test.ts`,
 * because a source-only assertion is precisely what let this through.
 *
 * The render below is deliberately ONE case, not a second copy of
 * `ui-observational-account-row.test.tsx`'s D7 suite: that file owns the
 * grouping BEHAVIOUR. What is added here is that the grouping behaviour is
 * the one that arrives on the public specifier — a barrel that re-exported a
 * stale, differently-named or shadowed symbol would pass a name check and
 * fail here.
 */

import * as React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";

import { CodexProvider } from "@ancientpantheon/codex-ouronet/provider";
import { MemoryCodexAdapter } from "@ancientpantheon/codex-ouronet/adapters";
import { useCodex, useOuroAccounts } from "@ancientpantheon/codex-ouronet/hooks";
import type { IOuroAccount } from "@ancientpantheon/codex-ouronet/types";

// THE POINT OF THIS FILE. `@ancientpantheon/codex-ouronet/ui` is what
// `@ancientpantheon/codex/ui` re-exports verbatim; `@ancientpantheon/
// codex-ui/components` (where this component is defined) is private and
// unreachable to a consumer.
import {
  ActiveWalletPicker,
  type ActiveWalletPickerProps,
  type ActiveWalletPickerRenderArgs,
} from "@ancientpantheon/codex-ouronet/ui";

/** The labelled pool's heading in the header picker (D7) — the same words
 *  the account list uses. */
const GROUP_LABEL = "Observational — added by address";

afterEach(() => {
  cleanup();
});

const ouroFx = (over: Partial<IOuroAccount> = {}): IOuroAccount => ({
  id: over.id ?? "o1",
  name: over.name ?? "My Account",
  version: "1.0.0",
  isSmart: false,
  address: over.address ?? "Ѻ." + (over.id ?? "o1"),
  guard: null,
  stoaChainLedger: null,
  publicKey: "p".repeat(64),
  secret: "s",
  backup: "b",
  ...over,
});

const observationalFx = (over: Partial<IOuroAccount> = {}): IOuroAccount =>
  ouroFx({ secret: "", backup: "", publicKey: "", isObservational: true, ...over });

function Seeder({ accounts }: { accounts: IOuroAccount[] }) {
  const { addAccount } = useOuroAccounts();
  const { isReady } = useCodex();
  React.useEffect(() => {
    if (!isReady) return;
    accounts.forEach((a) => void addAccount(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);
  return null;
}

describe("<ActiveWalletPicker> on the published UI surface", () => {
  it("is exported as a component by the barrel the aggregator's ./ui re-exports", () => {
    // A name check, deliberately separate from the render: it fails with
    // "undefined" the instant the re-export is dropped, rather than as an
    // opaque React "type is invalid" from inside the render below.
    expect(typeof ActiveWalletPicker).toBe("function");
  });

  it("carries its two Props/RenderArgs type companions on the same surface", () => {
    // Types erase at runtime, so the typed noop IS the lock (the idiom
    // `ui-surface-stability.test.ts` uses): a value export with no usable
    // Props type is not a consumable surface — a TS consumer wiring
    // `renderOuroAccountOption` needs the render-args shape by name.
    const acceptType = <T,>(_value?: T): void => {};
    acceptType<ActiveWalletPickerProps>();
    acceptType<ActiveWalletPickerRenderArgs>();
    expect(acceptType).toBeInstanceOf(Function);
  });

  it("renders D7's labelled observational <optgroup> when mounted from that surface", async () => {
    render(
      <CodexProvider adapter={new MemoryCodexAdapter("dev")}>
        <Seeder
          accounts={[
            ouroFx({ id: "mine", name: "Mine", address: "Ѻ.mine" }),
            observationalFx({ id: "watched", name: "Watched", address: "Ѻ.watched" }),
          ]}
        />
        <ActiveWalletPicker />
      </CodexProvider>,
    );

    const select = await waitFor(() => {
      const el = screen.getByLabelText("Ouro account") as HTMLSelectElement;
      expect(el.querySelectorAll("option").length).toBe(3);
      return el;
    });

    const groups = Array.from(select.querySelectorAll("optgroup"));
    expect(groups.map((g) => g.getAttribute("label"))).toEqual([
      "Derived in this codex",
      GROUP_LABEL,
    ]);
    expect(
      Array.from(groups[1]!.querySelectorAll("option")).map((o) => o.getAttribute("value")),
    ).toEqual(["watched"]);
  });
});
