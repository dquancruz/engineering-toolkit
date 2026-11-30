import { readFileSync, statSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { isRecord, visible } from "../text.js";
import { MockError, deref, pointer } from "./refs.js";

export const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;
const MAX_SPEC_BYTES = 10 * 1024 * 1024;

export interface FixedResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface Route {
  /** Upper case. */
  method: string;
  /** Path template without the base path, e.g. `/users/{id}`. */
  template: string;
  /** From a routes file: the response is fixed. */
  fixed?: FixedResponse;
  delayMs?: number;
  /** From an OpenAPI file. */
  operation?: Record<string, unknown>;
  /** Parameters of the path and the operation, resolved. */
  parameters: Record<string, unknown>[];
}

export interface Spec {
  kind: "openapi" | "routes";
  /** "3.0" or "3.1" for OpenAPI. */
  version?: "3.0" | "3.1";
  document: Record<string, unknown>;
  basePath: string;
  routes: Route[];
}

/** `/v1/` → `/v1`; `/` → empty. */
export function normalizeBasePath(value: string): string {
  const trimmed = value.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? "" : `/${trimmed}`;
}

/** The path of `servers[0].url`, with its variables replaced by their defaults. The host is ignored. */
function serverBasePath(document: Record<string, unknown>): string {
  const server = Array.isArray(document["servers"]) ? document["servers"][0] : undefined;
  if (!isRecord(server) || typeof server["url"] !== "string") return "";
  const variables = isRecord(server["variables"]) ? server["variables"] : {};
  const url = server["url"].replace(/\{([^}]*)\}/g, (all, name: string) => {
    const v = variables[name];
    return isRecord(v) && typeof v["default"] === "string" ? v["default"] : all;
  });
  const path = /^[a-z][a-z0-9+.-]*:\/\/[^/]*(.*)$/i.exec(url)?.[1] ?? url;
  return normalizeBasePath(path.split(/[?#]/)[0]!);
}

/** Keys whose value is data, where a "$ref" key means nothing. */
const DATA = new Set(["example", "default", "enum", "const", "value"]);
/** Objects whose keys are names chosen by the author, so "default" or "value" there are not data. */
const NAMED = new Set(["properties", "patternProperties", "$defs", "responses", "schemas", "parameters", "headers", "requestBodies", "content", "paths"]);

/** Fails early on references that could never be used: external ones and missing targets. */
function checkRefs(document: unknown): void {
  const seen = new Set<unknown>();
  const walk = (node: unknown, named: boolean): void => {
    if (typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    if (!named && isRecord(node) && typeof node["$ref"] === "string") pointer(document, node["$ref"]);
    for (const [key, value] of Object.entries(node)) {
      const data = !named && (DATA.has(key) || key.startsWith("x-") || (key === "examples" && Array.isArray(value)));
      if (!data) walk(value, !named && NAMED.has(key));
    }
  };
  walk(document, false);
}

function openApiRoutes(document: Record<string, unknown>): Route[] {
  const paths = document["paths"];
  if (paths !== undefined && !isRecord(paths)) throw new MockError('"paths" must be an object.');
  const routes: Route[] = [];
  for (const [template, rawItem] of Object.entries(paths ?? {})) {
    if (!template.startsWith("/")) continue; // extensions such as "x-..."
    const item = deref(document, rawItem);
    const shared = Array.isArray(item["parameters"]) ? item["parameters"] : [];
    for (const method of METHODS) {
      if (!isRecord(item[method])) continue;
      const operation = item[method];
      const own = Array.isArray(operation["parameters"]) ? operation["parameters"] : [];
      const parameters = new Map<string, Record<string, unknown>>();
      for (const raw of [...shared, ...own]) {
        const p = deref(document, raw);
        parameters.set(`${String(p["in"])} ${String(p["name"])}`, p);
      }
      routes.push({ method: method.toUpperCase(), template, operation, parameters: [...parameters.values()] });
    }
  }
  return routes;
}

const ROUTE_KEYS = ["method", "path", "status", "headers", "body", "delayMs"];
export const MAX_DELAY_MS = 60_000;
export const isStatus = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 200 && (v as number) <= 599;

function simpleRoutes(list: unknown[]): Route[] {
  return list.map((raw, i) => {
    const fail = (message: string): never => {
      throw new MockError(`routes[${i}]: ${message}`);
    };
    if (!isRecord(raw)) return fail("must be an object.");
    const unknown = Object.keys(raw).filter((k) => !ROUTE_KEYS.includes(k));
    if (unknown.length > 0) fail(`unknown key(s) ${visible(unknown.join(", "))}. Valid keys: ${ROUTE_KEYS.join(", ")}.`);
    const { method, path, status = 200, headers = {}, body, delayMs } = raw;
    if (typeof method !== "string" || !(METHODS as readonly string[]).includes(method.toLowerCase())) fail('"method" must be an HTTP method.');
    if (typeof path !== "string" || !path.startsWith("/")) fail('"path" must start with "/".');
    if (!isStatus(status)) fail('"status" must be a number from 200 to 599.');
    if (!isRecord(headers) || !Object.values(headers).every((v) => typeof v === "string")) fail('"headers" must be an object of strings.');
    if (delayMs !== undefined && !(Number.isInteger(delayMs) && (delayMs as number) >= 0 && (delayMs as number) <= MAX_DELAY_MS)) {
      fail(`"delayMs" must be a whole number from 0 to ${MAX_DELAY_MS}.`);
    }
    return {
      method: (method as string).toUpperCase(),
      template: path as string,
      parameters: [],
      fixed: { status: status as number, headers: headers as Record<string, string>, body },
      ...(delayMs !== undefined ? { delayMs: delayMs as number } : {}),
    };
  });
}

/** Reads an OpenAPI 3.0 or 3.1 file, or a routes file (`{ "routes": [...] }`), in YAML or JSON. */
export function loadSpec(file: string): Spec {
  let text: string;
  try {
    if (statSync(file).size > MAX_SPEC_BYTES) throw new MockError(`${file} is larger than ${MAX_SPEC_BYTES / 1024 / 1024} MB.`);
    text = readFileSync(file, "utf-8");
  } catch (e) {
    if (e instanceof MockError) throw e;
    throw new MockError(`cannot read ${file}: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
  }
  let document: unknown;
  try {
    document = parseYaml(text);
  } catch (e) {
    throw new MockError(`${file} is not valid YAML or JSON: ${visible((e as Error).message.split("\n")[0]!)}`);
  }
  if (!isRecord(document)) throw new MockError(`${file} must contain an object.`);

  if (document["swagger"] !== undefined) throw new MockError("Swagger 2.0 is not supported; convert the file to OpenAPI 3.");
  if (document["openapi"] === undefined) {
    if (!Array.isArray(document["routes"])) throw new MockError(`${file} has neither "openapi" nor "routes".`);
    return { kind: "routes", document, basePath: "", routes: checkRoutes(simpleRoutes(document["routes"])) };
  }
  const version = /^3\.[01](?=\.|$)/.exec(String(document["openapi"]))?.[0] as "3.0" | "3.1" | undefined;
  if (version === undefined) throw new MockError(`OpenAPI "${visible(String(document["openapi"]))}" is not supported; use 3.0 or 3.1.`);
  checkRefs(document);
  return { kind: "openapi", version, document, basePath: serverBasePath(document), routes: checkRoutes(openApiRoutes(document)) };
}

function checkRoutes(routes: Route[]): Route[] {
  if (routes.length === 0) throw new MockError("the file has no routes.");
  const seen = new Set<string>();
  for (const r of routes) {
    const key = `${r.method} ${r.template.replace(/\{[^}]*\}/g, "{}")}`;
    if (seen.has(key)) throw new MockError(`two routes are the same: ${r.method} ${visible(r.template)}`);
    seen.add(key);
  }
  return routes;
}
