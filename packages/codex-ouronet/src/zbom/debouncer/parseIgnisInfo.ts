/**
 * Pure parsers for a ZBOM INFO read result.
 *
 * An `URC_*`/`INFO_*` dirty-read returns the raw `@kadena/client` response
 * (`{ result: { status, data, ... } }`). My Codex reads the cost straight out
 * of `infoData.ignis["ignis-need"]` (see CoilCFMModal / BrumateCFMModal in
 * OuronetUI: `Number(infoData?.ignis?.["ignis-need"] ?? 0)`). These helpers
 * reproduce that unwrap + coerce so the read hook (and Wave 4's INFO zone) can
 * stay declarative and individually testable.
 */

/** Coerce a Pact-shaped numeric (number | string | `{ decimal }`) to a JS
 *  number, or `null` when absent/unparseable. */
export function coercePactDecimal(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "object" && "decimal" in (value as Record<string, unknown>)) {
    return coercePactDecimal((value as { decimal: unknown }).decimal);
  }
  return null;
}

/** Unwrap the `@kadena/client` dirty-read envelope to its payload object.
 *  Mirrors useT2Read's `data.result.data ?? data.result ?? data` unwrap. */
export function unwrapReadResult(raw: unknown): unknown {
  if (raw == null || typeof raw !== "object") return raw;
  const r = raw as { result?: { data?: unknown } };
  if (r.result && typeof r.result === "object" && "data" in r.result) {
    return r.result.data;
  }
  if ("result" in (raw as Record<string, unknown>)) return r.result;
  return raw;
}

export interface ParsedIgnisInfo {
  /** IGNIS gas the operation needs (0 ⇒ free). `null` when not present — and
   *  `null`, never 0, when the block is present but unreadable. */
  ignisNeed: number | null;
  /** Full (pre-discount) IGNIS cost, when the INFO function reports it. */
  ignisFull: number | null;
  /** Discount fraction/amount, when reported. */
  ignisDiscount: number | null;
  /** Human-readable cost note from the INFO function (`ignis-text`). */
  ignisText: string;
  /** Whether the block was absent by design, readable, or present-but-renamed.
   *  A consumer that ignores this and prints `ignisNeed` prints nothing rather
   *  than a zero, which is the point. */
  status: IgnisBlockStatus;
  /** Diagnostic when `status === "unreadable"`; `null` otherwise. */
  reason: string | null;
}

/** Parse the `ignis` block out of a (possibly wrapped) INFO read result.
 *  A thin projection of `readIgnisCost` — the validation lives there. */
export function parseIgnisInfo(raw: unknown): ParsedIgnisInfo {
  const r = readIgnisCost(raw);
  return {
    ignisNeed: r.need,
    ignisFull: r.full,
    ignisDiscount: r.discount,
    ignisText: r.text,
    status: r.status,
    reason: r.reason,
  };
}

