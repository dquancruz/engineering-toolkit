import { isRecord } from "../text.js";
import { generate } from "./generate.js";
import { seededRandom, type Random } from "./random.js";
import { deref } from "./refs.js";
import { matchMediaType } from "./validate.js";
import type { Route, Spec } from "./spec.js";

export interface Reply {
  status: number;
  headers: Record<string, string>;
  body: string | undefined;
}

export interface Wanted {
  /** Forced by an option or by `Prefer: code=`. */
  status?: number;
  /** `Prefer: example=`. */
  example?: string;
  accept: string;
  random: Random;
  /** Path values of the request. */
  params?: Record<string, string>;
}

const JSON_TYPE = "application/json; charset=utf-8";
/** Set by the server itself, or about the connection. */
const OWN_HEADERS = new Set(["content-type", "content-length", "transfer-encoding", "connection", "keep-alive", "upgrade", "trailer", "date"]);
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e]*$/;

export const json = (status: number, body: unknown): Reply => ({ status, headers: { "content-type": JSON_TYPE }, body: JSON.stringify(body) });

const forced = (status: number): Reply => json(status, { error: "forced by engkit mock", status });

/** The status and the response definition: the requested code, else the lowest 2xx, else the first declared. */
function choose(responses: Record<string, unknown>, wanted: number | undefined): { status: number; definition: unknown } | null {
  const get = (key: string) => (Object.hasOwn(responses, key) ? responses[key] : undefined);
  if (wanted !== undefined) {
    const definition = get(String(wanted)) ?? get(`${String(wanted)[0]}XX`) ?? (wanted >= 400 ? get("default") : undefined);
    return definition === undefined ? null : { status: wanted, definition };
  }
  const codes = Object.keys(responses).filter((k) => /^[2-5]\d\d$/.test(k)).sort();
  const success = codes.find((c) => c.startsWith("2"));
  if (success !== undefined) return { status: Number(success), definition: get(success) };
  for (const key of ["2XX", "default"]) if (get(key) !== undefined) return { status: 200, definition: get(key) };
  const first = codes[0] ?? Object.keys(responses).find((k) => /^[3-5]XX$/.test(k));
  return first === undefined ? null : { status: Number(first.replaceAll("X", "0")), definition: get(first) };
}

/** `example`, then the named or first of `examples`, else data from the schema. `externalValue` is never fetched. */
function mediaBody(spec: Spec, media: Record<string, unknown>, wanted: Wanted): unknown {
  const examples = isRecord(media["examples"]) ? media["examples"] : {};
  const valueOf = (name: string): { value: unknown } | null => {
    const example = deref(spec.document, examples[name]);
    return Object.hasOwn(example, "value") ? { value: example["value"] } : null;
  };
  if (wanted.example !== undefined && Object.hasOwn(examples, wanted.example)) {
    const found = valueOf(wanted.example);
    if (found) return found.value;
  }
  if (media["example"] !== undefined) return media["example"];
  for (const name of Object.keys(examples)) {
    const found = valueOf(name);
    if (found) return found.value;
  }
  return media["schema"] === undefined ? undefined : generate(spec.document, media["schema"], wanted.random, wanted.params);
}

function headersOf(spec: Spec, response: Record<string, unknown>, random: Random): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, raw] of Object.entries(isRecord(response["headers"]) ? response["headers"] : {})) {
    if (!HEADER_NAME.test(name) || OWN_HEADERS.has(name.toLowerCase())) continue;
    const header = deref(spec.document, raw);
    const value = header["example"] ?? (header["schema"] === undefined ? undefined : generate(spec.document, header["schema"], random));
    if (value === undefined || value === null) continue;
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    if (HEADER_VALUE.test(text)) out[name] = text;
  }
  return out;
}

function encode(mediaType: string, body: unknown): { type: string; text: string } {
  const type = mediaType.includes("*") ? (typeof body === "string" ? "text/plain" : "application/json") : mediaType;
  const isJson = /^application\/([\w.-]+\+)?json/i.test(type);
  // a string example of a JSON response may already be the JSON text
  if (typeof body === "string" && (!isJson || /^\s*[[{]/.test(body))) {
    return { type: HEADER_VALUE.test(type) ? type : "text/plain", text: body };
  }
  return { type: HEADER_VALUE.test(type) ? type : "application/json", text: JSON.stringify(body) };
}

function fixedReply(route: Route, wanted: Wanted): Reply {
  const fixed = route.fixed!;
  if (wanted.status !== undefined && wanted.status !== fixed.status) return forced(wanted.status);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(fixed.headers)) {
    if (HEADER_NAME.test(name) && HEADER_VALUE.test(value)) headers[name.toLowerCase()] = value;
  }
  if (fixed.body === undefined) return { status: fixed.status, headers, body: undefined };
  const { type, text } = encode(headers["content-type"] ?? (typeof fixed.body === "string" ? "text/plain; charset=utf-8" : JSON_TYPE), fixed.body);
  return { status: fixed.status, headers: { ...headers, "content-type": type }, body: text };
}

export function reply(spec: Spec, route: Route, wanted: Wanted): Reply {
  if (route.fixed) return fixedReply(route, wanted);
  const responses = isRecord(route.operation?.["responses"]) ? route.operation["responses"] : {};
  const chosen = choose(responses, wanted.status);
  if (chosen === null) return forced(wanted.status ?? 501);

  const response = deref(spec.document, chosen.definition);
  const content = isRecord(response["content"]) ? response["content"] : {};
  const declared = Object.keys(content);
  const accepted = wanted.accept
    .split(",")
    .map((a) => a.split(";")[0]!.trim())
    .filter((a) => a !== "" && a !== "*/*")
    .map((a) => matchMediaType(declared, a))
    .find((m) => m !== undefined);
  const mediaType = accepted ?? declared.find((d) => d.startsWith("application/json")) ?? declared[0];
  const headers = headersOf(spec, response, seededRandom("headers", wanted.random()));
  const status = chosen.status;
  if (mediaType === undefined) return { status, headers, body: undefined };

  const media = isRecord(content[mediaType]) ? content[mediaType] : {};
  const body = mediaBody(spec, media, wanted);
  if (body === undefined) return { status, headers, body: undefined };
  const { type, text } = encode(mediaType, body);
  return { status, headers: { ...headers, "content-type": type }, body: text };
}
