import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { git } from "../git-helpers.js";
import { tmpDir } from "../helpers.js";
import { FakeAsker } from "../prompt/helpers.js";
import { ENV_FILE_PASSWORD, ENV_FILE_VALUE, KEY, UNUSUAL_KEY, fakeToken, src } from "./fixtures.js";
import { FakeClient, aiRepo, commitAll, commitRun, head, stage, testEnv, write } from "./helpers.js";

// every test builds git repositories, which is slow on Windows
vi.setConfig({ testTimeout: 30_000 });

const staged = (ai?: Record<string, unknown>) => {
  const dir = aiRepo(ai);
  stage(dir, { "src/hello.ts": "export const hello = 'hi';\n" });
  return dir;
};
const answer = (choice: string, send = true) => new FakeAsker({ confirm: () => send, select: () => choice });
const START = "chore: start the project";

describe("engkit ai commit: off by default", () => {
  it.each([null, { enabled: false }])("explains how to turn it on and reads nothing (%j)", async (ai) => {
    const dir = aiRepo(ai as never);
    stage(dir, { "a.txt": "a\n" });
    const client = new FakeClient();
    for (const options of [{}, { dryRun: true }, { yes: true }]) {
      const r = await commitRun(dir, client, options);
      expect(r.code).toBe(2);
      expect(r.err).toContain('{ "ai": { "enabled": true } }');
      expect(r.err).toContain("external service");
      expect(r.err).toContain("organization's policy");
      expect(r.err).not.toContain("a.txt");
      expect(r.out).toBe("");
    }
    expect(client.settings).toEqual([]);
  });

  it("explains it in Spanish too", async () => {
    const r = await commitRun(aiRepo(null), new FakeClient(), {}, {}, "es");
    expect(r.err).toContain("servicio\nexterno");
    expect(r.err).toContain("política de tu organización");
  });

  it.each([
    [{ enabled: "yes" }, '"ai.enabled"'],
    [{ enabled: true, apiKey: "x" }, "unknown key"],
    [{ enabled: true, language: "fr" }, '"ai.language"'],
    [{ enabled: true, maxDiffChars: 0 }, '"ai.maxDiffChars"'],
    [{ enabled: true, maxOutputTokens: 20_000 }, '"ai.maxOutputTokens"'],
    [{ enabled: true, baseBranch: "-x" }, '"ai.baseBranch"'],
    [{ enabled: true, model: "a b" }, '"ai.model"'],
  ])("rejects the setting %j", async (ai, message) => {
    await expect(commitRun(aiRepo(ai), new FakeClient())).rejects.toThrow(message);
  });
});

