import { describe, expect, it } from "vitest";
import { openapi, request, start } from "./helpers.js";

const operation = {
  parameters: [
    { name: "limit", in: "query", required: true, schema: { type: "integer", maximum: 10 } },
    { name: "ids", in: "query", schema: { type: "array", items: { type: "integer" } } },
    { name: "X-Trace", in: "header", schema: { type: "string", minLength: 3 } },
    { name: "filter", in: "query", style: "deepObject", schema: { type: "object" } },
  ],
  requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } },
  responses: { "201": { description: "ok" }, "400": { description: "bad" } },
};
const order = {
  type: "object",
  required: ["id", "name"],
  additionalProperties: false,
  properties: {
    id: { type: "integer", readOnly: true },
    name: { type: "string", nullable: true, minLength: 2 },
    price: { type: "number", minimum: 0, exclusiveMinimum: true },
    child: { $ref: "#/components/schemas/Order" },
    extra: { type: "object", additionalProperties: { type: "integer" } },
  },
};
const spec = openapi(
  { "/shops/{shop}/orders": { parameters: [{ name: "shop", in: "path", required: true, schema: { type: "integer" } }], post: operation } },
  { components: { schemas: { Order: order } } }
);

async function send(url: string, o: { path?: string; body?: string; headers?: Record<string, string> } = {}) {
  return request(`${url}${o.path ?? "/shops/1/orders?limit=5"}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...o.headers },
    body: o.body ?? JSON.stringify({ name: "ok" }),
  });
}
const rules = (json: any) => json.problems.map((p: any) => `${p.in}:${p.field}:${p.rule}`);

describe("mock: validation", () => {
  it("accepts a valid request, with 3.0 nullable, recursion and readOnly", async () => {
    const { url, errors } = await start(spec, { validate: "reject" });
    expect((await send(url)).status).toBe(201);
    expect((await send(url, { body: JSON.stringify({ name: null, price: 1, child: { name: "in" } }) })).status).toBe(201);
    expect((await send(url, { path: "/shops/1/orders?limit=5&ids=1&ids=2" })).status).toBe(201);
    expect(errors.join("\n")).toMatch(/not validated: POST \/shops\/\{shop\}\/orders: query parameter "filter"/);
  });

  it("rejects with the place and the rule, never the value", async () => {
    const { url, logs } = await start(spec, { validate: "reject" });
    const secret = `canary${Math.random().toString(36).slice(2)}`;
    const answer = await send(url, {
      path: `/shops/${secret}/orders?limit=50&ids=${secret}`,
      headers: { "x-trace": "a" },
      body: JSON.stringify({ price: 0, [secret]: 1, extra: { [secret]: secret }, child: {} }),
    });
    expect(answer.status).toBe(400);
    expect(rules(answer.json)).toEqual(
      expect.arrayContaining([
        "path:shop:type",
        "query:limit:maximum",
        "query:ids.0:type",
        "header:X-Trace:minLength",
        "body:name:required",
        "body:price:exclusiveMinimum",
        "body::additionalProperties",
        "body:extra.*:type",
        "body:child.name:required",
      ])
    );
    expect(answer.text).not.toContain(secret);
    expect(logs.join("\n")).not.toContain(secret);
  });

  it.each([
    ["a missing parameter", { path: "/shops/1/orders" }, "query:limit:required"],
    ["a repeated parameter", { path: "/shops/1/orders?limit=1&limit=2" }, "query:limit:repeated"],
    ["no body", { body: "" }, "body::required"],
    ["broken JSON", { body: "{" }, "body::json"],
    ["another content type", { headers: { "content-type": "text/plain" } }, "body::content-type"],
  ])("reports %s", async (_name, o, expected) => {
    const { url } = await start(spec, { validate: "reject" });
    expect(rules((await send(url, o)).json)).toContain(expected);
  });

  it("only logs with warn, and does not check without --validate", async () => {
    const warn = await start(spec, { validate: "warn" });
    expect((await send(warn.url, { body: "{}" })).status).toBe(201);
    expect(warn.logs.at(-1)).toMatch(/\[invalid: body name \(required\)\]/);
    const off = await start(spec);
    expect((await send(off.url, { body: "{" })).status).toBe(201);
    expect(off.logs.at(-1)).not.toMatch(/invalid/);
  });

  it("checks 3.1 schemas", async () => {
    const { url } = await start(
      {
        openapi: "3.1.0",
        info: { title: "t", version: "1" },
        paths: {
          "/n": {
            post: {
              requestBody: { content: { "application/json": { schema: { type: ["integer", "null"], exclusiveMaximum: 3 } } } },
              responses: { "204": { description: "ok" } },
            },
          },
        },
      },
      { validate: "reject" }
    );
    const post = (body: string) => request(`${url}/n`, { method: "POST", headers: { "content-type": "application/json" }, body });
    expect((await post("null")).status).toBe(204);
    expect((await post("2")).status).toBe(204);
    expect((await post("3")).status).toBe(400);
  });

  it("says at start-up what it cannot check", async () => {
    const { errors } = await start(
      openapi({ "/x": { get: { parameters: [{ name: "q", in: "query", schema: { type: "string", pattern: "(" } }], responses: { "200": { description: "ok" } } } } }),
      { validate: "warn" }
    );
    expect(errors.join("\n")).toMatch(/not validated: GET \/x: query parameter "q"/);
  });
});
