// @ancientpantheon/codex-ouronet/errors
//
// Typed error classes. See ./types.ts for the per-class docs.
//
// All extend the base CodexError so `e instanceof CodexError` is the
// catch-all discriminator. Each subclass adds structured fields relevant
// to its failure mode (e.g. CodexKeyMissingError carries publicKey +
// pureKeypairCount + derivedAccountCount).

export {
  CodexError,
  CodexLockedError,
  CodexKeyMissingError,
  CodexPrimeProtectedError,
  CodexObservationalClobberError,
  CodexInvalidAddressError,
  CodexArweaveEncryptionProtectedError,
  CodexMasterKeyLockedError,
  CodexPrimeSeedProtectedError,
  CodexMasterArweaveSeedProtectedError,
  CodexKickstartError,
  CodexAdapterError,
  CodexPasswordError,
  CodexMigrationError,
  CodexStructuralMigrationError,
  CodexConsumerSettingsError,
  CodexIdentityError,
  CodexGuardError,
  CodexPasswordChangeIncompleteError,
} from "./types.js";

// `CodexImportError` is thrown by the backup hook, which moved to codex-ui in
// the D5 carve (codex-ui owns the throw site; it cannot value-import Ouronet's
// error class — a forbidden reverse edge). Re-export codex-ui's canonical class
// so a consumer catching `CodexImportError` from this barrel still
// `instanceof`-matches the class the hook actually throws (N-04 byte-stable).
//
// WARNING — there are now TWO classes named `CodexImportError`, and this
// barrel exports only one of them. This re-export is for the BACKUP HOOK's
// throw site (`stage: "parse" | "shape"`) ONLY. The store's own
// `actions.importRestoredCodex` (`../state/store.ts`) throws a DIFFERENT
// `CodexImportError` — this package's own internal class in `./types.ts`
// (`stage: "parse" | "decrypt" | "shape" | "migrate"`) — which has NO
// public export path at all today (there is no `./errors/types` entry in
// this package's `package.json` "exports" map; only internal, same-package
// code can reach it, via a relative `../errors/types.js` import — see
// `../state/store.ts`'s own import and `tests/state-import-restored-codex.test.ts`'s
// header comment). A consumer catching `importRestoredCodex`'s errors via
// `instanceof CodexImportError` imported from THIS barrel will get a false
// negative on every stage, including "decrypt". NOT fixed by swapping this
// barrel's re-export — that would break existing consumers of the backup
// hook's own `instanceof` checks against codex-ui's class. If an external
// consumer ever needs to discriminate `importRestoredCodex`'s errors by
// `.stage`, this package needs a new, distinctly-named export added
// (review finding, permaweb-restore-unlock-and-inject — flagged, not
// built, since no such consumer exists yet).
export { CodexImportError } from "@ancientpantheon/codex-ui";