describe("engkit ai commit: sending", () => {
  it("dry run shows what would be sent, needs no key, calls nothing and commits nothing", async () => {
    const dir = staged();
    const client = new FakeClient();
    const asker = answer("commit");
    const r = await commitRun(dir, client, { dryRun: true }, { env: testEnv({ ANTHROPIC_API_KEY: "" }), asker, isTTY: true });
    expect(r.code).toBe(0);
    expect(r.err).toContain("include  src/hello.ts");
    expect(r.err).toMatch(/to send  [\d,]+ characters, about [\d,]+ tokens/);
    expect(r.err).toContain("claude-sonnet-5-5 (up to 1,024 output tokens)");
    expect(r.err).toContain("https://api.anthropic.com");
    expect(client.settings).toEqual([]);
    expect(asker.calls).toEqual([]);
    expect(head(dir)).toBe(START);
  });

  it("sends nothing without a key", async () => {
    const client = new FakeClient();
    const r = await commitRun(staged(), client, { yes: true }, { env: testEnv({ ANTHROPIC_API_KEY: undefined }) });
    expect(r.code).toBe(2);
    expect(r.err).toContain("ANTHROPIC_API_KEY is not set");
    expect(client.settings).toEqual([]);
  });

  it("does not read the key from a file of the repository", async () => {
    const dir = staged();
    write(dir, ".env", `ANTHROPIC_API_KEY=${KEY}\n`);
    const r = await commitRun(dir, new FakeClient(), { yes: true }, { env: testEnv({ ANTHROPIC_API_KEY: undefined }) });
    expect(r.err).toContain("ANTHROPIC_API_KEY is not set");
    expect(r.err).not.toContain(KEY);
  });

  it("asks before sending, with no as the default", async () => {
    const client = new FakeClient();
    const asker = answer("commit", false);
    const r = await commitRun(staged(), client, {}, { asker, isTTY: true });
    expect(r.code).toBe(1);
    expect(r.err).toContain("Nothing was sent");
    expect(asker.calls).toMatchObject([{ kind: "confirm", initialValue: false }]);
    expect(client.settings).toEqual([]);
  });

  it("needs --yes without a terminal", async () => {
    const client = new FakeClient();
    const r = await commitRun(staged(), client);
    expect(r.code).toBe(2);
    expect(client.settings).toEqual([]);
  });

  it("with --yes and no terminal prints the message and does not commit", async () => {
    const dir = staged();
    const r = await commitRun(dir, new FakeClient(), { yes: true });
    expect(r).toMatchObject({ code: 0, out: "feat: add a greeting\n" });
    expect(r.err).toContain("Not committed");
    expect(head(dir)).toBe(START);
  });

  it("sends the diff with the configured model, limit, host and language", async () => {
    const dir = staged({ enabled: true, model: "claude-opus-5-5", maxOutputTokens: 2000, language: "es" });
    const client = new FakeClient();
    const env = testEnv({ ANTHROPIC_BASE_URL: "https://user:pw@proxy.example.com/api" });
    const r = await commitRun(dir, client, { yes: true }, { env });
    expect(r.err).toContain("to       https://proxy.example.com\n");
    expect(r.err).not.toContain("user:pw");
    expect(client.settings).toEqual([{ apiKey: KEY, baseURL: "https://user:pw@proxy.example.com/api" }]);
    const [request] = client.requests;
    expect(request).toMatchObject({ model: "claude-opus-5-5", maxTokens: 2000 });
    expect(request!.system).toContain("Write in Spanish.");
    expect(request!.user).toContain("+export const hello = 'hi';");
    expect(request!.user).not.toContain("Recent commit subjects");
  });

  it("by default follows the language of the repository's commits", async () => {
    const client = new FakeClient();
    await commitRun(staged(), client, { yes: true });
    expect(client.requests[0]!.system).toContain("Recent commit subjects");
    expect(client.requests[0]!.user).toContain(`## Recent commit subjects\n${START}`);
  });

  it("never sends .env content or names, nor the content of lockfiles", async () => {
    const dir = staged();
    stage(dir, { ".env.production": `PASSWORD=${ENV_FILE_PASSWORD}\n`, "yarn.lock": "lockcontent\n" });
    const client = new FakeClient();
    const r = await commitRun(dir, client, { yes: true });
    expect(r.err).toContain("left out .env.production");
    const { user } = client.requests[0]!;
    expect(user).not.toContain(".env");
    expect(user).not.toContain(ENV_FILE_PASSWORD);
    expect(user).not.toContain("lockcontent");
    expect(user).toContain("yarn.lock (lockfile)");
  });

  it("never sends keys or credential files, not even their names", async () => {
    const dir = staged();
    const files = ["prod.env", "server.pem", "tls.key", "id_rsa", ".npmrc", ".pypirc", "credentials-ci.json", "store.p12", "store.pfx"];
    stage(dir, Object.fromEntries(files.map((f) => [f, `content of ${f}\n`])));
    const client = new FakeClient();
    const r = await commitRun(dir, client, { yes: true });
    expect(r.code).toBe(0);
    for (const f of files) {
      expect(r.err).toContain(`left out ${f}  (sensitive file`);
      expect(client.requests[0]!.user).not.toContain(f);
    }
  });

  it("refuses when nothing, or only .env files, are staged", async () => {
    const dir = aiRepo();
    expect(await commitRun(dir, new FakeClient())).toMatchObject({ code: 2, err: expect.stringContaining("nothing is staged") });
    stage(dir, { ".env": "A=1\n" });
    expect((await commitRun(dir, new FakeClient())).err).toContain("only sensitive files");
  });

  it("blocks over the size limit without cutting anything", async () => {
    const dir = staged({ enabled: true, maxDiffChars: 200 });
    stage(dir, { "big.txt": "line of text\n".repeat(100) });
    const client = new FakeClient();
    for (const options of [{ yes: true }, { dryRun: true }]) {
      const r = await commitRun(dir, client, options);
      expect(r.code).toBe(1);
      expect(r.err).toContain("the limit is 200");
      expect(r.err).toMatch(/Largest files[^\n]*\n\s+[\d,]+ {2}big\.txt/);
      expect(r.err).toContain("ai.maxDiffChars");
    }
    expect(client.settings).toEqual([]);
  });
});

