# Unity in the Blockchain Accounts balance toggle — Design

## Problem

The Blockchain Accounts balance toggle offers `Stoa | UrStoa`. Unity is absent, so a
user holding Unity on any key other than the payment key of the currently-selected
Ouronet account has **no way to see it** — the consumer app's Unity page is scoped to
exactly that one key, because that is what wrap/unwrap move. The codex is the only
surface that enumerates every key the user owns.

## Verified facts (the handoff's claims, checked)

**The Pact read is correct, verbatim.** `_onchain/Ouronet/Deploy/PureV69/homunculus/
03_ALLCHAINS_unity.pact`: `(namespace "stoa-ns")`, `(module UNITY GOVERNANCE)` at :71,
`(implements stoa-ns.fungible-v1)` at :119 — a **namespaced** interface — and
`(defun get-balance:decimal (account:string))` at :1106. Deployed per-chain on all ten
(stated at :26, :28, :105, :1469). `UNITY|HOME-CHAIN = "0"` exists but is wrap/vault
only; the **ledger** is per-chain, so summing across `STOA_CHAIN_COUNT` (= 10) is right.

**`get-balance` RAISES on a missing row.** It is a bare `with-read`, so an account with
no row throws rather than returning `0.0`. The read must be `try`-wrapped — which is
also what makes the three-state below possible.

**The glyph in the handoff is wrong.** Unity is `Ụ` **U+1EE4**, not `Ṳ` U+1E72.
Authoritative: `StoaExplorer/frontend-stoa/src/lib/unity.ts:14`
(`String.fromCodePoint(0x1ee4)`), whose comment records that it replaced an earlier
U+1368 over tofu risk. The consumer has U+1E72 in three places including a test that
asserts it (`unitySubsidyPreview.test.ts:154`), so a green test pins the wrong value.

**There is no Unity brand hex anywhere in the workspace.** The explorer colours Unity
with Tailwind classes only — `text-cyan-600 dark:text-cyan-400` — and defines no
`--color-cyan-*` override, so those resolve to stock v4 values ≈ `#0891b2` (light) /
`#22d3ee` (dark). The consumer's `#4eb3e8` was sampled from a screenshot and matches
neither; its own comment blames a checkout that predates Unity, but it searched
`websites/Ouroscan` rather than `StoaExplorer/frontend-stoa`, which is five months
newer and full of Unity code. `#8c6329` is the **emblem** colour — documented as the
mean RGB of non-background pixels of a photographed gold mark — and is not a UI colour.

**The handoff's "`coin`'s column already distinguishes a failed read from zero" is
FALSE of this package**, and mirroring it would have propagated the defect. See D2.

## Decisions

### D1 — Presentation

| | glyph | codepoint | colour |
|---|---|---|---|
| Stoa | `❖` | U+2756 | `#eab308` (existing) |
| UrStoa | `✦` | U+2726 | `#9ca3af` (existing) |
| **Unity** | **`Ụ`** | **U+1EE4** | **`#22d3ee`** |

The existing two colours are the **owner's own picks for this panel**, recorded verbatim
at `StoaAccountsTab.tsx:160-165` — not explorer values. So Unity's colour is a decision,
not a lookup: `#22d3ee` is the explorer's dark-mode `cyan-400` (both the explorer and
this panel are dark), and it separates cleanly from yellow and grey in the same column.
The code records that it is matched to the explorer's **class**, not to a brand
constant, because none exists — so there is one line to change if a real token appears.

Unity's glyph is built with `String.fromCodePoint(0x1ee4)`, following the explorer's
house convention (greppable, reviewable without trusting the reader's font) rather than
this file's existing pasted literals — because U+1EE4 vs U+1E72 is exactly the confusion
that convention exists to prevent, and the consumer has already fallen into it.

### D2 — A three-state per-chain result, shared with the Stoa column

`coin`'s column does not distinguish a failed read from zero. Three mechanisms:

1. the ten chain reads are a `Promise.all`, so **one** chain throwing rejects the whole
   batch, sets `error` and leaves `byAddress` untouched — the column blanks for *every*
   address rather than degrading per chain;
2. the in-Pact `try` returns `{balance: 0, exists: false}`, which is how "account absent
   on this chain" is detected — and therefore swallows any per-account failure into the
   identical shape;
3. a successful-but-short response gives `rows.find() === undefined` → `exists: false` →
   `total += 0`, silently.

So the primitive is three-state per (address, chain):

```
type ChainReadState = "ok" | "empty" | "unknown";
// ok      — the chain answered and the account has a row
// empty   — the chain answered and the account has NO row (honest zero)
// unknown — the chain did not answer (transport/timeout/malformed)
```

- Per-chain fan-out uses **`Promise.allSettled`**, so a dead chain marks *that chain*
  `unknown` for every address and the other nine still report.
- `try`-wrapping **in Pact** keeps "no row" as a value, distinguishing it from transport
  failure rather than collapsing both.
- A total carries `unknownChains: number` so a surface can say *"total across 8 of 10
  chains — 2 did not answer"* instead of understating in silence.

**BEHAVIOUR CHANGE, stated deliberately:** this is applied to the **Stoa column too**,
not just Unity. Leaving coin understating while Unity reports "unknown" would put two
columns in one panel disagreeing about the same class of failure — the exact
two-surfaces-contradict pattern the previous review pass kept finding. The Stoa column
will start admitting an unanswered chain.

### D3 — "Empty" is a label, not a zero

Most keys hold no Unity. When every chain answered and none has a row, the column reads
**Empty** — matching what the Stoa column already does via `isEmpty: !anyExists` — never
`0.000000000000`, and never a hidden row. "Empty" (all answered, no rows) and "unknown"
(nobody answered) are different words, because they are different facts.

### D4 — The toggle becomes three segments, not a cycling state

`SplitSeamMedallion` (`ChainwebPanel.tsx:81`) is binary **by construction**:
`active: "left" | "right"`, two buttons, one divider. Its doc comment records an owner
correction that it must be *"two independent buttons, pick either directly"* — a single
medallion that toggled its own label was built in round 7 and rejected as a regression.

So it generalizes to **N always-visible, independently-tappable segments**, and Unity is
a third segment. A cycling toggle would re-introduce the rejected design.
`codex-arweave/src/panel/ArweavePanel.tsx:262` has a separate copy of this component and
is **not** touched.

### D5 — Fleet-wide total

A total across every key answers *"how much Unity do I hold, anywhere"*, which nothing
in the system currently answers. Included, derived from the same per-key reads (no extra
chain traffic), and it must exclude `unknown` chains from the sum while reporting how
many were excluded — a fleet total that silently omits a dead chain is the same defect
one level up.

## Acceptance criteria

1. The toggle offers `Stoa | UrStoa | Unity`, all three always visible and directly
   tappable; the existing two behave exactly as before.
2. Unity reads `(stoa-ns.UNITY.get-balance "<addr>")`, `try`-wrapped, once per chain
   across all ten, summed per key.
3. A chain that does not answer is `unknown` — never summed as zero — and the other
   chains still report.
4. A key whose chains all answered with no row reads **Empty**, not `0.000…`.
5. "Unknown" and "Empty" are distinguishable to the user.
6. The Stoa column gains the same three-state honesty.
7. Unity renders as `Ụ` (U+1EE4) in `#22d3ee`.
8. A fleet-wide Unity total is shown, excluding unknown chains and saying so.
