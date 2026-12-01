import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runScaffold, templatesDir, type ScaffoldDeps, type ScaffoldOptions } from "../../src/commands/scaffold.js";
import type { Asker } from "../../src/prompt/asker.js";
import { resolveCommand, runCommand } from "../../src/scaffold/commands.js";
import { writeFiles } from "../../src/scaffold/files.js";
import { tmpDir } from "../helpers.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function folder(files: Record<string, string | Buffer> = {}): string {
  const dir = tmpDir();
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

/** A templates folder with the template `t`. */
function template(manifest: string, files: Record<string, string | Buffer> = { "files/a.txt": "a\n" }): string {
  return folder(Object.fromEntries(Object.entries({ "engkit-template.yaml": manifest, ...files }).map(([k, v]) => [`t/${k}`, v])));
}

/** Every file under `dir`, with "/". */
function tree(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll(path.sep, "/"))
    .sort();
}

function fakeAsker(answers: { confirm?: boolean; text?: string[] } = {}) {
  const asked: string[] = [];
  const asker = {
    note: () => {},
    text: async (o: { message: string; initialValue?: string }) => {
      asked.push(o.message);
      return answers.text?.shift() ?? o.initialValue ?? "";
    },
    confirm: async (o: { message: string; initialValue?: boolean }) => {
      asked.push(`${o.message} [${o.initialValue}]`);
      return answers.confirm ?? false;
    },
  } as unknown as Asker;
  return { asker, asked };
}

async function run(templates: string, dest: string | undefined, options: ScaffoldOptions = {}, deps: ScaffoldDeps = {}, name: string | undefined = "t") {
  const out: string[] = [];
  const err: string[] = [];
  const ran: string[][] = [];
  const code = await runScaffold("en", name, dest, { templates, owner: "Jane", ...options }, {
    cwd: folder(),
    isTTY: false,
    today: "2026-01-02",
    runCommand: (c) => (ran.push(c), { ok: true }),
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    ...deps,
  });
  return { code, out: out.join("\n"), err: err.join("\n"), ran };
}

