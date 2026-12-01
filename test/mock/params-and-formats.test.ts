import { describe, expect, it } from "vitest";
import { generate } from "../../src/mock/generate.js";
import { seededRandom } from "../../src/mock/random.js";
import { jsonResponse, openapi, request, start } from "./helpers.js";

const one = (schema: unknown, params: Record<string, string> = {}, seed = 1, document: unknown = {}) =>
  generate(document, schema, seededRandom(seed), params) as any;
const object = (properties: Record<string, unknown>) => ({ type: "object", properties });

describe("mock: fields named like a path parameter", () => {
  const spec = openapi(
    { "/users/{id}": { get: jsonResponse({ schema: { $ref: "#/components/schemas/User" } }) } },
    { components: { schemas: { User: object({ id: { type: "integer", example: 99, default: 7 }, name: { type: "string" } }) } } }
  );

  it("takes the value of the request, with the type of the field", async () => {
    const { url } = await start(spec);
    expect((await request(`${url}/users/1`)).json.id).toBe(1);
    expect((await request(`${url}/users/42`)).json.id).toBe(42);
  });

  it("generates as usual when the value does not fit the field", async () => {
    const { url } = await start(spec);
    expect((await request(`${url}/users/abc`)).json.id).toBe(99);
  });

  it("leaves the example of the response as written", async () => {
    const { url } = await start(openapi({ "/users/{id}": { get: jsonResponse({ schema: object({ id: { type: "integer" } }), example: { id: 500 } }) } }));
    expect((await request(`${url}/users/1`)).json).toEqual({ id: 500 });
  });

  it("leaves the example of the whole object as written", () => {
    expect(one({ ...object({ id: { type: "integer" } }), example: { id: 500 } }, { id: "1" })).toEqual({ id: 500 });
  });

  it("does not change the other fields", () => {
    const schema = object({ id: { type: "integer" }, name: { type: "string" }, n: { type: "integer" } });
    const without = one(schema);
    expect(one(schema, { id: "1000" })).toEqual({ ...without, id: 1000 });
  });

  it("wins over example and default, never over const or enum", () => {
    const schema = object({
      a: { type: "string", example: "x" },
      b: { type: "string", default: "y" },
      c: { const: "fixed" },
      d: { enum: ["only"] },
      e: { type: "string", const: "z", example: "x" },
    });
    expect(one(schema, { a: "1", b: "2", c: "3", d: "4", e: "5" })).toEqual({ a: "1", b: "2", c: "fixed", d: "only", e: "z" });
  });

  it.each([
    [{ type: "integer" }, "-3", -3],
    [{ type: "number" }, "1.5", 1.5],
    [{ type: "boolean" }, "false", false],
    [{ type: ["integer", "null"] }, "8", 8],
    [{ anyOf: [{ type: "null" }, { type: "integer" }] }, "8", 8],
    [{ allOf: [{ type: "integer" }, { minimum: 1 }] }, "8", 8],
    [{}, "abc", "abc"],
    [{ type: "string", format: "uuid" }, "123e4567-e89b-12d3-a456-426614174000", "123e4567-e89b-12d3-a456-426614174000"],
    [{ type: "string", pattern: "^[a-z]+$" }, "abc", "abc"],
  ])("accepts %o for %s", (property, raw, expected) => {
    expect(one(object({ id: property }), { id: raw }).id).toBe(expected);
  });

  it.each([
    [{ type: "integer" }, "1.5"],
    [{ type: "integer" }, "01"],
    [{ type: "integer" }, "99999999999999999999"],
    [{ type: "integer", format: "int32" }, "3000000000"],
    [{ type: "integer", minimum: 5 }, "1"],
    [{ type: "integer", minimum: 1, exclusiveMinimum: true }, "1"],
    [{ type: "integer", exclusiveMaximum: 10 }, "10"],
    [{ type: "integer", multipleOf: 5 }, "7"],
    [{ type: "boolean" }, "1"],
    [{ type: "string", maxLength: 2 }, "abc"],
    [{ type: "string", format: "uuid" }, "1"],
    [{ type: "string", format: "date" }, "2026-13-01"],
    [{ type: "string", pattern: "^[0-9]+$" }, "abc"],
    [{ type: "string", pattern: "(" }, "abc"],
    [{ type: "string", pattern: "a" }, "a".repeat(257)],
    [{ type: "array", items: { type: "string" } }, "abc"],
    [{ type: "object" }, "abc"],
  ])("rejects for %o the value %s", (property, raw) => {
    const schema = object({ id: property });
    expect(one(schema, { id: raw })).toEqual(one(schema));
  });

  it("applies to the body only, through $ref and oneOf, not to nested objects or lists", () => {
    const document = { components: { schemas: { A: object({ id: { type: "integer" }, owner: object({ id: { type: "integer" } }) }) } } };
    const out = one({ oneOf: [{ $ref: "#/components/schemas/A" }] }, { id: "1000" }, 1, document);
    expect(out.id).toBe(1000);
    expect(out.owner.id).not.toBe(1000);
    const list = one({ type: "array", items: object({ id: { type: "integer" } }) }, { id: "1000" });
    expect(list.every((item: { id: number }) => item.id !== 1000)).toBe(true);
  });

  it("adds no field that the schema does not declare", () => {
    expect(one(object({ name: { type: "string" } }), { id: "1", __proto__: "x" })).not.toHaveProperty("id");
  });
});

