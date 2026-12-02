## Wave 1

- [x] T1: Build the export→snapshot-shaped transform — the exact reverse of
      the existing `buildBackupPayload` (`packages/codex-ui/src/hooks/useCodexBackup.ts:104-127`)
      field mapping, which nothing in this codebase does in this direction
      today.
      Create `packages/codex-core/src/codex/restoreSnapshot.ts` exporting:
      ```ts
      export interface RestoredCodexSnapshotFields<
        KS, OA, AB, UI,
        PK = PureKeypairEntry, AS = ArweaveSeedEntry, WL = WatchListEntry,
      > {
        kadenaSeeds: KS[];
        ouroAccounts: OA[];
        pureKeypairs: PK[];
        addressBook: AB[];
        watchList: WL[];
        uiSettings: UI;
        foreignKeys: ForeignKeyEntry[];
        arweaveSeeds: AS[];
        /** Never present in an export (a deliberate privacy decision —
         *  `codec.ts`'s own `codexIdentity` allow-list comment) — always
         *  `{}` here, never fabricated from anything else in the export. */
        consumerSettings: Record<string, never>;
        /** Same reason, always `undefined`. */
        codexIdentity: undefined;
        schemaVersion: number;
        lastUpdatedAt: string | null;
        lastUpdatedDevice: "dev" | "main";
        Codex_Shape_Version?: string;
        masterKeyLocks?: readonly MasterKeyLock[];
        codexMasterSeed?: CodexExportV1_3<KS, OA, AB, UI>["codexMasterSeed"];
        migrationProgress?: CodexExportV1_3<KS, OA, AB, UI>["migrationProgress"];
      }
      /** The exact reverse of `buildBackupPayload`'s snapshot→export field
       *  mapping: `kadenaWallets`→`kadenaSeeds`, `ouronetWallets`→`ouroAccounts`,
       *  the `foreignKeys` block unwrapped back to its bare `keys` array,
       *  every optional export field defaulted to `[]` (arrays) when absent
       *  — never `undefined` propagated into a snapshot field a live codex
       *  always has as an array. Accepts ONLY a `"1.3"` export (the two-DEK
       *  backup envelope only ever wraps an export built from a live,
       *  current-shape codex — a `"1.2"` input throws rather than guessing
       *  at fields that export shape never had). */
      export function buildSnapshotFromRestoredExport<KS, OA, AB, UI>(
        parsed: CodexExportV1_2<KS, OA, AB, UI> | CodexExportV1_3<KS, OA, AB, UI>,
        opts: { lastUpdatedDevice: "dev" | "main" },
      ): RestoredCodexSnapshotFields<KS, OA, AB, UI>;
      ```
      Implementation detail for `lastUpdatedAt`: set to `new Date().toISOString()`
      at call time (the moment of import), never carried over from the
      export's own stale value — a restored codex's "last updated" is now,
      not whenever the backup was originally made. Throws `CodexError`
      (`./errors.js`, this package's own existing base error — read
      `deserializeCodex`'s own throw style in `codec.ts` to match it exactly)
      when `parsed.version !== "1.3"`. Read `CodexExportV1_3`'s real field
      list in `packages/codex-core/src/codex/types.ts` (~line 256) and
      `buildBackupPayload`'s real mapping before writing this — do not guess
      either.
      Export `buildSnapshotFromRestoredExport` from
      `packages/codex-core/src/index.ts` alongside this package's other
      codec exports (`deserializeCodex`, `buildCodexExport`, etc. — add it
      to the same export block, don't create a new one).
      — done when: `packages/codex-core/tests/restore-snapshot-from-export.test.ts`
      (new) passes: (1) a full `CodexExportV1_3` fixture (every optional
      field populated, including `foreignKeys` as a real `{schemaVersion,
      keys}` block) round-trips to a `RestoredCodexSnapshotFields` whose
      `kadenaSeeds`/`ouroAccounts` equal the fixture's `kadenaWallets`/
      `ouronetWallets` by reference-equal array contents, and whose
      `foreignKeys` is the bare `keys` array (not the block); (2) a minimal
      fixture with every optional export field OMITTED (`pureKeypairs`,
      `arweaveSeeds`, `watchList`, `foreignKeys`, `masterKeyLocks`,
      `codexMasterSeed`, `migrationProgress`, `Codex_Shape_Version` all
      absent) produces `pureKeypairs: []`, `arweaveSeeds: []`,
      `watchList: []`, `foreignKeys: []` (never `undefined` for any of
      these four), and the other four fields genuinely `undefined` (they
      stay optional); (3) `consumerSettings` is always `{}` and
      `codexIdentity` is always `undefined`, regardless of fixture content
      (no fixture can make this function fabricate either); (4)
      `lastUpdatedAt` in the result is a fresh ISO timestamp, NOT the
      fixture's own `exportedAt` or any pre-existing `lastUpdatedAt`
      (assert it differs from a deliberately-stale fixture value and is
      close to `Date.now()`); (5) a `version: "1.2"` fixture throws
      `CodexError`; (6) `npx tsc --noEmit -p packages/codex-core/tsconfig.json`
      is clean.
  - files: `packages/codex-core/src/codex/restoreSnapshot.ts`,
    `packages/codex-core/src/index.ts`,
    `packages/codex-core/tests/restore-snapshot-from-export.test.ts`

- [x] T3: Extend `RestoreCodexWizard.tsx` with the unlock/password/import
      steps, reaching a genuinely-finished restore — the first real
      production caller of both `restoreCodexFromBackupEnvelope` and
      `PinKeypad`.
      Read the CURRENT `packages/codex-arweave/src/panel/RestoreCodexWizard.tsx`
      in full before editing — it already has `step`, `matches`,
      `selectedId`, and an unused `setBlob` setter (its getter is currently
      discarded as `const [, setBlob] = ...`; change this to
      `const [blob, setBlob] = useState<Uint8Array | null>(null);` so the
      blob is actually readable). ADD a new state var capturing the Master
      Seed bitstring already resolved in `handleWordsSubmit` (currently a
      local `resolved.bits` that is never stored) — e.g.
      `const [masterSeedBitstring, setMasterSeedBitstring] = useState<string | null>(null);`,
      set via `setMasterSeedBitstring(resolved.bits)` in `handleWordsSubmit`
      right before `setStep("deriving")`.
      Extend the step union (same file):
      ```ts
      export type RestoreWizardStep =
        | "words" | "words-error" | "deriving" | "querying" | "not-found"
        | "list" | "fetching" | "fetch-error"
        | "ready"
        | "unlocking"      // determineBackupSourceRouting resolved for masterSeed, unwrapping (async)
        | "pin-required"   // routing === "pin" — rendering PinKeypad mode="enter"
        | "unsupported"    // routing === "absent" — honest refusal
        | "unlocked"       // restoreCodexFromBackupEnvelope resolved to plaintext export JSON
        | "set-password"   // new-password + confirm form (same screen as "unlocked" — see below)
        | "importing"       // importRestoredCodex(...) in flight (async)
        | "imported"        // success — DONE, not a placeholder
        | "import-error";   // importRestoredCodex rejected
      ```
      Add two new props:
      ```ts
      export interface RestoreCodexWizardProps {
        pool: GatewayPool;
        openUrl: (id: string, opts: { pool: GatewayPool }) => string;
        deriveAddressWorkerFactory: () => Worker;
        /** The real cipher this restore needs to unwrap a backup's wrapped
         *  DEKs and, later, encrypt the restored secrets under the user's
         *  new password — host-injected, same reason `backupCodex`'s own
         *  seam is (codex-arweave has no dependency on the real cipher
         *  package). */
        cryptoSeam: import("@ancientpantheon/codex-core").CryptoSeam;
        /** Host-injected: builds the final persisted snapshot and loads it
         *  as the live codex. Rejects with the real thrown message (incl.
         *  "a codex is already loaded in this browser") on any failure —
         *  never swallowed. */
        importRestoredCodex: (plaintextExportJson: string, newPassword: string) => Promise<void>;
      }
      ```
      Flow, replacing the `"ready"` step's static placeholder: on reaching
      `"ready"`, immediately (no button needed — this is a decision, not a
      user action, since `determineBackupSourceRouting` only reads already-
      known tags) call `determineBackupSourceRouting(selectedMatchTags,
      "masterSeed")` where `selectedMatchTags` is `matches.find(m => m.id
      === selectedId)!.tags` (the match already carries `tags`, per
      `CodexBackupUploadMatch`'s own shape — read `findCodexBackupUploads.ts`
      to confirm). `"default"` → `setStep("unlocking")`, call
      `restoreCodexFromBackupEnvelope({tags: selectedMatchTags, opaqueBlob:
      blob!, source: "masterSeed", bitstring: masterSeedBitstring!,
      cryptoSeam})`; on success → store the resolved plaintext JSON in a new
      `const [plaintextExportJson, setPlaintextExportJson] = useState<string
      | null>(null)` and `setStep("unlocked")`; on rejection → reuse
      `"import-error"` is WRONG here, this is an unlock failure not an
      import failure — add the rejection message to `fetchErrorMessage`'s
      sibling or a new `const [unlockErrorMessage, setUnlockErrorMessage] =
      useState<string | null>(null)` and render it under
      `data-testid="restore-wizard-unlock-error"` with a retry control that
      re-attempts the SAME unlock call (mirror `handleRetryFetch`'s shape).
      `"pin"` → `setStep("pin-required")`, render `<PinKeypad mode="enter"
      sourceLabel="Master Seed" onComplete={(pin) => { /* call
      restoreCodexFromBackupEnvelope with pin + a pinKeygenWorkerFactory —
      reuse deriveAddressWorkerFactory, the SAME runSeededBatch-driven
      worker this package's PIN keygen already rides, per
      permaweb-pin-protection's own precedent of reusing createKeygenWorker
      for both purposes */ }} onCancel={() => setStep("list")} />` — an
      incorrect PIN's rejection renders under the SAME unlock-error state as
      above (loud, never silent, never ambiguous with a wrong-PIN-shaped
      message vs. a generic one — surface the real thrown message). `"absent"`
      → `setStep("unsupported")`, rendering
      `data-testid="restore-wizard-unsupported"`: "This backup wasn't
      protected under your Master Seed, and this build can't yet unlock it
      another way." with a control back to `"words"` (reuse
      `handleBackToWords`).
      `"unlocked"` → render a plain (NOT `PinKeypad` — this is an ordinary,
      rotatable local password, not a one-shot catastrophic secret) password
      input (`data-testid="restore-wizard-new-password"`) + confirm input
      (`data-testid="restore-wizard-new-password-confirm"`) + submit
      (`data-testid="restore-wizard-new-password-submit"`, disabled unless
      both are non-empty AND equal) → on submit, `setStep("importing")`,
      call `importRestoredCodex(plaintextExportJson!, newPassword)` → on
      success `setStep("imported")` rendering
      `data-testid="restore-wizard-imported"`: "Your codex has been
      restored." (a genuinely final, done screen); on rejection
      `setStep("import-error")` rendering `data-testid="restore-wizard-import-error"`
      with the real thrown message and a control back to `"unlocked"` (retry
      with a different password — the plaintext is still in memory, no
      need to re-derive/re-fetch/re-unlock anything).
      — done when: `packages/codex-arweave/tests/restore-codex-wizard.test.tsx`
      (extended) passes new cases (mock `determineBackupSourceRouting`,
      `restoreCodexFromBackupEnvelope` from `../src/library/flow.js` at the
      module boundary, same idiom already used for
      `findCodexBackupUploads`/`fetchArweaveBlob` in this file; `PinKeypad`
      is NOT mocked — drive its real "enter" mode through actual clicks,
      matching how `permaweb-pin-protection`'s own tests drive it):
      (1) routing `"default"` reaches `"unlocked"` with no `PinKeypad`
      ever rendered, and `restoreCodexFromBackupEnvelope` was called with
      `source: "masterSeed"` and the bitstring captured from the words
      step; (2) routing `"pin"` renders `PinKeypad` `mode="enter"`, and
      typing a PIN + submit calls `restoreCodexFromBackupEnvelope` with
      that PIN, reaching `"unlocked"` on a mocked success; (3) routing
      `"absent"` reaches `"unsupported"` with the named message, and a
      back-to-words control that works; (4) a rejected unlock shows the
      retry-capable error state, and retry re-calls
      `restoreCodexFromBackupEnvelope` with the SAME arguments (same
      selected id's tags, same bitstring) — not re-deriving/re-fetching;
      (5) from `"unlocked"`, the new-password submit is disabled until both
      fields are non-empty and equal, then enabled, and submitting calls
      `importRestoredCodex` with the plaintext JSON and the typed password;
      (6) a mocked `importRestoredCodex` rejection (message: "a codex is
      already loaded in this browser") shows `restore-wizard-import-error`
      with that exact message and a control back to `"unlocked"` that does
      NOT re-call `restoreCodexFromBackupEnvelope` (asserted via call
      count staying at 1) since the plaintext is already in hand; (7) a
      mocked `importRestoredCodex` success reaches `"imported"` showing
      "Your codex has been restored."; `npx tsc --noEmit -p
      packages/codex-arweave/tsconfig.json` is clean.
  - files: `packages/codex-arweave/src/panel/RestoreCodexWizard.tsx`,
    `packages/codex-arweave/tests/restore-codex-wizard.test.tsx`

## Wave 2 (depends on Wave 1)

- [x] T2: Add the `importRestoredCodex` store action — the first-ever
      caller of both `buildSnapshotFromRestoredExport` (T1) and the
      already-defined, already-exported, zero-callers `CodexImportError`.
      In `packages/codex-ouronet/src/state/store.ts`, add
      `importRestoredCodex(plaintextExportJson: string, newPassword:
      string): Promise<void>` to `CodexStoreActions` and its implementation,
      placed near `changeCodexPassword`/`recoverCodexFromMnemonic` (read
      BOTH in full first — this action's persist/mirror sequence must match
      `changeCodexPassword`'s exactly, and its refuse-on-conflict check must
      match `recoverCodexFromMnemonic`'s directness exactly, neither
      reinvented):
      1. Refuse if the codex is not empty: `if (get().kadenaSeeds.length > 0
         || get().ouroAccounts.length > 0) throw new CodexImportError("shape",
         "a codex is already loaded in this browser — restore only works
         into an empty codex");` — checked BEFORE anything else, so no
         partial work happens first.
      2. Parse: `let parsed; try { parsed = deserializeCodex(plaintextExportJson);
         } catch (cause) { throw new CodexImportError("parse", messageOf(cause),
         cause); }` (import `deserializeCodex` from
         `@ancientpantheon/codex-core`; write a local `messageOf` helper or
         reuse one already in this file if one exists — check first).
      3. Re-encrypt the three secret-field paths from plaintext to the new
         password: `let reencryptedJson; try { reencryptedJson = await
         reencryptBackupSecretFields(plaintextExportJson, { decryptField:
         async (p) => p, encryptField: async (p) => encryptStringV2(p,
         newPassword) }); } catch (cause) { throw new CodexImportError("decrypt",
         messageOf(cause), cause); }` — import `reencryptBackupSecretFields`
         from `@ancientpantheon/codex-core` and `encryptStringV2` from
         `@stoachain/stoa-core/crypto` (the SAME import this file already
         uses elsewhere for other actions — confirm the exact existing
         import line before adding a second one).
      4. Re-parse the re-encrypted JSON and transform:
         `const reparsed = deserializeCodex(reencryptedJson); const fields =
         buildSnapshotFromRestoredExport(reparsed, { lastUpdatedDevice:
         get().deviceVariant ?? "dev" });` (check the actual live field name
         for the current device variant on store state — read `init`'s own
         signature/body first; do not guess the field name) — wrapped so a
         throw here is also `CodexImportError("shape", ...)`.
      5. Persist and mirror, EXACTLY `changeCodexPassword`'s own sequence:
         `const snapshot: CodexSnapshot = { ...fields, schemaVersion: fields.schemaVersion
         };` (confirm the real `CodexSnapshot` field set lines up — `fields`
         from T1 is already shaped to match it field-for-field, so this
         should be a direct object, not a partial) `await persistAndTouch((a)
         => a.saveAll(snapshot)); set({ kadenaSeeds: snapshot.kadenaSeeds,
         ouroAccounts: snapshot.ouroAccounts, pureKeypairs: snapshot.pureKeypairs,
         addressBook: snapshot.addressBook, watchList: snapshot.watchList,
         uiSettings: snapshot.uiSettings, foreignKeys: snapshot.foreignKeys,
         arweaveSeeds: snapshot.arweaveSeeds, consumerSettings: snapshot.consumerSettings,
         codexIdentity: snapshot.codexIdentity, schemaVersion: snapshot.schemaVersion,
         lastUpdatedAt: snapshot.lastUpdatedAt, lastUpdatedDevice: snapshot.lastUpdatedDevice,
         Codex_Shape_Version: snapshot.Codex_Shape_Version, masterKeyLocks:
         snapshot.masterKeyLocks, codexMasterSeed: snapshot.codexMasterSeed,
         migrationProgress: snapshot.migrationProgress }); get().actions.authenticate(newPassword);`
         — the codex is loaded AND unlocked when this resolves, matching
         design.md's "no second password prompt required" criterion.
      — done when: `packages/codex-ouronet/tests/state-import-restored-codex.test.ts`
      (new) passes: (1) calling `importRestoredCodex` on a store whose
      `kadenaSeeds`/`ouroAccounts` are both empty, with a real (not mocked)
      `"1.3"` export fixture whose `arweaveSeeds[0].secret` and
      `pureKeypairs[0].encryptedPrivateKey` are ARBITRARY PLAINTEXT STRINGS
      (e.g. `"plaintext-arweave-secret-words"`) — this action's whole input
      contract is already-decrypted plaintext (that's `restoreCodexFromBackupEnvelope`'s
      own job, done before this action is ever called), so the fixture
      needs no encryption step of any kind, only a real `encryptStringV2`
      call AFTER the action resolves, to prove re-encryption genuinely
      happened: succeeds, and afterward `get().kadenaSeeds`/`get().ouroAccounts`
      genuinely equal the fixture's (renamed) data, and
      `smartDecrypt(get().arweaveSeeds[0].secret, "new-password")` (the
      ACTUAL new password passed in) resolves back to the exact original
      plaintext string — proving real re-encryption under the real new
      password happened, not a passthrough or a no-op; (2) calling it on a
      store with a non-empty `kadenaSeeds`
      throws `CodexImportError` with `.stage === "shape"` BEFORE any
      `saveAll`/`set` call (assert the adapter's `saveAll` spy was never
      called); (3) a malformed JSON string throws `CodexImportError` with
      `.stage === "parse"`; (4) after a successful call,
      `get().actions.getPassword()` returns the NEW password without a
      separate `authenticate` call (proving "unlocked immediately"); (5)
      `npx tsc --noEmit -p packages/codex-ouronet/tsconfig.json` is clean;
      the full pre-existing `packages/codex-ouronet/tests/state-structural-upgrade.test.ts`
      and any other file touching `changeCodexPassword`/`recoverCodexFromMnemonic`
      still pass unmodified.
  - files: `packages/codex-ouronet/src/state/store.ts`,
    `packages/codex-ouronet/tests/state-import-restored-codex.test.ts`

## Wave 3 (depends on Wave 1, Wave 2)

- [x] T4: Thread `cryptoSeam` and `importRestoredCodex` into the real
      mounted wizard — the host-layer change design.md's own architecture
      note flags as newly required for `cryptoSeam` specifically (confirmed
      during planning: `codex-arweave` has no dependency on the real cipher
      package, so every real `CryptoSeam` on this codebase's backup/restore
      path is host-constructed and injected, never self-built inside
      codex-arweave).
      In `packages/codex-arweave/src/panel/context.tsx`: add `cryptoSeam:
      import("@ancientpantheon/codex-core").CryptoSeam;` to `ArweavePanelDeps`,
      doc-commented as "the real cipher `RestoreCodexWizard` needs to unwrap
      a backup and encrypt the restored secrets under the user's new
      password — mirrors `backupCodex`'s own internally-built seam, exposed
      here because `RestoreCodexWizard` (unlike `backupCodex`) needs it
      directly as a prop, not just inside a closure this file already owns."
      In `apps/codex-playground/src/realArweaveAdapter.ts`: add `cryptoSeam:
      { encrypt: encryptStringV2, decrypt: smartDecrypt }` to the returned
      `ArweavePanelDeps` object — both names are ALREADY imported in this
      file (confirm the exact existing import line, used today for
      `backupCodex`'s own internal `cryptoSeam` construction around
      line ~1326) — do not add a second import.
      In `packages/codex-arweave/src/panel/CodexIdPage.tsx`: find where
      `RestoreCodexWizard` is currently mounted (search for
      `"RestoreCodexWizard"`) and (a) pass `cryptoSeam={deps.cryptoSeam}` as
      a new prop; (b) read `actions.importRestoredCodex` off this file's
      EXISTING `useCodexStoreOptional()` call (search for
      `"useCodexStoreOptional"` — do not add a second store hook call) and
      pass it as `importRestoredCodex={...}`; if the store/actions are
      `null`/unavailable (the same optional-store condition this file
      already guards other store-dependent UI with — find and mirror that
      exact guard), pass a throwing fallback closure
      (`async () => { throw new Error("RestoreCodexWizard: no codex store
      is wired for this host."); }`) mirroring this file's own existing
      `deriveAddressWorkerFactory` fallback precedent (same file, added in
      `permaweb-restore-findability` T4) — same "unarmed seam refuses
      loudly" discipline, not a silent no-op.
      — done when: (1) `npx vitest run --root packages/codex-arweave
      tests/e4-panel-codex-id.test.tsx` passes with ZERO edits to that test
      file (the new props are additive to an already-mounted component;
      if any pre-existing test in that file breaks, read why before
      concluding this criterion needs a test edit — report rather than
      silently editing if so); (2) a NEW test in that same file (or a
      sibling, your call, matching this file's own convention) mounts the
      page with a real `useCodexStoreOptional`-backed store (not the
      `deps !== null` guard path) and confirms `RestoreCodexWizard` receives
      a `cryptoSeam` prop that is NOT the throwing fallback (assert its
      `.encrypt`/`.decrypt` are the real injected functions, by reference,
      not a placeholder) and an `importRestoredCodex` prop that, when
      called, reaches the real store action (verified by a real, not
      mocked, end-to-end call with an empty store and a minimal valid "1.3"
      export fixture, asserting the store's `kadenaSeeds` populates
      afterward — this is the one behavioral, cross-package integration
      test this plan requires, proving T1+T2+T3+T4 genuinely compose, not
      just that each compiles in isolation); (3) `npx tsc --noEmit -p
      packages/codex-arweave/tsconfig.json` and `npx tsc --noEmit -p
      apps/codex-playground/tsconfig.json` are both clean.
  - files: `packages/codex-arweave/src/panel/context.tsx`,
    `apps/codex-playground/src/realArweaveAdapter.ts`,
    `packages/codex-arweave/src/panel/CodexIdPage.tsx`,
    `packages/codex-arweave/tests/e4-panel-codex-id.test.tsx`
