/**
 * signedBatch — construct every transaction a verify-without-sending run
 * signs FIRST, then hand the captured result to `preflightSigned` instead
 * of broadcasting it.
 *
 * Ported, behaviorally, from OuronetUI's own
 * `src/lib/signing/signedBatch.ts` (confirmed shipped and working there,
 * "facility #21" per `docs/work/zbom-verify-without-sending/design.md`).
 * This repo's only adaptation is the `ICommand` import path
 * (`@stoachain/kadena-stoic-legacy/types`, matching this package's own
 * existing usage in `stoicTagExecOps.ts`) — the mechanism itself is
 * unchanged.
 *
 * WHY A MODULE SINGLETON: the real `pactClient` is constructed once, in
 * `resolverProvider.ts`'s `createSigningStrategy`, and handed to
 * `CodexSigningStrategy`; a modal calling `strategy.execute(...)` has no
 * object in common with that client's own `submit` closure to carry a
 * per-call flag through. A module-level buffer is the smaller lie, made
 * safe by being a STACK OF ONE: `openBatch()` throws if one is already
 * open, so two overlapping verifies can never interleave into the same
 * buffer and broadcast (or silently drop) each other's transactions.
 *
 * WHY THE REQUEST KEY IS NOT INVENTED: a Chainweb request key IS the
 * command hash. `signed.hash` is already the exact string `/send` would
 * have returned and `/poll` answers to — known before the transaction is
 * ever broadcast, so a verify's own `preflightSigned` call can report a
 * real request key despite nothing having been sent.
 */
import type { ICommand } from "@stoachain/kadena-stoic-legacy/types";

export interface CapturedTx {
  /** The signed command, ready to broadcast. */
  signed: ICommand;
  /** Its request key — the command hash, known before it is sent. */
  requestKey: string;
}

let batch: CapturedTx[] | null = null;

/** True while construction is collecting rather than broadcasting. */
export const isCollecting = (): boolean => batch !== null;

/**
 * Begin collecting. Every `submit` until `closeBatch()`/`abandonBatch()`
 * captures instead of broadcasting.
 *
 * THROWS IF ONE IS ALREADY OPEN — two overlapping verifies sharing one
 * buffer would capture each other's transactions instead of either
 * verifying or sending correctly. Failing here is loud and local.
 */
export function openBatch(): void {
  if (batch !== null) {
    throw new Error(
      "A transaction batch is already being constructed. Finish or abandon it first.",
    );
  }
  batch = [];
}

/** Capture one signed command. Returns the request key the caller should report. */
export function captureSigned(signed: ICommand): string {
  if (batch === null) throw new Error("captureSigned called with no batch open");
  const requestKey = (signed as { hash?: string }).hash ?? "";
  if (!requestKey) {
    // A signed command with no hash cannot be polled, linked, or deduped.
    // Better to fail the construction than to report a verdict against a
    // request key that does not exist.
    throw new Error("signed command carries no hash — cannot derive a request key");
  }
  batch.push({ signed, requestKey });
  return requestKey;
}

/** Everything collected so far, without closing — for progress display. */
export const peekBatch = (): readonly CapturedTx[] => batch ?? [];

/** Close the batch and hand back what was collected. */
export function closeBatch(): CapturedTx[] {
  const out = batch ?? [];
  batch = null;
  return out;
}

/**
 * ABANDON a batch without broadcasting. For a verify failing part-way
 * (e.g. a cancelled password prompt) — called from every verify's own
 * `finally` block so a thrown/failed verify can never leave a batch open
 * for a LATER real send to be silently captured instead of broadcast.
 *
 * CALLERS MUST GATE THIS, NEVER CALL IT UNCONDITIONALLY: this batch is a
 * module-wide singleton with no owner of its own, so an unconditional call
 * from every `verifyOnly` attempt's `finally` would abandon a DIFFERENT,
 * still in-flight caller's legitimately open batch whenever THIS call's
 * own `openBatch()` lost the race (threw, because that other caller
 * already held it). Every real caller (`RegisterStoicTagModal.tsx`,
 * `ForeignChainsWiring.tsx`) tracks a local flag set only immediately
 * after its OWN `openBatch()` call returns without throwing, and calls
 * `abandonBatch()` in `finally` only when that flag is true.
 *
 * Idempotent: a no-op, never a throw, when nothing is open.
 */
export function abandonBatch(): void {
  batch = null;
}
