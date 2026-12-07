import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ISSUES_URL } from "../src/errors.js";
import { tmpDir } from "./helpers.js";

// The exit codes of COMPATIBILITY.md, checked on the compiled bin (built by test/global-setup.ts).
const bin = path.join(import.meta.dirname, "..", "dist", "cli.js");

// each test starts the CLI several times
vi.setConfig({ testTimeout: 60_000 });

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function folder(files: Record<string, string> = {}): string {
  const dir = tmpDir();
  dirs.push(dir);
  write(dir, files);
  return dir;
}

function write(dir: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
}

/** Code to run before engkit starts. */
const preload = (code: string) => ["--import", `data:text/javascript,${encodeURIComponent(code)}`];

const run = (dir: string, args: string[], node: string[] = []) =>
  spawnSync(process.execPath, [...node, bin, ...args], { cwd: dir, encoding: "utf-8" });

/** Runs each command and compares all the codes at once, so a failure names the command. */
function expectCodes(dir: string, code: number, commands: string[][]): void {
  const got = commands.map((args) => `${args.join(" ")} → ${run(dir, args).status}`);
  expect(got).toEqual(commands.map((args) => `${args.join(" ")} → ${code}`));
}

/** An initialized project, in English. */
function project(profile = "base"): string {
  const dir = folder();
  expect(run(dir, ["--lang", "en", "init", "--profile", profile, "--owner", "Jane Doe"]).status).toBe(0);
  return dir;
}

