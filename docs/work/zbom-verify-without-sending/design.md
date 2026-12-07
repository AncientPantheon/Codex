# ZBOM Verify-Without-Sending — Design

## Problem

Codex's own ZBOM modals (`packages/codex-ouronet/src/zbom/modals/*.tsx`, 12
of them, plus this session's own new `createRecordArweaveUpload`) have no
way to check a transaction will actually succeed before paying real gas
for it. A sibling app, OuronetUI, already built and shipped exactly this
— "facility #21," a "Verify without sending" control confirmed working by
the owner (screenshotted from its own "Papyrus" ZBOM frame). This topic
ports that proven mechanism into Codex rather than inventing a new one.

## Mechanism, confirmed against OuronetUI's real, shipped source this session

Three self-contained pieces, read directly from
`/home/ancientbox/ClaudeWS/OuroborosNetwork/daimons/OuronetUI/src/lib/signing/`:

1. **`signedBatch.ts`** — a module-level "stack of one": `openBatch()`
   throws if a batch is already open (two overlapping verifies must never
   interleave into one buffer); `captureSigned(signed)` records a signed
   command and returns its own hash as the request key (a Chainweb request
   key IS the command hash — known before broadcast); `closeBatch()`
   returns what was collected and clears the buffer; `abandonBatch()`
   discards without broadcasting, called in every verify's `finally` so a
   thrown verify can never leave a batch open for a LATER real send to be
   silently captured instead of sent.
2. **`preflight.ts`**'s `preflightSigned(signed, chainId)` — POSTs the
   REAL signed command to `{getPactUrl(chainId)}/api/v1/local?preflight=true&signatureVerification=true&rewindDepth=0`,
   a genuine Pact-node feature that runs the WHOLE validation path (gas
   buy, signature verification, evaluation) and includes nothing in a
   block. Returns `{ok, gas, data, error, warnings, requestKey}`. Never
   throws for a chain-level refusal (that's a result, not an exception);
   only a transport failure throws.
3. **The `submit` interception** — wherever a consumer's own `PactClient`
   is constructed, its `submit` method is wrapped: `if (isCollecting())
   return { requestKey: captureSigned(signed) }` instead of actually
   broadcasting. This is the ONE piece that is NOT portable verbatim — it
   has to be wired wherever THIS repo constructs its own client, which is
   NOT inside the shared `CodexSigningStrategy` package (confirmed:
   `this.client.submit(signed)` is the exact call
   `codexStrategy.js:222` makes — `CodexSigningStrategy` itself owns no
   client-construction logic at all).

**Confirmed construction point in THIS repo**
(`packages/codex-ouronet/src/resolver/resolverProvider.ts`,
`createOuronetResolverProvider`'s `createSigningStrategy`):
```ts
const pactClient =
  options.clientOverride ?? createClient(getPactUrl(STOACHAIN_CHAIN_ID));
return new CodexSigningStrategy(strategyResolver, pactClient as never);
```
This is the ONLY place, across the whole app, where a real `pactClient` is
built and handed to `CodexSigningStrategy` — the exact seam OuronetUI's
own `useCFMStrategy` wraps for the identical purpose. Topic's own fix:
wrap `pactClient` here, not inside the shared package, not inside every
modal.

**Modal wiring** (per modal, mirrors OuronetUI's own `handleExecute({verifyOnly})`
exactly): `verifyOnly` makes the SAME function run — `openBatch()` before,
`abandonBatch()` in `finally` — so guard analysis, caps, gas calibration,
and the signature itself all run through the EXACT path a real submission
would, proving what is being verified is what would actually be sent, not
a second, separately-constructed approximation of it. On `verifyOnly`,
after `strategy.execute(...)` returns, `closeBatch()` the one captured
command and hand it to `preflightSigned`; never reach `onSuccess`/
`setCurrentTransaction`/the post-tx cascade — nothing was actually sent.

**UI**: Codex already has its own `SigningZone.tsx`
(`packages/codex-ouronet/src/zbom/cfm/SigningZone.tsx`), a sibling to
OuronetUI's own file of the same name/purpose — the "Papyrus" frame the
owner's screenshot shows. It currently has no `verify` prop; OuronetUI's
own `SigningZoneProps.verify: { state, onVerify, disabled? }` contract
(confirmed read directly this session) is the one to port, in the same
zone, for the same structural reason OuronetUI's own doc comment gives:
"the execute row is ONE pinned unit of the Papyrus grid... Zone 3 is a
scrolling zone, and it is also where the question belongs: these are the
keys that will sign, and this asks the chain whether they can."

## Approach — scoped as ONE topic, built in two passes

**Pass 1 (this topic's actual plan): the mechanism + ONE real modal +
the new upload-recording call, proven end-to-end.** Wiring all 12
existing modals plus `createRecordArweaveUpload` in one shot is mechanical
repetition of an unproven pattern 13 times over — the real risk is in the
mechanism and the UI contract, not in any individual modal's own logic.
`RegisterStoicTagModal.tsx` is the pilot (already read in full this
session, has a `paymentKey`/`extraSigners` coin-transfer leg — the MORE
complex real case, so proving it there also proves the simpler
`createRecordArweaveUpload` case, which carries no coin transfer at all).

**Pass 2 (explicitly deferred, not part of this topic's plan): the
remaining 11 modals.** Once Pass 1's mechanism/UI contract is built,
reviewed, and proven on two real call sites, wiring the rest is the SAME
three-line addition (`verify={{state, onVerify: () => handleExecute({verifyOnly:true}), disabled}}`)
per modal — genuinely mechanical, and explicitly named here so it is a
deferred decision, not a silently-dropped scope.

## Acceptance criteria (Pass 1)

- [ ] `signedBatch.ts` (ported) and `preflight.ts` (ported) exist in this
      repo, with their own tests, behaviorally identical to OuronetUI's.
- [ ] `resolverProvider.ts`'s real `pactClient` construction is wrapped so
      `submit` captures instead of broadcasts while a batch is open — every
      OTHER existing caller of `createSigningStrategy` is unaffected when
      no batch is open (the overwhelmingly common case).
- [ ] `SigningZone.tsx` accepts an optional `verify` prop, absent on every
      existing caller (so every one of the other 11 modals is unchanged
      until Pass 2), rendering a "Verify without sending" control when
      present.
- [ ] `RegisterStoicTagModal.tsx` and `createRecordArweaveUpload`
      (`apps/codex-playground/src/ForeignChainsWiring.tsx`) each gain a
      working verify path: real guard analysis/caps/signing run, nothing
      is broadcast, a real node preflight result is shown.
- [ ] A thrown/cancelled verify never leaves a batch open for a later real
      send to be silently captured instead of broadcast.

## Out of scope (this topic)

- The remaining 11 ZBOM modals (Pass 2, explicitly deferred above).
- Any change to `CodexSigningStrategy` itself (shared package code this
  repo doesn't own) or to `@stoachain/kadena-stoic-legacy`'s client.
- Codex-backup's own dry-run (`runUploadDryRun`-style) — a separate,
  already-scoped topic (`codex-backup-dry-run`) under the sibling
  `local-permaweb-testbed` project, unrelated to Pact tx verification.
