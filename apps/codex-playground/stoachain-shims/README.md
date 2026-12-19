# stoachain-shims

Dev-only interop shims for `@stoachain/kadena-stoic-legacy`'s `/client`,
`/cryptography-utils`, `/hd-wallet`, and `/hd-wallet/chainweaver` subpaths.

**Generated, not hand-written.** `generate.mjs` produces the `.js` files in
this directory from whatever version of `@stoachain/kadena-stoic-legacy` is
actually installed — they are build artifacts (gitignored), regenerated
automatically by `predev`/`prebuild` before every `npm run dev` / `npm run
build`. Never edit a `.js` file here by hand; edit `generate.mjs` instead.

## Why these exist

That package ships a dual TS build where BOTH the ESM `dist/**/index.js` and
the CommonJS `dist/**/index.cjs` sibling for each of these four subpaths are
pure re-export AGGREGATORS over 10–20+ further small CJS files
(`__exportStar(require("./x.cjs"), exports)` / the ESM equivalent
`export * from "./x.cjs"`).

A NAMED import reaching through that aggregation
(`import { hexToBin } from "@stoachain/kadena-stoic-legacy/cryptography-utils"`)
fails at runtime with:

```
The requested module '.../@stoachain_kadena-stoic-legacy_<subpath>.js' does
not provide an export named 'hexToBin'
```

and the app renders a **completely blank page** the moment any component
imports one of these bindings. Confirmed this is NOT subpath-specific — every
`@stoachain/kadena-stoic-legacy` subpath this repo touches hit it the moment a
component actually made a named import against it at runtime.

## What was tried, and what actually works (`generate.mjs`)

Three attempts failed before landing on the one `generate.mjs` uses — each
disproven by direct testing, not just theory:

1. **Hand-pick only the names this repo's own source imports.** Wrong:
   `@stoachain/stoa-core`'s own dist files (an npm dependency we don't
   control — e.g. `signing/partialSig.js`, `wallet/KadenaWalletBuilder.js`)
   *also* import names from these same subpaths, and `vite.config.ts`'s
   `resolve.alias` redirect applies to every importer of the bare specifier,
   not just this repo's. A hand-picked list silently broke the moment esbuild
   tried to bundle one of *stoa-core's* imports through it too.

2. **`require()` the real `.cjs` barrel at codegen time, have the shim do a
   plain `import pkg from ".cjs"` default import at app-runtime.** Wrong:
   Vite's dev server does not apply CommonJS interop to a `.cjs` file reached
   via a plain relative import outside its dependency pre-bundler — it serves
   the file's raw, untransformed CJS source verbatim (zero `export`
   statements), so the default import fails with `"does not provide an
   export named 'default'"`.

3. **Bundle the raw `.cjs` aggregator itself as the esbuild ENTRY POINT at
   codegen time** (no Vite involved, so no pre-bundler/splitting to blame).
   Still wrong, confirmed by direct testing: esbuild's rule for a
   detected-CommonJS file that **is the entry point** under `format: esm` is
   `export default <module.exports>` *only* — it does not also synthesize
   named exports for the entry itself, regardless of how it's reached.
   Named-export synthesis for a CJS module only happens when that module is a
   **dependency** `require()`'d/imported *by* something else in the bundle,
   never for the entry.

4. **What works:** make the esbuild entry an in-memory, hand-written,
   genuinely-ESM virtual module that performs a **named** import of every
   real export (names discovered via `require()` at codegen time — a correct
   runtime read, since Node's CJS loader already resolves every nested
   `__exportStar`/`require` chain) straight from the real `.cjs` barrel, then
   re-exports them. Because the barrel is now a *dependency* of this virtual
   entry rather than the entry itself, esbuild's full CJS named-export
   interop applies, and the bundled result — written straight to the shim
   file Vite serves — is plain, static, self-contained ESM with zero
   `require()` left in it anywhere. Verified end-to-end: `npm run dev` with a
   cold `node_modules/.vite` cache renders the full real dashboard (account
   derivation, CodexID, DALOS glyph strings) with zero console errors.

`vite.config.ts`'s `resolve.alias` redirects the bare
`@stoachain/kadena-stoic-legacy/<subpath>` specifier straight to the matching
generated shim file — dev-server only; `vite build` (Rollup) and the vitest
suite already interop these subpaths correctly on their own and do not use
these shims.

## Keeping these in sync

Nothing to maintain by hand: `generate.mjs` discovers the full, real export
surface of the installed package at `predev`/`prebuild` time, every time, so a
future `@stoachain/kadena-stoic-legacy` upgrade that adds or removes exports
is picked up automatically on the next `npm run dev`/`build`.