describe("scaffold: files and variables", () => {
  it("replaces variables in contents and names, and leaves other braces and binaries alone", async () => {
    const binary = Buffer.from([0, 1, ...Buffer.from("{{engkit.name}}")]);
    const t = template('variables:\n  name: { default: "{{engkit.dest}}" }\n  license: { default: MIT }\n', {
      "files/{{engkit.name}}/info.md": "{{engkit.name}} {{ engkit.license }} {{engkit.owner}} {{engkit.date}} ${{ github.ref }} {{vue}}\n",
      "files/.gitignore": "dist/\n",
      "files/logo.bin": binary,
    });
    const dest = path.join(folder(), "invoices");
    const r = await run(t, dest, { var: ["license=ISC"] });
    expect(r.code).toBe(0);
    expect(tree(dest)).toEqual([".gitignore", "invoices/info.md", "logo.bin"]);
    expect(fs.readFileSync(path.join(dest, "invoices/info.md"), "utf-8")).toBe("invoices ISC Jane 2026-01-02 ${{ github.ref }} {{vue}}\n");
    expect(fs.readFileSync(path.join(dest, "logo.bin"))).toEqual(binary);
  });

  it("asks at a terminal, with the default, until the value is valid", async () => {
    const t = template('variables:\n  name: { default: abc, pattern: "[a-z]+" }\n', { "files/a.txt": "{{engkit.name}}" });
    const dest = path.join(folder(), "p");
    const { asker, asked } = fakeAsker({ text: ["NO", "yes"] });
    expect((await run(t, dest, {}, { isTTY: true, asker })).code).toBe(0);
    expect(asked).toHaveLength(2);
    expect(fs.readFileSync(path.join(dest, "a.txt"), "utf-8")).toBe("yes");
  });

  it.each([
    ["a missing value", "variables:\n  name: {}\n", {}, /missing value for: name/],
    ["a value that does not match", 'variables:\n  name: { pattern: "[a-z]+" }\n', { var: ["name=A1"] }, /must match/],
    ["a value with a new line", "variables:\n  name: {}\n", { var: ["name=a\nb"] }, /one line/],
    ["an unknown --var", "", { var: ["x=1"] }, /no such variable/],
    ["a built-in variable", "variables:\n  dest: {}\n", {}, /filled in by engkit/],
    ["an unknown manifest key", "scripts: []\n", {}, /unknown key/],
    ["a command as one string", "commands: [npm install]\n", {}, /list of lists/],
    ["a variable in a command", 'variables:\n  n: { default: x }\ncommands: [[echo, "{{engkit.n}}"]]\n', {}, /cannot use variables/],
    ["an unknown profile", "init: { profiles: [nope] }\n", {}, /Invalid profile/],
  ])("refuses %s", async (_name, manifest, options, message) => {
    const dest = path.join(folder(), "p");
    const r = await run(template(manifest), dest, options);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(message);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it.each(["..", "a/b", "a\\b", "", "x.", ".git", ".GIT"])("refuses the file name %j coming from a variable", async (value) => {
    const t = template("variables:\n  name: {}\n", { "files/{{engkit.name}}/a.txt": "a" });
    const parent = folder();
    const r = await run(t, path.join(parent, "p"), { var: [`name=${value}`] });
    expect(r.code).toBe(2);
    expect(tree(parent)).toEqual([]);
  });

  it("refuses an unknown placeholder, and template names that are paths", async () => {
    const dest = path.join(folder(), "p");
    expect((await run(template("", { "files/a": "{{engkit.nope}}" }), dest)).err).toMatch(/unknown variable/);
    expect((await run(template(""), dest, {}, {}, "../t")).err).toMatch(/not a template name/);
    expect((await run(template(""), dest, {}, {}, "other")).err).toMatch(/no template "other"/);
  });

  it.skipIf(process.platform === "win32")("refuses symbolic links in the template", async () => {
    const t = template("");
    fs.symlinkSync(folder({ secret: "s" }), path.join(t, "t/files/link"));
    const r = await run(t, path.join(folder(), "p"));
    expect(r.err).toMatch(/symbolic links/);
  });
});

describe("scaffold: nothing is overwritten", () => {
  it("creates no file when one exists", async () => {
    const t = template("commands: [[npm, install]]\n", { "files/a.txt": "new", "files/b/c.txt": "new" });
    const dest = folder({ "b/c.txt": "mine" });
    const r = await run(t, dest);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/b\/c\.txt already exists/);
    expect(tree(dest)).toEqual(["b/c.txt"]);
    expect(fs.readFileSync(path.join(dest, "b/c.txt"), "utf-8")).toBe("mine");
    expect(r.ran).toEqual([]);
  });

  it("creates no file when a folder of the template is a file", async () => {
    const dest = folder({ b: "mine" });
    const r = await run(template("", { "files/a.txt": "a", "files/b/c.txt": "c" }), dest);
    expect(r.code).toBe(1);
    expect(tree(dest)).toEqual(["b"]);
  });

  it.skipIf(process.platform === "win32")("does not write through a link of the destination", async () => {
    const outside = folder();
    const dest = folder();
    fs.symlinkSync(outside, path.join(dest, "b"));
    expect((await run(template("", { "files/b/c.txt": "c" }), dest)).code).toBe(1);
    expect(tree(outside)).toEqual([]);
  });

  it("removes what it created when a write fails", () => {
    const parent = folder();
    const file = (name: string) => ({ path: name, content: Buffer.from("x"), executable: false });
    expect(() => writeFiles(path.join(parent, "p"), [file("d/a"), file("d/a")])).toThrow(/nothing was created/);
    expect(fs.readdirSync(parent)).toEqual([]);
  });

  it("adds to an existing folder without touching its files", async () => {
    const dest = folder({ "other.txt": "mine" });
    expect((await run(template(""), dest)).code).toBe(0);
    expect(tree(dest)).toEqual(["a.txt", "other.txt"]);
  });

  it("--dry-run lists files and commands, marks code and creates nothing", async () => {
    const t = template("commands: [[node, setup.mjs], [npm, test]]\n", {
      "files/setup.mjs": "console.log('hi')\u001b[2J\n",
      "files/package.json": '{ "scripts": { "test": "node setup.mjs" } }',
    });
    const dest = path.join(folder(), "p");
    const r = await run(t, dest, { dryRun: true }, { isTTY: true, asker: fakeAsker({ confirm: true }).asker });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/would create {2}package\.json {2}\(can run code\)/);
    expect(r.out).toContain("| console.log('hi')\\u{1b}[2J");
    expect(r.out).toContain('"test": "node setup.mjs"');
    expect(r.out).not.toContain("\u001b");
    expect(fs.existsSync(dest)).toBe(false);
    expect(r.ran).toEqual([]);
  });
});