// ── The cost blocks: ONE validating boundary, two faces ──────────────────────
//
// WHY THIS LIVES HERE AND WHY IT VALIDATES.
//
// The 2026-11-29 defect: an upstream Kadena→Stoa sweep renamed `ClientInfo`'s
// whole STOA cost block (`kadena`/`kadena-*` → `stoa`/`stoa-*`, 02_IGNIS.pact
// `OuronetInfoV4`). Five Ouronet preview screens read the old names through
// optional chains. The owner's own diagnosis of why that was so expensive:
//
//   "Optional-chained JS reads are especially bad here: a renamed field
//    becomes `undefined`, `toNum(undefined)` becomes 0, and a COST RENDERS AS
//    ZERO rather than failing."
//
// A silent zero on a cost display is worse than a blank, because a user may
// ACT on it. Simply re-pointing the chains at the new names and keeping the
// `?? 0` / `?? []` coercions would reproduce the identical trap under the next
// rename, so every consumer now reads the STOA block through `readStoaCost`,
// which refuses to produce a number it did not actually read.
//
// THE IGNIS HALF, boundaried 2026-11-29 in the same round. `ClientIgnisCosts`
// (`ignis-discount / ignis-full / ignis-need / ignis-text`) was NOT renamed by
// that sweep, so those reads WORK today — but they were written in exactly the
// shape that made the STOA break silent, `toNum(data?.ignis?.["ignis-need"])`,
// and `toNum(undefined)` is 0. Worse than the STOA case in one respect: 0 is
// the one IGNIS value the UI renders as the WORD "Free", and on the screens
// where the cost gates signing (`hasEnoughIgnis = balance >= ignisCost`) a
// cost of 0 makes the gate VACUOUSLY TRUE — Execute stays enabled on amounts
// nobody read. The same sweep that was safe here renamed the `kadena-konto`
// COLUMN, took out 33 call sites and was reverted (`01_DALOS.pact:853-869`),
// so "it has not been renamed yet" is not a property to rely on.
//
// ONE HELPER, TWO FACES. The discrimination below is identical for both
// blocks — only the key, the schema name and the field list differ — so it is
// written once in `readCostBlock` and projected by `readStoaCost` /
// `readIgnisCost`, which own their own field parsing (the STOA block has a
// split + targets list; the IGNIS block has neither) and their own copy. Two
// copies of the detector would be two things to keep in step under the next
// sweep, which is the failure mode this module exists to prevent.
//
// THE DISCRIMINATION, and the one ambiguity in it:
//
//   `absent`     the INFO function genuinely has no cost of this kind. Silent
//                — and it MUST be silent: most `INFO_*`/`URC_*` reads are
//                IGNIS-only, and plenty of reads are not `ClientInfo` at all.
//   `readable`   a conformant `ClientStoaCosts`/`ClientIgnisCosts`. Parse it.
//   `unreadable` a cost block IS present under names this build does not know.
//                A defect. Figures stay `null`, lists stay empty.
//
// `ClientInfo` declares BOTH `stoa:object{ClientStoaCosts}` and
// `ignis:object{ClientIgnisCosts}` as NON-optional, so a conformant ClientInfo
// always carries both. A payload missing one of them and carrying nothing
// cost-shaped elsewhere is therefore not a ClientInfo at all (another
// function's return shape) rather than a renamed field — the conservative read
// is `absent`, because shouting on that case would fire on every IGNIS-only
// screen, and false alarms are how real ones get ignored. Detection instead
// keys on the two signatures a rename actually produces, both unambiguous:
// the INNER names moved (the block is present, none of its canonical fields
// are), or the BLOCK name moved (no block under its own key, but an unexpected
// sibling holds something cost-shaped — precisely what the 2026-08-31 sweep
// did). The sibling scan cannot tell WHICH block was renamed when a payload is
// missing both, so each face reports its own key as the one it could not find;
// the signal — a cost block on the wire that this build cannot read — is true
// either way, and the diagnostic names the key it actually found.
//
// NOTE on `kadena-konto`: `01_DALOS.pact` deliberately KEPT that COLUMN name
// after the same sweep caused a mainnet outage ("A COLUMN NAME IS A WIRE
// FORMAT"). `ClientStoaCosts` was safe to rename precisely because it backs no
// table. Nothing here should ever be "helpfully" extended to account columns.

/** Whether an INFO payload's cost block could be read, and if not, why. The
 *  SAME three states for both blocks — one union so the two faces cannot drift
 *  into two vocabularies a consumer has to switch between. */
export type CostBlockStatus = "absent" | "readable" | "unreadable";

/** Whether an INFO payload's STOA cost block could be read, and if not, why. */
export type StoaBlockStatus = CostBlockStatus;

/** Whether an INFO payload's IGNIS cost block could be read, and if not, why. */
export type IgnisBlockStatus = CostBlockStatus;

/** The six fields of `ClientStoaCosts` (02_IGNIS.pact `OuronetInfoV4`). */
const STOA_COST_FIELDS = [
  "stoa-discount",
  "stoa-full",
  "stoa-need",
  "stoa-split",
  "stoa-targets",
  "stoa-text",
] as const;

/** The four fields of `ClientIgnisCosts` (02_IGNIS.pact:173-178). */
const IGNIS_COST_FIELDS = [
  "ignis-discount",
  "ignis-full",
  "ignis-need",
  "ignis-text",
] as const;

/** Top-level keys a STOA-op INFO read may legitimately carry: `ClientInfo`'s
 *  own five, plus the two our `let*` composites add (`info`, `receivers`).
 *  Anything else is a candidate for "a cost block we failed to name". */
const KNOWN_INFO_KEYS = new Set([
  "pre-text",
  "post-text",
  "ignis",
  "stoa",
  "output",
  "info",
  "receivers",
]);

/** Field-name SHAPES a cost block has regardless of its prefix. Used only to
 *  recognise a renamed block, never to read a value out of one. */
const COST_FIELD_SUFFIXES = ["-need", "-full", "-discount", "-split", "-targets"];

