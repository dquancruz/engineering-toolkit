import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES } from "../../src/mock/server.js";
import { jsonResponse, openapi, request, start } from "./helpers.js";

const spec = openapi({ "/items/{key}": { get: jsonResponse({ example: 1 }), post: jsonResponse({ example: 1 }) } });
/** Made at run time so no scanner reads them as secrets. */
const canary = (name: string) => `canary-${name}-${Math.random().toString(36).slice(2)}`;

describe("mock: safety", () => {
  it("logs the method, the route template, the status and the time, and nothing received", async () => {
    const { url, logs, errors } = await start(spec, { validate: "warn" });
    const values = ["path", "query", "auth", "cookie", "body", "unmatched", "header"].map(canary);
    const [p, q, a, c, b, u, h] = values as [string, string, string, string, string, string, string];
    await request(`${url}/items/${p}?token=${q}`, {
      method: "POST",
      headers: { authorization: `Bearer ${a}`, cookie: `s=${c}`, "x-api-key": h, "content-type": "application/json" },
      body: JSON.stringify({ password: b }),
    });
    await request(`${url}/${u}?x=${q}`);
    const text = [...logs, ...errors].join("\n");
    for (const value of values) expect(text).not.toContain(value);
    expect(text).toMatch(/^POST \/items\/\{key\} 200 \d+ms$/m);
    expect(text).toMatch(/^GET \(no route\) 404 \d+ms$/m);
  });

  it("listens on 127.0.0.1 and refuses other host names (DNS rebinding)", async () => {
    const { url, errors } = await start(spec);
    expect(new URL(url).hostname).toBe("127.0.0.1");
    expect(errors).toEqual([]);
    expect((await request(`${url}/items/1`, { headers: { host: "attacker.example:80" } })).status).toBe(403);
    expect((await request(`${url}/items/1`, { headers: { host: "localhost:1234" } })).status).toBe(200);
  });

  it("warns when it listens for other machines", async () => {
    const { errors } = await start(spec, { host: "0.0.0.0" });
    expect(errors.join("\n")).toMatch(/other machines/);
  });

  it("sends no CORS header unless asked, and only for that origin", async () => {
    const origin = "http://localhost:5173";
    const closed = await start(spec);
    expect((await request(`${closed.url}/items/1`, { headers: { origin } })).headers["access-control-allow-origin"]).toBeUndefined();
    const open = await start(spec, { cors: origin });
    expect((await request(`${open.url}/items/1`, { headers: { origin } })).headers["access-control-allow-origin"]).toBe(origin);
    expect((await request(`${open.url}/items/1`, { headers: { origin: "http://other.example" } })).headers["access-control-allow-origin"]).toBeUndefined();
    const preflight = await request(`${open.url}/items/1`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type, authorization" },
    });
    expect([preflight.status, preflight.headers["access-control-allow-headers"]]).toEqual([204, "content-type, authorization"]);
  });

  it("refuses a body over the limit", async () => {
    const { url } = await start(spec);
    expect((await request(`${url}/items/1`, { method: "POST", body: "x".repeat(MAX_BODY_BYTES + 1) })).status).toBe(413);
  });

  it("keeps working after a request it cannot answer", async () => {
    const { url, logs } = await start(openapi({ "/loop": { get: jsonResponse({ schema: { $ref: "#/components/schemas/A" } }) }, "/ok": { get: jsonResponse({ example: 1 }) } }, { components: { schemas: { A: { $ref: "#/components/schemas/A" } } } }));
    expect((await request(`${url}/loop`)).status).toBe(500);
    expect((await request(`${url}/ok`)).status).toBe(200);
    expect(logs.join("\n")).toMatch(/error: a request failed/);
  });

  it("has no code that could open a connection", () => {
    const dir = fileURLToPath(new URL("../../src/mock", import.meta.url));
    const files = [...fs.readdirSync(dir).map((f) => `${dir}/${f}`), fileURLToPath(new URL("../../src/commands/mock.ts", import.meta.url))];
    for (const file of files) {
      const code = fs.readFileSync(file, "utf-8");
      expect(code, file).not.toMatch(/\bfetch\s*\(|\bWebSocket\b|["']node:(https|http2|tls|dgram|dns|child_process)["']|\.connect\s*\(|loadSchema/);
      // node:http only to serve, node:net only for a type
      for (const line of code.split("\n").filter((l) => /["']node:(http|net)["']/.test(l))) expect(line).toMatch(/createServer|^import type/);
    }
  });
});
