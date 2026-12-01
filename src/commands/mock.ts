import type { AddressInfo } from "node:net";
import { MockError } from "../mock/refs.js";
import { createMockServer, isLoopback } from "../mock/server.js";
import { MAX_DELAY_MS, isStatus, loadSpec, normalizeBasePath, type Route, type Spec } from "../mock/spec.js";
import { visible } from "../text.js";

export interface MockOptions {
  port: string;
  host: string;
  seed: string;
  delay?: string;
  fail: string[];
  errorRate: string;
  errorStatus: string;
  validate?: "warn" | "reject";
  cors?: string;
  basePath?: string;
}

export const MOCK_DEFAULTS = { port: "4010", host: "127.0.0.1", seed: "1", errorRate: "0", errorStatus: "500", fail: [] as string[] };

export interface MockIo {
  out?: (line: string) => void;
  err?: (line: string) => void;
}

export interface RunningMock {
  url: string;
  close: () => Promise<void>;
}

function whole(value: string, name: string, min: number, max: number): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < min || n > max) throw new MockError(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
}

function parseDelay(value: string): { min: number; max: number } {
  const [min = "", max = min, ...rest] = value.split("-");
  const out = { min: whole(min, "--delay", 0, MAX_DELAY_MS), max: whole(max, "--delay", 0, MAX_DELAY_MS) };
  if (rest.length > 0 || out.max < out.min) throw new MockError('--delay must be "<ms>" or "<min>-<max>".');
  return out;
}

function status(value: string, name: string): number {
  if (!/^\d+$/.test(value) || !isStatus(Number(value))) throw new MockError(`${name} must be a status code from 200 to 599.`);
  return Number(value);
}

/** `--fail "GET /users/{id}=503"`: the path is the one of the specification. */
function parseFail(values: string[], spec: Spec): Map<Route, number> {
  const out = new Map<Route, number>();
  for (const value of values) {
    const m = /^\s*(\S+)\s+(\S+)\s*=\s*(\d+)\s*$/.exec(value);
    if (!m) throw new MockError(`--fail "${visible(value)}" must look like "GET /users/{id}=503".`);
    const route = spec.routes.find((r) => r.method === m[1]!.toUpperCase() && (r.template === m[2] || `${spec.basePath}${r.template}` === m[2]));
    if (!route) throw new MockError(`--fail: there is no route ${visible(`${m[1]!.toUpperCase()} ${m[2]}`)}.`);
    out.set(route, status(m[3]!, "--fail"));
  }
  return out;
}

function parseOrigin(value: string): string {
  let origin: string | null = null;
  try {
    origin = new URL(value).origin;
  } catch {
    // reported below
  }
  if (origin === null || origin === "null" || origin !== value.replace(/\/$/, "")) {
    throw new MockError('--cors must be one origin, such as "http://localhost:5173" ("*" is not accepted).');
  }
  return origin;
}

/** Starts the server. Resolves once it listens. */
export async function startMock(file: string, options: MockOptions, io: MockIo = {}): Promise<RunningMock> {
  const out = io.out ?? ((l: string) => console.log(l));
  const err = io.err ?? ((l: string) => console.error(l));

  const port = whole(options.port, "--port", 0, 65535);
  const seed = whole(options.seed, "--seed", 0, Number.MAX_SAFE_INTEGER);
  const errorRate = Number(options.errorRate);
  if (options.errorRate.trim() === "" || !(errorRate >= 0 && errorRate <= 1)) throw new MockError("--error-rate must be a number from 0 to 1.");
  const errorStatus = status(options.errorStatus, "--error-status");
  const delay = options.delay === undefined ? undefined : parseDelay(options.delay);
  const cors = options.cors === undefined ? undefined : parseOrigin(options.cors);

  const spec = loadSpec(file);
  if (options.basePath !== undefined) spec.basePath = normalizeBasePath(options.basePath);
  if (options.validate && spec.kind === "routes") throw new MockError("--validate needs an OpenAPI file; a routes file has no schemas.");

  const { server, skipped } = createMockServer(spec, {
    host: options.host,
    seed,
    ...(delay ? { delay } : {}),
    fail: parseFail(options.fail, spec),
    errorRate,
    errorStatus,
    ...(options.validate ? { validate: options.validate } : {}),
    ...(cors !== undefined ? { cors } : {}),
    log: out,
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (e: NodeJS.ErrnoException) =>
      reject(new MockError(e.code === "EADDRINUSE" ? `port ${port} is in use; choose another with --port.` : `cannot listen on ${options.host}:${port}: ${e.code}`))
    );
    server.listen(port, options.host, () => resolve());
  });

  const address = server.address() as AddressInfo;
  const url = `http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}${spec.basePath}`;
  out(`engkit mock: listening on ${url}`);
  for (const r of spec.routes) out(`  ${r.method.padEnd(7)} ${visible(`${spec.basePath}${r.template}`)}`);
  if (!isLoopback(options.host)) err(`warning: listening on ${visible(options.host)}, so other machines can reach this server. It has no authentication.`);
  if (options.validate) {
    err("note: requests are checked against parameters and JSON bodies; authentication and \"format\" are not checked.");
    for (const s of skipped) err(`not validated: ${s}`);
  }

  return {
    url,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** `engkit mock`. Runs until Ctrl+C. Exit code: 0 stopped, 2 it could not start. */
export async function runMock(file: string, options: MockOptions): Promise<number> {
  let running: RunningMock;
  try {
    running = await startMock(file, options);
  } catch (e) {
    if (!(e instanceof MockError)) throw e;
    console.error(`error: ${e.message}`);
    return 2;
  }
  await new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve());
  });
  await running.close();
  return 0;
}
