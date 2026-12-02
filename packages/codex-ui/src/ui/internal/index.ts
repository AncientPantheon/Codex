// @ancientpantheon/codex-ui/ui/internal — the chain-generic, REACT-FREE seed
// helpers both UI packages share.
//
// NAMED re-exports only (no `export *`), the discipline every other barrel in
// this package follows.
//
// ## Why a subpath of its own rather than the `./ui` barrel
//
// `./ui` is a curated surface of React components; importing it pulls React,
// lucide-react and the whole shell into the consumer's graph. codex-ouronet
// reaches these two modules from PURE logic (`ui/internal/seedDashboard.ts`,
// whose own spec is a React-free `.ts` test) as well as from components, so
// routing them through `./ui` would drag the entire interface layer into a
// module that computes strings. Same reason `./ui/foreign-chains` is its own
// subpath: the import graph is part of the contract.
//
// ## Why these two modules and not the directory's other nine
//
// `src/ui/internal/` also holds CodexModalShell, KeyFieldsHalves,
// OuronetAddressHighlight, accountFields, IconButtons, dalosGlyphs, GuardTree,
// originCurve and RotateModals. Those are React components, several have
// genuinely DIVERGED between the two packages, and the ones that are shared
// already leave through the `./ui` barrel. This barrel is deliberately NOT
// "everything under internal/" — it is the shared seed-naming pair, which had
// drifted into two copies of one rule and is now one.

export { getSeedDisplayName, sortSeeds } from "./seedNames.js";
export type { MasterChainwebSeedIdentity, SeedNameCandidate } from "./seedNames.js";
export {
  identifyKeySource,
  normalizeSeedType,
  addrColor,
  SEED_COLORS,
  ADDRESS_COLORS,
  FOREIGN_COLOR,
} from "./keySource.js";
export type { KeySourceInfo } from "./keySource.js";
