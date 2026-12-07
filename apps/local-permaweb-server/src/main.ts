/**
 * main.ts — the standalone entry point: resolves the listen port from the
 * central LocalHost registry, resolves this app's own persistent data
 * directory, boots `createServer`, and logs the bound port.
 *
 * PORT RESOLUTION mirrors `apps/codex-playground/vite.config.ts`'s own
 * `localhostPort(key, fallback)` — same mechanism (read
 * `<workspace-root>/LocalHost/registry.json`, look up `key`, fall back if
 * absent/unreadable), but a DIFFERENT relative depth, verified for THIS
 * file's own location rather than assumed from codex-playground's: that
 * file's `vite.config.ts` sits directly in `apps/codex-playground`, five
 * `..` up from the workspace root; this file is `apps/local-permaweb-server/
 * src/main.ts` — one level DEEPER (an extra `src/`) — so it needs SIX `..`
 * segments, confirmed this session by actually resolving the path with
 * `existsSync` against the real `LocalHost/registry.json`, not by copying
 * codex-playground's path depth unchecked (that file's own comment
 * documents getting exactly this kind of depth assumption wrong once
 * already, after a repo reorg).
 *
 * This app is ESM (`"type": "module"`), so `__dirname` is derived from
 * `import.meta.url` rather than relying on CommonJS's implicit global.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createServer } from "./server.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function localhostPort(key: string, fallback: number): number {
  try {
    const reg = JSON.parse(
      readFileSync(resolve(__dirname, "../../../../../../LocalHost/registry.json"), "utf8"),
    ) as { projects?: Array<{ key: string; port: number }> };
    const port = reg.projects?.find((p) => p.key === key)?.port;
    return typeof port === "number" ? port : fallback;
  } catch {
    return fallback;
  }
}

const port = localhostPort("local-permaweb", 3018);
const dataDir = resolve(__dirname, "..", ".data");

const server = createServer({ dataDir });
server.listen(port, () => {
  console.log(`local-permaweb-server listening on http://localhost:${port} (dataDir: ${dataDir})`);
});
