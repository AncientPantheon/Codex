# Codex Identity On-Chain Tracking — Design

Topic 4 of `docs/work/permaweb-backup-pin-and-restore/design.md`. Unrelated
to topics 1–3 (PIN/restore) except for sharing the project doc — this topic
is about the on-chain `CODEX` module's identity registration + Arweave
upload tracker, confirmed this session by live mainnet probes, not docs.

## Problem

Three real, on-chain, deployed, working mechanisms exist and are completely
unused by this app:

1. `ouronet-ns.CODEX.A_RegisterCodexIdentity` — registers a codex identity
   (confirmed live on mainnet by direct probe this session: calling it with
   placeholder args returns a real type-check error naming `codex-guard` as
   a `guard`-typed argument, not "no such member").
2. `ouronet-ns.CODEX.C_RecordArweaveUpload` — append-only, self-service
   (gated only by the codex's own rotatable guard, not admin), appends one
   row per Arweave upload to `CODEX|T|ArweaveTracker`.
3. `ouronet-ns.CODEX.UR_AWT|ListByCodex` — confirmed live and working this
   session (`evaluate('(ouronet-ns.CODEX.UR_AWT|ListByCodex "abc")')` →
   `SUCCESS: []`): every tracked upload for a codex-id, newest-last by
   insertion (no sort guarantee confirmed — this topic does not assume one).

And one half-built, unused placeholder: `buildRegisterCodexIdentityTx`
(`packages/codex-ouronet/src/state/store.ts`) — zero callers, and
confirmed broken in two ways beyond its own acknowledged "arg order is
owner-TBD" note:
- **Wrong function name.** Targets `"register-codex-identity"`
  (lowercase-dashed); the real deployed function is `A_RegisterCodexIdentity`.
- **Missing the composite `codex-id` argument entirely**, and **conditionally
  omits `registered-by`** — Pact calls are positional; omitting a required
  trailing argument is an arity error, not a "default", so this placeholder
  cannot actually be called successfully even if the name were fixed.

## Approach

**Registration itself stays admin-gated and out of this repo's reach —
unchanged scope boundary from the rest of this project.**
`A_RegisterCodexIdentity`'s authority is the `CODEX|ADMIN` keyset
("Mnemosyne"); its `executor`/`patron` arguments must be Mnemosyne's own
accounts (confirmed by the contract's own attribution comment: "the AUTHORITY
is the Mnemosyne keyset... executor is the ACTOR among its holders"), which
this app has no way to know or supply. `buildRegisterCodexIdentityTx` is
fixed to be a CORRECT builder, not a complete one — it now requires `patron`/
`executor` as caller-supplied parameters (Mnemosyne's job to fill in) rather
than inventing or omitting them.

**Fixed, unambiguously:**
- `function`: `"A_RegisterCodexIdentity"`, not `"register-codex-identity"`.
- The composite `codex-id` argument: `identity.formatted` is EXACTLY this
  shape already (`ICodexIdentity.formatted`'s own doc comment: `"₱.STANDARD-
  payload:Π.SMART-payload"` — the contract's own composite format,
  `CODEX|COMPOSITE-SEP = ":"`, confirmed by reading `21_CODEX.pact` directly).
  No new derivation; the field already existing on `ICodexIdentity` is the
  exact value.
- `registered-by`: always included (never conditionally omitted) — a real
  7-parameter Pact call has no optional trailing argument.

**Left as the most defensible available value, explicitly flagged as not
resolved by this topic** (same honesty the original placeholder's own
comment already practiced, not papered over): `public-standard`/
`public-smart` are passed as `identity.standardPublicKey`/`smartPublicKey`
(the 160-glyph DALOS encodings) — positionally and type-correct (both
`string`), but whether the contract's "Canonical Standard/Smart Apollo
pubkey material" wants this exact representation or a different encoding
of the same key is NOT verifiable by a type-only mainnet probe (every
`string` argument type-checks identically regardless of content). This
is an owner call, same as the original comment already said, carried
forward rather than silently guessed at.

**Self-service recording — the part that actually ships as a feature.**
After a successful `backupCodexToLibrary` upload, if the codex has a
registered identity (confirmed by a dry read, not assumed), call
`C_RecordArweaveUpload(patron, executor, codex-id, arweave-tx-id,
uploaded-bytes)`. `uploaded-bytes` needs the REAL posted blob size, not the
plaintext export size (this session's own earlier fee-cap bug was exactly
this confusion) — `backupCodexToLibrary` already computes this value
internally for the fee-cap check; `UploadResult` gains an additive optional
`uploadedBytes?: number` field so the real number is actually available at
the call site instead of re-derived or approximated.

**Honest "not registered" state, always.** Since registration depends on
an external party (Mnemosyne) this app cannot trigger, both the recording
attempt and the historical-list read must degrade honestly, never silently:
a dry read of `CODEX|T|Identities` (via `UR_CIX|DataOrNull` or equivalent —
confirmed this session that `UR_CIX|CodexGuard`'s read exists; this topic
uses whichever read function returns null-on-absent rather than throwing,
read fresh at build time) decides whether to attempt recording at all, and
the CodexID page's historical-list area shows "not registered on-chain yet"
rather than an error or an empty-looking list when no identity row exists.

**Recording failures never block or fail the backup itself.** The backup
the user actually asked for has already succeeded by the time recording is
attempted — a recording failure (not registered, network issue, anything)
is logged/surfaced as a secondary, dismissable notice, never as a failure
of the backup action itself.

**Alternatives considered:**
- *Guess at `public-standard`/`public-smart`'s real meaning and ship a
  possibly-wrong value with confidence* — rejected: a wrong value here is a
  wrong on-chain identity registration, and Arweave/StoaChain-adjacent data
  already carries this project's own "permanent, hard to undo" caution. Left
  explicitly flagged instead.
- *Have Codex itself hold or fabricate a `patron`/`executor` for Mnemosyne* —
  rejected outright: this app has no legitimate way to know Mnemosyne's
  accounts, and fabricating one would be actively wrong, not just incomplete.
- *Block the backup flow until a recording attempt resolves* — rejected:
  recording is an index, not the backup; making it load-bearing would let an
  unrelated failure (or simply "not registered yet," the common case) break
  a feature that already works today.

## Acceptance criteria

- [ ] `buildRegisterCodexIdentityTx` targets the real deployed function
      name, includes the composite `codex-id` (`identity.formatted`) as its
      own argument, always includes `registered-by`, and requires
      caller-supplied `patron`/`executor` — producing a transaction shape a
      real Mnemosyne-side submitter could actually send, not a guaranteed
      arity-error.
- [ ] After a successful backup, if (and only if) the codex's identity is
      registered on-chain, a tracker row is recorded for that upload with
      the REAL posted byte size, not the plaintext export size.
- [ ] A backup whose identity is NOT registered on-chain still succeeds
      exactly as it does today — no new failure mode, no block, no required
      UI step added to the existing backup flow.
- [ ] The CodexID page shows every on-chain-tracked upload for a registered
      identity, or an honest "not registered on-chain yet" distinct state
      when no identity row exists — never an error, never a silently-empty
      list indistinguishable from "zero uploads so far."
- [ ] A recording failure (any cause) surfaces as a dismissable secondary
      notice, never as a failure of the backup action that already
      succeeded.

## Out of scope

- Actually registering an identity (the admin-gated `A_RegisterCodexIdentity`
  call itself, requiring Mnemosyne's co-signature) — unchanged project-wide
  scope boundary.
- Resolving `public-standard`/`public-smart`'s exact semantic meaning —
  flagged, not guessed at; carried forward as an open owner question.
- Any UI for manually triggering a registration request/handoff to
  Mnemosyne — `buildRegisterCodexIdentityTx` becomes a correct builder;
  what calls it and how its output reaches Mnemosyne is that app's own
  concern, not this topic's.
- Backfilling tracker rows for uploads made before this topic shipped —
  the tracker is append-only and starts recording from here forward only.
