/**
 * Key-source identification + address coloring — RE-EXPORT ONLY.
 *
 * The implementation lives once, in codex-ui's
 * `src/ui/internal/keySource.ts`, reached through the
 * `@ancientpantheon/codex-ui/ui/internal` subpath. This file was a verbatim
 * copy differing by a single import path; it consumes `getSeedDisplayName`,
 * so the settled-master naming fix would otherwise have had to be hand-copied
 * into two files — the exact pattern that let the defect ship in both halves
 * of the product. See `./seedNames.ts` for the dedup direction and the
 * identity lock.
 *
 * The import path is kept so every existing call site is untouched by the
 * collapse: `../tabs/OuronetAccountsTab.tsx` (`addrColor`,
 * `identifyKeySource`), `./seedDashboard.ts` and
 * `./LegacyPrimeMigrationWizard.tsx` (`normalizeSeedType`).
 */

export {
  identifyKeySource,
  normalizeSeedType,
  addrColor,
  SEED_COLORS,
  ADDRESS_COLORS,
  FOREIGN_COLOR,
} from "@ancientpantheon/codex-ui/ui/internal";
export type { KeySourceInfo } from "@ancientpantheon/codex-ui/ui/internal";
