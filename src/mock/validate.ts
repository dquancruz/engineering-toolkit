import { Ajv2020 } from "ajv/dist/2020.js";
import type { ErrorObject, ValidateFunction } from "ajv";
import { isRecord, visible } from "../text.js";
import { deref, pointer } from "./refs.js";
import type { Route, Spec } from "./spec.js";

/** One problem of a request. It names the place and the rule, never the value received. */
export interface Problem {
  in: "path" | "query" | "header" | "body";
  field: string;
  rule: string;
}

export interface RequestData {
  params: Record<string, string>;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  contentType: string;
  body: Buffer;
}

export type Validator = (request: RequestData) => Problem[];

/** Keywords that hold data, not schemas. */
const VALUES = new Set(["enum", "const", "default", "example", "examples", "required", "type"]);
/** Keywords whose keys are names chosen by the author, each with a schema. */
const MAPS = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]);

interface Prepared {
  schema: Record<string, unknown>;
  /** Property names the schema declares: the only ones shown in a problem. */
  names: Set<string>;
}

/**
 * The schema as JSON Schema 2020-12, on its own: every reference is copied to `$defs`, and the 3.0 keywords
 * (`nullable`, boolean `exclusiveMinimum`) are translated. In a request, `readOnly` properties are not required.
 */
function prepare(spec: Spec, root: unknown): Prepared {
  const defs: Record<string, unknown> = {};
  const done = new Map<string, string>();
  const names = new Set<string>();

  const convert = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(convert);
    if (!isRecord(node)) return node;
    if (node["$dynamicRef"] !== undefined || node["$recursiveRef"] !== undefined) throw new Error('"$dynamicRef" is not supported');
    const ref = node["$ref"];
    let target: string | null = null;
    if (typeof ref === "string") {
      let name = done.get(ref);
      if (name === undefined) {
        name = `r${done.size}`;
        done.set(ref, name);
        defs[name] = convert(pointer(spec.document, ref));
      }
      target = `#/$defs/${name}`;
      // in 3.0 the keywords next to "$ref" are ignored
      if (spec.version === "3.0") return { $ref: target };
    }
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(node)) {
      // identifiers would change how references are resolved
      if (key === "$id" || key === "$schema" || key === "$anchor" || key === "$ref" || key === "nullable" || key === "discriminator") continue;
      if (VALUES.has(key)) out[key] = v;
      else if (MAPS.has(key) && isRecord(v)) {
        if (key === "properties") Object.keys(v).forEach((n) => names.add(n));
        out[key] = Object.fromEntries(Object.entries(v).map(([n, s]) => [n, convert(s)]));
      } else out[key] = convert(v);
    }
    if (target !== null) out["$ref"] = target;

    for (const [exclusive, limit] of [["exclusiveMinimum", "minimum"], ["exclusiveMaximum", "maximum"]] as const) {
      if (typeof out[exclusive] !== "boolean") continue;
      if (out[exclusive] === true && typeof out[limit] === "number") {
        out[exclusive] = out[limit];
        delete out[limit];
      } else delete out[exclusive];
    }
    if (Array.isArray(out["required"]) && isRecord(node["properties"])) {
      const properties = node["properties"];
      out["required"] = out["required"].filter((n) => !(typeof n === "string" && Object.hasOwn(properties, n) && deref(spec.document, properties[n])["readOnly"] === true));
    }
    return spec.version === "3.0" && node["nullable"] === true ? { anyOf: [out, { type: "null" }] } : out;
  };

  const converted = convert(root);
  const schema = isRecord(converted) ? converted : {};
  return { schema: { allOf: [schema], $defs: defs }, names };
}

interface Check {
  validate: ValidateFunction;
  names: Set<string>;
}

function compile(spec: Spec, schema: unknown): Check {
  const { schema: prepared, names } = prepare(spec, schema);
  // one instance per schema, silent: ajv must never log request data
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false, logger: false });
  return { validate: ajv.compile(prepared), names };
}

function problems(where: Problem["in"], base: string, check: Check, errors: ErrorObject[]): Problem[] {
  return errors.map((e) => {
    const path = e.instancePath
      .split("/")
      .slice(1)
      .map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"))
      // keys of the request that the specification does not name are not shown
      .map((s) => (/^\d{1,9}$/.test(s) || check.names.has(s) ? s : "*"));
    if (e.keyword === "required") path.push(String((e.params as { missingProperty?: unknown }).missingProperty));
    return { in: where, field: visible([base, ...path].filter((s) => s !== "").join(".")), rule: e.keyword };
  });
}

/** The types a parameter schema allows, to read the text of a query string as the right one. */
function types(spec: Spec, schema: unknown): string[] {
  const s = deref(spec.document, schema);
  return (Array.isArray(s["type"]) ? s["type"] : [s["type"]]).filter((t): t is string => typeof t === "string");
}

