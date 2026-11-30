import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AiClient, AiRequest, ClientSettings } from "../../src/ai/client.js";
import type { GhRunner } from "../../src/ai/pull-request.js";
import { runAiCommit } from "../../src/commands/ai-commit.js";
import { runAiPr, type AiPrDeps, type AiPrOptions } from "../../src/commands/ai-pr.js";
import type { AiOptions } from "../../src/ai/session.js";
import type { Lang } from "../../src/i18n/index.js";
import { git, newRepo } from "../git-helpers.js";

/** Not a real key; built in parts so secret scanners ignore this file. */
export const KEY = "sk-" + "ant-" + "test-" + "0123456789abcdefghijklmnop";

export function write(dir: string, file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
}

export function stage(dir: string, files: Record<string, string | Buffer>): void {
  for (const [file, content] of Object.entries(files)) write(dir, file, content);
  git(dir, ["add", "-f", "--", ...Object.keys(files)]);
}

export function commitAll(dir: string, message: string, files: Record<string, string | Buffer> = {}): void {
  if (Object.keys(files).length > 0) stage(dir, files);
  git(dir, ["commit", "-q", "--allow-empty", "-m", message]);
}

/** A repository on `main` with one commit, `engkit ai` turned on with `ai`, and its own identity. */
export function aiRepo(ai: Record<string, unknown> | null = { enabled: true }): string {
  const dir = newRepo();
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "user.email", "t@example.com"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["config", "core.autocrlf", "false"]);
  write(dir, ".engkit.json", JSON.stringify(ai === null ? {} : { ai }));
  commitAll(dir, "chore: start the project", { "README.md": "hello\n" });
  return dir;
}

export const head = (dir: string) => git(dir, ["log", "-1", "--format=%B"]).trim();

export class FakeClient {
  requests: AiRequest[] = [];
  settings: ClientSettings[] = [];
  constructor(private reply: string | ((r: AiRequest) => string) = "feat: add a greeting") {}
  factory = async (settings: ClientSettings): Promise<AiClient> => {
    this.settings.push(settings);
    return {
      generate: async (request) => {
        this.requests.push(request);
        return { text: typeof this.reply === "string" ? this.reply : this.reply(request), inputTokens: 100, outputTokens: 10 };
      },
    };
  };
}

export function testEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env["PATH"],
    SystemRoot: process.env["SystemRoot"],
    HOME: os.tmpdir(),
    GIT_CONFIG_GLOBAL: path.join(os.tmpdir(), "engkit-test-gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    ANTHROPIC_API_KEY: KEY,
    ...extra,
  };
}

export interface Run {
  code: number;
  out: string;
  err: string;
}

async function capture(start: (deps: { out: (t: string) => void; err: (t: string) => void }) => Promise<number>): Promise<Run> {
  let out = "";
  let err = "";
  const code = await start({ out: (t) => void (out += t), err: (t) => void (err += t) });
  return { code, out, err };
}

const defaults = (cwd: string) => ({ cwd, env: testEnv(), isTTY: false, stdoutIsTTY: true });

export const commitRun = (cwd: string, client: FakeClient, options: AiOptions = {}, deps: AiPrDeps = {}, lang: Lang = "en") =>
  capture((io) => runAiCommit(lang, options, { ...defaults(cwd), createClient: client.factory, ...io, ...deps }));

export const prRun = (cwd: string, client: FakeClient, options: AiPrOptions = {}, deps: AiPrDeps = {}) =>
  capture((io) => runAiPr("en", options, { ...defaults(cwd), createClient: client.factory, ...io, ...deps }));

export interface GhCall {
  args: string[];
  env: NodeJS.ProcessEnv;
  input: string | undefined;
}

export function fakeGh(options: { list?: string; failCreate?: boolean } = {}): { calls: GhCall[]; gh: GhRunner } {
  const calls: GhCall[] = [];
  return {
    calls,
    gh: (args, o) => {
      calls.push({ args, env: o.env, input: o.input });
      if (args[1] === "list") return { ok: true, stdout: `${options.list ?? "[]"}\n`, stderr: "" };
      return options.failCreate
        ? { ok: false, stdout: "", stderr: "boom" }
        : { ok: true, stdout: "https://github.com/o/r/pull/1\n", stderr: "" };
    },
  };
}
