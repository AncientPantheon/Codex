# HANDOFF — Ouronet Master Admin custody, as a Codex feature

**Written 2026-12-18.** For the Codex package agent. Everything below about the chain was
*measured*, not inferred; where something is unverified it says so.

---

## UPDATE 2026-12-19 — THE `u:` BLOCKER IS GONE. BUILD FOR ALL FOUR ACCOUNT KINDS.

**Read this before §5, because it changes what you are building.** The handoff originally told
you that threshold (4-of-7) and keyset-ref accounts could be read but never *changed* — that
`DALOS` refused a composite user-guard in the account-guard slot. **The owner ruled on it and the
change is built and tested.** `UEV_EnforceGuardProtocol`'s key-based branch is now
`["k:" "w:" "r:" "u:"]`, so `(U|G::UEV_GuardOfAny [master-admin, owner])` installs.

So **do not build the "custody needs a composite guard here" dead end**. There is no account kind
that gets a message instead of a button. Plan the UI for all four.

Three things to hold onto, each of which will bite if you assume otherwise:

1. **IT IS NOT ON MAINNET YET.** The round is cut as `Deploy/PureV74` in the Ouronet repo — one
   module, one transaction, 92,234 gas — and is waiting on the owner to send it. Until it lands,
   every custody write still fails on chain. Build against the new behaviour, but do not read a
   failing write on mainnet as *your* bug until you have confirmed the round shipped.

2. **THE REFUSAL MESSAGE CHANGED.** It is now
   `Guard must be key-based or a composite user-guard (k:/w:/r:/u:); got '<prefix>'`. If anything
   in the package matches the old `Guard must be key-based (keyset/keyset-ref)` string, it will
   stop recognising the refusal — and silently, because a non-match reads as "some other error".

3. **`c:`/`m:`/`p:` ARE STILL REFUSED, and that is correct.** Only `u:` moved. A capability guard
   in the guard slot would make the account owned by whoever can *acquire* a capability, which no
   key holder can be shown to be — the sovereign could never recover it. Do not offer one.

**What was proven on the Ouronet side, so you do not re-derive it** (`[6.12]_DALOS-ADMIN.repl`
`<<TX-DA-004>>`, which drives add → prove → remove end to end on the Talos path):

| | |
|---|---|
| admin **alone** satisfies account ownership | yes |
| owner **alone** still satisfies it | yes |
| a signer in neither leg | refused |
| custody is removable (rotate back to the bare owner guard) | yes |
| standard account's `governor` tracks its guard (the `(= guard governor)` invariant) | holds |

Custody is **additive and reversible**, measured rather than argued. §3.2 and §6 below are updated
to match; §3.3's nesting brick is **unaffected** — admitting `u:` makes a composite installable, it
does nothing to make a composite *of a composite* safe, so composing against the account's
ORIGINAL guard rather than its current one is still your responsibility.

---

## 1. What this is, in the owner's words

When Ouronet migrated from Kadena to StoaChain, every Ouronet account had to be recreated. The
original guards could not be used, because a guard is **enforced at deploy time** and that would
have required holding every user's private key. Owner, 2026-12-18:

> *"What i did instead was add an Ouronet Admin master key … and made a keyset for the migrated
> accounts with 2 keys, their key and this key and used predicate keys-any. This … allowed me to
> create the accounts, since i had access to the Ouronet Admin Master Key, and allowed the users
> to also control their accounts as before. This however left accounts of users controllable by
> me. And i want to transform this into a feature."*

The feature is **transparency plus consent**: a user should be able to *see* that the Ouronet
Master Admin can act on their account, and *choose* to grant or revoke it.

The key:

```
1a4e15d3c51e0b73e92644600487ba8eaae312e1a178b91801d54e13c1b350a5
```

It is a **public** key. Shipping it in a client bundle grants no authority — authority is the
private half, which is not here. What it buys is the ability to tell a user the truth about
their own account without asking a server.

---

## 2. Why this belongs to Codex, not OuronetUI

Owner, 2026-12-18:

> *"what im thinking is that perhaps this has to be added at the Codex package level, right? But
> where do we store the variable with the Ouronet Admin Key, it should be stored probably at the
> codex package level, because its the codex that i think has to has this functionality in the
> first place, and OuronetUi simply adds the codex Ui with all the codex bounded buttons and
> functions."*