/** Does this value look like a cost block whose field names we do not know?
 *  Two or more cost-shaped keys — one alone is too weak (an unrelated object
 *  with a single `*-full` field would be a false alarm). */
function looksLikeCostBlock(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const hits = Object.keys(value as Record<string, unknown>).filter((k) =>
    COST_FIELD_SUFFIXES.some((suffix) => k.endsWith(suffix)),
  );
  return hits.length >= 2;
}

/** What one of `ClientInfo`'s two cost blocks is called and what it holds.
 *  The ONLY difference between the STOA and the IGNIS detection. */
interface CostBlockSpec {
  /** `ClientInfo`'s own key for this block. */
  readonly key: "ignis" | "stoa";
  /** The Pact schema that key holds — named in every diagnostic, because the
   *  next person debugging a rename needs the schema to go and read. */
  readonly schema: string;
  /** Its canonical field names. ANY ONE of them present means this is the
   *  block this build knows; none of them means the names moved. */
  readonly fields: readonly string[];
  /** How many fields that is, spelled out for the diagnostic sentence. */
  readonly fieldCount: string;
}

/** What {@link readCostBlock} found. */
interface CostBlockRead {
  status: CostBlockStatus;
  reason: string | null;
  /** The block's own fields — `null` unless `status === "readable"`, so a
   *  projection physically cannot reach into a block that was not read. */
  fields: Record<string, unknown> | null;
}

/**
 * The shared discrimination: find one of `ClientInfo`'s cost blocks in a
 * (possibly envelope-wrapped) INFO payload and decide whether this build can
 * read it. Knows nothing about what the fields MEAN — the two faces own that.
 */
function readCostBlock(raw: unknown, spec: CostBlockSpec): CostBlockRead {
  const payload = unwrapReadResult(raw);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    // Not settled, or not an object at all — the caller's loading/error state
    // owns this, so stay silent rather than cry rename.
    return { status: "absent", reason: null, fields: null };
  }
  const obj = payload as Record<string, unknown>;
  const block = obj[spec.key];

  if (block === undefined || block === null) {
    // The BLOCK name may have moved. Look for a cost-shaped object under a key
    // `ClientInfo` does not define.
    const renamed = Object.keys(obj).find(
      (k) => !KNOWN_INFO_KEYS.has(k) && looksLikeCostBlock(obj[k]),
    );
    if (renamed !== undefined) {
      return {
        status: "unreadable",
        reason:
          `a cost block is present under the unexpected key "${renamed}", and no "${spec.key}" ` +
          `block at all — the ${spec.schema} field names appear to have been renamed upstream.`,
        fields: null,
      };
    }
    return { status: "absent", reason: null, fields: null };
  }

  if (typeof block !== "object" || Array.isArray(block)) {
    return {
      status: "unreadable",
      reason: `the "${spec.key}" key is a ${Array.isArray(block) ? "list" : typeof block}, not a ${spec.schema} object.`,
      fields: null,
    };
  }

  const fields = block as Record<string, unknown>;
  const present = spec.fields.filter((f) => f in fields);
  if (present.length === 0) {
    const found = Object.keys(fields);
    return {
      status: "unreadable",
      reason:
        `the "${spec.key}" block carries none of the ${spec.fieldCount} ${spec.schema} fields; its keys are ` +
        `[${found.join(", ")}] — the field names appear to have been renamed upstream.`,
      fields: null,
    };
  }

  return { status: "readable", reason: null, fields };
}

/** A validated read of the STOA cost block. The numeric fields are `null`
 *  unless `status === "readable"` — by construction a caller cannot render a
 *  figure that was not actually on the wire. */
export interface StoaCostRead {
  status: StoaBlockStatus;
  /** `stoa-need` — what the op actually costs (0 ⇒ Gas Station covers it). */
  need: number | null;
  /** `stoa-full` — the pre-discount price. */
  full: number | null;
  /** `stoa-discount` — subunitary (0.55 ⇒ the patron pays 55%). */
  discount: number | null;
  /** `stoa-text` — the chain's own human-readable note. `""` when unavailable. */
  text: string;
  /** `stoa-split` EXACTLY as the chain sent it. These become `coin.TRANSFER`
   *  amounts, so the raw Pact values are preserved rather than round-tripped
   *  through a JS number. Empty unless readable. */
  splitRaw: unknown[];
  /** `stoa-split` normalized to decimal strings, index-aligned with
   *  `splitRaw`. For display and for callers that want no Pact shapes. */
  split: string[];
  /** `stoa-targets` — the protocol receiver ACCOUNTS (not yet resolved to
   *  k:/c: addresses; the `let*` composites do that on chain). */
  targets: string[];
  /** Why the block could not be read — for the honest UI state and for the
   *  next person debugging a rename. `null` unless `status === "unreadable"`. */
  reason: string | null;
}

