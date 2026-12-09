# Register StoicTag — "Keyset failure ( keys-all ): 35d9be77f2…"

Owner-reported 2026-12-08. **Root cause confirmed, reproduced on mainnet, and
fixed** across all four flows that share the fee path. See "Resolution".

## Symptom

`Register StoicTag — Keyset failure ( keys-all ): 35d9be77f2…`

## Reproduction (live, exact)

Against the real `stoa` network, `node1.stoachain.com`,
`/local?signatureVerification=false` — which is precisely what
`CodexSigningStrategy`'s own `dirtyRead` simulate step calls, and the step
that raises this message (`codexStrategy.js:189-196`).

patron = AncientHodler, executor = DummyOff (an account with no active tag),
`GAS_PAYER` cap present, `coin.TRANSFER` caps built exactly as the modal
builds them:

| # | payment-key (`35d9be77f2…`) signature | gas cap | result |
|---|---|---|---|
| A | scoped to `coin.TRANSFER` ×4 | on another key | **Keyset failure ( keys-all ): 35d9be77f2...** |
| B | scoped, guard signer merged in | on another key | **same failure** |
| C | scoped **and** bare | on another key | SUCCESS |
| D | bare, no TRANSFER caps | on another key | SUCCESS |
| E | bare | **nowhere** | body OK; `preflight=true` → `Failed to buy gas` |
| F | **bare** | **on a different key** | **SUCCESS at full `preflight=true`** |
| G | scoped to `GAS_PAYER` only | on itself | **Keyset failure ( keys-all ): 35d9be77f2...** |

**G is the owner's case** (derivation below).

## Why

The STOA fee is not a top-level `coin.transfer`. The chain reaches it via:

`TS01-C4.pact:439-450` `CODEX|C_RegisterStoicTag`
→ `XB_CollectStoaDiscountedFrom patron executor stoa-fee false`
→ `XB_CollectStoaFull` (`PureV6/02_deploy.pact:1807`)
→ `XB_CollectDalosFuel` (`:1757`), where `:1773`:

```
(stoa-sender:string (ref-DALOS::UR_AccountStoa patron))
```

→ `XB_MoveDalosFuel` (`:1728`), and `:1751`:

```
(ref-coin::transfer executor executee amount)     ;; coin is stoa-ns.fungible-v1
```

`UR_AccountStoa` reads `kadena-konto` (`DALOS.pact:617`). For the owner that
is `k:35d9be77f2…` — a Kadena `k:` account, whose guard is exactly `keys-all`
over that single key. **That is the keyset in the error**, which is why the
message names the payment key and that predicate.

That enforce is satisfied only by a **bare** signature. A signature carrying
any capability list never satisfies it — proven by G, where the only clist on
the payment key is `GAS_PAYER` and it still fails.

### Ruled out (each tested, not assumed)

- **Signed `coin.TRANSFER` args being wrong.** They are correct. Live:
  INFO's `stoa-split` == the collector's split for tags of 2/3/6 glyphs
  (`[0.228, 0.456, 0.684, 0.912]` etc.), and `OI|UR_StoaTargets`
  (`IGNIS.pact:1337-1342`) is deliberately ordered `[demiurgoi[2], DALOS,
  demiurgoi[1], OUROBOROS]` so that `targets[i]` pairs with `split[i]` against
  `XB_CollectDalosFuel`'s `0,2,3,1` transfer order. The modal's positional
  `receivers[i] ↔ amounts[i]` pairing is right.
- **The INFO/exec floor divergence.** INFO splits
  `floor(discount × fee, STOAPREC)` (`IGNIS.pact:1031`), exec splits the
  unfloored product (`02_deploy.pact:1802`). Live-checked: identical for the
  owner's discount (0.76). Real but not biting.
- **Upstream pact-signature drift.** Regenerated manifest; diff is entirely
  `AQP-DSA`/`AQP-FVT`. Zero StoicTag entries changed. `C_RegisterStoicTag` is
  still `(patron executor tag-name)` and the modal sends that.
- **Duplicate signer entries.** Probed the real builder: a second
  `addSigner(pub)` for a pubkey already present is MERGED by `patchCommand`,
  keeping the existing clist. No duplicate entry is produced — and the
  signature stays **scoped**, which is itself part of the problem.

### Why it is the owner's case specifically (G)

`selectCapsSigningKey` (`@stoachain/stoa-core/dist/guard/guardUtils.js`)
**prefers the payment key** as the `GAS_PAYER` caps key:

```js
if (paymentKeyPub && codexPubs.has(paymentKeyPub) && !pureSigningPubs.has(paymentKeyPub)) {
    return { key: paymentKeyPub, isPaymentKey: true, impossible: false };
}
```

CORRECTED after running the real `analyzeGuard`/`selectCapsSigningKey`
against the owner's actual key set: **`2dd5ae3d…` is not in the codex at
all.** AncientHodler's `keys-any["2dd5ae3d…","35d9be77f2…"]` therefore
resolves to its ONLY available codex key — `35d9be77f2…`, the payment key
itself. So the payment key was already in `guardPubs`, and the bare
`addSigner(gp)` at the end of the build closure MERGED into the
already-scoped `coin.TRANSFER` entry instead of adding a bare one.