That is correct and it is also where the surfaces already live. OuronetUI **deleted** its own
`OuroAccountList.tsx` (commit `be7b9f3b`) and `GuardTree.tsx` (`29c4417c`); the Ouronet Accounts
tab, its row badges, the guard section and every rotate modal are in `packages/codex-ouronet`.
OuronetUI only mounts `CodexTabs` at `/app/codex-ui`.

So the key constant, the detection logic and the three UI surfaces all belong in
`codex-ouronet`, and OuronetUI gets them by consuming a new `@ancientpantheon/codex` release.

---

## 3. The on-chain facts — all measured

### 3.1 The composite-guard mechanism works, and the owner's instinct was right

`ouronet-ns.U|G.UEV_GuardOfAny (guards:[guard]) → guard` exists
(`1_SOVEREIGN/STAGE_01/1_Utilities/02_U_G.pact:136`), is declared on the live interface
`OuronetGuardsV2`, and is `(create-user-guard (UEV_Any guards))`. Probed in the Stoa sandbox:

| probe | result |
|---|---|
| composite of `[user keyset, master keyset]`, user key alone | **passes** |
| same, master key alone | **passes** |
| same, a stranger | **refused** |
| `keys-2` over 3 user keys + master branch — **one** user signature | **refused** (threshold preserved) |
| same — **two** user signatures | **passes** |
| same — master alone | **passes** |
| **keyset-ref** guard on either side of the composite | **passes** — `try` does permit the DB read |

So a 4-of-7 user keyset *can* be preserved exactly while the admin key gets its own branch.

### 3.2 …and until 2026-12-18 it was REFUSED in the account-guard slot (NOW RULED — read on)

`DALOS|C>ROTATE-OA-GUARD` calls `(UEV_EnforceGuardProtocol new-guard true)`, which enforces the
guard's principal prefix is one of `k:` / `w:` / `r:` — keyset, multi-key keyset, keyset-ref. A
`create-user-guard` is `u:`. The same check runs at account **creation**
(`DALOS|C>DEPLOY-STANDARD-OURONET-ACCOUNT`), so there is no window in which an Ouronet account
can hold a composite primary guard.

Verified identical in `Deploy/PureV65/01_deploy.pact`, i.e. it is what mainnet runs. It is
**test-pinned twice** — `REPL/Stage_01/[2.1]_Dalos.repl:310` and
`REPL/Stage_01/[6.12]_DALOS-ADMIN.repl:541` — with the stated rationale *"the anti-footgun that
stops an account being rotated into a guard nobody holds."*

**RULED 2026-12-18, AND THE SECTION HEADING ABOVE IS NOW WRONG — `u:` IS ADMITTED.** The owner
ruled to relax it, and the change is built: `UEV_EnforceGuardProtocol`'s key-based branch is now
`["k:" "w:" "r:" "u:"]`. `c:`/`m:`/`p:` stay refused, which is the half that was actually the
anti-footgun — a capability guard is satisfied by whoever can ACQUIRE a capability, which no key
holder can be shown to be, so an account rotated into one could never be recovered by its
sovereign. A user-guard differs in KIND: it closes over guards that are held by keys.

**It is NOT YET ON MAINNET.** The round is cut as `Deploy/PureV74` in the Ouronet repo — one
module, one transaction, 63.7 KB, 92,234 gas, no interface bump, no table work. **Until the owner
sends it, every custody write still fails on chain with
`Guard must be key-based or a composite user-guard (k:/w:/r:/u:); got 'u:'`** — note the message
itself changed, so a client matching the OLD string will stop recognising the refusal.

**What was verified before the ruling was implemented**, so do not re-derive it: with
`UEV_GuardOfAny [admin, owner]` installed as the primary guard, the ADMIN ALONE satisfies account
ownership, the OWNER ALONE still does, and a signer in neither leg is refused — asserted as three
separate assertions in `[6.12]_DALOS-ADMIN.repl` `<<TX-DA-004>>`, which also exercises add →
prove → REMOVE end to end on the Talos path. Custody is additive and reversible, measured, not
argued.

### 3.3 Nesting a composite inside a composite BRICKS the account

```
(UEV_GuardOfAny [(UEV_GuardOfAny [...]) master])
→ "Recursion detected by the runtime. Recursing in function: ouronet-ns.U|G.UEV_Any"
```

No key satisfies it, including the admin's. Account **creation** does exactly this nesting —
`DALOS|C>DEPLOY-*` proves the new guard with `(UEV_Any [guard, (create-capability-guard (GOV))])`
— so a composite can never be the guard an account is *born* with.

