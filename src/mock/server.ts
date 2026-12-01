import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { visible } from "../text.js";
import { integer, seededRandom } from "./random.js";
import { createRouter } from "./router.js";
import { json, reply, type Reply } from "./respond.js";
import { buildValidator, type Problem, type Validator } from "./validate.js";
import type { Route, Spec } from "./spec.js";

export const MAX_BODY_BYTES = 1024 * 1024;
const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const isLoopback = (host: string) => host === "localhost" || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host);

export interface ServerOptions {
  host: string;
  seed: number;
  /** Milliseconds, from `min` to `max`. */
  delay?: { min: number; max: number };
  /** Status forced on a route. */
  fail: Map<Route, number>;
  errorRate: number;
  errorStatus: number;
  validate?: "warn" | "reject";
  /** The only origin allowed to read the responses from a browser. */
  cors?: string;
  log: (line: string) => void;
}

export interface MockServer {
  server: Server;
  /** What `--validate` cannot check. */
  skipped: string[];
}

/** The body, or null when it is larger than the limit. It is only kept when it will be validated. */
function readBody(request: IncomingMessage, keep: boolean): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) chunks.length = 0;
      else if (keep) chunks.push(chunk);
    });
    request.on("end", () => resolve(size > MAX_BODY_BYTES ? null : Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

/** `Prefer: code=404, example=empty`. */
function preferences(header: string | string[] | undefined): { code?: number; example?: string } {
  const out: { code?: number; example?: string } = {};
  for (const part of [header ?? []].flat().join(",").split(/[,;]/)) {
    const m = /^\s*(code|example)\s*=\s*"?([^"]*?)"?\s*$/.exec(part);
    if (!m) continue;
    if (m[1] === "example") out.example = m[2]!;
    else if (/^[2-5]\d\d$/.test(m[2]!)) out.code = Number(m[2]);
  }
  return out;
}

const wait = (ms: number, response: ServerResponse) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    // a client that leaves does not keep the server waiting
    response.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });

/** A server for the routes of `spec`. It only answers: it never opens a connection to anywhere. */
export function createMockServer(spec: Spec, options: ServerOptions): MockServer {
  const router = createRouter(spec.routes, spec.basePath);
  const skipped: string[] = [];
  const validators = new Map<Route, Validator>();
  if (options.validate && spec.kind === "openapi") {
    for (const route of spec.routes) validators.set(route, buildValidator(spec, route, skipped));
  }
  // latency and random errors follow the order of the requests
  const delays = seededRandom(options.seed, "delay");
  const errors = seededRandom(options.seed, "errors");

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const started = Date.now();
    const method = request.method ?? "GET";
    // never logged: only the template of the matched route is
    const target = request.url ?? "/";
    const cut = target.indexOf("?");
    const path = cut === -1 ? target : target.slice(0, cut);
    let label = "(no route)";
    const notes: string[] = [];

    const send = (r: Reply) => {
      const headers: Record<string, string> = { ...r.headers };
      if (options.cors !== undefined) {
        headers["vary"] = "Origin";
        if (request.headers.origin === options.cors) headers["access-control-allow-origin"] = options.cors;
      }
      const empty = r.status === 204 || r.status === 304;
      const body = empty ? undefined : r.body;
      if (!empty) headers["content-length"] = String(Buffer.byteLength(body ?? ""));
      response.writeHead(r.status, headers);
      response.end(method === "HEAD" ? undefined : body);
      options.log(`${method} ${label} ${r.status} ${Date.now() - started}ms${notes.map((n) => ` [${n}]`).join("")}`);
    };

    // a page on another site could reach a local server through a name that resolves to 127.0.0.1 (DNS rebinding)
    if (isLoopback(options.host)) {
      const name = (request.headers.host ?? "").toLowerCase().replace(/:\d*$/, "");
      if (!LOOPBACK_NAMES.has(name) && name !== options.host) {
        request.resume();
        notes.push("host not allowed");
        return send(json(403, { error: "host not allowed" }));
      }
    }

    const found = router.find(method, path);
    if (options.cors !== undefined && method === "OPTIONS" && request.headers["access-control-request-method"] !== undefined) {
      request.resume();
      label = "(preflight)";
      const wanted = String(request.headers["access-control-request-headers"] ?? "");
      return send({
        status: 204,
        headers: {
          "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
          ...(/^[\w ,-]+$/.test(wanted) ? { "access-control-allow-headers": wanted } : {}),
        },
        body: undefined,
      });
    }
    if (!("route" in found)) {
      request.resume();
      if (found.allowed.length === 0) return send(json(404, { error: "no route matches this path" }));
      const r = json(405, { error: "method not allowed" });
      return send({ ...r, headers: { ...r.headers, allow: found.allowed.join(", ") } });
    }

    const { route, params } = found;
    label = visible(`${spec.basePath}${route.template}`);
    const validator = validators.get(route);
    const body = await readBody(request, validator !== undefined);
    if (body === null) return send(json(413, { error: "request body too large" }));

    const delay = route.delayMs ?? (options.delay ? integer(delays, options.delay.min, options.delay.max) : 0);
    // drawn for every request, so a seed always gives the same sequence
    const unlucky = errors() < options.errorRate;
    if (delay > 0) await wait(delay, response);

    let problems: Problem[] = [];
    if (validator) {
      const query = new URLSearchParams(cut === -1 ? "" : target.slice(cut + 1));
      problems = validator({ params, query, headers: request.headers, contentType: request.headers["content-type"] ?? "", body });
    }
    if (problems.length > 0) {
      notes.push(`invalid: ${problems.map((p) => `${p.in}${p.field ? ` ${p.field}` : ""} (${p.rule})`).join(", ")}`);
      if (options.validate === "reject") return send(json(400, { error: "request validation failed", problems }));
    }

    const preferred = preferences(request.headers["prefer"]);
    const status = options.fail.get(route) ?? preferred.code ?? (unlucky ? options.errorStatus : undefined);
    if (status !== undefined) notes.push("forced");
    send(
      reply(spec, route, {
        ...(status !== undefined ? { status } : {}),
        ...(preferred.example !== undefined ? { example: preferred.example } : {}),
        accept: request.headers.accept ?? "",
        params,
        // the same seed, method and path give the same data, whatever the order of the requests
        random: seededRandom(options.seed, route.method, route.template, JSON.stringify(params)),
      })
    );
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((e: unknown) => {
      // the message could quote the request, so only the kind of error is shown
      options.log(`error: a request failed (${e instanceof Error ? e.name : "unknown"})`);
      if (response.headersSent || response.destroyed) return void response.destroy();
      response.writeHead(500, { "content-type": "application/json" });
      response.end('{"error":"engkit mock could not build a response"}');
    });
  });
  return { server, skipped };
}