describe("engkit ai commit: secrets", () => {
  const token = fakeToken("b");

  async function blocked(dir: string, deps = {}) {
    const client = new FakeClient();
    const r = await commitRun(dir, client, { yes: true }, deps);
    expect(r.code).toBe(1);
    expect(r.err).toContain("nothing was sent");
    expect(client.settings).toEqual([]);
    return r.err;
  }

  it("blocks an added line and masks the secret", async () => {
    const dir = aiRepo();
    stage(dir, { "a.ts": `const t = "${token}";\n` });
    const err = await blocked(dir);
    expect(err).toContain("[diff of a.ts, line");
    expect(err).not.toContain(token);
  });

  it("blocks a removed line too, since it would be sent", async () => {
    const dir = aiRepo();
    commitAll(dir, "chore: oops", { "a.ts": `const t = "${token}";\n` });
    stage(dir, { "a.ts": "const t = process.env.TOKEN;\n" });
    await blocked(dir);
  });

  it("blocks a value of an .env file next to a changed file", async () => {
    const dir = aiRepo();
    write(dir, "app/.env", `SERVICE_PASSWORD=${ENV_FILE_VALUE}\n`);
    stage(dir, { "app/config.ts": `export const x = "${ENV_FILE_VALUE}";\n` });
    const err = await blocked(dir);
    expect(err).toContain("SERVICE_PASSWORD");
    expect(err).not.toContain(ENV_FILE_VALUE);
  });

  it("blocks the API key in use, whatever it looks like", async () => {
    const dir = aiRepo();
    stage(dir, { "a.txt": `${UNUSUAL_KEY}\n` });
    await blocked(dir, { env: testEnv({ ANTHROPIC_API_KEY: UNUSUAL_KEY }) });
  });

  it("blocks a secret in a file name without repeating it", async () => {
    const dir = aiRepo();
    stage(dir, { [`${token}.txt`]: "x\n" });
    expect(await blocked(dir)).not.toContain(token);
  });

  it("has no override option", async () => {
    const dir = aiRepo();
    stage(dir, { "a.ts": `const t = "${token}";\n` });
    const r = await commitRun(dir, new FakeClient(), { yes: true, allowSecrets: true } as never);
    expect(r.code).toBe(1);
  });

  it("sends code that only reads the environment", async () => {
    const dir = aiRepo();
    stage(dir, { "a.ts": src("export const apiKey~ = process.env.ANTHROPIC_API_KEY;\n") });
    expect((await commitRun(dir, new FakeClient(), { yes: true })).code).toBe(0);
  });

  it("hides the key if it comes back in an answer or in an unexpected error", async () => {
    const r = await commitRun(staged(), new FakeClient(`feat: add ${KEY}`), { yes: true });
    expect(r.out + r.err).not.toContain(KEY);
    const failing = {
      factory: async () => {
        throw new Error(`bad header ${KEY}`);
      },
    } as unknown as FakeClient;
    await expect(commitRun(staged(), failing, { yes: true })).rejects.toThrow("bad header ***");
  });
});