/** The honest state a cost DISPLAY shows instead of a figure it does not have.
 *  Exported from the boundary so the six consumers cannot drift apart, and so
 *  a test asserts the same string a user reads. */
export const STOA_COST_UNREADABLE_NOTE =
  "STOA cost unreadable — the chain returned a cost block this build cannot parse.";

/** The compact form, for a cost row that has room for one word. */
export const STOA_COST_UNREADABLE_SHORT = "unreadable";

/** The execute-blocker reason. We will not sign a payment whose amounts we
 *  could not read. */
export const STOA_COST_UNREADABLE_BLOCKER = "STOA cost unreadable — not signing";

/** The STOA face's half of the shared detector. */
const STOA_SPEC: CostBlockSpec = {
  key: "stoa",
  schema: "ClientStoaCosts",
  fields: STOA_COST_FIELDS,
  fieldCount: "six",
};

const EMPTY_STOA_COST: Omit<StoaCostRead, "status" | "reason"> = {
  need: null,
  full: null,
  discount: null,
  text: "",
  splitRaw: [],
  split: [],
  targets: [],
};

/**
 * Read — and VALIDATE — the STOA cost block of a (possibly envelope-wrapped)
 * INFO payload. The single entry point every STOA-cost consumer goes through.
 */
export function readStoaCost(raw: unknown): StoaCostRead {
  const read = readCostBlock(raw, STOA_SPEC);
  if (read.fields === null) {
    return { ...EMPTY_STOA_COST, status: read.status, reason: read.reason };
  }
  const fields = read.fields;

  const rawSplit = Array.isArray(fields["stoa-split"]) ? (fields["stoa-split"] as unknown[]) : [];
  const rawTargets = Array.isArray(fields["stoa-targets"]) ? (fields["stoa-targets"] as unknown[]) : [];
  const text = fields["stoa-text"];

  return {
    status: "readable",
    need: coercePactDecimal(fields["stoa-need"]),
    full: coercePactDecimal(fields["stoa-full"]),
    discount: coercePactDecimal(fields["stoa-discount"]),
    text: typeof text === "string" ? text : "",
    splitRaw: rawSplit,
    split: rawSplit.map((a) => {
      const n = coercePactDecimal(a);
      return n == null ? "0.0" : String(n);
    }),
    targets: rawTargets.filter((t): t is string => typeof t === "string"),
    reason: null,
  };
}

// ── The IGNIS cost block: the same boundary, the other face ──────────────────

/** The IGNIS face's half of the shared detector. */
const IGNIS_SPEC: CostBlockSpec = {
  key: "ignis",
  schema: "ClientIgnisCosts",
  fields: IGNIS_COST_FIELDS,
  fieldCount: "four",
};

/** A validated read of the IGNIS cost block. The numeric fields are `null`
 *  unless `status === "readable"` — by construction a caller cannot render a
 *  figure that was not actually on the wire, and cannot render the word "Free"
 *  off a zero it invented. */
export interface IgnisCostRead {
  status: IgnisBlockStatus;
  /** `ignis-need` — what the patron actually pays (0 ⇒ genuinely free). */
  need: number | null;
  /** `ignis-full` — the pre-discount price. */
  full: number | null;
  /** `ignis-discount` — subunitary (0.55 ⇒ the patron pays 55%). */
  discount: number | null;
  /** `ignis-text` — the chain's own human-readable note. `""` when
   *  unavailable. */
  text: string;
  /** `ignis-need` EXACTLY as the chain sent it (`{ decimal }`, string or
   *  number), for the two tooltip cards that display the chain's own decimal
   *  rendering verbatim — `"1.0"` must not come back as `"1"`. Mirrors
   *  `StoaCostRead.splitRaw`'s reason for existing. `undefined` unless
   *  readable. */
  needRaw: unknown;
  /** Why the block could not be read — for the honest UI state and for the
   *  next person debugging a rename. `null` unless `status === "unreadable"`. */
  reason: string | null;
}

/** The honest state an IGNIS cost DISPLAY shows instead of a figure it does
 *  not have. Exported from the boundary so the consumers cannot drift apart,
 *  and so a test asserts the same string a user reads. */
export const IGNIS_COST_UNREADABLE_NOTE =
  "IGNIS cost unreadable — the chain returned a cost block this build cannot parse.";

