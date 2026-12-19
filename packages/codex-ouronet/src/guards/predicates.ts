/**
 * The guard predicate catalogue - the single definition.
 *
 * Previously this list lived privately inside `zbom/cfm/inputs.tsx`, which
 * also pulls in CodeMirror, the Pact grammar and the chain read layer. Any
 * other screen wanting the predicates had to either drag that whole graph in
 * or copy the list. Lifted here so neither is necessary; `inputs.tsx` now
 * imports it rather than owning it.
 */

export const PREDICATES = [
  { value: "keys-all",  label: "keys-all",  group: "Standard", minKeys: 1, description: "All keys must sign" },
  { value: "keys-any",  label: "keys-any",  group: "Standard", minKeys: 1, description: "Any single key may sign" },
  { value: "keys-2",    label: "keys-2",    group: "Standard", minKeys: 2, description: "At least 2 keys must sign" },
  { value: "stoa-ns.stoic-predicates.keys-1", label: "keys-1", group: "Stoic Basic", minKeys: 1, description: "Exactly 1 key must sign" },
  { value: "stoa-ns.stoic-predicates.keys-3", label: "keys-3", group: "Stoic Basic", minKeys: 3, description: "At least 3 keys must sign" },
  { value: "stoa-ns.stoic-predicates.keys-4", label: "keys-4", group: "Stoic Basic", minKeys: 4, description: "At least 4 keys must sign" },
  { value: "stoa-ns.stoic-predicates.at-least-51pct", label: "≥51%", group: "Stoic %", minKeys: 1, description: "At least 51% of keys must sign" },
  { value: "stoa-ns.stoic-predicates.at-least-60pct", label: "≥60%", group: "Stoic %", minKeys: 1, description: "At least 60% of keys must sign" },
  { value: "stoa-ns.stoic-predicates.at-least-66pct", label: "≥66%", group: "Stoic %", minKeys: 1, description: "At least 66% of keys must sign" },
  { value: "stoa-ns.stoic-predicates.at-least-75pct", label: "≥75%", group: "Stoic %", minKeys: 1, description: "At least 75% of keys must sign" },
  { value: "stoa-ns.stoic-predicates.at-least-90pct", label: "≥90%", group: "Stoic %", minKeys: 1, description: "At least 90% of keys must sign" },
  { value: "stoa-ns.stoic-predicates.keys-2-of-3", label: "2-of-3", group: "Stoic m-of-n", exactKeys: 3, description: "2 of 3 keys must sign" },
  { value: "stoa-ns.stoic-predicates.keys-3-of-5", label: "3-of-5", group: "Stoic m-of-n", exactKeys: 5, description: "3 of 5 keys must sign" },
  { value: "stoa-ns.stoic-predicates.keys-4-of-7", label: "4-of-7", group: "Stoic m-of-n", exactKeys: 7, description: "4 of 7 keys must sign" },
  { value: "stoa-ns.stoic-predicates.keys-5-of-9", label: "5-of-9", group: "Stoic m-of-n", exactKeys: 9, description: "5 of 9 keys must sign" },
  /* `minKeys` CORRECTED 2026-12-18, and these two were not a style issue -- they offered a
     keyset ANYONE CAN OPEN. The on-chain bodies are `(>= signed (- total 1))` and
     `(>= signed (- total 2))`, so at the counts previously allowed here the threshold falls to
     ZERO: `all-but-one` over 1 key is `signed >= 0`, `all-but-two` over 2 keys is `signed >= 0`.
     MEASURED in the Stoa sandbox with `(env-sigs [])` -- both `enforce-keyset` calls returned
     `true` with no signature present at all, while `all-but-one` over 2 keys correctly refused.
     Nothing downstream catches it either: such a guard is `w:`, so `UEV_EnforceGuardProtocol`
     admits it, and `C_RotateGuard`'s `safe` flag CONFIRMS it rather than refusing -- the flag
     asks "can this guard be satisfied right now", and a guard satisfied by nobody passes that
     test trivially. The minimum that leaves a real threshold is one key higher in each case. */
  { value: "stoa-ns.stoic-predicates.all-but-one", label: "all-but-one", group: "Stoic Tolerance", minKeys: 2, description: "All keys except one must sign" },
  { value: "stoa-ns.stoic-predicates.all-but-two", label: "all-but-two", group: "Stoic Tolerance", minKeys: 3, description: "All keys except two must sign" },
] as const;

export type PredValue = (typeof PREDICATES)[number]["value"];

/** True when `pred` is selectable for a keyset of `keyCount` keys. The
 *  m-of-n predicates require an EXACT key count; the rest a minimum. */
export function isPredAvailable(pred: string, keyCount: number): boolean {
  const p = PREDICATES.find((x) => x.value === pred);
  if (!p) return false;
  if ("exactKeys" in p && typeof p.exactKeys === "number") return keyCount === p.exactKeys;
  if ("minKeys" in p && typeof p.minKeys === "number") return keyCount >= p.minKeys;
  return true;
}