describe("engkit ai commit: committing", () => {
  it("commits only after the second answer, with cancel as the default", async () => {
    const dir = staged();
    const asker = answer("cancel");
    const r = await commitRun(dir, new FakeClient(), {}, { asker, isTTY: true });
    expect(r.code).toBe(0);
    expect(asker.calls[1]).toMatchObject({ kind: "select" });
    expect(head(dir)).toBe(START);
    expect(r.err).toContain("Not committed");
  });

  it("--yes does not skip the commit question", async () => {
    const dir = staged();
    const asker = new FakeAsker({});
    await commitRun(dir, new FakeClient(), { yes: true }, { asker, isTTY: true });
    expect(asker.calls.map((c) => c.kind)).toEqual(["select"]);
    expect(head(dir)).toBe(START);
  });

  it("commits the message as written, body included", async () => {
    const dir = staged();
    const message = "feat(core): add a greeting\n\n#1 is only text here";
    const r = await commitRun(dir, new FakeClient(message), {}, { asker: answer("commit"), isTTY: true });
    expect(r.code).toBe(0);
    expect(head(dir)).toBe(message);
  });

  it("opens the git editor when asked", async () => {
    const dir = staged();
    const editor = path.join(tmpDir(), "editor.mjs");
    fs.writeFileSync(editor, 'import fs from "node:fs"; fs.writeFileSync(process.argv[2], "fix: edited by hand\\n");');
    const env = testEnv({ GIT_EDITOR: `"${process.execPath.replaceAll("\\", "/")}" "${editor.replaceAll("\\", "/")}"` });
    const r = await commitRun(dir, new FakeClient(), {}, { asker: answer("edit"), isTTY: true, env });
    expect(r.code).toBe(0);
    expect(head(dir)).toBe("fix: edited by hand");
  });

  it("shows the message on the terminal when stdout is redirected", async () => {
    const asker = answer("cancel");
    await commitRun(staged(), new FakeClient(), {}, { asker, isTTY: true, stdoutIsTTY: false });
    expect(asker.notes.join()).toContain("feat: add a greeting");
  });

  it("does not commit if the staged changes changed meanwhile", async () => {
    const dir = staged();
    const asker = new FakeAsker({
      confirm: () => true,
      select: () => {
        stage(dir, { "late.txt": "late\n" });
        return "commit";
      },
    });
    const r = await commitRun(dir, new FakeClient(), {}, { asker, isTTY: true });
    expect(r.code).toBe(1);
    expect(r.err).toContain("changed since");
    expect(head(dir)).toBe(START);
  });

  it.each(["Added a greeting", "feature: add a greeting", "feat: add\nno blank line"])("offers no commit for %j", async (message) => {
    const dir = staged();
    const asker = answer("commit");
    const r = await commitRun(dir, new FakeClient(message), {}, { asker, isTTY: true });
    expect(r.code).toBe(1);
    expect(r.out).toBe(`${message}\n`);
    expect(asker.calls.map((c) => c.kind)).toEqual(["confirm"]);
    expect(head(dir)).toBe(START);
  });

  it("removes terminal escapes and code fences from the answer", async () => {
    const r = await commitRun(staged(), new FakeClient("```\nfeat: add \u001b[31ma\u202e greeting\n```"), { yes: true });
    expect(r.out).toBe("feat: add [31ma greeting\n");
  });

  it("runs the hooks and reports a refused commit", async () => {
    const dir = staged();
    const hook = path.join(dir, ".git", "hooks", "pre-commit");
    write(dir, ".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n");
    fs.chmodSync(hook, 0o755);
    const r = await commitRun(dir, new FakeClient(), {}, { asker: answer("commit"), isTTY: true });
    expect(r.code).toBe(1);
    expect(head(dir)).toBe(START);
  });

  it("works from a subfolder of the repository", async () => {
    const dir = staged();
    write(dir, "src/.engkit.json", '{"ai":{"enabled":true}}');
    const r = await commitRun(path.join(dir, "src"), new FakeClient(), { yes: true });
    expect(r.code).toBe(0);
    expect(git(dir, ["status", "--porcelain"])).toContain("A  src/hello.ts");
  });
});
