/**
 * Build-artifact guard: a UI component is only shipped if it is in the
 * published BYTES a consumer resolves.
 *
 * WHY THIS READS `dist/` AND NOT THE SOURCES (same reasoning as
 * `ui-css-bundle.test.ts`, which reads the emitted sheet rather than its
 * members): the defect this file exists for was invisible at source level by
 * construction. `<ActiveWalletPicker>` received design D7's observational
 * `<optgroup>` grouping inside `@ancientpantheon/codex-ui`, which is
 * `"private": true` and is bundled INTO this package's `dist` by tsup. The
 * aggregator's exports map carries no `./components` subpath, and nothing in
 * either `/components` barrel was re-exported onto one of the six published
 * JS entries — so the only import specifier that reached the component was
 * `@ancientpantheon/codex-ui`, which a consumer cannot resolve at all. Every
 * render site in the repo was a test using exactly that specifier, so the
 * suite was green while the real consumer (OuronetUI, which installs
 * `@ancientpantheon/codex`) still listed observational accounts flat and
 * unlabelled: acceptance criterion 12's header-picker half held only inside
 * vitest.
 *
 * A source-only assertion is precisely what let that through, which is why
 * the pin lives here, against the artefact. Its source-side twin —
 * "the grouping BEHAVIOUR arrives on the public specifier" — is
 * `packages/codex-ouronet/tests/ui-active-wallet-picker-published-reach.test.tsx`.
 *
 * Requires a prior build. A stale or absent `dist/` fails LOUDLY here rather
 * than skipping, for the same reason the browser-safety guard treats
 * `dist-missing` as a failure: a guard that quietly passes on a fresh
 * checkout is worth less than none, because it is believed. NOTE a warm
 * `dist/` cannot be refreshed by `npm run build` (the `TS5055` bootstrap
 * flaw logged in `docs/work/backlog.md`) — use `npm run verify:release`,
 * which clears every member's `dist` first.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const PKG_DIR = resolve(__dirname, "..");
const distUiJs = resolve(PKG_DIR, "dist/ui/index.js");
const distUiDts = resolve(PKG_DIR, "dist/ui/index.d.ts");
/** The barrel the aggregator's `./ui` is `export *` of — the single place the
 *  full public UI name set is reassembled. */
const uiBarrelSrc = resolve(PKG_DIR, "../codex-ouronet/src/ui/index.ts");

const REBUILD = "run `npm run verify:release` from the repo root (a warm dist/ cannot be refreshed by `npm run build` — see docs/work/backlog.md TS5055)";

/** Blanks out `/* … *\/` and `//` comments so a name MENTIONED in prose (both
 *  barrels document their own inventory at length) is never counted as an
 *  export. Deliberately independent of any production helper. */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

/**
 * The names an ES module's `export { … }` clauses expose, split by whether
 * the clause marked them type-only.
 *
 * Handles every form these three files actually use: multi-line clauses,
 * `export type { … }` blocks, inline `type X` markers inside a value clause
 * (how tsup emits its bundled `.d.ts`), `A as B` renames (the EXPORTED name
 * is `B`), and re-export clauses with a `from "…"` tail.
 */
function exportedNames(code: string): { values: string[]; types: string[] } {
  const values: string[] = [];
  const types: string[] = [];
  const clause = /export\s+(type\s+)?\{([^}]*)\}/g;
  for (const m of stripComments(code).matchAll(clause)) {
    const typeClause = m[1] !== undefined;
    for (const raw of m[2]!.split(",")) {
      const entry = raw.trim();
      if (entry.length === 0) continue;
      const typeOnly = typeClause || /^type\s+/.test(entry);
      const name = entry.replace(/^type\s+/, "").split(/\s+as\s+/).pop()!.trim();
      if (name.length === 0 || name === "default") continue;
      (typeOnly ? types : values).push(name);
    }
  }
  return { values, types };
}

describe("the built ./ui entry — ActiveWalletPicker reaches the consumer", () => {
  it("is emitted by the build at all", () => {
    expect(existsSync(distUiJs), `dist/ui/index.js is missing — ${REBUILD}`).toBe(true);
    expect(existsSync(distUiDts), `dist/ui/index.d.ts is missing — ${REBUILD}`).toBe(true);
  });

  it("exports ActiveWalletPicker as a VALUE from `@ancientpantheon/codex/ui`", () => {
    // The whole regression in one assertion: before the fix this name existed
    // only inside the bundle's private member code, with no published export
    // naming it, so `import { ActiveWalletPicker } from
    // "@ancientpantheon/codex/ui"` was a resolution error for every consumer.
    const { values } = exportedNames(readFileSync(distUiJs, "utf8"));
    expect(values, `not exported by the built ./ui entry — ${REBUILD}`).toContain(
      "ActiveWalletPicker",
    );
  });

  it("declares ActiveWalletPicker and both of its companion types in the shipped .d.ts", () => {
    // A value export with no usable types is not a consumable surface: the
    // `renderOuroAccountOption` seam D7's grouping routes through is typed by
    // `ActiveWalletPickerRenderArgs`, and a TS consumer cannot name it
    // otherwise.
    const { values, types } = exportedNames(readFileSync(distUiDts, "utf8"));
    expect(values, `missing from dist/ui/index.d.ts — ${REBUILD}`).toContain(
      "ActiveWalletPicker",
    );
    expect(types, `missing from dist/ui/index.d.ts — ${REBUILD}`).toContain(
      "ActiveWalletPickerProps",
    );
    expect(types, `missing from dist/ui/index.d.ts — ${REBUILD}`).toContain(
      "ActiveWalletPickerRenderArgs",
    );
  });

  it("carries EVERY value name the public ui barrel declares — no export is lost between barrel and bundle", () => {
    // The general invariant behind the specific case above, so the next
    // addition to that barrel cannot go missing in the artefact without
    // being named here. A superset, not an equality: the aggregator's own
    // `src/ui/index.ts` adds `CodexTabsWired` on top of the barrel.
    const declared = exportedNames(readFileSync(uiBarrelSrc, "utf8")).values;
    expect(declared.length).toBeGreaterThan(30);

    const shipped = new Set(exportedNames(readFileSync(distUiJs, "utf8")).values);
    const missing = declared.filter((name) => !shipped.has(name));
    expect(missing, `declared by the ui barrel but absent from dist — ${REBUILD}`).toEqual([]);
  });
});
