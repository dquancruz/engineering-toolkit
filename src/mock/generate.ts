import { isRecord } from "../text.js";
import { integer, type Random } from "./random.js";
import { deref } from "./refs.js";

const WORDS = ["alpha", "bravo", "cedar", "delta", "ember", "fjord", "grove", "harbor", "island", "juniper", "kestrel", "lumen", "meadow", "north", "orchid", "prairie"];
/** Dates are generated from a fixed day, never from the clock. */
const BASE_TIME = Date.UTC(2026, 0, 1);
const MAX_DEPTH = 12;
const MAX_NODES = 5000;
const MAX_ITEMS = 50;
const MAX_STRING = 10_000;

interface State {
  document: unknown;
  random: Random;
  /** Path values of the request, for the fields of the same name. */
  params: Record<string, string>;
  /** References being expanded, to stop recursive schemas. */
  open: Map<string, number>;
  nodes: number;
}

const word = (r: Random) => WORDS[integer(r, 0, WORDS.length - 1)]!;
const hex = (r: Random, length: number) => Array.from({ length }, () => integer(r, 0, 15).toString(16)).join("");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const SHAPES: Record<string, RegExp> = {
  "date-time": /^\d{4}-\d\d-\d\d[Tt]\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)$/,
  date: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  uri: /^[A-Za-z][A-Za-z0-9+.-]*:\S+$/,
  url: /^[A-Za-z][A-Za-z0-9+.-]*:\S+$/,
};
/** A longer path value is not tried against a `pattern`: some expressions take very long on long texts. */
const MAX_PATTERN_INPUT = 256;

/** An email of the wanted length that is still an email. Below 8 characters there is no room for one. */
function fitEmail(value: string, min: number, max: number): string {
  const [local, domain] = value.split("@") as [string, string];
  if (value.length > max) {
    const room = max - domain.length - 1;
    return room >= 1 ? `${local.slice(0, room)}@${domain}` : `${local.slice(0, Math.max(max - 7, 1))}@x.test`;
  }
  if (value.length >= min) return value;
  // the part before "@" holds 64 characters; what is still missing goes in extra domain labels of up to 63
  const name = local.padEnd(Math.min(local.length + min - value.length, 64), "a");
  let host = domain;
  while (name.length + 1 + host.length < min) {
    const missing = min - name.length - 1 - host.length;
    host = `${"a".repeat(Math.min(Math.max(missing - 1, 1), 63))}.${host}`;
  }
  return `${name}@${host}`;
}

/** Adjusts a value with a format to `minLength` and `maxLength`. When the format does not allow it, the format wins. */
function fit(format: unknown, value: string, schema: Record<string, unknown>): string {
  const min = Math.min(num(schema["minLength"]) ?? 0, MAX_STRING);
  const max = num(schema["maxLength"]) ?? Infinity;
  if (value.length >= min && value.length <= max) return value;
  switch (format) {
    case "email":
      return fitEmail(value, min, max);
    case "uri":
    case "url":
      if (value.length < min) return value.padEnd(min, "a");
      // "https://example.com/" has 20 characters
      return max >= 20 ? value.slice(0, max) : "urn:example".slice(0, Math.max(max, 5));
    case "date-time":
      // without the milliseconds it has 20 characters instead of 24
      return value.length > max ? value.replace(/\.\d+Z$/, "Z") : value;
    default:
      return value;
  }
}

function text(schema: Record<string, unknown>, r: Random): string {
  const formatted = formattedText(schema["format"], r);
  if (formatted !== undefined) return fit(schema["format"], formatted, schema);
  const min = Math.min(num(schema["minLength"]) ?? 0, MAX_STRING);
  const max = num(schema["maxLength"]);
  let out = word(r);
  while (out.length < min) out += ` ${word(r)}`;
  return max !== undefined && out.length > max ? out.slice(0, Math.max(max, 0)) : out;
}

function formattedText(format: unknown, r: Random): string | undefined {
  const when = () => new Date(BASE_TIME + integer(r, 0, 365 * 24 * 3600) * 1000).toISOString();
  switch (format) {
    case "date-time":
      return when();
    case "date":
      return when().slice(0, 10);
    case "time":
      return when().slice(11);
    case "uuid":
      return `${hex(r, 8)}-${hex(r, 4)}-4${hex(r, 3)}-8${hex(r, 3)}-${hex(r, 12)}`;
    case "email":
      return `${word(r)}.${word(r)}@example.com`;
    case "uri":
    case "url":
      return `https://example.com/${word(r)}`;
    case "hostname":
      return `${word(r)}.example.com`;
    case "ipv4":
      return `192.0.2.${integer(r, 1, 254)}`;
    case "ipv6":
      return `2001:db8::${hex(r, 4)}`;
    case "byte":
      return Buffer.from(word(r)).toString("base64");
    default:
      return undefined;
  }
}

