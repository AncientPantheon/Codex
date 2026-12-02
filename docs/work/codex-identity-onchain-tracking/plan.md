## Wave 1
- [ ] T1: Fix `buildRegisterCodexIdentityTx` to target the real deployed
      `A_RegisterCodexIdentity` signature — done when: `packages/codex-ouronet/src/state/store.ts`'s
      `buildRegisterCodexIdentityTx` interface (currently `(opts?: {
      registeredBy?: string }) => UnsignedPactTx`, ~line 846) and implementation
      (~line 3308) are changed to `(opts: { patron: string; executor: string;
      registeredBy: string }) => UnsignedPactTx` — `registeredBy` is no longer
      optional/conditionally-pushed (a real 7-arg Pact call has no optional
      trailing arg); `function` becomes `"A_RegisterCodexIdentity"` (was
      `"register-codex-identity"`); `args` becomes exactly `[opts.patron,
      opts.executor, identity.formatted, identity.standardPublicKey,
      identity.smartPublicKey, { keys: [guardPub], pred: "keys-all" },
      opts.registeredBy]` (7 positional args, composite `codex-id` via
      `identity.formatted` as arg 3, guard keyset as arg 6) — matching
      `docs/work/codex-identity-onchain-tracking/design.md`'s "Fixed,
      unambiguously" section verbatim. The doc comment above the interface is
      updated to drop "PLACEHOLDER arg order" language and state the 7-arg
      shape is the confirmed-live mainnet signature, still noting
      `public-standard`/`public-smart`'s exact semantic meaning is unresolved
      (per design.md's "Left as the most defensible available value" section).
      `npx vitest run packages/codex-ouronet/tests/state-build-register-codex-identity-tx.test.ts`
      passes with the existing CodexIdentityError/CodexGuardError tests intact
      and new/updated assertions on the 7-arg shape (function name, arg order,
      composite codex-id value, unconditional `registeredBy` presence,
      `patron`/`executor` now required — a call site omitting either is a
      TypeScript compile error, not a runtime default).
  - files: `packages/codex-ouronet/src/state/store.ts`, `packages/codex-ouronet/tests/state-build-register-codex-identity-tx.test.ts`

- [ ] T2: Widen `UploadResult` with the real posted byte size — done when:
      `packages/arweave-core/src/upload/types.ts`'s `UploadResult` interface
      (currently `{ id, ownerAddress, itemId, tags }`, line 124) gains an
      additive `uploadedBytes?: number` field with a doc comment stating it is
      the real UTF-8/binary byte length of the posted payload, not the
      plaintext/pre-encryption size, and is optional only for source-level
      backward compatibility (every real construction site below always sets
      it). `packages/arweave-core/src/upload/nativeUpload.ts`'s module-private
      `byteSizeOf(data: string | Uint8Array): number` (line 170-172) is
      exported (add `export` to its declaration) so other modules in this
      package can reuse the exact same byte-counting logic instead of
      duplicating it. `packages/arweave-core/src/upload/upload.ts` imports
      `byteSizeOf` from `./nativeUpload.js` and its `uploadData` function's
      return object (lines 119-124) becomes `{ id: posted.id, ownerAddress,
      itemId, tags, uploadedBytes: byteSizeOf(params.data) }`. Done when
      `npx vitest run packages/arweave-core/tests/upload.test.ts` passes with a
      new test asserting `uploadedBytes` equals `new TextEncoder().encode(x).length`
      for a string payload and `.byteLength` for a `Uint8Array` payload (both
      cases, two new assertions/tests), and
      `npx vitest run packages/arweave-core/tests/upload-codex-backup.test.ts`
      passes unmodified (uploadCodexBackup delegates to uploadData, so the new
      field flows through with zero changes needed in that file or its test).
  - files: `packages/arweave-core/src/upload/types.ts`, `packages/arweave-core/src/upload/nativeUpload.ts`, `packages/arweave-core/src/upload/upload.ts`, `packages/arweave-core/tests/upload.test.ts`

- [ ] T3: New module exposing the CODEX module's on-chain Arweave-tracker reads
      and the self-service record call's pact-code builder — done when:
      `packages/codex-ouronet/src/zbom/arweaveTracker.ts` is created (sibling
      to the existing `ouroSelectorReads.ts`/`stoicTagExecOps.ts` in the same
      directory, same `pactRead`-from-`@stoachain/stoa-core/reads` seam those
      files already use) exporting:
      - `export interface ArweaveTrackerRow { codexId: string; arweaveTxId: string; uploadTime: string; uploadedBytes: number }`
        — the shape of one row from `CODEX|S|ArweaveTracker`
        (`{codex-id, arweave-tx-id, upload-time:time, uploaded-bytes:integer}`
        per design.md), with `uploadTime` as the raw string the chain returns
        (no Date parsing — callers format as needed).
      - `export async function isCodexIdentityRegisteredOnChain(codexId: string): Promise<boolean>`
        — builds `(ouronet-ns.CODEX.UR_CIX|DataOrNull "<codexId>")`, calls
        `pactRead(pactCode, { tier: "T3" })`, returns `false` when
        `!response?.result || response.result.status === "failure"` (read
        failure treated as "cannot confirm registered", never thrown), and
        otherwise returns `response.result.data?.["is-registered"] === true`
        — explicitly checking the `is-registered` FIELD on the always-present
        sentinel object `UR_CIX|DataOrNull` returns (confirmed this session
        against `21_CODEX.pact`'s own `UDC_CIX|Unregistered`/`WithRegisteredFlag`
        branches: absence returns an object with `is-registered: false`, NOT
        Pact `null`) — never a null-equality check against the response.
      - `export async function listArweaveUploadsOnChain(codexId: string): Promise<ArweaveTrackerRow[]>`
        — builds `(ouronet-ns.CODEX.UR_AWT|ListByCodex "<codexId>")`, calls
        `pactRead(pactCode, { tier: "T3" })`, returns `[]` on a failed/absent
        read (mirrors `getStoicTagSelectorDataLive`'s own "no data ⇒ []"
        convention in `ouroSelectorReads.ts`), otherwise maps
        `response.result.data` rows (snake/kebab on-chain keys `codex-id`,
        `arweave-tx-id`, `upload-time`, `uploaded-bytes`) to the camelCase
        `ArweaveTrackerRow` shape.
      - `export interface RecordArweaveUploadParams { patron: string; executor: string; codexId: string; arweaveTxId: string; uploadedBytes: number }`
        and `export function buildRecordArweaveUploadPactCode(p: RecordArweaveUploadParams): string`
        — pure string builder, returns exactly
        `` `(ouronet-ns.CODEX.C_RecordArweaveUpload "${p.patron}" "${p.executor}" "${p.codexId}" "${p.arweaveTxId}" ${p.uploadedBytes})` ``
        (the last arg is a bare integer literal, not quoted — matches the
        contract's `uploaded-bytes:integer` type; mirrors
        `buildRegisterStoicTagPactCodeLive`'s exact string-template style in
        `stoicTagExecOps.ts`).
      `packages/codex-ouronet/src/zbom/index.ts` gains one new line
      `export * from "./arweaveTracker.js";` alongside its existing
      `export * from "./toast/toastManager.js";` etc. (the barrel's own doc
      comment already states new zbom-adjacent cross-package-reachable
      operations "ship through this EXISTING subpath rather than a new one" —
      no `package.json`/`tsconfig.build.json` change needed).
      `npx vitest run packages/codex-ouronet/tests/pact-arweave-tracker.test.ts`
      (new file) passes, injecting a fake `pactRead` via the existing
      `setPactReader` seam (`@stoachain/stoa-core/reads`, the same injection
      point `ouroSelectorReads.ts`'s own tests already use) and asserting: (a)
      `isCodexIdentityRegisteredOnChain` returns `true` when the fake reader
      resolves `{ result: { status: "success", data: { "is-registered": true } } }`
      and `false` both when it resolves `{ "is-registered": false }` AND when
      the read itself fails (`{ result: { status: "failure" } }`) — proving
      the function never treats a read failure as "registered"; (b)
      `listArweaveUploadsOnChain` maps a multi-row fake response's kebab-case
      keys to the camelCase `ArweaveTrackerRow` shape correctly and returns
      `[]` on a failed read; (c) `buildRecordArweaveUploadPactCode` produces
      the exact expected string for a representative `RecordArweaveUploadParams`,
      with the byte-count argument unquoted in the output string.
  - files: `packages/codex-ouronet/src/zbom/arweaveTracker.ts`, `packages/codex-ouronet/src/zbom/index.ts`, `packages/codex-ouronet/tests/pact-arweave-tracker.test.ts`

## Wave 2 (depends on Wave 1)
- [ ] T4: Wire self-service upload recording into the real backup flow — done
      when: `apps/codex-playground/src/realArweaveAdapter.ts`'s
      `createRealArweaveAdapter` (line ~160) gains a new optional parameter
      `recordArweaveUpload?: (params: { arweaveTxId: string; uploadedBytes: number }) => Promise<void>`
      in its options object, destructured alongside the function's other
      existing options (same pattern as `onBackupSuccess`/`getPassword`
      already there); the `backupCodex` closure (currently ending at line
      1376-1378 with `const result = await backupCodexToLibrary(payload,
      backupOptions); return { id: result.id };`) is changed to, after
      obtaining `result` and before returning: if
      `recordArweaveUpload` is defined and `typeof result.uploadedBytes ===
      "number"`, call `recordArweaveUpload({ arweaveTxId: result.id,
      uploadedBytes: result.uploadedBytes })` WITHOUT awaiting it inline into
      the backup's own success path — attach a `.catch((err) => { txError("Arweave upload recorded, but on-chain tracking failed", err instanceof Error ? err.message : String(err)); })`
      (importing `txError` from `@ancientpantheon/codex-ouronet/zbom`) so a
      recording failure never throws into or delays `backupCodex`'s own
      return, and the backup's `return { id: result.id };` is unchanged and
      unconditional — the recording attempt happens in parallel/background to
      it, never gating it.
      `apps/codex-playground/src/ForeignChainsWiring.tsx` (which already calls
      `useCodexStore()` at line 1088 and calls `buildRealPanelDeps`/
      `createRealArweaveAdapter`-adjacent wiring directly in its component
      body) adds, in that same component body: `const { execute } =
      useSignTransaction()` (imported from
      `@ancientpantheon/codex-ouronet/hooks`, the same import path
      `RegisterStoicTagModal.tsx` uses), and a `useCallback`-wrapped
      `recordArweaveUpload` implementation that: (1) reads
      `store.getState().actions.getCodexIdentity()` — if `null`, returns
      immediately (no identity at all, nothing to record against); (2) calls
      `identity.formatted` as `codexId` and awaits
      `isCodexIdentityRegisteredOnChain(codexId)` (imported from
      `@ancientpantheon/codex-ouronet/zbom`) — if `false`, returns immediately
      (the honest "not registered yet" no-op from design.md, never attempting
      a submission that would fail); (3) otherwise resolves `patron`/
      `executor` both as `ouronetAccounts.find((a) => a.isDefault === true)?.account?.address`
      (same `isDefault`-prime resolution this file already uses at lines 910/917
      for other Arweave-adjacent wiring) — if undefined, returns immediately
      (no prime account to self-serve as); (4) reads
      `store.getState().actions.getCodexGuardPublic()` — if `null`, returns
      immediately; (5) builds `pactCode` via
      `buildRecordArweaveUploadPactCode({ patron, executor, codexId,
      arweaveTxId: params.arweaveTxId, uploadedBytes: params.uploadedBytes })`
      and calls `execute({ build: ({ gasLimit, capsKeyPub, guardPubs, gasPrice, creationTime }) => { let builder = Pact.builder.execution(pactCode).setMeta({ senderAccount: STOA_AUTONOMIC_OURONETGASSTATION, creationTime, chainId: STOACHAIN_CHAIN_ID, gasLimit, gasPrice }).setNetworkId(STOACHAIN_NETWORK).addSigner(capsKeyPub, (w) => [w(`${STOACHAIN_NAMESPACE}.DALOS.GAS_PAYER`, "", { int: 0 }, { decimal: "0.0" })]); for (const gp of guardPubs) builder = builder.addSigner(gp); return builder.createTransaction(); }, guards: [{ keys: [guardPub], pred: "keys-all" }] })`
      (the SAME `Pact`/`STOACHAIN_NAMESPACE`/`STOA_AUTONOMIC_OURONETGASSTATION`/
      `STOACHAIN_CHAIN_ID`/`STOACHAIN_NETWORK` imports `RegisterStoicTagModal.tsx`
      already uses — import them the same way in this file — no `paymentKey`/
      `extraSigners` passed, since `C_RecordArweaveUpload` carries no coin
      transfer, only the codex's own guard); this `recordArweaveUpload`
      callback is passed into the existing `createRealArweaveAdapter({...})`
      call alongside this file's other existing options.
      `npx vitest run apps/codex-playground/tests` (or the specific existing
      test file(s) covering `realArweaveAdapter.ts`'s `backupCodex` closure
      and `ForeignChainsWiring.tsx`'s real-mode wiring — locate via `grep -rl
      "createRealArweaveAdapter\|backupCodex" apps/codex-playground/tests`)
      passes, extended with: a test proving `recordArweaveUpload` is invoked
      with the real `{arweaveTxId, uploadedBytes}` after a successful
      `backupCodex` call when the option is supplied; a test proving
      `backupCodex` still resolves `{id}` successfully even when the injected
      `recordArweaveUpload` rejects (the non-blocking guarantee); and a test
      proving `ForeignChainsWiring`'s real-mode `recordArweaveUpload`
      implementation no-ops (never calls `execute`) when
      `isCodexIdentityRegisteredOnChain` resolves `false`, with both
      `isCodexIdentityRegisteredOnChain` and `execute` mocked.
  - files: `apps/codex-playground/src/realArweaveAdapter.ts`, `apps/codex-playground/src/ForeignChainsWiring.tsx`, plus whichever existing test file(s) in `apps/codex-playground/tests/` already cover `createRealArweaveAdapter`'s `backupCodex` closure or `ForeignChainsWiring.tsx`'s real-mode deps wiring (identify the exact file by grep before editing; if none currently covers either, add a new file `apps/codex-playground/tests/record-arweave-upload-wiring.test.ts`)

## Wave 3 (depends on Wave 2 — same `realArweaveAdapter.ts` file T4 edits)
- [ ] T5: Honest on-chain upload history UI on the CodexID page — done when:
      `packages/codex-arweave/src/panel/context.tsx`'s `ArweavePanelDeps`
      interface (closing brace at line 422, right after the `cryptoSeam` field
      added in `permaweb-restore-unlock-and-inject`) gains a new OPTIONAL field
      `getArweaveUploadHistory?: (codexId: string) => Promise<{ registered: boolean; uploads: Array<{ arweaveTxId: string; uploadTime: string; uploadedBytes: number }> }>`
      with a doc comment following the same "host-injected, optional for
      pre-existing test-fixture compatibility, unarmed seam refuses loudly"
      convention `cryptoSeam`'s own comment documents immediately above it.
      `apps/codex-playground/src/realArweaveAdapter.ts`'s `buildRealPanelDeps`
      (line ~579) gains a `getArweaveUploadHistory` field in its returned
      deps object implemented as: `async (codexId) => { const registered =
      await isCodexIdentityRegisteredOnChain(codexId); if (!registered) return
      { registered: false, uploads: [] }; const rows =
      await listArweaveUploadsOnChain(codexId); return { registered: true,
      uploads: rows.map((r) => ({ arweaveTxId: r.arweaveTxId, uploadTime:
      r.uploadTime, uploadedBytes: r.uploadedBytes })) }; }` (both functions
      imported from `@ancientpantheon/codex-ouronet/zbom`, same T3 exports
      T4 already imports in this file) — note this needs NO React hook (both
      underlying functions are plain async `pactRead` calls), so it is built
      directly inside `buildRealPanelDeps` itself, unlike T4's
      `recordArweaveUpload` which needed the hook-bearing `ForeignChainsWiring.tsx`.
      A new component `packages/codex-arweave/src/panel/CodexUploadHistoryArea.tsx`
      is created (sibling to `CodexBackupArea.tsx`, same file structure/style
      conventions) accepting props `{ codexId: string | undefined;
      getArweaveUploadHistory?: ArweavePanelDeps["getArweaveUploadHistory"] }`
      and rendering exactly one of four states, each distinguishable from the
      others — never collapsing two into one: (1) `codexId === undefined` or
      `getArweaveUploadHistory === undefined` → a neutral "on-chain tracking
      is not available" message (unarmed-seam state, no fetch attempted); (2)
      loading → a spinner/pending indicator while the promise is in flight;
      (3) resolved with `registered: false` → "This codex is not registered
      on-chain yet" (the honest not-registered state, distinct from an empty
      list); (4) resolved with `registered: true` → either "No uploads tracked
      on-chain yet" (when `uploads.length === 0`, explicitly distinct from
      state 3) or a list of `uploads` (tx id truncated + link via the SAME
      `openUrl`-style address-to-explorer-link convention `UploadArea.tsx`
      already follows, upload time, byte count); (5) the fetch promise rejects
      → a visible error state distinct from both (3) and (4)'s empty case,
      with a retry control. `packages/codex-arweave/src/panel/CodexIdPage.tsx`
      mounts `<CodexUploadHistoryArea codexId={codexStore?.getState().actions.getCodexIdentity()?.formatted} getArweaveUploadHistory={deps?.getArweaveUploadHistory} />`
      near the existing `<CodexBackupArea ... />` mount (using this file's
      existing `codexStore`/`useCodexStoreOptional()` handle already read at
      line 807 and existing `deps` prop — no new prop threading into
      `CodexIdPage` itself needed).
      `npx vitest run packages/codex-arweave/tests/codex-upload-history-area.test.ts`
      (new file) passes, covering all five render states above with a mocked
      `getArweaveUploadHistory`, and
      `npx vitest run packages/codex-arweave/tests/e4-panel-codex-id.test.tsx`
      passes extended with a test that the new area mounts and reaches its
      "not available" state when `CodexIdPage` is rendered with `deps`
      omitting `getArweaveUploadHistory` (the existing fixture's current
      `ArweavePanelDeps` literals need no edits since the field is optional).
  - files: `packages/codex-arweave/src/panel/context.tsx`, `apps/codex-playground/src/realArweaveAdapter.ts`, `packages/codex-arweave/src/panel/CodexUploadHistoryArea.tsx`, `packages/codex-arweave/src/panel/CodexIdPage.tsx`, `packages/codex-arweave/tests/codex-upload-history-area.test.ts`, `packages/codex-arweave/tests/e4-panel-codex-id.test.tsx`
