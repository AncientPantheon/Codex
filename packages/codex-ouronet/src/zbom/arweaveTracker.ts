/**
 * arweaveTracker — the on-chain `ouronet-ns.CODEX` Arweave-upload-tracker
 * reads and the self-service record call's pure pact-code builder
 * (docs/work/codex-identity-onchain-tracking/design.md, "Self-service
 * recording"). Same `pactRead`-from-`@stoachain/stoa-core/reads` seam as
 * this directory's `ouroSelectorReads.ts`, confirmed live against mainnet
 * this session by direct probe, not docs:
 *
 *   - `ouronet-ns.CODEX.UR_CIX|DataOrNull` — identity-registration dry read.
 *     Confirmed against `21_CODEX.pact`'s own `UDC_CIX|Unregistered` /
 *     `WithRegisteredFlag` branches: an absent codex-id returns an
 *     ALWAYS-PRESENT sentinel object with `is-registered: false`, NOT Pact
 *     `null` — `isCodexIdentityRegisteredOnChain` below checks that FIELD,
 *     never a null-equality check against the response.
 *   - `ouronet-ns.CODEX.UR_AWT|ListByCodex` — confirmed live this session
 *     (`evaluate('(ouronet-ns.CODEX.UR_AWT|ListByCodex "abc")')` →
 *     `SUCCESS: []`): every tracked upload for a codex-id, newest-last by
 *     insertion (no sort guarantee).
 *   - `ouronet-ns.CODEX.C_RecordArweaveUpload` — append-only, self-service
 *     (gated only by the codex's own rotatable guard, not admin). Only its
 *     pact-code STRING is built here; sending/signing it is the caller's
 *     concern (mirrors `buildRegisterStoicTagPactCodeLive`'s pure-builder
 *     split in `stoicTagExecOps.ts`).
 */

import { pactRead } from "@stoachain/stoa-core/reads";
import { KADENA_NAMESPACE } from "@ouronet/ouronet-core/constants";

/** Review finding (codex-identity-onchain-tracking): `pactRead` can REJECT
 *  on a genuine transport-level failure (network error, timeout) — a
 *  `status: "failure"` RESPONSE is a different thing, already handled below.
 *  Both read functions' own doc comments promise "never throws"; this
 *  wrapper is what actually makes that true for a rejection, not just a
 *  failure response. */
async function dryReadOrNull(pactCode: string): Promise<Awaited<ReturnType<typeof pactRead>> | null> {
  try {
    return await pactRead(pactCode, { tier: "T3" });
  } catch {
    return null;
  }
}

/** Review finding (codex-identity-onchain-tracking): every one of these four
 *  values is interpolated directly into a double-quoted Pact string
 *  literal — an unescaped `"` would close that literal early and let the
 *  remainder of the value append arbitrary additional Pact code to a
 *  transaction the codex's own guard then signs. No caller today supplies
 *  an attacker-influenced value (see this file's own header), but this
 *  function has no other contract enforcing that, so it refuses loudly
 *  rather than silently building a malformed/dangerous pact-code string. */
