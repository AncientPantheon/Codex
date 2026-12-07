# Local Permaweb Testbed & Verify-Without-Sending — Design

## Problem

Two real, related testing gaps, both raised directly by the owner:

1. **No way to test an Arweave upload (or a restore from one) without
   spending real AR on real mainnet.** The permaweb backup/PIN/restore/
   on-chain-tracking feature set (topics 1–5 of
   `permaweb-backup-pin-and-restore`) has never been exercised against a
   real upload+restore round trip, because doing so today means either
   (a) real mainnet AR, or (b) the existing in-memory dry-run gateway
   (`createLocalDryRunGatewayApiFactory`, `arweave-upload-dry-run`), which
   is deliberately ephemeral (captured in a JS `Map`, gone on reload) and
   has no read side at all — nothing a restore's `queryOwnerUploads` could
   ever find. Owner, explicitly: a PERSISTENT local store is worth more
   than an ephemeral one specifically because it lets large uploads (the
   owner named 10GB/20GB/100GB) be tested repeatedly without re-uploading,
   and lets the restore half of the loop (which an in-memory store cannot
   support at all — there's nothing durable to query) be exercised too.
2. **No way to verify a Pact transaction will actually succeed before
   spending gas on it**, for any of Codex's own ZBOM operations
   (`packages/codex-ouronet/src/zbom/modals/*.tsx`, 12 of them, plus this
   session's own new `createRecordArweaveUpload`). A sibling app
   (OuronetUI, "Papyrus") already built exactly this — a "Verify without
   sending" control, confirmed working, screenshotted by the owner.

## Approach

Five topics. The first three (the local permaweb) are the more urgent,
foundational piece — they're what the owner said is otherwise blocking
any real testing of this session's own backup/restore work. The last two
(verify-without-sending) are a separate, independently useful improvement
to the existing ZBOM modals, ported from a working sibling implementation.

### Topics 1–3: the local permaweb

**Architecture decision, confirmed against real code before committing to
it:** build a standalone local HTTP server that speaks Arweave's REAL,
stable, public gateway wire protocol — `GET /tx_anchor`, `GET /price/:bytes`,
`POST /tx`, `POST /chunk` (confirmed these are exactly what
`arweave-js`'s `transaction-uploader.js`/the `api.js` client issue, read
directly from `node_modules/arweave` this session), `GET /{id}` (raw data
fetch), and `POST /graphql` matching `arweave-core/src/rebuild/query.ts`'s
own three fixed query shapes verbatim (`queryOwnerUploads`'s owner+tag
paginated query, `queryUploadById`'s id-only query, `queryUploadsByTag`'s
tag-only query — all three read directly from `query.ts` this session,
including `parsePage`'s exact expected response shape).

**Why this, over a bespoke injectable fake:** `apps/codex-playground`
already has a user-editable "Gateway URL" field
(`ArweaveModeToggle.tsx`, whose own comment already anticipates this
exact use case: *"the escape hatch: point it at a testnet/local gateway
during development"*), and `GatewayPool` accepts arbitrary endpoint URLs.
Speaking the real wire protocol means **zero code changes anywhere in
Codex itself** — pointing the existing field at `http://localhost:<port>`
makes the entire real upload path (`uploadData`/`uploadCodexBackup`/
streaming) and the entire real restore/findability path
(`queryOwnerUploads`/`fetchArweaveBlob`) run against it completely
unmodified. A bespoke injectable interface (mirroring
`createLocalDryRunGatewayApiFactory`'s approach but persistent) would
need its own write AND read sides built custom, and still require wiring
changes in Codex to inject it — strictly more work for a less faithful
test (an injectable fake proves "the calling code calls the right
methods"; a real-protocol server proves "the calling code really talks to
a gateway correctly," which is the thing actually worth testing before
trusting it with real AR).

**Persistence, for real stress-testing of large uploads:** one folder per
transaction id on disk (metadata as JSON, payload as a plain file,
written via a streaming disk write — never buffered whole in server
memory), so a 100GB test upload costs disk space and time, never a
Node process's heap. Restarting the server (or reloading the Codex app)
does not lose anything — the owner's own stated reason for wanting this
over an ephemeral in-memory store.

- **Topic 1 (`local-permaweb-server`):** the server itself — disk-backed
  storage, the write-side routes (anchor/price/tx/chunk, streaming to
  disk), the read-side routes (graphql matching all three query shapes,
  raw-bytes-by-id).
- **Topic 2 (`local-permaweb-explorer`):** the "website" the owner asked
  for — list every stored upload (id, tags, owner, byte size, timestamp),
  a delete-one control, a clear-all control. Real permaweb has neither
  (permanence is the point); this is explicitly a local-only testing
  convenience, clearly labeled as such so it's never mistaken for
  anything resembling real Arweave behavior.
- **Topic 3 (`local-permaweb-registry`):** `LocalHost/registry.json`
  entry (next free sequential port — `3018` today, confirmed by reading
  the registry's current port list), a `dev` script, and a short README
  on pointing `ArweaveModeToggle`'s Gateway URL field at it.

### Topics 4–5: verify-without-sending

**Mechanism, confirmed against OuronetUI's real, shipped implementation**
(`src/lib/signing/signedBatch.ts` + `preflight.ts` +
`RegistryOpCFMModal.tsx`'s `handleExecute({ verifyOnly: true })`, all read
directly this session): a module-level "batch" stack intercepts the
signing strategy's own `submit` call — while a batch is open, a real
signed command is *captured* (its hash returned immediately) instead of
broadcast, so the ENTIRE real pipeline (guard analysis, caps, gas
calibration, signing) runs untouched. The captured signed command is then
POSTed to the node's real `/api/v1/local?preflight=true&signatureVerification=true`
endpoint — a genuine Pact feature running the whole validation path (gas
buy, signature check, evaluation) with nothing included in a block —
returning `{ok, gas, data, error, warnings, requestKey}`.

- **Topic 4 (`zbom-verify-without-sending`):** port the capture stack +
  preflight call into Codex (the interception point lives wherever
  *this* repo's `PactClient`/`submit` is actually constructed — the
  host-injected resolver seam behind `useSignTransaction`, not inside
  `CodexSigningStrategy` itself, which is shared package code this repo
  doesn't own). Wire a `verifyOnly` flag through each of the 12 existing
  ZBOM modals' `handleExecute`, plus this session's own
  `createRecordArweaveUpload`, plus a "Verify without sending" control
  in whichever Codex UI zone mirrors OuronetUI's `SigningZone`.
- **Topic 5 (`codex-backup-dry-run`):** a parallel `runCodexBackupDryRun`
  mirroring `runUploadDryRun`'s own already-proven pattern (`arweave-upload-dry-run`,
  shipped, confirmed working for the generic Upload Wizard) — takes no
  `store` param so it structurally cannot append a fake Library entry,
  reuses the real envelope/encryption/tag logic, self-verifies via a real
  decrypt-and-compare against the original plaintext export — wired as a
  "Test this backup" control next to `CodexBackupArea.tsx`'s real one.
  With topics 1–3 built, this can ALSO just be exercised directly against
  the real `backupCodexToLibrary` pointed at the local permaweb server —
  topic 5 adds the *in-page, no-gateway-at-all* variant specifically
  (useful for a quick check with no server running), complementary to,
  not a replacement for, topics 1–3.

**Alternatives considered:**
- *Skip the real wire protocol, keep everything injectable-fake-based* —
  rejected: already covered above; loses persistence and the read side
  entirely, and still needs Codex-side wiring changes.
- *Build verify-without-sending as Codex-specific new design instead of
  porting OuronetUI's* — rejected: a working, owner-approved
  implementation already exists; porting the proven mechanism is lower
  risk than inventing a second one, and the only real work is finding
  *this* repo's equivalent interception point (the resolver seam), not
  redesigning the feature.

## Acceptance criteria

- [ ] A real codex-backup upload, pointed at the local permaweb server via
      the existing Gateway URL field, completes successfully with no
      mainnet traffic and no cost.
- [ ] The restore wizard, pointed at the same local server, finds and
      fetches that exact upload via the real `queryOwnerUploads` path —
      no special-cased restore-side code.
- [ ] A large (multi-GB) upload to the local server succeeds without the
      server process's memory growing with the payload size.
- [ ] The explorer website lists every stored upload with its real tags/
      size/timestamp, and can delete one or all of them, freeing disk
      space.
- [ ] The server is reachable via a LocalHost registry entry at a
      documented port, startable via a normal `npm run dev`-style command.
- [ ] At least one Codex ZBOM modal (ideally all 12 plus
      `createRecordArweaveUpload`) has a working "Verify without sending"
      control that signs for real, runs a real node preflight, and
      broadcasts nothing.
- [ ] `CodexBackupArea.tsx` has a "Test this backup" control that
      exercises the real envelope/encryption/tag logic and self-verifies,
      without ever touching the real Library or a real network.

## Out of scope

- Mimicking Arweave's consensus/mining/block-inclusion behavior — the
  local server answers `/tx`/`/chunk` as "accepted," full stop; there is
  no simulated mining delay, no simulated gateway propagation lag.
- Any change to the REAL (mainnet-facing) upload/restore code paths —
  this project only adds a new gateway target to point at and new
  verify-only UI controls; the real `/send` and real Arweave POST paths
  are untouched.
- Multi-user/concurrent-access semantics for the local server — single
  local developer, single machine, no auth.
