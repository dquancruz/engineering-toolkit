import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BASELINE_FILE } from "../../src/ai/baseline.js";
import { runAiBaselineAdd } from "../../src/commands/ai-baseline.js";
import { git } from "../git-helpers.js";
import { FakeAsker } from "../prompt/helpers.js";
import { ENV_FILE_VALUE, KEY, fakeToken } from "./fixtures.js";
import { FakeClient, aiRepo, commitRun, prRun, commitAll, stage, testEnv, write } from "./helpers.js";

const VALUE = fakeToken("e");
const OTHER = fakeToken("f");
const line = (value: string) => `export const fixture = "${value}";\n`;

const yes = () => new FakeAsker({ confirm: () => true });

async function add(dir: string, reason = "fake token of the tests", deps = {}) {
  let err = "";
  const code = await runAiBaselineAdd("en", { reason }, {
    cwd: dir,
    env: testEnv(),
    asker: yes(),
    isTTY: true,
    out: () => {},
    err: (t) => void (err += t),
    ...deps,
  });
  return { code, err };
}

const file = (dir: string) => path.join(dir, BASELINE_FILE);
const entries = (dir: string) => (JSON.parse(fs.readFileSync(file(dir), "utf-8")) as { findings: Record<string, string>[] }).findings;
const staged = (content = line(VALUE), name = "fixture.ts") => {
  const dir = aiRepo();
  stage(dir, { [name]: content });
  return dir;
};
const commitCode = async (dir: string) => (await commitRun(dir, new FakeClient(), { dryRun: true })).code;