function assertSafeForPactStringLiteral(value: string, fieldName: string): void {
  if (/["\\\x00-\x1f]/.test(value)) {
    throw new Error(
      `buildRecordArweaveUploadPactCode: "${fieldName}" contains a quote, backslash, or control ` +
        `character, which would break out of its Pact string literal — refusing to build unsafe pact code.`,
    );
  }
}

/** One row from `CODEX|T|ArweaveTracker`
 *  (`{codex-id, arweave-tx-id, upload-time:time, uploaded-bytes:integer}`
 *  per design.md). `uploadTime` is the raw string the chain returns — no
 *  Date parsing here; callers format as needed. */
export interface ArweaveTrackerRow {
  codexId: string;
  arweaveTxId: string;
  uploadTime: string;
  uploadedBytes: number;
}

/** Dry-reads `UR_CIX|DataOrNull` and checks the `is-registered` FIELD on its
 *  always-present sentinel data — never a null-equality check (see this
 *  file's own header for why). A read failure resolves to `false` ("cannot
 *  confirm registered"), never thrown — the honest "not registered" state
 *  this package's identity flow depends on degrading into, not erroring
 *  into. */
export async function isCodexIdentityRegisteredOnChain(codexId: string): Promise<boolean> {
  const pactCode = `(${KADENA_NAMESPACE}.CODEX.UR_CIX|DataOrNull "${codexId}")`;
  const response = await dryReadOrNull(pactCode);
  if (!response?.result || response.result.status === "failure") return false;
  return response.result.data?.["is-registered"] === true;
}

/** Reads `UR_AWT|ListByCodex` and maps its kebab-case on-chain rows to the
 *  camelCase `ArweaveTrackerRow` shape. Mirrors `getStoicTagSelectorDataLive`'s
 *  own "no data ⇒ []" convention in `ouroSelectorReads.ts`: a failed/absent
 *  read resolves to `[]`, never throws. */
export async function listArweaveUploadsOnChain(codexId: string): Promise<ArweaveTrackerRow[]> {
  const pactCode = `(${KADENA_NAMESPACE}.CODEX.UR_AWT|ListByCodex "${codexId}")`;
  const response = await dryReadOrNull(pactCode);
  if (!response?.result || response.result.status === "failure") return [];
  const rows = (response.result.data as Array<Record<string, unknown>>) ?? [];
  return rows.map((row) => ({
    codexId: row["codex-id"] as string,
    arweaveTxId: row["arweave-tx-id"] as string,
    uploadTime: row["upload-time"] as string,
    uploadedBytes: row["uploaded-bytes"] as number,
  }));
}

export interface RecordArweaveUploadParams {
  /** Pays the recording call's fee. */
  patron: string;
  /** The codex's own rotatable guard signs — self-service, not admin-gated. */
  executor: string;
  /** The composite `codex-id` (`identity.formatted`). */
  codexId: string;
  /** The Arweave transaction id the upload was posted under. */
  arweaveTxId: string;
  /** The REAL posted byte size, not the plaintext export size. */
  uploadedBytes: number;
}

/** `(ouronet-ns.CODEX.C_RecordArweaveUpload patron executor codex-id
 *  arweave-tx-id uploaded-bytes)` — pure string builder, mirrors
 *  `buildRegisterStoicTagPactCodeLive`'s exact string-template style in
 *  `stoicTagExecOps.ts`. `uploadedBytes` is a BARE integer literal, not
 *  quoted — matches the contract's `uploaded-bytes:integer` type.
 *
 *  Review finding: every string field is validated BEFORE interpolation
 *  (throws rather than silently building malformed/injectable pact code —
 *  see `assertSafeForPactStringLiteral`'s own doc comment), and
 *  `uploadedBytes` is validated as a non-negative safe integer before being
 *  spliced in bare, so a caller can never produce a pact-code string whose
 *  numeric tail is actually attacker-controlled text. */
export function buildRecordArweaveUploadPactCode(p: RecordArweaveUploadParams): string {
  assertSafeForPactStringLiteral(p.patron, "patron");
  assertSafeForPactStringLiteral(p.executor, "executor");
  assertSafeForPactStringLiteral(p.codexId, "codexId");
  assertSafeForPactStringLiteral(p.arweaveTxId, "arweaveTxId");
  if (!Number.isInteger(p.uploadedBytes) || p.uploadedBytes < 0) {
    throw new Error(
      `buildRecordArweaveUploadPactCode: "uploadedBytes" must be a non-negative integer, got ${p.uploadedBytes}.`,
    );
  }
  return `(${KADENA_NAMESPACE}.CODEX.C_RecordArweaveUpload "${p.patron}" "${p.executor}" "${p.codexId}" "${p.arweaveTxId}" ${p.uploadedBytes})`;
}
