/**
 * The canonical Ouronet account-address table and validator.
 *
 * Until this module there was NO canonical validator: five independent
 * prefix-only checks (`hooks/addressBookChain.ts`, `ui/tabs/AddressBookTab.tsx`,
 * `zbom/cfm/inputs.tsx`, `ui/internal/useAccountChainData.ts`,
 * `ui/internal/originCurve.ts`) and a sixth copy of the prefix list in
 * `codex-identity/rebuildFullKey.ts`, each asking a slightly different question
 * of the same string. This module owns the prefix table, and adds the first
 * real shape check on top of it.
 *
 * THREE of those sites now import the table — `ui/internal/originCurve.ts`,
 * `ui/internal/useAccountChainData.ts` and `codex-identity/rebuildFullKey.ts`.
 * The other three still carry their own `Ѻ.`-only checks
 * (`hooks/addressBookChain.ts`, `ui/tabs/AddressBookTab.tsx`,
 * `zbom/cfm/inputs.tsx`), which means the ADDRESS BOOK rejects every smart
 * (`Σ.`) account the rest of the package accepts. Pre-existing, deliberately
 * out of scope, and logged in `docs/work/backlog.md` — stated here because
 * this comment is the authoritative answer to "is the prefix list still
 * duplicated?" and answering "no" would hide that.
 *
 * The four prefixes are the whole family:
 *
 *   | prefix | curve  | kind     |
 *   |--------|--------|----------|
 *   | `Ѻ.`   | dalos  | standard |
 *   | `Σ.`   | dalos  | smart    |
 *   | `₱.`   | apollo | standard |
 *   | `Π.`   | apollo | smart    |
 *
 * `isSmart` and `originCurve` are therefore READ OFF THE ADDRESS, never asked
 * of the user and never written as a placeholder `false` for a later chain sync
 * to repair (design D6b): `IOuroAccount.isSmart` is non-optional, and a wrong
 * answer routes signing down the wrong branch for the whole window before the
 * first sync.
 *
 * NFC normalization is part of the contract, not a courtesy. The returned
 * `address` is what the store persists and what the add-by-address upsert guard
 * dedups on (hazard H1), so two spellings of one account must collapse to one
 * string first. The four prefix characters (U+047A, U+03A3, U+20B1, U+03A0)
 * happen to be canonically stable, so it is the account NAME that moves: a body
 * pasted out of another app can arrive decomposed, which is byte-unequal to the
 * stored row while naming the same account — exactly the second keyless row H1
 * exists to prevent.
 *
 * Deliberately NOT checked: length, checksum and the body's character set. No
 * such rule is documented anywhere in this repo or derivable from the on-chain
 * selector, and inventing one here would reject addresses the chain accepts.
 * This module rejects only what is unambiguously not an address.
 */

import type { OuronetOriginCurve } from "../types/entities.js";

/** One row of the address-prefix table: the sigil and what it encodes. */
export interface OuronetAddressPrefix {
  /** The literal prefix, including its `.` separator. */
  readonly prefix: string;
  /** The curve family the prefix identifies. */
  readonly originCurve: OuronetOriginCurve;
  /** Whether the prefix identifies a SMART account rather than a standard one. */
  readonly isSmart: boolean;
}

/**
 * The single source of truth for Ouronet address prefixes. Order is the
 * family's conventional one (DALOS standard, DALOS smart, APOLLO standard,
 * APOLLO smart) and is match order — the prefixes are mutually exclusive, so
 * order carries no precedence.
 */
export const OURONET_ADDRESS_PREFIXES: readonly OuronetAddressPrefix[] = [
  { prefix: "Ѻ.", originCurve: "dalos", isSmart: false },
  { prefix: "Σ.", originCurve: "dalos", isSmart: true },
  { prefix: "₱.", originCurve: "apollo", isSmart: false },
  { prefix: "Π.", originCurve: "apollo", isSmart: true },
];

const prefixesFor = (curve: OuronetOriginCurve): readonly string[] =>
  OURONET_ADDRESS_PREFIXES.filter((e) => e.originCurve === curve).map((e) => e.prefix);

/** DALOS Genesis address prefixes — standard (`Ѻ.`) and smart (`Σ.`). */
export const DALOS_ADDRESS_PREFIXES: readonly string[] = prefixesFor("dalos");

/** APOLLO address prefixes — standard (`₱.`) and smart (`Π.`). */
export const APOLLO_ADDRESS_PREFIXES: readonly string[] = prefixesFor("apollo");

/** A successfully parsed address, in the canonical form to persist. */
export interface OuronetAddressParsed {
  readonly ok: true;
  /** The trimmed, NFC-normalized address. */
  readonly address: string;
  /** Read from the prefix (`Σ.` / `Π.`), never guessed — design D6b. */
  readonly isSmart: boolean;
  /** Read from the prefix (`Ѻ.`/`Σ.` → dalos, `₱.`/`Π.` → apollo). */
  readonly originCurve: OuronetOriginCurve;
}