describe("engkit ai baseline add", () => {
  it("shows the findings masked, asks with no as the default and stores no value", async () => {
    const dir = staged();
    const asker = yes();
    const r = await add(dir, "fake token of the tests", { asker });
    expect(r.code).toBe(0);
    expect(r.err).toContain("[diff of fixture.ts, line");
    expect(r.err).toContain("ghp_***");
    expect(asker.calls).toMatchObject([{ kind: "confirm", initialValue: false }]);
    expect(entries(dir)).toEqual([
      { fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/), file: "fixture.ts", rule: "GitHub token", reason: "fake token of the tests" },
    ]);
    for (const text of [r.err, fs.readFileSync(file(dir), "utf-8")]) expect(text).not.toContain(VALUE);
  });

  it("lets ai commit pass afterwards, and says so", async () => {
    const dir = staged();
    expect(await commitCode(dir)).toBe(1);
    await add(dir);
    git(dir, ["add", BASELINE_FILE]);
    const r = await commitRun(dir, new FakeClient(), { dryRun: true });
    expect(r.code).toBe(0);
    expect(r.err).toContain("accepted 1 finding(s)");
  });

  it("writes nothing without a yes or without a terminal", async () => {
    const dir = staged();
    expect((await add(dir, "r", { asker: new FakeAsker({}) })).code).toBe(1);
    expect((await add(dir, "r", { isTTY: false })).code).toBe(2);
    expect(fs.existsSync(file(dir))).toBe(false);
  });

  it("has no --yes, and needs --reason", () => {
    const bin = path.join(import.meta.dirname, "..", "..", "dist", "cli.js");
    const dir = staged();
    for (const args of [["--reason", "r", "--yes"], []]) {
      const r = spawnSync(process.execPath, [bin, "ai", "baseline", "add", ...args], { cwd: dir, encoding: "utf-8" });
      expect(r.status).not.toBe(0);
    }
    expect(fs.existsSync(file(dir))).toBe(false);
  });

  it.each(["", "   ", `the token is ${OTHER}`, `key ${KEY}`])("refuses the reason %j", async (reason) => {
    const dir = staged();
    expect((await add(dir, reason)).code).toBe(2);
    expect(fs.existsSync(file(dir))).toBe(false);
  });

  it("is off unless ai is enabled", async () => {
    const dir = aiRepo(null);
    stage(dir, { "fixture.ts": line(VALUE) });
    expect((await add(dir)).code).toBe(2);
  });

  it("adds only what is new, keeping what was there", async () => {
    const dir = staged();
    await add(dir, "first");
    stage(dir, { "second.ts": line(OTHER) });
    await add(dir, "second");
    expect(entries(dir).map((e) => [e["file"], e["reason"]])).toEqual([
      ["fixture.ts", "first"],
      ["second.ts", "second"],
    ]);
    const asker = yes();
    expect((await add(dir, "third", { asker })).err).toContain("nothing to add");
    expect(asker.calls).toEqual([]);
  });

  it("accepts a value only in its file and under its rule", async () => {
    const dir = staged();
    await add(dir);
    stage(dir, { "copy.ts": line(VALUE) });
    expect(await commitCode(dir)).toBe(1);
  });

  it("does not accept another value in the same place", async () => {
    const dir = staged();
    await add(dir);
    stage(dir, { "fixture.ts": line(OTHER) });
    expect(await commitCode(dir)).toBe(1);
  });

  it("tells two values on one line apart, even if they look the same masked", async () => {
    const first = "abcd" + "1".repeat(16);
    const second = "abcd" + "2".repeat(16);
    const both = (a: string, b: string) => `export const c = { token: "${a}", other: { token: "${b}" } };\n`;
    const dir = staged(both(first, first));
    await add(dir);
    stage(dir, { "fixture.ts": both(first, second) });
    expect(await commitCode(dir)).toBe(1);
  });

  it("binds an accepted private key to its content", async () => {
    const key = (body: string) => ["-----BEGIN " + "PRIVATE KEY-----", body.repeat(40), "-----END PRIVATE KEY-----", ""].join("\n");
    const dir = staged(key("A"), "key.txt");
    await add(dir);
    expect(await commitCode(dir)).toBe(0);
    stage(dir, { "key.txt": key("B") });
    expect(await commitCode(dir)).toBe(1);
  });

  it("never accepts an .env value or the API key", async () => {
    const dir = aiRepo();
    write(dir, ".env", `SERVICE_PASSWORD=${ENV_FILE_VALUE}\n`);
    stage(dir, { "a.txt": `${ENV_FILE_VALUE}\n${KEY}\n` });
    const r = await add(dir);
    expect(r.err).toContain("it is a value of one of your .env files");
    expect(r.err).toContain("it is the API key in use");
    expect(r.err).not.toContain(ENV_FILE_VALUE);
    expect(r.err).not.toContain(KEY);
    // the key also matches a token pattern, which on its own could be accepted: the commit stays blocked
    expect(await commitCode(dir)).toBe(1);
  });

  it("covers the diff of ai pr, but not commit messages", async () => {
    const dir = aiRepo();
    git(dir, ["switch", "-q", "-c", "feature/x"]);
    stage(dir, { "fixture.ts": line(VALUE) });
    await add(dir);
    commitAll(dir, "test: add a fixture");
    const client = () => new FakeClient("Title\n\nBody");
    expect((await prRun(dir, client(), { dryRun: true, withDiff: true })).code).toBe(0);
    commitAll(dir, `test: mention ${VALUE}`);
    expect((await prRun(dir, client(), { dryRun: true })).code).toBe(1);
  });
});

describe("the baseline file", () => {
  const good = { fingerprint: "0".repeat(64), file: "a.ts", rule: "JWT", reason: "fake" };

  async function result(content: unknown) {
    const dir = staged("export const a = 1;\n");
    write(dir, BASELINE_FILE, typeof content === "string" ? content : JSON.stringify(content));
    return commitRun(dir, new FakeClient(), { dryRun: true });
  }

  it.each([
    [{ version: 1, findings: [{ ...good, reason: undefined }] }, 'needs a "reason"'],
    [{ version: 1, findings: [{ ...good, reason: "  " }] }, 'needs a "reason"'],
    [{ version: 1, findings: [{ ...good, fingerprint: "abc" }] }, "SHA-256"],
    [{ version: 1, findings: [{ ...good, value: "x" }] }, "may only have"],
    [{ version: 2, findings: [] }, "expected"],
    [[], "expected"],
    ["{", "not valid JSON"],
  ])("is an error when it is %j", async (content, message) => {
    const r = await result(content);
    expect(r.code).toBe(2);
    expect(r.err).toContain(message);
  });

  it("is accepted when valid", async () => {
    expect((await result({ version: 1, findings: [good] })).code).toBe(0);
  });
});