Day-to-day operation is safe: `UEV_StandardAccOwn` / `UEV_SmartAccOwn` enforce via plain
`enforce-guard` / `enforce-one`, not via `UEV_Any`.

### 3.4 What custody actually permits — the disclaimer must say this

| | Ouronet guard needed | native payment key needed |
|---|---|---|
| **wrap** native STOA → wSTOA | yes | **yes** (`coin`'s `DEBIT` enforces the payment key's own keyset) |
| **unwrap** wSTOA → native STOA | yes | **no** (the native leg debits LIQUID's own capability-guarded account) |

And `C_RotateStoa` is gated by `DALOS|F>OWNER` — *the same Ouronet guard and nothing else* — so a
custodian can **change the payout address and then unwrap to it**.

The owner's draft disclaimer said custody "won't allow him to spend from your Payment Key", which
is **true**, and implied STOA is unreachable, which is **false**. Say: *cannot spend the native
STOA sitting in your payment key*; **can** unwrap what is already inside Ouronet.

### 3.5 A separate, more urgent defect found on the way

`stoic-predicates` implements the tolerance predicates as subtractions:

```pact
(defun all-but-one (total signed) (>= signed (- total 1)))
(defun all-but-two (total signed) (>= signed (- total 2)))
```

At one key, `all-but-one` is `signed >= 0`. **Measured with `(env-sigs [])`: `enforce-keyset`
returned `true` with no signature at all.** Same for `all-but-two` over two keys. The guard
picker was offering exactly those combinations (`minKeys: 1` and `2`). Nothing downstream catches
it: such a guard is `w:` so the protocol check admits it, and `C_RotateGuard`'s `safe` flag
*confirms* it, because a guard satisfied by nobody passes "can this be satisfied right now"
trivially.

Already corrected to `minKeys: 2` / `3` in `predicates.ts`, with a regression test. **Keep it.**

---

## 4. What is already written (uncommitted, in this repo)

```
packages/codex-ouronet/src/guards/masterCustody.ts     NEW — key constant, readCustody, planCustodyChange
packages/codex-ouronet/src/guards/custodyCopy.ts       NEW — the disclaimer and per-state copy
packages/codex-ouronet/src/guards/predicates.ts         M  — minimumSignersFor, isOpenToAnyone, minKeys fix
packages/codex-ouronet/src/guards/__tests__/            NEW — 39 tests, all passing
packages/codex-ouronet/src/ui/tabs/OuronetAccountsTab.tsx      M — row tag + Add/Remove button
packages/codex-ouronet/src/zbom/modals/RotateGuardModal.tsx    M — `initialGuard` + `intent` props
packages/codex-ouronet/src/zbom/modals/ActivateStandardAccountModal.tsx  M — the activation toggle
packages/codex-ouronet/tests/zbom-prezbom-launcher-coverage.test.ts      M — inventory +1 launcher
```

`tsc` clean. Package suite at the pre-existing baseline (38 failures in 3 `tests/*` files, all
requiring a built `dist/` — unrelated, present before this work).

### The core API

```ts
readCustody(guard, resolveRef?) → { state, why, openToAnyone }
  state: "held" | "co-signer" | "none" | "unknown"

planCustodyChange(guard, "add" | "remove", resolveRef?)
  → { kind: "keyset", keys, pred, note }      // rotate to this
  | { kind: "needs-composite", reason }       // blocked on the u: ruling
  | { kind: "no-change", reason }
  | { kind: "refused", reason }
```

**Custody is NOT key membership.** `keys.includes(MASTER)` is wrong three ways out of four:

- `keys-any` over `[user, master]` → the admin acts **alone** → **custody**
- `keys-all` over `[user, master]` → the admin can do **nothing** alone → co-signer
- `4-of-7` including master → one vote of four → co-signer

The test is `minimumSignersFor(pred, keys.length) === 1 && keys.includes(MASTER)`, and the
minimum-signers table is derived from the **deployed predicate bodies**, not their labels — which
disagree in two places (`keys-1` is documented "Exactly 1" and implemented `(> signed 0)`).

**`unknown` must never degrade to `none`.** `resolveGuardKeys.ts`'s header already states why and
it is not hypothetical: Secure Master Account treats "not in use" as grounds to RELEASE a lock.
"We could not read your guard" and "your guard is clean" are opposite answers.

---

## 5. What the agent must still do

### 5.1 Resolve keyset-refs — this is the gap that matters most

`readCustody` is currently called **without** a `resolveRef`, so a `keyset-ref` guard reports
`"unknown"` and the row shows *"control state unreadable"*.

**That is most of the interesting accounts.** From the owner's own screenshot, `CustodiansVault`
is guarded by `keyset-ref (ouronet-ns.dh_sc_custodians-keyset)`. A custody feature that cannot
read those is not much of a feature.

The expansion already exists — `zbom/describeKeyset.ts` and `guards/resolveGuardKeys.ts`. Wire a
resolver into the expanded account view (one chain read per account, *not* in a list row), and
pass it to both `readCustody` and `planCustodyChange`.

### 5.2 Verify the three surfaces actually render

They are written but have **only** been verified by source-level tests and `tsc`. Nobody has seen
them, because OuronetUI consumes a published `@ancientpantheon/codex@1.13.0` and this is source.
Build, link, and look at:

1. **The row tag** — `OuronetAccountsTab.tsx`, inserted after `StoicTagPillar`. Only `held` and
   `openToAnyone` get a badge; `co-signer`/`none`/`unknown` deliberately do not (a badge on every
   normal row is a badge nobody reads, and `unknown` would fire on every keyset-ref account until
   5.1 lands). Honour the file's `compact ? <IconBadge/> : <span style={pillStyle(...)}/>` rule.
2. **The Add/Remove button** — in the Guard section beside Rotate Guard. Label flips on the
   detected state. Where the plan is not expressible it shows the *reason* instead of a button,
   rather than opening a dialog that says no.
3. **The activation toggle** — `ActivateStandardAccountModal`, default **off**.

### 5.3 The two-guard trap at activation — do not undo this

`newAccountGuard` is submitted **both** as transaction data (`ks`) and in `guards:`, which the
signing layer flattens into the set of signatures it demands. When custody is granted:

- the **data** must contain the admin key — that is the feature;
- the **signer set** must **not**, because the user's codex does not hold it and a signature
  nobody present can produce fails the activation outright.

So `submittedGuard` (widened, `keys-any`) goes into `addData("ks", …)` and `newAccountGuard` (the
user's own) stays in `guards:`. This is sound on chain: the deploy capability proves the new guard
with `UEV_Any [guard, capGuard]`, and `keys-any` over `[theirs, admin]` is satisfied by theirs
alone.

### 5.4 Grant/revoke reuses `RotateGuardModal`, deliberately

Custody *is* a guard rotation. A bespoke modal would be a second implementation of patron
selection, guard-key resolution, codex unlocking and — the one that matters — the **`safe` flag**,
which is the only thing standing between a user and an account rotated to a guard nobody can
satisfy. `initialGuard` seeds the editor without locking it; the user still edits and still signs.

### 5.5 What the planner must keep refusing

- **Appending a key to a threshold keyset.** `4-of-7`'s body is `(and (= total 7) (>= signed 4))`
  — an eighth key makes it satisfiable by **nobody**.
- **Rewriting the predicate to `keys-any` instead.** Keeps every key and silently demolishes a
  four-signature threshold to one.
- **Removing the admin key when it is the only key** — leaves an account nobody can open.
- **Nesting a composite in a composite** — §3.3.

All four are one-way. None may be chosen on the user's behalf.

### 5.6 Cut a release

`codex-ouronet` is bundled into the umbrella `@ancientpantheon/codex` (currently 1.13.0), which is
what OuronetUI depends on. Publish via the repo's existing ceremony (`/wasp:pollinate`), then bump
`"@ancientpantheon/codex"` in `OuronetUI/package.json`.

---

## 6. The `u:` ruling — ANSWERED 2026-12-18 (was: open question blocking §5.5)

**ANSWERED 2026-12-18 — YES.** This section is kept because the reasoning is still the record of
why, but it is no longer a question. See §3.2 for the ruling, what shipped, and what is still
pending a send.

**The remaining gate is a DEPLOY, not a decision.** Until `Deploy/PureV74` lands on StoaChain,
single-key and `keys-any` accounts work fully; threshold and keyset-ref accounts can be *read and
reported* but not *changed*. After it lands, all four work — and §5.1 (keyset-ref resolution)
becomes the only thing between the package and a complete feature, which is why it is item one.

**One thing the ruling did NOT change, and the agent must not assume it did:** §3.3's nesting
brick. Admitting `u:` makes a composite installable; it does nothing to make a composite OF a
composite safe. The client is still responsible for composing against the account's ORIGINAL
guard rather than its current one.