function number(schema: Record<string, unknown>, whole: boolean, r: Random): number {
  const step = whole ? 1 : 0.01;
  let min = num(schema["minimum"]);
  let max = num(schema["maximum"]);
  // 3.1 uses numbers; 3.0 booleans that qualify minimum and maximum
  const above = num(schema["exclusiveMinimum"]) ?? (schema["exclusiveMinimum"] === true ? min : undefined);
  const below = num(schema["exclusiveMaximum"]) ?? (schema["exclusiveMaximum"] === true ? max : undefined);
  if (above !== undefined) min = above + step;
  if (below !== undefined) max = below - step;
  const low = min ?? (max !== undefined ? max - 100 : 1);
  const high = max ?? low + 100;
  const multiple = num(schema["multipleOf"]);
  if (multiple !== undefined && multiple > 0) {
    const first = Math.ceil(low / multiple);
    return Number((integer(r, first, Math.max(first, Math.floor(high / multiple))) * multiple).toFixed(10));
  }
  if (whole) return integer(r, Math.ceil(low), Math.max(Math.ceil(low), Math.floor(high)));
  return Math.min(Math.max(Number((low + r() * (high - low)).toFixed(2)), low), high);
}

/** `allOf` as one schema: properties and required lists are joined, later keywords win. */
function merge(state: State, schema: Record<string, unknown>, seen: Set<unknown> = new Set()): Record<string, unknown> {
  if (!Array.isArray(schema["allOf"]) || seen.has(schema)) return schema;
  seen.add(schema);
  const { allOf, ...own } = schema;
  let out: Record<string, unknown> = {};
  for (const part of [...(allOf as unknown[]).map((p) => merge(state, deref(state.document, p), seen)), own]) {
    const properties = { ...(out["properties"] as object | undefined), ...(part["properties"] as object | undefined) };
    const required = [...((out["required"] as unknown[]) ?? []), ...(Array.isArray(part["required"]) ? part["required"] : [])];
    out = { ...out, ...part, ...(Object.keys(properties).length > 0 ? { properties } : {}), ...(required.length > 0 ? { required } : {}) };
  }
  return out;
}

function fitsString(schema: Record<string, unknown>, raw: string): boolean {
  const length = [...raw].length;
  if (length < (num(schema["minLength"]) ?? 0) || length > (num(schema["maxLength"]) ?? MAX_STRING)) return false;
  const shape = typeof schema["format"] === "string" && Object.hasOwn(SHAPES, schema["format"]) ? SHAPES[schema["format"]] : undefined;
  if (shape && !shape.test(raw)) return false;
  if (typeof schema["pattern"] !== "string") return true;
  if (raw.length > MAX_PATTERN_INPUT) return false;
  try {
    return new RegExp(schema["pattern"], "u").test(raw);
  } catch {
    return false;
  }
}

function fitsNumber(schema: Record<string, unknown>, raw: string, whole: boolean): boolean {
  // only the plain form, so that the field reads like the path: not " 1", "01", "0x1" or "1e3"
  if (!(whole ? /^-?(0|[1-9]\d*)$/ : /^-?(0|[1-9]\d*)(\.\d+)?$/).test(raw)) return false;
  const n = Number(raw);
  if (!Number.isFinite(n) || (whole && !Number.isSafeInteger(n))) return false;
  if (schema["format"] === "int32" && (n < -(2 ** 31) || n >= 2 ** 31)) return false;
  const min = num(schema["minimum"]);
  const max = num(schema["maximum"]);
  if (min !== undefined && (n < min || (n === min && schema["exclusiveMinimum"] === true))) return false;
  if (max !== undefined && (n > max || (n === max && schema["exclusiveMaximum"] === true))) return false;
  const above = num(schema["exclusiveMinimum"]);
  const below = num(schema["exclusiveMaximum"]);
  if ((above !== undefined && n <= above) || (below !== undefined && n >= below)) return false;
  const multiple = num(schema["multipleOf"]);
  return multiple === undefined || multiple <= 0 || Math.abs(n / multiple - Math.round(n / multiple)) < 1e-9;
}

/**
 * A path value as the type of a field, or null when the field cannot hold it. A field with `const` or `enum`
 * keeps its own values.
 */
function fromPath(state: State, raw: unknown, text: string, seen: Set<unknown> = new Set()): { value: unknown } | null {
  if (!isRecord(raw)) return null;
  const schema = merge(state, deref(state.document, raw));
  if (seen.has(schema) || "const" in schema || "enum" in schema) return null;
  seen.add(schema);
  const variants = [schema["oneOf"], schema["anyOf"]].find((v): v is unknown[] => Array.isArray(v) && v.length > 0);
  if (variants) {
    for (const variant of variants) {
      const found = fromPath(state, variant, text, seen);
      if (found) return found;
    }
    return null;
  }
  const declared = Array.isArray(schema["type"]) ? schema["type"].find((t) => t !== "null") : schema["type"];
  const type = declared ?? (schema["properties"] || schema["additionalProperties"] || schema["items"] || schema["prefixItems"] ? null : "string");
  switch (type) {
    case "string":
      return fitsString(schema, text) ? { value: text } : null;
    case "integer":
    case "number":
      return fitsNumber(schema, text, type === "integer") ? { value: Number(text) } : null;
    case "boolean":
      return text === "true" || text === "false" ? { value: text === "true" } : null;
    default:
      return null;
  }
}

