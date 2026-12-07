/**
 * read.ts — read-side HTTP route handlers: `GET /:id` (raw bytes) and
 * `POST /graphql` (the three fixed query shapes
 * `@ancientpantheon/arweave-core`'s `packages/arweave-core/src/rebuild/query.ts`
 * issues — `queryUploadById`'s ids-only query, `queryOwnerUploads`'s
 * owners(+tags)-paginated query, and `queryUploadsByTag`'s tags-only query,
 * all read directly from `query.ts` this session).
 *
 * `handleGraphQL` dispatches on the SHAPE of the posted `variables`, never on
 * string-matching the `query` text — more robust against whitespace/
 * formatting differences in the literal query string:
 *   - `variables.ids` present                              -> `queryUploadById` shape
 *   - `variables.owners` present (with or without `.tags`)  -> `queryOwnerUploads` shape
 *   - `variables.tags` present, neither `ids` nor `owners`  -> `queryUploadsByTag` shape
 *
 * Every response mirrors `parsePage`'s own expected shape
 * (`{data:{transactions:{pageInfo:{hasNextPage}, edges:[{cursor,
 * node:{id,tags,block:{timestamp,height}}}]}}}`), built entirely from Wave
 * 1's `storage.ts`'s own real stored meta — `height`/`uploadedAt` are never
 * recomputed here, only read back and reshaped.
 *
 * CURSOR CONVENTION (this task's own choice — the real wire format never
 * specifies one, and `storage.ts`'s own `listAll()` order is stable within
 * one process): the opaque `cursor`/`after` value is simply the matching tx's
 * own `id`. "Resume after cursor X" is "skip everything up to and including
 * the entry whose id is X" against that same stable newest-first ordering.
 *
 * STREAMING DISCIPLINE: `GET /:id` pipes `storage.getDataStream` straight to
 * `res` — NEVER buffers a payload in memory, the same discipline the storage
 * layer itself already follows, so a multi-GB fetch never inflates this
 * process's heap. (`POST /graphql` bodies are tiny — a query string plus a
 * handful of filter variables — so buffering those whole is fine, unlike the
 * large-payload `/tx`/`/chunk` write routes or this file's own `GET /:id`.)
 */

import type { IncomingMessage, ServerResponse } from "node:http";

import type { LocalPermawebStorage, TxDetails, TxTag } from "../storage.js";

/** One GraphQL `TagFilter` variable, exactly as every real caller in
 *  `query.ts` constructs it: `{name, values}` (plural `values`, never a
 *  singular `value`). */
interface TagFilterVar {
  name: string;
  values: string[];
}

interface GraphQLRequestBody {
  query?: unknown;
  variables?: Record<string, unknown>;
}

interface GraphQLEdge {
  cursor: string;
  node: {
    id: string;
    tags: TxTag[];
    block: { timestamp: number; height: number };
  };
}

interface GraphQLPageBody {
  data: {
    transactions: {
      pageInfo: { hasNextPage: boolean };
      edges: GraphQLEdge[];
    };
  };
}

/** Review finding (local-permaweb-testbed): same cap as `write.ts`'s own
 *  copy of this helper, for the same reason — a `/graphql` body is a tiny
 *  query+variables payload in every real caller, but nothing enforced that
 *  before this, so an oversized POST would buffer unbounded in memory. */
const MAX_JSON_BODY_BYTES = 64 * 1024 * 1024;

/** Reads and JSON-parses the full request body. Throws if the body exceeds
 *  `MAX_JSON_BODY_BYTES` before it is ever `Buffer.concat`-ed or parsed. */