describe("scaffold: commands", () => {
  const t = () => template("commands: [[node, setup.mjs], [git, init]]\n", { "files/setup.mjs": "// setup script\n" });
  const dest = () => path.join(folder(), "p");

  it("does not run them without a terminal", async () => {
    const r = await run(t(), dest());
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/needs a terminal/);
    expect(r.out).toContain("// setup script");
    expect(r.ran).toEqual([]);
  });

  it("shows them, asks with No by default, and runs only after a yes", async () => {
    const no = fakeAsker({ confirm: false });
    expect((await run(t(), dest(), {}, { isTTY: true, asker: no.asker })).ran).toEqual([]);
    expect(no.asked).toEqual(["Run these commands? [false]"]);
    const yes = await run(t(), dest(), {}, { isTTY: true, asker: fakeAsker({ confirm: true }).asker });
    expect(yes.ran).toEqual([["node", "setup.mjs"], ["git", "init"]]);
    expect(yes.out.indexOf("// setup script")).toBeLessThan(yes.out.lastIndexOf("$ node setup.mjs"));
  });

  it("--no-run does not ask", async () => {
    const asker = fakeAsker({ confirm: true });
    const r = await run(t(), dest(), { run: false }, { isTTY: true, asker: asker.asker });
    expect([r.code, r.ran, asker.asked]).toEqual([0, [], []]);
  });

  it("stops at the first command that fails", async () => {
    const ran: string[][] = [];
    const r = await run(t(), dest(), {}, { isTTY: true, asker: fakeAsker({ confirm: true }).asker, runCommand: (c) => (ran.push(c), { ok: false, reason: "exit code 1" }) });
    expect([r.code, ran.length]).toEqual([1, 1]);
  });

  it("runs a real program without a shell, and npm on every system", () => {
    const cwd = folder();
    expect(runCommand([process.execPath, "-e", "require('fs').writeFileSync('$HOME;x', '')"], cwd)).toEqual({ ok: true });
    expect(tree(cwd)).toEqual(["$HOME;x"]);
    expect(runCommand(["npm", "--version"], cwd)).toEqual({ ok: true });
  }, 30_000);

  it("on Windows never takes a program from the new project", () => {
    expect(() => resolveCommand(["tool"], { PATH: ".;relative" }, "win32")).toThrow(/not found/);
  });
});

describe("scaffold: engkit init", () => {
  const t = () => template("init: { profiles: [base] }\n", { "files/CLAUDE.md": "from the template\n" });

  it("runs after the files, and keeps the ones of the template", async () => {
    const dest = path.join(folder(), "p");
    const r = await run(t(), dest);
    expect(r.code).toBe(0);
    expect(fs.readFileSync(path.join(dest, "CLAUDE.md"), "utf-8")).toBe("from the template\n");
    expect(tree(dest)).toEqual(expect.arrayContaining([".engkit.json", "AGENTS.md", "LOG.md"]));
  });

  it("needs a new or empty destination", async () => {
    const dest = folder({ "LOG.md": "mine" });
    const r = await run(t(), dest);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/new or empty/);
    expect(tree(dest)).toEqual(["LOG.md"]);
  });

  it("checks the template's .engkit.json before writing", async () => {
    const dest = path.join(folder(), "p");
    const r = await run(template("init: { profiles: [base] }\n", { "files/.engkit.json": '{ "lang": "fr" }' }), dest);
    expect(r.code).toBe(2);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it("runs no command when init does not finish", async () => {
    const r = await run(template("init: { profiles: [agent] }\ncommands: [[git, init]]\n"), path.join(folder(), "p"));
    expect(r.code).toBe(1);
    expect(r.ran).toEqual([]);
  });
});

describe("scaffold: templates folder", () => {
  it("takes --templates, then .engkit.json, then the home folder", () => {
    const cwd = folder();
    const home = folder();
    expect(templatesDir(undefined, cwd, home)).toEqual({ dir: path.join(home, ".engkit", "templates"), from: "default" });
    fs.writeFileSync(path.join(cwd, ".engkit.json"), JSON.stringify({ scaffold: { templatesDir: "~/mine" } }));
    expect(templatesDir(undefined, cwd, home)).toEqual({ dir: path.join(home, "mine"), from: ".engkit.json" });
    expect(templatesDir("x", cwd, home)).toEqual({ dir: path.join(cwd, "x"), from: "--templates" });
    fs.writeFileSync(path.join(cwd, ".engkit.json"), JSON.stringify({ scaffold: {} }));
    expect(() => templatesDir(undefined, cwd, home)).toThrow(/scaffold/);
  });

  it("lists the templates and marks the invalid ones", async () => {
    const dir = folder({ "good/engkit-template.yaml": "description: Good one\n", "bad/engkit-template.yaml": "nope: 1\n", "notes/readme.md": "x" });
    const r = await run(dir, undefined, { list: true }, {}, undefined);
    expect(r.out).toMatch(/good {2}Good one/);
    expect(r.out).toMatch(/bad {2}invalid:/);
    expect(r.out).not.toContain("notes");
  });
});
