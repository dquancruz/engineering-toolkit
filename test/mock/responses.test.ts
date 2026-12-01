import { describe, expect, it } from "vitest";
import { jsonResponse, openapi, request, start } from "./helpers.js";

const user = {
  type: "object",
  required: ["id", "email"],
  properties: {
    id: { type: "integer", minimum: 5, maximum: 9 },
    email: { type: "string", format: "email" },
    created: { type: "string", format: "date-time" },
    secret: { type: "string", writeOnly: true },
    role: { enum: ["admin", "user"] },
    friend: { $ref: "#/components/schemas/User" },
    tags: { type: "array", minItems: 2, maxItems: 3, items: { type: "string", minLength: 12, maxLength: 14 } },
  },
};
const spec = openapi(
  { "/users/{id}": { get: jsonResponse({ schema: { $ref: "#/components/schemas/User" } }) } },
  { components: { schemas: { User: user } } }
);

describe("mock: generated data", () => {
  it("follows the schema, stops recursion and omits writeOnly properties", async () => {
    const { url } = await start(spec);
    const { status, json } = await request(`${url}/users/1`);
    expect(status).toBe(200);
    expect(json.id).toBeGreaterThanOrEqual(5);
    expect(json.id).toBeLessThanOrEqual(9);
    expect(json.email).toMatch(/@example\.com$/);
    expect(json.created).toMatch(/^202\d-\d\d-\d\dT/);
    expect(["admin", "user"]).toContain(json.role);
    expect(json).not.toHaveProperty("secret");
    expect(json.tags.length).toBeGreaterThanOrEqual(2);
    for (const t of json.tags) expect(t.length >= 12 && t.length <= 14).toBe(true);
    expect(json.friend?.friend?.friend).toBeUndefined();
  });

  it("is the same for the same seed and path, whatever the order, and changes with the seed", async () => {
    const one = await start(spec, { seed: "7" });
    const two = await start(spec, { seed: "7" });
    const other = await start(spec, { seed: "8" });
    const a1 = (await request(`${one.url}/users/1`)).text;
    const b1 = (await request(`${one.url}/users/2`)).text;
    const b2 = (await request(`${two.url}/users/2`)).text;
    const a2 = (await request(`${two.url}/users/1`)).text;
    expect(a1).toBe(a2);
    expect(b1).toBe(b2);
    expect(a1).not.toBe(b1);
    expect((await request(`${other.url}/users/1`)).text).not.toBe(a1);
  });

  it("joins allOf, picks a oneOf variant with its discriminator and respects numeric limits", async () => {
    const { url } = await start(
      openapi(
        {
          "/pet": {
            get: jsonResponse({
              schema: {
                allOf: [{ type: "object", required: ["name"], properties: { name: { type: "string" } } }, { $ref: "#/components/schemas/Any" }],
              },
            }),
          },
          "/n": { get: jsonResponse({ schema: { type: "integer", minimum: 0, exclusiveMinimum: true, maximum: 2, exclusiveMaximum: true } }) },
        },
        {
          components: {
            schemas: {
              Any: { oneOf: [{ $ref: "#/components/schemas/Cat" }], discriminator: { propertyName: "kind", mapping: { feline: "#/components/schemas/Cat" } } },
              Cat: { type: "object", properties: { kind: { type: "string" }, lives: { type: "integer", multipleOf: 3 } } },
            },
          },
        }
      )
    );
    const { json } = await request(`${url}/pet`);
    expect(json.kind).toBe("feline");
    expect(typeof json.name).toBe("string");
    expect(json.lives % 3).toBe(0);
    expect((await request(`${url}/n`)).json).toBe(1);
  });
});

describe("mock: choosing the response", () => {
  const examples = openapi({
    "/a": {
      get: {
        responses: {
          "404": { description: "no", content: { "application/json": { example: { error: "missing" } } } },
          "201": { description: "later", content: { "application/json": { example: { code: 201 } } } },
          "200": {
            description: "ok",
            headers: { "X-Total": { schema: { type: "integer" }, example: 3 } },
            content: {
              "application/json": {
                schema: { type: "object", example: { from: "schema" } },
                examples: { far: { externalValue: "https://example.com/x" }, first: { value: { n: 1 } }, empty: { $ref: "#/components/examples/Empty" } },
              },
            },
          },
          default: { description: "other", content: { "application/json": { example: { error: "default" } } } },
        },
      },
    },
    "/schema": { get: jsonResponse({ schema: { type: "object", example: { from: "schema" } } }) },
    "/none": { delete: { responses: { "204": { description: "gone" } } } },
  }, { components: { examples: { Empty: { value: [] } } } });

  it("uses the lowest 2xx and its examples before the schema", async () => {
    const { url } = await start(examples);
    const a = await request(`${url}/a`);
    expect([a.status, a.json]).toEqual([200, { n: 1 }]);
    expect(a.headers["x-total"]).toBe("3");
    expect((await request(`${url}/schema`)).json).toEqual({ from: "schema" });
    const none = await request(`${url}/none`, { method: "DELETE" });
    expect([none.status, none.text]).toEqual([204, ""]);
  });

  it("answers what Prefer asks for", async () => {
    const { url } = await start(examples);
    expect((await request(`${url}/a`, { headers: { prefer: "example=empty" } })).json).toEqual([]);
    const missing = await request(`${url}/a`, { headers: { prefer: "code=404" } });
    expect([missing.status, missing.json]).toEqual([404, { error: "missing" }]);
    const fallback = await request(`${url}/a`, { headers: { prefer: "code=503" } });
    expect([fallback.status, fallback.json]).toEqual([503, { error: "default" }]);
    const undeclared = await request(`${url}/schema`, { headers: { prefer: "code=418" } });
    expect(undeclared.json).toEqual({ error: "forced by engkit mock", status: 418 });
  });

  it("forces the status of a route and random errors in a repeatable order", async () => {
    const { url } = await start(examples, { fail: ["get /a=404"] });
    expect((await request(`${url}/a`)).status).toBe(404);
    expect((await request(`${url}/schema`)).status).toBe(200);

    const sequence = async () => {
      const s = await start(examples, { errorRate: "0.5", errorStatus: "503", seed: "3" });
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await request(`${s.url}/schema`)).status);
      return codes;
    };
    const first = await sequence();
    expect(first).toEqual(await sequence());
    expect(new Set(first)).toEqual(new Set([200, 503]));
  });

  it("waits the simulated latency", async () => {
    const { url } = await start(examples, { delay: "80-90" });
    const began = Date.now();
    await request(`${url}/schema`);
    expect(Date.now() - began).toBeGreaterThanOrEqual(70);
  });
});

