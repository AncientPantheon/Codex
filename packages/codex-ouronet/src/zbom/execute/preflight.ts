/**
 * preflight — run the real, signed transaction exactly as a miner would,
 * and send nothing.
 *
 * Ported, behaviorally, from OuronetUI's own `src/lib/signing/preflight.ts`
 * (confirmed shipped and working there, "facility #21" per
 * `docs/work/zbom-verify-without-sending/design.md`). This repo's only
 * adaptation is the import path for `getPactUrl`/`KADENA_CHAIN_ID`
 * (`@stoachain/stoa-core/constants`, matching this package's own existing
 * usage in `stoicTagExecOps.ts`/`RegisterStoicTagModal.tsx`) — the
 * mechanism itself is unchanged.
 *
 * WHY THIS IS NOT THE EXISTING DIRTY READ: every probe this package
 * already makes is `/local?preflight=false&signatureVerification=false`.
 * It evaluates against current chain state — business logic, capabilities,
 * writes — but SKIPS the two steps a miner does first: verifying the
 * signatures and buying the gas. `preflight=true&signatureVerification=true`
 * runs the whole validation path and still includes nothing in a block.
 *
 * THE COMMAND MUST BE THE REAL ONE, SIGNED — that is what
 * `signedBatch.ts`'s capture exists for: `openBatch()` makes the strategy's
 * own `submit` capture the signed command instead of broadcasting it, so
 * the transaction handed here was built, calibrated and signed by exactly
 * the path that would have sent it.
 */
import { getPactUrl, KADENA_CHAIN_ID as STOACHAIN_CHAIN_ID } from "@stoachain/stoa-core/constants";

/** The signed command shape — `hash`, `cmd`, `sigs`, as the chain expects it. */
export interface SignedCommand {
  hash: string;
  cmd: string;
  sigs: { sig: string }[];
}

export interface PreflightOutcome {
  /** The chain evaluated it and it SUCCEEDED. Anything else is false. */
  ok: boolean;
  /** Gas the node metered running it, when it got that far. */
  gas: number | null;
  /** The transaction's own return value, when it succeeded. */
  data: unknown;
  /**
   * The chain's own refusal, verbatim. Never a paraphrase: this is the
   * sentence a failed submission would have produced, and quoting it is
   * the whole value of having run it.
   */
  error: string | null;
  /**
   * Chainweb's preflight warnings — advisory, not failures. Surfaced
   * because a warning on a transaction about to run for real is worth
   * reading, and a hidden warning is how a deprecation becomes a surprise.
   */
  warnings: string[];
  /** The request key this transaction WOULD have had. It was not sent. */
  requestKey: string;
  /**
   * Did the node actually honour `preflight=true&signatureVerification=true`,
   * or quietly serve a plain dirty read instead? Computed via
   * `wasRealPreflight` before the response is collapsed into this shape —
   * without it, a caller rendering `ok: true` has no way to tell "the chain
   * verified signatures and metered gas" apart from "a downgraded node ran
   * the same business logic a dirty read already runs," which is exactly
   * the overstatement `wasRealPreflight` exists to prevent.
   */
  realPreflight: boolean;
}

/**
 * Validate `signed` against the chain without broadcasting it.
 *
 * NEVER THROWS FOR A CHAIN ANSWER — a refusal is a result, not an
 * exception, and the caller renders it. A transport failure DOES throw,
 * because "the node could not be reached" is not a verdict about the
 * transaction and must not be shown as one.
 */
export async function preflightSigned(
  signed: SignedCommand,
  chainId: string = STOACHAIN_CHAIN_ID,
): Promise<PreflightOutcome> {
  const url = `${getPactUrl(chainId)}/api/v1/local`
    + `?preflight=true&signatureVerification=true&rewindDepth=0`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signed),
  });

  const text = await res.text();
  if (!res.ok) {
    /*
     * A NON-200 is the NODE refusing the request, not the chain refusing
     * the transaction -- a malformed body, a hash mismatch, a rejected
     * signature envelope. It carries the reason in plain text and is worth
     * quoting, but it is NOT a verdict, so it throws.
     */
    throw new Error(`preflight could not be run (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }

  let json: any;
  try { json = JSON.parse(text); }
  catch { throw new Error(`preflight returned a non-JSON body: ${text.slice(0, 200)}`); }

  /*
   * TWO SHAPES, AND THE NESTED ONE IS THE PREFLIGHT. A preflight response
   * wraps the usual command result in `preflightResult` and adds
   * `preflightWarnings`; a node that quietly ignored the query parameters
   * answers in the flat dirty-read shape instead. Reading only the nested
   * one would make a downgraded node look like a failure, and reading only
   * the flat one would silently accept a dirty read as a preflight -- the
   * exact gap this function exists to be stronger than.
   */
  const body = json?.preflightResult ?? json;
  const warnings: string[] = Array.isArray(json?.preflightWarnings)
    ? json.preflightWarnings.map((w: unknown) => String(w))
    : [];
  const status = body?.result?.status;
  const gas = Number.isFinite(Number(body?.gas)) ? Number(body.gas) : null;
  // Computed from the RAW response, before collapsing to `body` — the
  // nested/flat distinction this function already navigates is exactly
  // what `wasRealPreflight` reads.
  const realPreflight = wasRealPreflight(json);

  if (status === "success") {
    return { ok: true, gas, data: body?.result?.data ?? null, error: null,
             warnings, requestKey: signed.hash, realPreflight };
  }
  const err = body?.result?.error;
  const message = typeof err === "string" ? err
    : (err?.message ?? JSON.stringify(err ?? body?.result ?? body).slice(0, 400));
  return { ok: false, gas, data: null, error: message, warnings, requestKey: signed.hash, realPreflight };
}

/**
 * Did the node actually honour the preflight query, or quietly serve a
 * dirty read?
 *
 * `preflightWarnings` is present on a preflight response and absent on a
 * dirty read, so its PRESENCE (even empty) is the discriminator -- not its
 * contents. Exported because a caller claiming "verified" off a downgraded
 * response would be making exactly the overstatement this module exists to
 * stop.
 */
export function wasRealPreflight(raw: unknown): boolean {
  return !!raw && typeof raw === "object" && "preflightWarnings" in (raw as object);
}