function coerce(value: string, allowed: string[]): unknown {
  if (allowed.includes("string")) return value;
  if ((allowed.includes("integer") || allowed.includes("number")) && /^-?(\d+)(\.\d+)?([eE][+-]?\d+)?$/.test(value)) return Number(value);
  if (allowed.includes("boolean") && (value === "true" || value === "false")) return value === "true";
  return value;
}

const isJson = (mediaType: string) => /^application\/([\w.-]+\+)?json$/.test(mediaType);

/** The declared media type that applies to `contentType`: exact, then `type/*`, then any. */
export function matchMediaType(declared: string[], contentType: string): string | undefined {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  const find = (wanted: string) => declared.find((d) => d.split(";")[0]!.trim().toLowerCase() === wanted);
  return find(type) ?? find(`${type.split("/")[0]}/*`) ?? find("*/*");
}

/**
 * Builds the validator of one route. `skipped` receives what cannot be validated, so it can be told at start-up
 * instead of passing silently.
 */
export function buildValidator(spec: Spec, route: Route, skipped: string[]): Validator {
  const label = visible(`${route.method} ${route.template}`);
  const skip = (what: string) => void skipped.push(`${label}: ${visible(what)}`);
  const attempt = (what: string, schema: unknown): Check | null => {
    try {
      return compile(spec, schema);
    } catch (e) {
      skip(`${what} (${(e as Error).message})`);
      return null;
    }
  };

  const parameters: ((request: RequestData) => Problem[])[] = [];
  for (const p of route.parameters) {
    const name = String(p["name"]);
    const where = p["in"];
    if (where !== "path" && where !== "query" && where !== "header") {
      skip(`${String(where)} parameter "${name}"`);
      continue;
    }
    if (where === "header" && ["accept", "content-type", "authorization"].includes(name.toLowerCase())) continue;
    const style = p["style"] ?? (where === "query" ? "form" : "simple");
    const kinds = p["schema"] === undefined ? [] : types(spec, p["schema"]);
    if (p["schema"] === undefined || style !== (where === "query" ? "form" : "simple") || kinds.includes("object")) {
      skip(`${where} parameter "${name}" (style or content not supported)`);
      continue;
    }
    const check = attempt(`${where} parameter "${name}"`, p["schema"]);
    if (check === null) continue;
    const isArray = kinds.includes("array");
    const items = isArray ? types(spec, deref(spec.document, p["schema"])["items"]) : [];
    const explode = p["explode"] ?? style === "form";
    parameters.push((request) => {
      let raw: string[];
      if (where === "query") raw = request.query.getAll(name);
      else {
        const v = where === "path" ? (Object.hasOwn(request.params, name) ? request.params[name] : undefined) : request.headers[name.toLowerCase()];
        raw = v === undefined ? [] : [v].flat();
      }
      if (raw.length === 0) return p["required"] === true || where === "path" ? [{ in: where, field: name, rule: "required" }] : [];
      let value: unknown;
      if (isArray) {
        const list = where === "query" && explode ? raw : raw.join(",").split(",");
        value = list.map((v) => coerce(v, items));
      } else if (raw.length > 1) return [{ in: where, field: name, rule: "repeated" }];
      else value = coerce(raw[0]!, kinds);
      return check.validate(value) ? [] : problems(where, name, check, check.validate.errors ?? []);
    });
  }

  let body: ((request: RequestData) => Problem[]) | null = null;
  const requestBody = route.operation?.["requestBody"] === undefined ? null : deref(spec.document, route.operation["requestBody"]);
  if (requestBody !== null) {
    const content = isRecord(requestBody["content"]) ? requestBody["content"] : {};
    const checks = new Map<string, Check | null>();
    for (const [mediaType, media] of Object.entries(content)) {
      const schema = isRecord(media) ? media["schema"] : undefined;
      if (schema === undefined) checks.set(mediaType, null);
      else if (isJson(mediaType.split(";")[0]!.trim().toLowerCase())) checks.set(mediaType, attempt("request body", schema));
      else {
        skip(`request body of type ${mediaType} (only JSON schemas are checked)`);
        checks.set(mediaType, null);
      }
    }
    body = (request) => {
      if (request.body.length === 0) return requestBody["required"] === true ? [{ in: "body", field: "", rule: "required" }] : [];
      const declared = [...checks.keys()];
      if (declared.length === 0) return [];
      const mediaType = matchMediaType(declared, request.contentType);
      if (mediaType === undefined) return [{ in: "body", field: "", rule: "content-type" }];
      const check = checks.get(mediaType);
      if (!check) return [];
      let value: unknown;
      try {
        value = JSON.parse(request.body.toString("utf-8"));
      } catch {
        return [{ in: "body", field: "", rule: "json" }];
      }
      return check.validate(value) ? [] : problems("body", "", check, check.validate.errors ?? []);
    };
  }

  return (request) => [...parameters.flatMap((check) => check(request)), ...(body ? body(request) : [])];
}
