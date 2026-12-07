## Wave 1
- [ ] T1: Port `signedBatch.ts` + `preflight.ts` — done when:
      `packages/codex-ouronet/src/zbom/execute/signedBatch.ts` (new) exports
      `openBatch(): void` (throws `"A transaction batch is already being
      constructed. Finish or abandon it first."` if one is already open),
      `captureSigned(signed: ICommand): string` (throws if `batch` is
      `null`; throws if `signed.hash` is falsy — "signed command carries no
      hash — cannot derive a request key"; otherwise pushes `{signed,
      requestKey: signed.hash}` and returns the hash), `peekBatch():
      readonly CapturedTx[]`, `closeBatch(): CapturedTx[]` (returns the
      batch, sets it back to `null`), `abandonBatch(): void` (sets batch to
      `null` unconditionally, idempotent), `isCollecting(): boolean` —
      ported byte-for-byte in BEHAVIOR (not necessarily identical comments)
      from `/home/ancientbox/ClaudeWS/OuroborosNetwork/daimons/OuronetUI/src/lib/signing/signedBatch.ts`,
      adapted only where this repo's own `ICommand` import path differs
      (use `@stoachain/kadena-stoic-legacy/types`, matching this package's
      existing imports elsewhere, e.g. `stoicTagExecOps.ts`). Export
      `CapturedTx { signed: ICommand; requestKey: string }`.
      `packages/codex-ouronet/src/zbom/execute/preflight.ts` (new) exports
      `PreflightOutcome { ok: boolean; gas: number | null; data: unknown;
      error: string | null; warnings: string[]; requestKey: string }` and
      `async function preflightSigned(signed: {hash:string;cmd:string;sigs:{sig:string}[]},
      chainId?: string): Promise<PreflightOutcome>` — ported byte-for-byte
      in BEHAVIOR from OuronetUI's own `preflight.ts`: POSTs to
      `${getPactUrl(chainId ?? KADENA_CHAIN_ID)}/api/v1/local?preflight=true&signatureVerification=true&rewindDepth=0`
      (import `getPactUrl`/`KADENA_CHAIN_ID` from `@stoachain/stoa-core/constants`,
      this package's own existing import path — confirmed used identically
      in `stoicTagExecOps.ts`/`RegisterStoicTagModal.tsx`), throws on a
      non-2xx response or unparseable JSON (a transport failure is not a
      verdict), reads BOTH the nested `preflightResult`/`preflightWarnings`
      shape and the flat dirty-read shape (a node that ignored the query
      params), NEVER throws for a chain-level refusal (returns
      `{ok:false, ...}` instead). Also export
      `wasRealPreflight(raw: unknown): boolean` (checks `"preflightWarnings"
      in raw`) for a caller that wants to know whether the node actually
      honored the preflight query params.
      Tests (`packages/codex-ouronet/tests/zbom-signed-batch.test.ts`,
      `packages/codex-ouronet/tests/zbom-preflight.test.ts`, both new):
      `signedBatch` — `openBatch` then `openBatch` again throws;
      `captureSigned` with no open batch throws; `captureSigned` on a
      signed command with no `hash` throws; a normal
      open→capture→capture→close round-trip returns both captured entries
      in order and leaves `isCollecting()` false; `abandonBatch` after
      `openBatch` clears it without needing `closeBatch` first;
      `abandonBatch` with nothing open is a no-op, not a throw.
      `preflight` — mock `globalThis.fetch`: a `preflightResult`-nested
      success response resolves `{ok:true, gas:<number>, ...}`; a
      `preflightResult`-nested failure response resolves `{ok:false,
      error:<the real message>}`; a FLAT (non-nested) response is still
      parsed correctly (the "downgraded node" case); a non-2xx HTTP status
      throws; unparseable JSON throws; `wasRealPreflight` is true only for
      a response carrying `preflightWarnings`.
      `npx vitest run packages/codex-ouronet/tests/zbom-signed-batch.test.ts packages/codex-ouronet/tests/zbom-preflight.test.ts`
      passes; `npx tsc --noEmit` (codex-ouronet) clean.
  - files: `packages/codex-ouronet/src/zbom/execute/signedBatch.ts`,
    `packages/codex-ouronet/src/zbom/execute/preflight.ts`,
    `packages/codex-ouronet/tests/zbom-signed-batch.test.ts`,
    `packages/codex-ouronet/tests/zbom-preflight.test.ts`

## Wave 2 (depends on Wave 1)
- [ ] T2: Wrap the real `pactClient`'s `submit` in `resolverProvider.ts` —
      done when: `packages/codex-ouronet/src/resolver/resolverProvider.ts`'s
      `createSigningStrategy` wraps whatever `pactClient` it resolves
      (`options.clientOverride ?? createClient(getPactUrl(STOACHAIN_CHAIN_ID))`)
      in a thin object that spreads every property of the real client
      verbatim EXCEPT `submit`, which becomes: `submit: async (signed) =>
      isCollecting() ? { requestKey: captureSigned(signed) } :
      realClient.submit(signed)` (import `isCollecting`/`captureSigned`
      from Wave 1's own `../zbom/execute/signedBatch.js`) — every OTHER
      method on the client (whatever `dirtyRead`/etc. `CodexSigningStrategy`
      also calls) passes through completely untouched, so simulation/gas
      calibration during a real OR verify-only `execute()` call behaves
      identically either way; only the final broadcast step differs. This
      wrapping applies REGARDLESS of `options.clientOverride` being
      supplied — a test-injected override gets the same batch-awareness a
      real client does, so a future test can exercise verify-without-
      sending against an injected fake client too. New test
      (`packages/codex-ouronet/tests/resolver-provider-verify-batch.test.ts`)
      constructs a strategy via `createOuronetResolverProvider(...).createSigningStrategy(...)`
      with an injected `clientOverride` (a fake object with a `submit` spy
      and whatever other method(s) `CodexSigningStrategy.execute` actually
      calls on it — read `codexStrategy.js` to confirm exactly which
      methods are called, mirroring whatever fake shape
      `RegisterStoicTagModal.tsx`'s OWN existing tests already use for a
      fake Pact client if such a test exists; if none does, build the
      minimal fake this strategy's real `execute()` call path needs),
      opens a batch, calls the resulting strategy's own
      `.client.submit(fakeSignedCommand)` directly (or drives it via a
      minimal real `execute()` call if that is more honest — your call,
      document it), and asserts: the fake client's own real `submit` was
      NEVER called while the batch was open, and the returned
      `requestKey` matches `captureSigned`'s own return for that signed
      command; after `closeBatch()`/outside any open batch, a normal
      `submit` call passes straight through to the real
      fake client's `submit` method, called exactly once, with the exact
      signed command.
      `npx vitest run packages/codex-ouronet/tests/resolver-provider-verify-batch.test.ts`
      passes; `npx tsc --noEmit` (codex-ouronet) clean; the package's FULL
      existing test suite still passes (this wrapping must be invisible to
      every caller that never opens a batch — confirm nothing regressed).
  - files: `packages/codex-ouronet/src/resolver/resolverProvider.ts`,
    `packages/codex-ouronet/tests/resolver-provider-verify-batch.test.ts`

- [ ] T3: `SigningZone.tsx` gains an optional `verify` prop — done when:
      `packages/codex-ouronet/src/zbom/cfm/SigningZone.tsx`'s
      `SigningZoneProps` gains `verify?: { state: null | {phase:"running"} |
      {phase:"error"; message:string} | {phase:"done"; outcome: {ok:
      boolean; gas: number|null; error: string|null; warnings: string[];
      requestKey: string}}; onVerify: () => void; disabled?: string|null }`
      — the exact shape OuronetUI's own `SigningZoneProps.verify` already
      uses (read directly this session,
      `OuronetUI/src/components/cfm/SigningZone.tsx`). When `verify` is
      `undefined` (every existing caller today — all 12 modals, unchanged
      in THIS topic), the zone renders EXACTLY as it does now — zero
      visual/behavioral change, proven by a test that mounts the zone with
      no `verify` prop and asserts no "Verify without sending" text/button
      exists anywhere in the render. When `verify` is supplied: a "Verify
      without sending" button (disabled when `verify.disabled` is a
      non-null string, showing that string as its own label/tooltip,
      mirroring how the existing Execute button already shows its own
      `disabledReason`); `verify.state.phase === "running"` shows a
      pending indicator; `"error"` shows `state.message`; `"done"` shows
      the outcome's `ok`/`gas`/`error`/`warnings` in the SAME zone,
      distinctly from the signer-row guard analysis above it (never
      conflated with "this guard is satisfied," which is a different,
      unrelated question). Clicking the button (when not disabled) calls
      `verify.onVerify()`.
      New/extended tests in whatever test file already covers
      `SigningZone.tsx` (find it via `grep -rl "SigningZone" packages/codex-ouronet/tests/`;
      if none exists, create `packages/codex-ouronet/tests/zbom-signing-zone-verify.test.tsx`)
      cover: the "no `verify` prop → unchanged" case above; clicking
      "Verify without sending" calls the injected `onVerify` exactly once;
      each of the four `state` shapes renders its own distinct, correct
      content; a `disabled` reason disables the button and is shown.
      `npx vitest run` (whichever file(s) you touched) passes; `npx tsc
      --noEmit` (codex-ouronet) clean.
  - files: `packages/codex-ouronet/src/zbom/cfm/SigningZone.tsx`, plus
    whichever existing or new test file covers it (identify/create per
    the instructions above)

## Wave 3 (depends on Wave 2)
- [ ] T4: Wire `verifyOnly` into the pilot — `RegisterStoicTagModal.tsx` —
      done when: `packages/codex-ouronet/src/zbom/modals/RegisterStoicTagModal.tsx`'s
      `handleExecute` gains an `opts?: { verifyOnly?: boolean }` parameter
      (mirroring OuronetUI's own `handleExecute(opts?: {verifyOnly?:
      boolean})` exactly): `verifyOnly = opts?.verifyOnly === true`; when
      true, `openBatch()` BEFORE the real `strategy.execute({...})` call
      this file already makes (its own existing build-closure/guards/
      paymentKey/extraSigners construction is COMPLETELY UNCHANGED — the
      same real call, not a second construction), and after it resolves:
      `closeBatch()`, take the one captured entry, call
      `preflightSigned(captured[0].signed)`, store the outcome in a new
      `const [verifyState, setVerifyState] = useState<...>(null)` (the
      same shape Wave 1's T1/Wave 2's T3 already define), and `return`
      BEFORE any of the existing `_tx.submitted(requestKey)` / `onSuccess`
      / `onClose` / post-tx-cascade code — none of that may run for a
      verify, since nothing was actually sent. The existing `catch` block
      additionally sets `verifyState` to the `{phase:"error"}` shape when
      `verifyOnly` was true. A `finally` block calls `abandonBatch()`
      whenever `verifyOnly` was true — unconditionally, so a verify that
      throws between `openBatch()` and `closeBatch()` (e.g. a cancelled
      password prompt) can never leave a batch open for a later real
      Execute to be silently captured instead of sent. The modal's own
      `<SigningZone ... />` render gains
      `verify={{state: verifyState, onVerify: () => { void handleExecute({verifyOnly: true}); }, disabled: blockerReason}}`
      (reusing the SAME `blockerReason` the existing Execute button's own
      `disabled` logic already computes — a verify should be refused for
      exactly the same reasons Execute would be, never a separate,
      looser gate).
      Also, per design.md's own Pass-1 scope: `apps/codex-playground/src/ForeignChainsWiring.tsx`'s
      `createRecordArweaveUpload` factory gains an optional `verifyOnly?:
      boolean` parameter on its returned function's own params (alongside
      the existing `arweaveTxId`/`uploadedBytes`): when true, wraps its
      own `execute({build, guards})` call the SAME way — `openBatch()`
      before, `closeBatch()`+`preflightSigned` after, `abandonBatch()` in
      `finally` — and RESOLVES the `PreflightOutcome` instead of returning
      `void` (widen the factory's returned function's return type to
      `Promise<PreflightOutcome | void>` accordingly: `void` for a normal,
      non-`verifyOnly` call exactly as today, `PreflightOutcome` only when
      `verifyOnly` was requested). This has no UI trigger in this pass
      (there is no existing modal/button for this headless call) — it is
      a working, tested, programmatic capability only, explicitly per
      design.md's own acceptance criterion wording ("each gain a working
      verify path").
      New tests extend `packages/codex-ouronet/tests/` (find
      `RegisterStoicTagModal`'s own existing test file via `grep -rl
      "RegisterStoicTagModal" packages/codex-ouronet/tests/`) covering:
      clicking "Verify without sending" runs real guard analysis/caps/
      signing (assert the injected fake client's `submit` was NEVER
      called) and ends with a real `preflightSigned`-shaped outcome shown
      in the zone; a verify that throws (e.g. a rejected password prompt)
      leaves `isCollecting()` false afterward (no leaked open batch) —
      proven by then performing a REAL Execute immediately after and
      confirming the fake client's `submit` WAS called for that real one
      (i.e. the real send path was never silently swallowed by a stuck
      batch). `apps/codex-playground/tests/arweave-restore-eligibility-wiring.test.ts`
      (or wherever `createRecordArweaveUpload`'s own tests already live —
      confirmed earlier this session as that file) gains a test calling
      the returned function with `verifyOnly: true` and asserting it
      resolves a `PreflightOutcome`-shaped value with the injected fake
      `execute`'s own `submit` never reaching a real broadcast (mock
      `preflightSigned` itself at the module level for this test, same
      convention already used for `isCodexIdentityRegisteredOnChain`/etc.
      module mocks in that file, so no real network call happens).
      `npx vitest run packages/codex-ouronet/tests apps/codex-playground/tests`
      passes (both packages); `npx tsc --noEmit` clean for both
      `codex-ouronet` and `codex-playground`.
  - files: `packages/codex-ouronet/src/zbom/modals/RegisterStoicTagModal.tsx`,
    `apps/codex-playground/src/ForeignChainsWiring.tsx`, plus the
    identified/extended test files for both (per the instructions above)
