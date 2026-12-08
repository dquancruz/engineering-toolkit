import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { CliRun, CliRunner } from "../../src/ai/codex.js";
import { git } from "../git-helpers.js";
import { FakeAsker } from "../prompt/helpers.js";
import { ENV_FILE_VALUE, KEY, fakeToken } from "./fixtures.js";
import { FakeClient, aiRepo, commitRun, head, prRun, stage, testEnv, commitAll } from "./helpers.js";

vi.setConfig({ testTimeout: 30_000 });

const AI = { enabled: true, provider: "codex" };
const OPENAI = `sk-test-${"o".repeat(30)}`;
const ok: CliRun = { status: 0, stdout: "", stderr: "" };

interface Call {
  args: string[];
  env: NodeJS.ProcessEnv;
  input: string;
  cwd: string | undefined;
  filesInCwd: string[];
}

/** Stands for the `codex` program: nothing real is ever started. */
function fakeCodex(options: { answer?: string; version?: CliRun; login?: CliRun; exec?: CliRun } = {}) {
  const calls: Call[] = [];
  const run: CliRunner = (args, o) => {
    calls.push({ args, env: o.env, input: o.input ?? "", cwd: o.cwd, filesInCwd: o.cwd ? fs.readdirSync(o.cwd) : [] });
    if (args[0] === "--version") return options.version ?? ok;
    if (args[0] === "login") return options.login ?? ok;
    if (options.exec) return options.exec;
    fs.writeFileSync(args[args.indexOf("--output-last-message") + 1]!, options.answer ?? "feat: add a greeting\n");
    return ok;
  };
  return { calls, run, exec: () => calls.filter((c) => c.args[0] === "exec") };
}

function staged(files: Record<string, string> = { "src/hello.ts": "export const hello = 'hi';\n" }, ai: Record<string, unknown> = AI) {
  const dir = aiRepo(ai);
  stage(dir, files);
  return dir;
}

const run = (dir: string, codex: ReturnType<typeof fakeCodex>, options = { yes: true }, env: NodeJS.ProcessEnv = {}) => {
  const anthropic = new FakeClient();
  return commitRun(dir, anthropic, options, { codex: codex.run, env: testEnv(env) }).then((r) => ({ ...r, anthropic }));
};