/** The compact form, for a cost row that has room for one word. */
export const IGNIS_COST_UNREADABLE_SHORT = "unreadable";

/** The execute-blocker reason. We will not sign a transaction whose IGNIS cost
 *  we could not read: the patron pays it, and a cost of 0 we invented makes
 *  every "can the patron afford this?" check vacuously true. */
export const IGNIS_COST_UNREADABLE_BLOCKER = "IGNIS cost unreadable — not signing";

const EMPTY_IGNIS_COST: Omit<IgnisCostRead, "status" | "reason"> = {
  need: null,
  full: null,
  discount: null,
  text: "",
  needRaw: undefined,
};

/**
 * Read — and VALIDATE — the IGNIS cost block of a (possibly envelope-wrapped)
 * INFO payload. The single entry point every IGNIS-cost consumer goes through.
 */
export function readIgnisCost(raw: unknown): IgnisCostRead {
  const read = readCostBlock(raw, IGNIS_SPEC);
  if (read.fields === null) {
    return { ...EMPTY_IGNIS_COST, status: read.status, reason: read.reason };
  }
  const fields = read.fields;
  const text = fields["ignis-text"];

  return {
    status: "readable",
    need: coercePactDecimal(fields["ignis-need"]),
    full: coercePactDecimal(fields["ignis-full"]),
    discount: coercePactDecimal(fields["ignis-discount"]),
    text: typeof text === "string" ? text : "",
    needRaw: fields["ignis-need"],
    reason: null,
  };
}

export interface ParsedStoaChainInfo {
  /** Native STOA the operation needs (0 ⇒ Gas Station covers it). `null`
   *  whenever `status !== "readable"` — NEVER coerced to 0. */
  stoaChainNeed: number | null;
  stoaChainFull: number | null;
  stoaChainDiscount: number | null;
  stoaChainText: string;
  /** Whether the block was absent by design, readable, or present-but-renamed.
   *  A consumer that ignores this and prints `stoaChainNeed` will print
   *  nothing rather than a zero, which is the point. */
  status: StoaBlockStatus;
  /** Diagnostic when `status === "unreadable"`; `null` otherwise. */
  reason: string | null;
}

/** Parse the `stoa` (native-STOA) block out of an INFO read result. STOA-cost
 *  ops (Activate, Register StoicTag) report cost here, mirroring OuronetUI's
 *  `StoaChainCostDisplay` (`infoData.stoa["stoa-need"]`). A thin projection of
 *  `readStoaCost` — the validation lives there. */
export function parseStoaChainInfo(raw: unknown): ParsedStoaChainInfo {
  const r = readStoaCost(raw);
  return {
    stoaChainNeed: r.need,
    stoaChainFull: r.full,
    stoaChainDiscount: r.discount,
    stoaChainText: r.text,
    status: r.status,
    reason: r.reason,
  };
}

export interface ParsedStoaChainSplit {
  /** Protocol receiver addresses the native-STOA fee pays out to. */
  receivers: string[];
  /** Per-receiver amounts (decimal strings), index-aligned with `receivers`.
   *  The chain pre-computes these with the patron's discount applied — they are
   *  NOT an equal division of `stoa-full`. Empty whenever the cost block is
   *  absent OR unreadable, so the execute glue emits no transfer legs rather
   *  than paying a guessed amount. */
  amounts: string[];
  /** Whether the cost block the amounts came from could be read at all. */
  status: StoaBlockStatus;
  /** Diagnostic when `status === "unreadable"`; `null` otherwise. */
  reason: string | null;
}

/** Extract the native-STOA payment split (receivers + per-receiver amounts) from
 *  a STOA-op INFO read. Mirrors OuronetUI's RegisterStoicTagModal /
 *  ActivateStandardAccountModal: receivers come from the top-level `receivers`
 *  list, amounts from `stoa["stoa-split"]` via `readStoaCost`. Both default to
 *  empty so the execute glue emits zero coin.TRANSFER legs when the read
 *  hasn't settled — or when the block is there but unreadable. */
export function parseStoaChainSplit(raw: unknown): ParsedStoaChainSplit {
  const payload = unwrapReadResult(raw);
  const obj = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;

  const rawReceivers = Array.isArray(obj.receivers) ? obj.receivers : [];
  const receivers = rawReceivers.filter((r): r is string => typeof r === "string");

  const cost = readStoaCost(raw);
  return { receivers, amounts: cost.split, status: cost.status, reason: cost.reason };
}