async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new Error("local-permaweb-server: request body too large");
    }
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) {
    return {};
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Reshapes one stored tx's real meta into a `parsePage`-shaped GraphQL
 *  node: `timestamp` is `uploadedAt` rendered as unix SECONDS (the real
 *  gateway's own `block.timestamp` unit); `height` is `beginTx`'s own
 *  monotonic counter, surfaced verbatim. */
function toNode(entry: TxDetails): GraphQLEdge["node"] {
  return {
    id: entry.id,
    tags: entry.tags,
    block: {
      timestamp: Math.floor(new Date(entry.uploadedAt).getTime() / 1000),
      height: entry.height,
    },
  };
}

function toPage(entries: TxDetails[], hasNextPage: boolean): GraphQLPageBody {
  return {
    data: {
      transactions: {
        pageInfo: { hasNextPage },
        edges: entries.map((entry) => ({ cursor: entry.id, node: toNode(entry) })),
      },
    },
  };
}

function normalizeTagFilters(raw: unknown): TagFilterVar[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((filter) => {
    const f = filter as { name?: unknown; values?: unknown };
    return {
      name: typeof f.name === "string" ? f.name : "",
      values: Array.isArray(f.values)
        ? f.values.filter((v): v is string => typeof v === "string")
        : [],
    };
  });
}

/** A stored entry matches a tag filter list when EVERY filter has a tag
 *  whose name matches and whose value is one of the filter's `values` —
 *  the same AND-of-filters semantics `queryOwnerUploads` relies on for its
 *  App-Name + Codex-Owner pair. */
function matchesAllTags(tags: TxTag[], filters: TagFilterVar[]): boolean {
  return filters.every((filter) =>
    tags.some((tag) => tag.name === filter.name && filter.values.includes(tag.value)),
  );
}

/** `queryUploadById` shape: `variables.ids` present — a single-id lookup,
 *  never paginated (the real `QUERY_BY_ID` carries no `first`/`after`
 *  variables at all). */
function resolveById(storage: LocalPermawebStorage, variables: Record<string, unknown>): GraphQLPageBody {
  const ids = Array.isArray(variables.ids) ? variables.ids : [];
  const id = typeof ids[0] === "string" ? ids[0] : null;
  const meta = id ? storage.getMeta(id) : null;
  return toPage(meta ? [meta] : [], false);
}

/** `queryOwnerUploads` shape: `variables.owners` present (with or without
 *  `variables.tags`) — filtered by `ownerAddress === variables.owners[0]`
 *  AND every tag filter, sorted newest-first (`storage.listAll()`'s own
 *  order), paginated by `variables.first`/`variables.after` using this
 *  module's own id-as-cursor convention (see module doc comment). */
function resolveOwnerUploads(
  storage: LocalPermawebStorage,
  variables: Record<string, unknown>,
): GraphQLPageBody {
  const owners = Array.isArray(variables.owners) ? variables.owners : [];
  const ownerAddress = typeof owners[0] === "string" ? owners[0] : null;
  const tagFilters = normalizeTagFilters(variables.tags);
  const first = typeof variables.first === "number" ? variables.first : Number.POSITIVE_INFINITY;
  const after = typeof variables.after === "string" ? variables.after : null;

  const matches = ownerAddress
    ? storage
        .listAll()
        .filter((entry) => entry.ownerAddress === ownerAddress && matchesAllTags(entry.tags, tagFilters))
    : [];

  let startIndex = 0;
  if (after !== null) {
    const afterIndex = matches.findIndex((entry) => entry.id === after);
    // An unrecognized cursor can make no further progress — treat it as
    // "already exhausted" rather than silently restarting from the top.
    startIndex = afterIndex === -1 ? matches.length : afterIndex + 1;
  }

  const page = matches.slice(startIndex, startIndex + first);
  const hasNextPage = startIndex + page.length < matches.length;
  return toPage(page, hasNextPage);
}

/** `queryUploadsByTag` shape: `variables.tags` present with NEITHER `ids`
 *  nor `owners` — tag-filter only (matches may span owners), limited by
 *  `variables.first`, never paginated (the real `QUERY_BY_TAG` carries no
 *  `after` variable at all). */
function resolveByTag(storage: LocalPermawebStorage, variables: Record<string, unknown>): GraphQLPageBody {
  const tagFilters = normalizeTagFilters(variables.tags);
  const first = typeof variables.first === "number" ? variables.first : Number.POSITIVE_INFINITY;

  const matches = storage.listAll().filter((entry) => matchesAllTags(entry.tags, tagFilters));
  const page = matches.slice(0, first);
  return toPage(page, page.length < matches.length);
}

/**
 * `POST /graphql` — reads the JSON body `{query, variables}` and dispatches
 * on the shape of `variables` (see module doc comment). Always responds
 * `200` with a `parsePage`-shaped body; a request matching none of the three
 * known shapes resolves an empty, non-paginated page rather than erroring,
 * since an empty result is itself a well-formed answer.
 */
export async function handleGraphQL(
  req: IncomingMessage,
  res: ServerResponse,
  storage: LocalPermawebStorage,
): Promise<void> {
  let body: GraphQLRequestBody;
  try {
    body = (await readJsonBody(req)) as GraphQLRequestBody;
  } catch {
    res.writeHead(400, { "content-type": "text/plain" });
    res.end("local-permaweb-server: malformed JSON body");
    return;
  }

  const variables = body.variables ?? {};
  let page: GraphQLPageBody;
  if (Array.isArray(variables.ids)) {
    page = resolveById(storage, variables);
  } else if (Array.isArray(variables.owners)) {
    page = resolveOwnerUploads(storage, variables);
  } else if (Array.isArray(variables.tags)) {
    page = resolveByTag(storage, variables);
  } else {
    page = toPage([], false);
  }

  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(page));
}

/**
 * `GET /:id` — raw bytes, streamed. `404` with a plain-text body if `id` is
 * unknown; otherwise pipes `storage.getDataStream(id)` straight to `res`
 * with `200` and `content-type: application/octet-stream` — NEVER buffers
 * the full payload in a string/Buffer first, so a multi-GB fetch cannot
 * inflate this process's memory.
 */
export function handleGetById(req: IncomingMessage, res: ServerResponse, storage: LocalPermawebStorage): void {
  const url = new URL(req.url ?? "/", "http://localhost");
  const id = decodeURIComponent(url.pathname.slice(1));

  if (!storage.getMeta(id)) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end(`local-permaweb-server: unknown id "${id}"`);
    return;
  }

  const stream = storage.getDataStream(id);
  if (!stream) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end(`local-permaweb-server: unknown id "${id}"`);
    return;
  }

  res.writeHead(200, { "content-type": "application/octet-stream" });
  stream.pipe(res);
}
