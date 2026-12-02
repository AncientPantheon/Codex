/**
 * Seed display-name helpers — RE-EXPORT ONLY.
 *
 * The implementation lives once, in codex-ui's
 * `src/ui/internal/seedNames.ts`, reached through the
 * `@ancientpantheon/codex-ui/ui/internal` subpath (a REACT-FREE barrel, so
 * pure consumers such as `./seedDashboard.ts` do not pull the interface layer
 * into their import graph).
 *
 * This file used to be a verbatim COPY of that module, differing by a doc
 * comment and an import path. The copies were not merely redundant: the
 * settled-master naming defect they shared was live in both, and fixing one
 * would have left it live in half the product. The import path is kept so the
 * existing call sites (`../../zbom/cfm/AddressBookPicker.tsx`,
 * `./keySource.ts`) are untouched by the collapse.
 *
 * Direction of the dedup: codex-ui owns it because the runtime package edge
 * already runs codex-ouronet -> codex-ui (`@ancientpantheon/codex-ui` is a
 * real `dependency` here and is imported at value level from dozens of call
 * sites), while codex-ouronet is a TYPE-ONLY devDependency of codex-ui — a
 * value import the other way is forbidden and guarded
 * (`tests/structural-guards.test.ts`). `tests/seed-names-dedup.test.ts` locks
 * the collapse by FUNCTION IDENTITY, which a hand-synced re-fork cannot pass.
 */

export { getSeedDisplayName, sortSeeds } from "@ancientpantheon/codex-ui/ui/internal";
export type {
  MasterChainwebSeedIdentity,
  SeedNameCandidate,
} from "@ancientpantheon/codex-ui/ui/internal";