/**
 * `undefined` means "leave it out": a recursive branch or the size limit. `top` marks the object that is the
 * body itself, the only one whose fields take path values.
 */
function value(state: State, raw: unknown, depth: number, top = false): unknown {
  if (depth > MAX_DEPTH || ++state.nodes > MAX_NODES) return undefined;
  if (!isRecord(raw)) return word(state.random);

  const ref = typeof raw["$ref"] === "string" ? raw["$ref"] : null;
  if (ref !== null) {
    const open = state.open.get(ref) ?? 0;
    if (open >= 2) return undefined;
    state.open.set(ref, open + 1);
    const out = value(state, deref(state.document, raw), depth, top);
    state.open.set(ref, open);
    return out;
  }

  const schema = merge(state, raw);
  if ("const" in schema) return schema["const"];
  if (schema["example"] !== undefined) return schema["example"];
  if (Array.isArray(schema["examples"]) && schema["examples"].length > 0) return schema["examples"][0];
  if (schema["default"] !== undefined) return schema["default"];
  const r = state.random;
  if (Array.isArray(schema["enum"]) && schema["enum"].length > 0) return schema["enum"][integer(r, 0, schema["enum"].length - 1)];

  const variants = [schema["oneOf"], schema["anyOf"]].find((v): v is unknown[] => Array.isArray(v) && v.length > 0);
  if (variants) {
    const usable = variants.filter((v) => !(isRecord(v) && v["type"] === "null"));
    const list = usable.length > 0 ? usable : variants;
    const chosen = list[integer(r, 0, list.length - 1)];
    const { oneOf: _one, anyOf: _any, discriminator, ...own } = schema;
    const out = value(state, Object.keys(own).length > 0 ? { allOf: [own, chosen] } : chosen, depth + 1, top);
    if (isRecord(out) && isRecord(discriminator) && typeof discriminator["propertyName"] === "string" && isRecord(chosen) && typeof chosen["$ref"] === "string") {
      const mapping = isRecord(discriminator["mapping"]) ? discriminator["mapping"] : {};
      const name = Object.keys(mapping).find((k) => mapping[k] === chosen["$ref"]) ?? chosen["$ref"].split("/").pop()!;
      return { ...out, [discriminator["propertyName"]]: name };
    }
    return out;
  }

  const declared = Array.isArray(schema["type"]) ? (schema["type"].find((t) => t !== "null") ?? "null") : schema["type"];
  const type = declared ?? (schema["properties"] || schema["additionalProperties"] ? "object" : schema["items"] || schema["prefixItems"] ? "array" : "string");
  switch (type) {
    case "null":
      return null;
    case "boolean":
      return r() < 0.5;
    case "integer":
      return number(schema, true, r);
    case "number":
      return number(schema, false, r);
    case "array": {
      if (Array.isArray(schema["prefixItems"])) return schema["prefixItems"].map((s) => value(state, s, depth + 1) ?? null);
      const min = Math.min(num(schema["minItems"]) ?? 1, MAX_ITEMS);
      const max = Math.min(num(schema["maxItems"]) ?? Math.max(min, 2), MAX_ITEMS);
      const length = integer(r, Math.min(min, max), max);
      return Array.from({ length }, () => value(state, schema["items"], depth + 1)).filter((v) => v !== undefined);
    }
    case "object": {
      const properties = isRecord(schema["properties"]) ? schema["properties"] : {};
      const required = Array.isArray(schema["required"]) ? schema["required"] : [];
      const entries: [string, unknown][] = [];
      for (const [name, property] of Object.entries(properties)) {
        if (isRecord(property) && deref(state.document, property)["writeOnly"] === true) continue;
        // generated first even when the path value replaces it, so the other fields do not change with it
        const generated = value(state, property, depth + 1);
        const given = top && Object.hasOwn(state.params, name) ? fromPath(state, property, state.params[name]!) : null;
        const out = given ? given.value : generated;
        if (out !== undefined) entries.push([name, out]);
        else if (required.includes(name)) entries.push([name, null]);
      }
      if (entries.length === 0 && isRecord(schema["additionalProperties"])) {
        const out = value(state, schema["additionalProperties"], depth + 1);
        if (out !== undefined) entries.push([word(r), out]);
      }
      return Object.fromEntries(entries);
    }
    default:
      return text(schema, r);
  }
}

/**
 * Data that follows `schema`, from the given random sequence. `pattern` is not taken into account when
 * generating. A field of the body named like a path parameter takes its value, if the field can hold it.
 */
export function generate(document: unknown, schema: unknown, random: Random, params: Record<string, string> = {}): unknown {
  return value({ document, random, params, open: new Map(), nodes: 0 }, schema, 0, true) ?? null;
}
