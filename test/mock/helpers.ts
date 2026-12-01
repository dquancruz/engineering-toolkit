import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach } from "vitest";
import { MOCK_DEFAULTS, startMock, type MockOptions, type RunningMock } from "../../src/commands/mock.js";
import { tmpDir } from "../helpers.js";

const dirs: string[] = [];
const servers: RunningMock[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
});

export function specFile(content: unknown, name = "api.json"): string {
  const dir = tmpDir();
  dirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  return file;
}

/** A 3.0 document with one `GET /thing` that answers `schema`. */
export const openapi = (paths: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths,
  ...extra,
});
export const jsonResponse = (media: Record<string, unknown>, status = "200") => ({
  responses: { [status]: { description: "ok", content: { "application/json": media } } },
});

export async function start(spec: unknown, options: Partial<MockOptions> = {}) {
  const logs: string[] = [];
  const errors: string[] = [];
  const running = await startMock(specFile(spec), { ...MOCK_DEFAULTS, port: "0", ...options }, { out: (l) => logs.push(l), err: (l) => errors.push(l) });
  servers.push(running);
  return { ...running, logs, errors };
}

export interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
  json: any;
}

/** `fetch` is blocked in tests, so requests go through node:http, to this machine only. */
export function request(url: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    if (new URL(url).hostname !== "127.0.0.1") return reject(new Error("tests only call 127.0.0.1"));
    const body = o.body === undefined ? {} : { "content-length": String(Buffer.byteLength(o.body)) };
    const req = http.request(url, { method: o.method ?? "GET", headers: { ...body, ...o.headers }, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf-8");
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
        resolve({ status: res.statusCode!, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    req.end(o.body);
  });
}
