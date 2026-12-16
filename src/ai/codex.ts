/**
 * `engkit ai` through the Codex CLI (`codex exec`), https://learn.chatgpt.com/docs/non-interactive-mode.
 *
 * Codex is an agent, not an API: it could read files by itself, also the ones engkit never sends. So it runs
 * in an empty temporary folder, without the user's configuration and rules, read-only, with its tools turned
 * off, and without the keys of other services. That is a reduction, not a proof: a read-only sandbox still
 * allows reading, and engkit cannot verify what the CLI does inside.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AiError, type AiClient } from "./client.js";

export interface CliRun {
  status: number | null;
  stdout: string;
  stderr: string;
  /** Why the process could not run or finish ("ENOENT", "ETIMEDOUT"). */
  error?: string;
}

export type CliRunner = (args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv; input?: string; timeout: number }) => CliRun;

export const runCodex: CliRunner = (args, options) => {
  const r = spawnSync("codex", args, {
    encoding: "utf-8",
    cwd: options.cwd,
    env: options.env,
    input: options.input ?? "",
    timeout: options.timeout,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", ...(r.error ? { error: code ?? "failed" } : {}) };
};

/** Turned off one by one; the names are those of `codex features list` (0.172.0). */
const DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "apps",
  "plugins",
  "hooks",
  "browser_use",
  "computer_use",
  "image_generation",
  "multi_agent",
  "view_image",
  "skill_search",
];

export function codexArgs(dir: string, outputFile: string, model: string | undefined): string[] {
  return [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "--ignore-rules",
    "--sandbox",
    "read-only",
    "--color",
    "never",
    "-c",
    'web_search="disabled"',
    ...DISABLED_FEATURES.flatMap((f) => ["--disable", f]),
    "--cd",
    dir,
    "--output-last-message",
    outputFile,
    ...(model !== undefined ? ["--model", model] : []),
    "-", // the prompt comes on stdin, never in the arguments, which other processes can read
  ];
}

/** Keys of other services that the CLI has no business with. */
const FOREIGN = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "XAI_API_KEY", "CURSOR_API_KEY", "GH_TOKEN", "GITHUB_TOKEN", "JIRA_API_TOKEN", "PROJECT_TRACKER_TOKEN"];

export const codexEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !FOREIGN.includes(name.toUpperCase())));

/** Fails when the CLI is not installed or has no session. Sends nothing. */
export function checkCodex(env: NodeJS.ProcessEnv, run: CliRunner): void {
  const options = { env: codexEnv(env), timeout: 30_000 };
  const version = run(["--version"], options);
  if (version.error !== undefined || version.status !== 0) {
    throw new AiError('the Codex CLI is not installed or "codex" is not on the PATH. Nothing was sent.');
  }
  // `codex exec` also accepts the key from the environment, without a stored login
  if (env["CODEX_API_KEY"]?.trim()) return;
  const login = run(["login", "status"], options);
  if (login.error !== undefined || login.status !== 0) {
    throw new AiError('the Codex CLI has no session. Run "codex login" first. Nothing was sent.');
  }
}

export function createCodexClient(env: NodeJS.ProcessEnv, run: CliRunner, model: string | undefined): AiClient {
  return {
    async generate(request) {
      const base = fs.mkdtempSync(path.join(os.tmpdir(), "engkit-codex-"));
      try {
        const work = path.join(base, "empty");
        fs.mkdirSync(work);
        const output = path.join(base, "answer.txt");
        const r = run(codexArgs(work, output, model), {
          cwd: work,
          env: codexEnv(env),
          input: `${request.system}\nDo not use any tool: everything you need is below.\n\n${request.user}`,
          timeout: 180_000,
        });
        // never what the CLI printed: it may repeat the request
        if (r.error === "ETIMEDOUT") throw new AiError("the Codex CLI did not answer in time.");
        if (r.error !== undefined || r.status !== 0) {
          throw new AiError(`the Codex CLI failed (${r.error ?? `exit ${r.status}`}). Run "codex login status" and check "ai.model".`);
        }
        return { text: fs.existsSync(output) ? fs.readFileSync(output, "utf-8") : "" };
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    },
  };
}
