/**
 * Library-module constants shared across the upload/library/rebuild surfaces.
 *
 * These live in `src/library` because they are the canonical spelling both the
 * upload path and the Library persistence layer consume — the manifest
 * content-type detection and the permanence warning the E4 UI renders verbatim.
 */

/**
 * The Arweave path-manifest content-type. An upload whose Content-Type equals
 * this value is a manifest (a single data-item linking N files) — the Library
 * flags it as one entry / one link. Detection/labeling only; construction is a
 * caller concern.
 */
export const MANIFEST_CONTENT_TYPE = "application/x.arweave-manifest+json";

/**
 * The mandatory permanence warning surfaced BEFORE an upload. An Arweave upload
 * is irreversible: the data AND every tag are world-readable forever, and there
 * is no delete or edit. This is a first-class exported value the E4 confirm
 * dialog renders verbatim — never a buried log line.
 */
export const UPLOAD_PERMANENCE_WARNING =
  "This upload is PERMANENT and PUBLIC. Once submitted it cannot be deleted, " +
  "removed, edited, changed, or modified. The data and every tag you attach are " +
  "world-readable forever. Do not upload anything private, and review your tags " +
  "before confirming.";

/**
 * The mandatory, distinct permanence warning surfaced BEFORE a codex-backup
 * upload (`CodexBackupArea`) — never `UPLOAD_PERMANENCE_WARNING`'s text. A
 * codex backup carries a stronger, specific risk than a regular upload, but
 * NOT the one this text used to describe (owner-reported bug, fixed here):
 * the codex PASSWORD plays no role at all in protecting a backup — it is
 * used only transiently, during the upload, to read the already-stored
 * fields before they are re-encrypted under the envelope scheme
 * (`docs/work/codex-backup-envelope-encryption/design.md`). The REAL
 * long-term protection is the Master Seed words and/or the Codex Identity's
 * Standard Apollo secret (confirmed against `backupCodexToLibrary`,
 * `packages/codex-arweave/src/library/flow.ts` — both DEKs are wrapped
 * under those bitstrings, never under `codexPassword`). Either one alone
 * restores it; there is no rotation or revocation once posted. This is a
 * first-class exported value the confirm dialog renders verbatim — never a
 * buried log line.
 */
export const CODEX_BACKUP_PERMANENCE_WARNING =
  "Backing up your codex to Arweave is PERMANENT and PUBLIC. Your CURRENT " +
  "codex password plays NO part in protecting it — this backup is unlocked " +
  "only by your Master Seed words and/or your Codex Identity's Standard " +
  "Apollo secret, either one alone being sufficient to restore it. There is " +
  "no rotation and no revocation once this is posted: whoever holds either " +
  "of those secrets can decrypt this specific backup, forever. Guard your " +
  "Master Seed words and Standard Apollo the same way you'd guard this " +
  "backup itself. You can optionally add a PIN to either one, on the next " +
  "screen, for extra protection.";

/**
 * The disclaimer surfaced in the Upload area once `"nft-data"` is the chosen
 * category — a first-class exported value the E4 UI renders verbatim, never
 * inlined in the component. Explains that Ouronet's own native NFTs store
 * their metadata on StoaChain itself (flexible, modifiable, no Arweave
 * dependency required), so by default an `nft-data` upload posts only the
 * bare asset file with no metadata attached; the optional second file picker
 * shown alongside this disclaimer exists purely for interoperability with
 * other blockchains/marketplaces that expect an off-chain metadata file
 * alongside the asset.
 */
export const NFT_METADATA_DISCLAIMER =
  "By default, only the asset file itself is uploaded to Arweave — no " +
  "metadata is attached. Ouronet's own NFTs store their metadata directly " +
  "on StoaChain, so they don't need an Arweave-hosted metadata file. " +
  "Attaching a metadata file below is optional and only needed for " +
  "interoperability with other blockchains or marketplaces that expect a " +
  "separate off-chain metadata file (commonly JSON) alongside the asset.";