/** Runs the command as if at a terminal and presses Ctrl+C when `question` appears. */
function pressCtrlC(dir: string, args: string[], question: string): Promise<{ status: number | null; output: string }> {
  const terminal = preload("process.stdin.isTTY = true; process.stderr.isTTY = true; process.stdin.setRawMode = () => process.stdin;");
  const child = spawn(process.execPath, [...terminal, bin, ...args], { cwd: dir });
  let output = "";
  let pressed = false;
  const read = (chunk: Buffer) => {
    output += chunk.toString("utf-8");
    if (!pressed && output.includes(question)) {
      pressed = true;
      // closed after the key: unlike a terminal, an open pipe would keep the process waiting
      child.stdin.end("\x03");
    }
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  return new Promise((resolve, reject) => {
    // fail with what was shown instead of waiting for a question that never comes
    const limit = setTimeout(() => child.kill(), 20_000);
    child.on("error", reject);
    child.on("close", (status) => {
      clearTimeout(limit);
      resolve({ status, output });
    });
  });
}

describe("exit codes: every command", () => {
  it("wrong usage exits 2, also a command group without a subcommand; help and version exit 0", () => {
    const dir = folder();
    expectCodes(dir, 2, [
      ["nope"],
      ["check", "--bogus"],
      ["new", "adr"],
      ["new", "pendiente", "x", "--type", "nope"],
      [],
      ["new"],
      ["adr"],
      ["env"],
      ["ai"],
      ["data"],
      ["evidence"],
      ["jira"],
      ["agent"],
      ["ai", "baseline"],
    ]);
    expectCodes(dir, 0, [["--help"], ["help"], ["--version"], ["check", "--help"], ["jira", "report", "--help"]]);
  });

  it("agent test-guards exits 2 for a settings.json that is not a JSON object", () => {
    expectCodes(folder({ ".claude/settings.json": "null" }), 2, [["agent", "test-guards"]]);
  });

  it("an invalid --lang or .engkit.json exits 2", () => {
    expectCodes(folder(), 2, [["--lang", "fr", "check"]]);
    const dir = folder({ ".engkit.json": "{" });
    expectCodes(dir, 2, [["check"], ["env", "check"], ["testplan"], ["requirements"], ["index"], ["branch", "x", "--dry-run"], ["agent", "test-guards"]]);
    expect(run(dir, ["check"]).stderr).toContain("Invalid .engkit.json");
    expectCodes(folder({ ".engkit.json": '{ "lang": "xx" }' }), 2, [["check"]]);
  });

  it("a file the system cannot read exits 2, not as an internal error", () => {
    const dir = folder({ ".engkit.json/keep": "" });
    const r = run(dir, ["check"]);
    expect(r.status).toBe(2);
    expect(r.stderr).not.toContain("internal error");
  });
});

describe("exit codes: init and scaffold", () => {
  it("init exits 2 for an invalid --profile, --with or settings.json, and without a terminal to confirm", () => {
    expectCodes(folder(), 2, [["init", "--profile", "nope"], ["init", "--profile", "rebuild", "--with", "nope"], ["init", "--with", "data"]]);
    expectCodes(folder({ ".claude/settings.json": "{ // comment\n}" }), 2, [["init", "--profile", "agent", "--yes"]]);
    expectCodes(folder(), 2, [["init", "--profile", "agent"]]);
  });

  it("init exits 130 on Ctrl+C at a question", async () => {
    const dir = folder();
    const r = await pressCtrlC(dir, ["init", "--profile", "agent"], "Write these changes");
    expect(r.status, r.output).toBe(130);
    expect(r.output).toContain("Cancelled.");
    expect(fs.existsSync(path.join(dir, ".claude/settings.json"))).toBe(false);
  });

  it("scaffold exits 130 on Ctrl+C during its init", async () => {
    const templates = folder({
      "t/engkit-template.yaml": "init: { profiles: [agent] }\ncommands:\n  - [node, --version]\n",
      "t/files/a.txt": "a\n",
    });
    const dir = folder();
    const r = await pressCtrlC(dir, ["scaffold", "t", "out", "--templates", templates], "Write these changes");
    expect(r.status, r.output).toBe(130);
    expect(r.output).toContain('"engkit init" did not finish and no command was run');
    expect(fs.existsSync(path.join(dir, "out/a.txt"))).toBe(true);
  });
});

describe("exit codes: documents", () => {
  it("new exits 2 for invalid input or a missing requirement", () => {
    const empty = folder();
    expectCodes(empty, 2, [["new", "pendiente", "x"], ["new", "rn", "x"], ["new", "pa", "x"], ["new", "defecto", "x"], ["new", "slice", "x"]]);
    const dir = project("base,rebuild");
    expectCodes(dir, 2, [
      ["new", "adr", "???"],
      ["new", "adr", "x", "--supersedes", "nope"],
      ["new", "adr", "x", "--supersedes", "ADR-0009"],
      ["new", "rn", "x", "--question", "P-99"],
      ["new", "pa", "x", "--rule", "RN-0009"],
      ["new", "slice", "x", "--test", "PA-0009"],
    ]);
  });

  it("new hld exits 0 without init and 2 for invalid input or an existing file", () => {
    const empty = folder();
    expect(run(empty, ["new", "hld", "Refund flow"]).status).toBe(0);
    expectCodes(empty, 2, [
      ["new", "hld", "Refund flow"],
      ["new", "hld", "???"],
      ["new", "hld", "x", "--risk", "extreme"],
      ["new", "hld", "x", "--dir", "../outside"],
    ]);
  });

  it("new adr --supersedes exits 1 when the ADR is not accepted", () => {
    const dir = project();
    expect(run(dir, ["new", "adr", "First"]).status).toBe(0);
    const r = run(dir, ["new", "adr", "Second", "--supersedes", "ADR-0001"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('only an "accepted" ADR can be superseded');
  });

  it("adr accept exits 2 for an ID that is invalid or does not exist", () => {
    expectCodes(project(), 2, [["adr", "accept", "nope"], ["adr", "accept", "ADR-0000"], ["adr", "accept", "ADR-0009"]]);
  });

  it("adr accept exits 1 when the ADR is not proposed or has no owner", () => {
    const dir = project();
    expect(run(dir, ["new", "adr", "No owner", "--owner", "TODO"]).status).toBe(0);
    const noOwner = run(dir, ["adr", "accept", "1"]);
    expect(noOwner.status).toBe(1);
    expect(noOwner.stderr).toContain("has no owner");
    expect(run(dir, ["new", "adr", "Owned", "--owner", "Jane Doe"]).status).toBe(0);
    expect(run(dir, ["adr", "accept", "2"]).status).toBe(0);
    const again = run(dir, ["adr", "accept", "2"]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('only a "proposed" ADR');
  });

  it("index exits 2 in a project that is not initialized", () => {
    const r = run(folder(), ["index"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("engkit init");
  });
});

describe("exit codes: evidence and jira", () => {
  it("evidence add and update exit 2 without the legacy profile", () => {
    expectCodes(project(), 2, [["evidence", "add", "RN-0001", "self:a.txt:1"], ["evidence", "update"]]);
  });

  it("evidence add exits 2 when the root is not available; update reports it as pending review (1)", () => {
    const dir = project("base,legacy");
    const config = JSON.parse(fs.readFileSync(path.join(dir, ".engkit.json"), "utf-8")) as Record<string, unknown>;
    write(dir, { ".engkit.json": JSON.stringify({ ...config, evidenceRoots: { erp: { path: "../not-there" } } }) });
    expect(run(dir, ["new", "rn", "Late fee"]).status).toBe(0);
    const add = run(dir, ["evidence", "add", "RN-0001", "erp:fee.cbl:1"]);
    expect(add.status).toBe(2);
    expect(add.stderr).toContain("is not available");

    const rules = path.join(dir, "docs/rules");
    const file = path.join(rules, fs.readdirSync(rules)[0]!);
    const text = fs.readFileSync(file, "utf-8").replace(/^---\r?\n/, '---\nevidence:\n  - ref: "erp:fee.cbl:1"\n    hash: "0000"\n');
    fs.writeFileSync(file, text.replace(/^evidence: \[\]\r?\n/m, ""));
    const update = run(dir, ["evidence", "update"]);
    expect(update.status, update.stderr).toBe(1);
    expect(update.stderr).toContain("not verified");
  });

  it("jira report and oncall exit 2 for a file that is missing, invalid or empty", () => {
    const dir = folder({
      "empty.csv": "",
      "broken.csv": 'a,b\n"x,1\n',
      "broken.json": "{",
      "other.json": '{ "a": 1 }',
      "null.json": "null",
      "no-summary.json": '{ "defects": [{ "key": "A-1" }] }',
      "dates.json": '{ "defects": [{ "last_updated": "x" }], "summary": { "byPriority": {}, "byStatus": {} } }',
    });
    expectCodes(dir, 2, [
      ["jira", "report", "nope.csv"],
      ["jira", "report", "empty.csv"],
      ["jira", "report", "broken.csv"],
      ["jira", "oncall", "nope.json"],
      ["jira", "oncall", "broken.json"],
      ["jira", "oncall", "other.json"],
      ["jira", "oncall", "null.json"],
      ["jira", "oncall", "no-summary.json"],
      ["jira", "oncall", "dates.json"],
    ]);
  });
});

describe("exit code 70: a bug in engkit", () => {
  it("says it is probably a bug and where to report it, without the message or any path of the user", () => {
    const dir = project();
    const secret = "ghp_" + "x".repeat(36);
    // a failure that engkit does not expect, whose message holds private data
    const fault = preload(
      `import fs from "node:fs"; fs.writeFileSync = () => { throw new TypeError(${JSON.stringify(`${secret}\n    at /home/jane/private.js:1:1`)}); };`
    );
    const r = run(dir, ["index"], fault);
    expect(r.status, r.stderr).toBe(70);
    expect(r.stderr).toContain("probably a bug in engkit");
    expect(r.stderr).toContain(ISSUES_URL);
    expect(r.stderr).toContain(`Node ${process.version}`);
    expect(r.stderr).toContain("TypeError");
    expect(r.stderr).toMatch(/at commands\/index-cmd\.js:\d+:\d+/);
    const all = r.stdout + r.stderr;
    for (const hidden of [secret, "private.js", dir, path.dirname(path.dirname(bin))]) expect(all).not.toContain(hidden);
  });

  it("is also the code of an error thrown outside the command", () => {
    const fault = preload('setImmediate(() => { throw new RangeError("s3cr3t-value"); }); process.stdin.resume();');
    const r = run(folder(), ["--version"], fault);
    expect(r.status, r.stderr).toBe(70);
    expect(r.stderr).not.toContain("s3cr3t-value");
  });
});
