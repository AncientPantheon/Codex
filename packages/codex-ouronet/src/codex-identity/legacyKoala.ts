/**
 * "Restore Legacy" — recognising KOALA seed words.
 *
 * ## Why this exists
 *
 * A user who originally created their codex with KOALA words has an on-chain
 * Ouronet account whose keys come from that OLD derivation. Creating a NEW
 * codex with the SAME words uses the CURRENT derivation, so the new codex
 * does not hold the keys their account actually uses — leaving them to add
 * the koala seed by hand afterwards. "Restore Legacy" offers to install it
 * automatically, detected from the words they already typed.
 *
 * ## Why this is a wrapper and not an inline call
 *
 * Koala IS BIP39/SLIP-10 — `state/store.ts`'s own comment at the derivation
 * site says so: "koala → BIP39/SLIP-10, chainweaver/eckowallet →
 * BIP32-Ed25519". Consumers (notably OuronetUI's creation wizard, which
 * decides whether to SHOW the Restore Legacy step) must not have to know
 * that. If the koala family ever moves to a different word scheme, detection
 * moves with it HERE, and no UI changes.
 *
 * ## Why the checksum matters
 *
 * `isValidMnemonic` enforces the BIP39 **checksum**, not merely "every word
 * is in the wordlist". That is deliberate and load-bearing in both
 * directions:
 *
 *  - It prevents a FALSE POSITIVE. Offering to install a "legacy seed"
 *    derived from words that were never a koala mnemonic would silently put
 *    keys into the codex that correspond to nothing the user owns.
 *  - It creates a known FALSE NEGATIVE: a genuine legacy phrase with one
 *    mistyped word fails the checksum and reads as "not koala". The consumer
 *    must handle that case visibly rather than just hiding the option — the
 *    user it hides from is exactly the user the feature is for. See
 *    `docs/work/restore-legacy-koala-seed/HANDOFF.md` §B4.
 */

import { KadenaWalletBuilder as StoaChainWalletBuilder } from "@stoachain/stoa-core/wallet";

/**
 * Are `words` a valid KOALA (BIP39) mnemonic?
 *
 * Answers `false` for anything that is not — empty input, DALOS words, junk,
 * or a near-miss whose checksum fails. NEVER throws: a detection helper that
 * can throw would force every call site into a try/catch just to render a
 * checkbox.
 *
 * Whitespace-tolerant: users paste, and a phrase that IS koala must not be
 * judged otherwise because of how it was pasted.
 */
export async function isKoalaMnemonic(words: string): Promise<boolean> {
  const normalised = typeof words === "string" ? words.trim().replace(/\s+/g, " ") : "";
  if (normalised.length === 0) return false;
  try {
    return await StoaChainWalletBuilder.isValidMnemonic(normalised);
  } catch {
    // The builder validates shape before checksum and can throw on
    // structurally impossible input. "It threw" and "it is not koala" are
    // the same answer to this question.
    return false;
  }
}

/**
 * The canonical whitespace normalisation applied before detection.
 *
 * Exported so the INSTALL path seals exactly the string detection approved —
 * a mnemonic encrypted with a stray double space would derive different keys
 * than the one that was validated, which is the kind of mismatch that only
 * surfaces when someone tries to sign with it.
 */
export function normaliseKoalaMnemonic(words: string): string {
  return typeof words === "string" ? words.trim().replace(/\s+/g, " ") : "";
}