describe("engkit ai with the codex provider", () => {
  it("is off by default and says where the data would go", async () => {
    const codex = fakeCodex();
    const r = await run(staged(undefined, { enabled: false, provider: "codex" }), codex);
    expect(r.code).toBe(2);
    expect(r.err).toContain("OpenAI");
    expect(codex.calls).toEqual([]);
  });

  it("runs the CLI locked down, in an empty folder, with the prompt on stdin", async () => {
    const codex = fakeCodex();
    const r = await run(staged(), codex, { yes: true }, { OPENAI_API_KEY: OPENAI, GITHUB_TOKEN: "x", XAI_API_KEY: "y" });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("feat: add a greeting\n");
    const [call] = codex.exec();
    expect(call!.args.join(" ")).toContain("--ephemeral --skip-git-repo-check --ignore-user-config --ignore-rules --sandbox read-only");
    expect(call!.args.join(" ")).toContain('-c web_search="disabled" --disable shell_tool');
    expect(call!.args.at(-1)).toBe("-");
    expect(call!.args.join(" ")).not.toContain("hello");
    expect(call!.input).toContain("export const hello");
    expect(call!.filesInCwd).toEqual([]);
    expect(fs.existsSync(call!.cwd!)).toBe(false);
    expect(Object.keys(call!.env)).not.toEqual(expect.arrayContaining(["ANTHROPIC_API_KEY"]));
    expect(call!.env["GITHUB_TOKEN"]).toBeUndefined();
    expect(call!.env["XAI_API_KEY"]).toBeUndefined();
    expect(call!.env["OPENAI_API_KEY"]).toBe(OPENAI);
    expect(r.anthropic.settings).toEqual([]);
    expect(r.err).not.toContain("used ");
  });

  it("needs no ANTHROPIC_API_KEY and passes the model when set", async () => {
    const codex = fakeCodex();
    const r = await run(staged(undefined, { ...AI, model: "some-model" }), codex, { yes: true }, { ANTHROPIC_API_KEY: undefined });
    expect(r.code, r.err).toBe(0);
    expect(codex.exec()[0]!.args.join(" ")).toContain("--model some-model -");
  });

  it("sends neither .env files nor the content of lockfiles", async () => {
    const codex = fakeCodex();
    const dir = staged({ "src/a.ts": "export const a = 1;\n", ".env": `DB_VALUE=${ENV_FILE_VALUE}\n`, "package-lock.json": '{"marker":"LOCKED"}\n' });
    expect((await run(dir, codex)).code).toBe(0);
    const sent = codex.exec()[0]!.input;
    expect(sent).not.toContain(ENV_FILE_VALUE);
    expect(sent).not.toContain("LOCKED");
    expect(sent).toContain("package-lock.json");
  });

  it.each([
    ["a token", () => fakeToken("b")],
    ["the Anthropic key", () => KEY],
    ["the OpenAI key", () => OPENAI],
  ])("blocks %s before the CLI is started", async (_name, secret) => {
    const codex = fakeCodex();
    const value = secret();
    const r = await run(staged({ "src/a.ts": `const token = "${value}";\n` }), codex, { yes: true }, { OPENAI_API_KEY: OPENAI });
    expect(r.code).toBe(1);
    expect(r.err).not.toContain(value);
    expect(codex.calls).toEqual([]);
  });

  it("dry run starts nothing", async () => {
    const codex = fakeCodex();
    const r = await commitRun(staged(), new FakeClient(), { dryRun: true }, { codex: codex.run });
    expect(r.code).toBe(0);
    expect(r.err).toContain("OpenAI, through your Codex CLI");
    expect(codex.calls).toEqual([]);
  });

  it("asks before sending, and needs a terminal without --yes", async () => {
    const codex = fakeCodex();
    expect((await run(staged(), codex, { yes: false })).code).toBe(2);
    const declined = await commitRun(staged(), new FakeClient(), {}, { codex: codex.run, isTTY: true, asker: new FakeAsker({ confirm: () => false }) });
    expect(declined.code).toBe(1);
    expect(codex.exec()).toEqual([]);
  });

  it.each([
    [{ version: { ...ok, status: null, error: "ENOENT" } }, "not installed"],
    [{ login: { ...ok, status: 1 } }, "codex login"],
  ])("explains %j and sends nothing", async (options, message) => {
    const codex = fakeCodex(options);
    const r = await run(staged(), codex);
    expect(r.code).toBe(2);
    expect(r.err).toContain(message);
    expect(codex.exec()).toEqual([]);
  });

  it("does not ask for a session when CODEX_API_KEY is set", async () => {
    const codex = fakeCodex({ login: { ...ok, status: 1 } });
    expect((await run(staged(), codex, { yes: true }, { CODEX_API_KEY: OPENAI })).code).toBe(0);
  });

  it.each([
    [{ status: 1, stdout: "SECRET OUTPUT", stderr: "SECRET OUTPUT" }, "exit 1"],
    [{ status: null, stdout: "", stderr: "", error: "ETIMEDOUT" }, "in time"],
  ])("reports a failure without repeating what the CLI printed (%j)", async (exec, message) => {
    const r = await run(staged(), fakeCodex({ exec }));
    expect(r.code).toBe(1);
    expect(r.err).toContain(message);
    expect(r.err).not.toContain("SECRET OUTPUT");
    expect(r.out).toBe("");
  });

  it("never commits without a person, and cleans the answer", async () => {
    const dir = staged();
    const r = await run(dir, fakeCodex({ answer: "```\nfeat: add a\u001b[31m greeting\n```\n" }));
    expect(r.out).toBe("feat: add a[31m greeting\n");
    expect(head(dir)).toBe("chore: start the project");
  });

  it("writes a pull request text too", async () => {
    const dir = aiRepo(AI);
    git(dir, ["switch", "-q", "-c", "feature/x"]);
    commitAll(dir, "feat: add a", { "a.txt": "a\n" });
    const codex = fakeCodex({ answer: "Add a\n\nAsks @someone to look.\n" });
    const r = await prRun(dir, new FakeClient(), { yes: true }, { codex: codex.run });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("Add a\n\nAsks `@someone` to look.\n");
  });

  it.each([
    ["cursor", "not available yet"],
    ["openai", "must be one of: anthropic, codex"],
  ])("rejects the provider %s", async (provider, message) => {
    await expect(commitRun(staged(undefined, { enabled: true, provider }), new FakeClient())).rejects.toThrow(message);
  });
});
