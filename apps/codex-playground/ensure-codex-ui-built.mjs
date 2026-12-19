// Guard run before `dev`/`build`/`preview`/`test`: this app imports
// `@ancientpantheon/codex-ui/ui.css` (apps/codex-playground/src/main.tsx) as a
// real subpath import. Every OTHER workspace-source specifier (codex-core,
// codex-ouronet, codex-arweave, and codex-ui's own JS barrels) is aliased
// straight to `src/` by resolve.shared.ts for hot reload, but a `.css` file
// cannot be redirected that way (no TS/TSX transform applies), so this one
// import alone falls through to real `exports` resolution against codex-ui's
// `dist/ui.css` — which `package.json`'s `files`/`.gitignore` deliberately keep
// OUT of git (every workspace member's `dist/` is a build artifact, not a
// checked-in one). On a fresh clone (or after `npm run clean`/`verify:release`),
// that `dist/` does not exist yet, and Vite fails hard:
//   [plugin:vite:import-analysis] Failed to resolve import
//   "@ancientpantheon/codex-ui/ui.css" from "src/main.tsx". Does the file exist?
//
// codex-ui and codex-ouronet import EACH OTHER (the D5 carve), so a naive
// `npm run build --workspace=@ancientpantheon/codex-ui` alone can fail or
// resolve stale/partial types the first time — the repo already has the
// correct two-pass bootstrap for exactly this cycle in
// `scripts/build-circular-pair.mjs` (used by the root `build` script). Reuse
// that script here instead of duplicating its ordering.
//
// Cheap to skip: once `dist/ui.css` exists (from a prior build, or because the
// root `npm run build` already ran), this is a no-op — it does not rebuild on
// every dev-server boot.
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const marker = resolve(repoRoot, "packages/codex-ui/dist/ui.css");

if (existsSync(marker)) {
  process.exit(0);
}

console.log(
  "[ensure-codex-ui-built] packages/codex-ui/dist/ui.css is missing (fresh " +
    "checkout, or dist was cleaned) — building the codex-ui ↔ codex-ouronet " +
    "circular pair once before starting...",
);
execSync("node scripts/build-circular-pair.mjs", {
  cwd: repoRoot,
  stdio: "inherit",
});

if (!existsSync(marker)) {
  console.error(
    "[ensure-codex-ui-built] build-circular-pair.mjs ran but " +
      "packages/codex-ui/dist/ui.css still does not exist — see the build " +
      "output above for the real error.",
  );
  process.exit(1);
}
