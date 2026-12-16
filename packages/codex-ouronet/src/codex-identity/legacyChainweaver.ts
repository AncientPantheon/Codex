/**
 * Master-seed dictionary compatibility — detecting CHAINWEAVER seed words.
 *
 * ## Why this exists
 *
 * The Codex Info display (docs/work/codex-info-barebone-enriched) shows
 * whether the Master Codex Seed's words also happen to be valid under the
 * legacy Koala or Chainweaver word-list/checksum schemes, which matters for
 * anyone migrating from or restoring into those schemes. DALOS is always
 * true by construction (every master seed is DALOS-type today); Koala and
 * Chainweaver are detected, not assumed.
 *
 * ## Why this is a wrapper and not an inline call
 *
 * Mirrors `legacyKoala.ts`'s `isKoalaMnemonic` exactly, for the same reason:
 * consumers (the Codex Info card, OuronetUI) must not have to know that
 * "is this chainweaver dictionary" is a `StoaChainWalletBuilder` call at all.
 * If the chainweaver family ever moves to a different word scheme, detection
 * moves with it HERE.
 *
 * ## Why the seedType argument is explicit
 *
 * `StoaChainWalletBuilder.isValidMnemonic(mnemonic)` with NO `seedType`
 * dispatches ambiguously by word count (12 → chainweaver, 24 → koala) — see
 * `isKoalaMnemonic`'s own doc comment and the backlog entry it links: that
 * ambiguity is a known, separately-logged defect, NOT repeated here. Passing
 * `"chainweaver"` explicitly asks the builder for exactly that scheme's
 * checksum, regardless of how many words were typed.
 */

import { KadenaWalletBuilder as StoaChainWalletBuilder } from "@stoachain/stoa-core/wallet";

/**
 * Are `words` a valid CHAINWEAVER mnemonic?
 *
 * Answers `false` for anything that is not — empty input, DALOS words, junk,
 * or a near-miss whose checksum fails. NEVER throws: a detection helper that
 * can throw would force every call site into a try/catch just to render a
 * badge.
 *
 * Whitespace-tolerant: users paste, and a phrase that IS chainweaver must not
 * be judged otherwise because of how it was pasted.
 */
export async function isChainweaverMnemonic(words: string): Promise<boolean> {
  const normalised = typeof words === "string" ? words.trim().replace(/\s+/g, " ") : "";
  if (normalised.length === 0) return false;
  try {
    return await StoaChainWalletBuilder.isValidMnemonic(normalised, "chainweaver");
  } catch {
    // The builder validates shape before checksum and can throw on
    // structurally impossible input. "It threw" and "it is not chainweaver"
    // are the same answer to this question.
    return false;
  }
}

/**
 * The canonical whitespace normalisation applied before detection.
 *
 * Exported so an INSTALL path (if one is ever added for chainweaver, mirroring
 * Restore Legacy's koala path) seals exactly the string detection approved —
 * a mnemonic encrypted with a stray double space would derive different keys
 * than the one that was validated, which is the kind of mismatch that only
 * surfaces when someone tries to sign with it.
 */
export function normaliseChainweaverMnemonic(words: string): string {
  return typeof words === "string" ? words.trim().replace(/\s+/g, " ") : "";
}