/** The predicates grouped in catalogue order, for a grouped picker. */
export function predGroups(): { group: string; items: typeof PREDICATES[number][] }[] {
  const out: { group: string; items: typeof PREDICATES[number][] }[] = [];
  for (const p of PREDICATES) {
    const last = out[out.length - 1];
    if (last && last.group === p.group) last.items.push(p);
    else out.push({ group: p.group, items: [p] });
  }
  return out;
}

/**
 * THE SMALLEST NUMBER OF SIGNATURES THAT SATISFIES `pred` OVER `total` KEYS.
 *
 * ──────────────────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS THE PRIMITIVE AND "does the keyset contain the key" IS NOT. Custody is not key
 * MEMBERSHIP, it is whether a key can act ALONE -- and that is a property of the predicate,
 * not of the list. The master key sitting in a `keys-any` pair is custody; the identical key
 * sitting in a `keys-all` pair is a co-signer who can do nothing by itself; in a `4-of-7` it
 * is one vote of four needed. Three different facts, one key list. A UI that reports the
 * first as "under custody" and the other two the same way is lying twice.
 *
 * Every figure below is read from the DEPLOYED predicate bodies
 * (`00_StoaSandbox/stoa-ns/modules/stoic-predicates.pact`), not from the labels, which
 * disagree with the code in two places: `keys-1` is documented "Exactly 1" and implemented
 * `(> signed 0)` -- i.e. AT LEAST one, identical to `keys-any` -- and the tolerance pair reads
 * as a threshold while being a subtraction that can reach zero.
 *
 * `"unsatisfiable"` is a real answer, not an error: the m-of-n predicates assert an EXACT key
 * count (`(and (= total 7) (>= signed 4))`), so a 7-key `4-of-7` keyset that gains an eighth
 * key can never be satisfied again by anyone. That is precisely what naively appending a key
 * to a threshold keyset does, which is why the custody planner must refuse it rather than
 * "just add the key".
 *
 * `null` means the predicate is not in the catalogue -- an unknown predicate must never be
 * guessed at, least of all in the direction of "probably fine".
 */
export function minimumSignersFor(pred: string, total: number): number | "unsatisfiable" | null {
  if (total < 0) return null;
  /** ceil(a/b) for non-negative integers, without floating point. */
  const ceilDiv = (a: number, b: number) => Math.floor((a + b - 1) / b);
  switch (pred) {
    case "keys-all": return total;
    case "keys-any": return Math.min(1, total) === 0 ? "unsatisfiable" : 1;
    case "keys-2":   return total >= 2 ? 2 : "unsatisfiable";
    case "stoa-ns.stoic-predicates.keys-1": return total >= 1 ? 1 : "unsatisfiable";
    case "stoa-ns.stoic-predicates.keys-3": return total >= 3 ? 3 : "unsatisfiable";
    case "stoa-ns.stoic-predicates.keys-4": return total >= 4 ? 4 : "unsatisfiable";
    // `(> signed (/ total 2))` -- Pact `/` on integers TRUNCATES, so this is floor(total/2)+1.
    case "stoa-ns.stoic-predicates.at-least-51pct": return Math.floor(total / 2) + 1;
    case "stoa-ns.stoic-predicates.at-least-60pct": return ceilDiv(total * 60, 100);
    case "stoa-ns.stoic-predicates.at-least-66pct": return ceilDiv(total * 2, 3);
    case "stoa-ns.stoic-predicates.at-least-75pct": return ceilDiv(total * 75, 100);
    case "stoa-ns.stoic-predicates.at-least-90pct": return ceilDiv(total * 9, 10);
    case "stoa-ns.stoic-predicates.keys-2-of-3": return total === 3 ? 2 : "unsatisfiable";
    case "stoa-ns.stoic-predicates.keys-3-of-5": return total === 5 ? 3 : "unsatisfiable";
    case "stoa-ns.stoic-predicates.keys-4-of-7": return total === 7 ? 4 : "unsatisfiable";
    case "stoa-ns.stoic-predicates.keys-5-of-9": return total === 9 ? 5 : "unsatisfiable";
    // The subtraction, reported HONESTLY: at total <= 1 / total <= 2 these are `signed >= 0`,
    // which no longer passes the picker but CAN still arrive from a guard already on chain.
    case "stoa-ns.stoic-predicates.all-but-one": return Math.max(0, total - 1);
    case "stoa-ns.stoic-predicates.all-but-two": return Math.max(0, total - 2);
    default: return null;
  }
}

/**
 * A GUARD NOBODY HAS TO SIGN FOR. `true` when the predicate is satisfied by ZERO signatures
 * over this key count -- i.e. the keyset is open to the world. Kept as its own named question
 * because it reads as a contradiction and therefore gets dismissed as impossible; it is not.
 */
export function isOpenToAnyone(pred: string, total: number): boolean {
  return minimumSignersFor(pred, total) === 0;
}