/** A rejected address, with the sentence to render in the form. */
export interface OuronetAddressRejected {
  readonly ok: false;
  /**
   * A complete, user-facing sentence explaining what to fix. Shown verbatim —
   * callers must not reword or prefix it.
   */
  readonly reason: string;
}

export type OuronetAddressOutcome = OuronetAddressParsed | OuronetAddressRejected;

/** The sigil list as prose, for the unknown-prefix sentence. */
const PREFIX_LIST_SENTENCE = OURONET_ADDRESS_PREFIXES.map(
  (e) => `${e.prefix} (${e.originCurve === "apollo" ? "APOLLO " : ""}${e.isSmart ? "smart" : "standard"})`,
).join(", ");

const reject = (reason: string): OuronetAddressRejected => ({ ok: false, reason });

/**
 * Validate a pasted Ouronet account address and read its curve and smart/standard
 * kind off its prefix.
 *
 * Surrounding whitespace is trimmed and the result is NFC-normalized, so the
 * returned `address` is the canonical string to persist and compare. Rejects an
 * empty or whitespace-only input, an unknown or missing prefix, a prefix with no
 * account name after it, and any address carrying internal whitespace.
 */
export function parseOuronetAccountAddress(input: string): OuronetAddressOutcome {
  const address = input.normalize("NFC").trim();

  if (address.length === 0) {
    return reject("Enter an Ouronet account address.");
  }

  const entry = OURONET_ADDRESS_PREFIXES.find((e) => address.startsWith(e.prefix));
  if (!entry) {
    return reject(
      `An Ouronet account address must start with one of ${PREFIX_LIST_SENTENCE}.`,
    );
  }

  const body = address.slice(entry.prefix.length);
  if (body.length === 0) {
    return reject(`Add the account name after the ${entry.prefix} prefix.`);
  }
  if (/\s/.test(body)) {
    return reject("An Ouronet account address cannot contain spaces.");
  }

  return { ok: true, address, isSmart: entry.isSmart, originCurve: entry.originCurve };
}

/**
 * Why an APOLLO account cannot be OBSERVED (added by address).
 *
 * An observed row has exactly one source for its guard and its payment key:
 * the ordinary account-selector read. That read is filtered to DALOS prefixes
 * (`ui/internal/useAccountChainData.ts`), deliberately — the selector mapper
 * only recognises DALOS Genesis accounts and ONE unrecognised address fails
 * the whole batch, which is why the legacy My Codex sync dropped APOLLO
 * accounts from the list too. So an observed APOLLO row could never resolve
 * `guard` or `stoaChainLedger`: it would report "still reading from chain —
 * not settled yet" forever, be ineligible as a patron forever, and could not
 * even be SELECTED (`OuronetAccountsTab`'s `canSelect = !isApollo`, because an
 * APOLLO key cannot be an operations owner).
 *
 * A seed-derived APOLLO account is a different thing entirely and stays fully
 * supported — which is why the refusal names the seed as the way in rather
 * than implying the curve is unsupported.
 */
const APOLLO_NOT_OBSERVABLE =
  "APOLLO accounts (₱. / Π.) cannot be observed: they have no on-chain " +
  "account-selector state, so an observed row could never resolve its guard " +
  "or its payment key. Add it from its seed instead.";

/**
 * Validate a pasted address for the ADD-BY-ADDRESS flow — the general parser
 * plus the one policy rule that flow carries.
 *
 * Identical to {@link parseOuronetAccountAddress} for every DALOS address, and
 * passes its four rejection sentences through verbatim (one rejection, one
 * spelling). The addition is that APOLLO addresses are REFUSED: they parse,
 * they are real accounts, and they are simply not observable — see
 * {@link APOLLO_NOT_OBSERVABLE}.
 *
 * The policy lives HERE rather than in `parseOuronetAccountAddress` because
 * that parser is shared: `detectOriginCurve` decides key-material width from
 * it (1600 bits on DALOS Genesis, 1024 on APOLLO), `rebuildFullKey` reads its
 * table, and so does the chain-read prefix gate. Narrowing it would
 * reclassify every legitimate seed-derived APOLLO account.
 *
 * Both the store action (`addObservationalOuroAccount`) and the add form call
 * this one function, so the form can never accept a string the store would
 * refuse — nor spell the refusal differently.
 */
export function parseObservableOuronetAccountAddress(
  input: string,
): OuronetAddressOutcome {
  const parsed = parseOuronetAccountAddress(input);
  if (parsed.ok && parsed.originCurve === "apollo") {
    return reject(APOLLO_NOT_OBSERVABLE);
  }
  return parsed;
}
