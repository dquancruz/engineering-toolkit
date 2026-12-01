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
  /** References being expanded, to stop recursive schemas. */
  open: Map<string, number>;
  nodes: number;
}

const word = (r: Random) => WORDS[integer(r, 0, WORDS.length - 1)]!;
const hex = (r: Random, length: number) => Array.from({ length }, () => integer(r, 0, 15).toString(16)).join("");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function text(schema: Record<string, unknown>, r: Random): string {
  const when = () => new Date(BASE_TIME + integer(r, 0, 365 * 24 * 3600) * 1000).toISOString();
  switch (schema["format"]) {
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
  }
  const min = Math.min(num(schema["minLength"]) ?? 0, MAX_STRING);
  const max = num(schema["maxLength"]);
  let out = word(r);
  while (out.length < min) out += ` ${word(r)}`;
  return max !== undefined && out.length > max ? out.slice(0, Math.max(max, 0)) : out;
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

/** `undefined` means "leave it out": a recursive branch or the size limit. */
function value(state: State, raw: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH || ++state.nodes > MAX_NODES) return undefined;
  if (!isRecord(raw)) return word(state.random);

  const ref = typeof raw["$ref"] === "string" ? raw["$ref"] : null;
  if (ref !== null) {
    const open = state.open.get(ref) ?? 0;
    if (open >= 2) return undefined;
    state.open.set(ref, open + 1);
    const out = value(state, deref(state.document, raw), depth);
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
    const out = value(state, Object.keys(own).length > 0 ? { allOf: [own, chosen] } : chosen, depth + 1);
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
        const out = value(state, property, depth + 1);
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

/** Data that follows `schema`, from the given random sequence. `pattern` is not taken into account. */
export function generate(document: unknown, schema: unknown, random: Random): unknown {
  return value({ document, random, open: new Map(), nodes: 0 }, schema, 0) ?? null;
}
