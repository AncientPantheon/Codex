/**
 * CORS — without it this testbed cannot do the one job it exists for.
 *
 * OWNER-REPORTED, 2026-12-06: a real browser backup from the playground
 * (`http://localhost:3007`) died with "Gateway pool exhausted for operation
 * 'execute': all 3 attempt(s) across 1 endpoint(s) failed". Every attempt was
 * blocked by the browser before it reached this server: different port means
 * different origin, this server sent no `Access-Control-Allow-Origin`, and a
 * preflight `OPTIONS /tx` got a 404.
 *
 * It went unnoticed because every test and verification run so far spoke to
 * this server from NODE, which does not enforce CORS. The testbed exists so
 * the BROWSER can exercise real upload/restore at zero cost — so "works from
 * Node" was never the bar.
 *
 * Open `*` deliberately: this is a local-only testbed reachable solely over
 * the owner's own private Windows↔Linux SSH tunnel (see the registry entry's
 * own note), and its write API is already unauthenticated. Origin
 * restrictions would add no security here while reintroducing exactly this
 * class of silent breakage.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { createServer } from "../src/server";

let server: Server;
let base: string;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "permaweb-cors-"));
  server = createServer({ dataDir: dir });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr !== null ? addr.port : 0;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dir, { recursive: true, force: true });
});

const ORIGIN = "http://localhost:3007";

describe("CORS", () => {
  it("answers a preflight for POST /tx instead of 404ing it", async () => {
    const res = await fetch(`${base}/tx`, {
      method: "OPTIONS",
      headers: {
        Origin: ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    // 404 here is what blocked every real browser upload.
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods") ?? "").toMatch(/POST/);
    expect((res.headers.get("access-control-allow-headers") ?? "").toLowerCase()).toMatch(
      /content-type/,
    );
  });

  it("sends the allow-origin header on the READ routes a restore uses", async () => {
    for (const path of ["/tx_anchor", "/price/1000", "/_explorer/api/uploads"]) {
      const res = await fetch(`${base}${path}`, { headers: { Origin: ORIGIN } });
      expect(
        res.headers.get("access-control-allow-origin"),
        `${path} must be readable cross-origin`,
      ).toBe("*");
    }
  });

  it("sends it on a real POST, not only on the preflight", async () => {
    // A preflight that passes followed by a POST with no header still fails
    // in the browser — both halves are required.
    const res = await fetch(`${base}/tx`, {
      method: "POST",
      headers: { Origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ not: "a real tx" }),
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("still 404s an unknown route — CORS must not swallow routing", async () => {
    const res = await fetch(`${base}/no-such-route`, { headers: { Origin: ORIGIN } });
    expect(res.status).toBe(404);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