describe("mock: formats", () => {
  const shapes: Record<string, RegExp> = {
    email: /^[a-z]+\.[a-z]+@example\.com$/,
    date: /^2026-\d\d-\d\d$/,
    "date-time": /^2026-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/,
    uri: /^https:\/\/example\.com\/[a-z]+$/,
    uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
  };

  it.each(Object.entries(shapes))("makes %s data with its shape, the same for the same seed", (format, shape) => {
    for (let seed = 0; seed < 50; seed++) {
      const value = one({ type: "string", format }, {}, seed);
      expect(value).toMatch(shape);
      expect(one({ type: "string", format }, {}, seed)).toBe(value);
    }
    if (format.startsWith("date")) expect(Number.isNaN(Date.parse(one({ type: "string", format })))).toBe(false);
  });

  it("serves them over HTTP", async () => {
    const properties = Object.fromEntries(Object.keys(shapes).map((format) => [format, { type: "string", format }]));
    const { url } = await start(openapi({ "/all": { get: jsonResponse({ schema: object(properties) }) } }));
    const { json } = await request(`${url}/all`);
    for (const [format, shape] of Object.entries(shapes)) expect(json[format]).toMatch(shape);
  });

  const lengths = (format: string, limits: { minLength?: number; maxLength?: number }) =>
    Array.from({ length: 20 }, (_, seed) => one({ type: "string", format, ...limits }, {}, seed) as string);

  it.each([8, 12, 13, 16, 20])("keeps an email within maxLength %i", (maxLength) => {
    for (const value of lengths("email", { maxLength })) {
      expect(value.length).toBeLessThanOrEqual(maxLength);
      expect(value).toMatch(/^[a-z.]+@(example\.com|x\.test)$/);
    }
  });

  it.each([30, 76, 77, 200, 320])("makes an email of at least minLength %i, with valid parts", (minLength) => {
    for (const value of lengths("email", { minLength })) {
      expect(value.length).toBeGreaterThanOrEqual(minLength);
      const [local, domain] = value.split("@") as [string, string];
      expect(local.length).toBeLessThanOrEqual(64);
      for (const label of domain.split(".")) expect(label.length >= 1 && label.length <= 63).toBe(true);
    }
  });

  it("gives an exact length when both limits ask for it", () => {
    for (const format of ["email", "uri"]) {
      for (const value of lengths(format, { minLength: 40, maxLength: 40 })) expect(value).toHaveLength(40);
    }
  });

  it.each([5, 11, 20, 22])("keeps a uri within maxLength %i", (maxLength) => {
    for (const value of lengths("uri", { maxLength })) {
      expect(value.length).toBeLessThanOrEqual(maxLength);
      expect(value).toMatch(/^(https:\/\/example\.com\/|urn:)/);
    }
  });

  it("drops the milliseconds of a date-time to fit, and otherwise keeps the format", () => {
    expect(one({ type: "string", format: "date-time", maxLength: 20 })).toMatch(/^2026-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    // these have a fixed length: the format wins over the limit
    expect(one({ type: "string", format: "date", maxLength: 4 })).toMatch(shapes["date"]!);
    expect(one({ type: "string", format: "uuid", minLength: 50 })).toMatch(shapes["uuid"]!);
  });

  it.each([
    [{ minLength: 30 }, 30, Infinity],
    [{ maxLength: 3 }, 0, 3],
    [{ minLength: 9, maxLength: 9 }, 9, 9],
    [{ maxLength: 0 }, 0, 0],
  ])("keeps plain text within %o", (limits, min, max) => {
    for (let seed = 0; seed < 20; seed++) {
      const { length } = one({ type: "string", ...limits }, {}, seed) as string;
      expect(length >= min && length <= max).toBe(true);
    }
  });
});