The owner's case is therefore **scenario A/B, not G** (G is what happens on a
codex where the payment key is NOT a guard key). Same root cause, same fix:
with the payment key carried in `guards:` it reaches `addSigner` as the only
entry for that pubkey, bare, and `selectCapsSigningKey` puts GAS_PAYER on
`2cc72ef061…`. Verified end to end by the owner: "The chain accepts this
transaction · 5,218 gas".

The other branch is no better: if the payment key *were* a guard signer, the
bare `addSigner(gp)` at `RegisterStoicTagModal.tsx:519` merges into the
already-scoped entry → scenario A/B. **Both branches fail**, which is
consistent with this flow being broken for every account, not just one.

### "Regression"?

The scoped payment signer has been there since `e694f72`; it was never bare
(`git log -S`). The flow only became *reachable* with `4ea63f0`, whose own
message says the execute button "had been permanently disabled by the first
bug above (INFO never resolving) … which is why this was never hit live
before now". So: long-standing latent defect, newly reachable.

## Resolution — applied

Verified signer shape (mainnet `/local`, `preflight=true`, which is the only
mode that actually buys gas):

| shape | plain /local | full preflight |
|---|---|---|
| no `GAS_PAYER` declared anywhere | SUCCESS | **FAILS — "Failed to buy gas: Capability not acquired"** |
| duplicate entry for one pubkey (one bare, one clisted) | FAILS | FAILS |
| `GAS_PAYER` placed on the GUARD key | FAILS (names the guard key) | FAILS |
| **payment BARE + `GAS_PAYER` on a third key + guard BARE** | SUCCESS | **SUCCESS** |

Three rules, all required together:

1. Exactly ONE signer entry per pubkey. A second `addSigner` for a pubkey
   that already carries a clist MERGES into it (`patchCommand`) — it does not
   add a bare signature.
2. Every key that must satisfy a bare `enforce-guard` — the payment key AND
   the account guard key — carries NO clist.
3. `GAS_PAYER` must still be declared, on a key that is neither.

### How the fix satisfies all three

The payment key is moved out of the capability list and into the `guards:`
array (the shape OuronetUI independently settled on, via its `extraGuards`).
That single move does two things:

- it reaches `addSigner(gp)` through `guardPubs` — i.e. BARE (rules 1+2); and
- it enters the strategy's `pureSigningPubs`, so `selectCapsSigningKey`,
  which otherwise PREFERS the payment key, skips it and puts `GAS_PAYER` on a
  different Codex key (rule 3).

`paymentKey: null` was tried first and is NOT sufficient: that selector's
fallback branch walks every Codex pubkey and returns the payment key anyway.
If no other Codex key is free, the strategy now refuses with its own
"No GAS_PAYER key available" instead of emitting a transaction the chain
rejects.

### Files changed

All four share one fee path (`XB_CollectDalosFuel -> XB_MoveDalosFuel ->
coin.transfer`), so all four get the same treatment:

- `zbom/modals/RegisterStoicTagModal.tsx` — the reported failure
- `zbom/modals/ActivateApolloPythiaKeyModal.tsx` — `XB_CollectStoaFull` (TS01-C4:495)
- `zbom/modals/RenameDualLaneModal.tsx` — `XB_CollectStoaFull` (TS01-C4:515)
- `zbom/modals/ActivateStandardAccountModal.tsx` / `ActivateSmartAccountModal.tsx`
  — `XE_CollectStoa -> XB_CollectStoaWithTrigger -> …` (same bottom)

### Deliberately NOT changed

`zbom/execute/nativeStoaTransfer.ts`, `ui/internal/SendStoaModal.tsx`,
`ui/internal/SendKadenaModal.tsx` call `coin.transfer` at TOP LEVEL, where
`coin.TRANSFER` is `@managed` and the clist is REQUIRED — their own comments
record the live "Managed capability coin.TRANSFER was not installed" failure
that adding it fixed. The dividing rule:

- `coin.transfer` invoked at top level by the transaction -> clist REQUIRED
- `coin.transfer` reached inside the module, guard enforced on the way in
  -> clist FORBIDDEN

### Correction to the incoming handoff

The handoff's answer to "where should GAS_PAYER ride" was "nowhere — a bare
signature already grants it". That is wrong, and the error mode is quiet: a
bare signature satisfies `enforce-guard` but does NOT acquire the gas
station's `DALOS|NATIVE-AUTOMATIC` capability guard. With `GAS_PAYER`
declared nowhere the transaction passes plain `/local` and fails only at
`preflight=true` / real submit. Plain `/local` never buys gas, which is the
likely source of the conclusion. Its other three points (bare payment
signature, the duplicate-entry trap, and sibling #3's collector chain) are
confirmed correct and were adopted.

## Regression test

`packages/codex-ouronet/tests/zbom-register-stoic-tag-verify.test.tsx`
asserts the SHAPE, not a count — one entry per pubkey, payment key clist
empty, `GAS_PAYER` present on a different key. A count-based assertion passes
throughout the entire bug, since the signer was always present and merely
scoped. Verified genuine: with the fix reverted it fails
(`expected [ { …(2) }, …(1) ] to deeply equal []`); restored, it passes.
The fixture needed a THIRD derived key, because guard and payment are both
bare signers now and `GAS_PAYER` needs a free one.