describe("mock: routing", () => {
  it("serves a routes file, with literal segments first, 404, 405, HEAD and the base path", async () => {
    const { url } = await start(
      {
        routes: [
          { method: "GET", path: "/users/{id}", body: { which: "id" } },
          { method: "GET", path: "/users/me", body: { which: "me" } },
          { method: "POST", path: "/users", status: 201, headers: { Location: "/users/1" }, body: "created" },
        ],
      },
      { basePath: "/api/" }
    );
    expect(url).toMatch(/\/api$/);
    expect((await request(`${url}/users/me`)).json).toEqual({ which: "me" });
    expect((await request(`${url}/users/a%2Fb/`)).json).toEqual({ which: "id" });
    const created = await request(`${url}/users`, { method: "POST" });
    expect([created.status, created.text, created.headers["location"]]).toEqual([201, "created", "/users/1"]);
    expect((await request(`${url}/nothing`)).status).toBe(404);
    expect((await request(url.replace(/\/api$/, "/users/me"))).status).toBe(404);
    const wrong = await request(`${url}/users/me`, { method: "DELETE" });
    expect([wrong.status, wrong.headers["allow"]]).toEqual([405, "GET"]);
    const head = await request(`${url}/users/me`, { method: "HEAD" });
    expect([head.status, head.text]).toEqual([200, ""]);
  });

  it("takes the base path from servers and ignores its host", async () => {
    const { url } = await start(openapi({ "/x": { get: jsonResponse({ example: 1 }) } }, { servers: [{ url: "https://{host}/v2", variables: { host: { default: "api.example.com" } } }] }));
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v2$/);
    expect((await request(`${url}/x`)).text).toBe("1");
  });
});

describe("mock: what does not start", () => {
  const ok = openapi({ "/x": { get: jsonResponse({ example: 1 }) } });
  it.each([
    ["Swagger 2.0", { swagger: "2.0" }, {}, /Swagger 2\.0/],
    ["another version", { openapi: "4.0.0" }, {}, /not supported/],
    ["an external reference", openapi({ "/x": { get: jsonResponse({ schema: { $ref: "https://example.com/s.json" } }) } }), {}, /only references inside the file/],
    ["an external reference in the default response", openapi({ "/x": { get: { responses: { default: { $ref: "other.yaml#/r" } } } } }), {}, /only references inside the file/],
    ["an external reference in a property called default", openapi({ "/x": { get: jsonResponse({ schema: { type: "object", properties: { default: { $ref: "other.yaml#/s" } } } }) } }), {}, /only references inside the file/],
    ["a missing reference", openapi({ "/x": { get: jsonResponse({ schema: { $ref: "#/components/schemas/No" } }) } }), {}, /does not exist/],
    ["a prototype reference", openapi({ "/x": { get: jsonResponse({ schema: { $ref: "#/__proto__" } }) } }), {}, /does not exist/],
    ["no routes", openapi({}), {}, /no routes/],
    ["an unknown route key", { routes: [{ method: "GET", path: "/x", code: 1 }] }, {}, /unknown key/],
    ["--validate with a routes file", { routes: [{ method: "GET", path: "/x" }] }, { validate: "warn" as const }, /needs an OpenAPI/],
    ["--fail on an unknown route", ok, { fail: ["GET /y=500"] }, /no route/],
    ["a bad delay", ok, { delay: "9-1" }, /--delay/],
    ["a bad rate", ok, { errorRate: "2" }, /--error-rate/],
    ["--cors *", ok, { cors: "*" }, /--cors/],
    ["a bad port", ok, { port: "70000" }, /--port/],
  ])("%s", async (_name, spec, options, message) => {
    await expect(start(spec, options)).rejects.toThrow(message);
  });

  it("a port in use", async () => {
    const first = await start(ok);
    await expect(start(ok, { port: new URL(first.url).port })).rejects.toThrow(/in use/);
  });
});
