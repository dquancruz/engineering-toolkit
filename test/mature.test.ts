import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/commands/check.js";
import { runInit, runInitProfiles } from "../src/commands/init.js";
import { loadConfig, parseWithout, resolveLang } from "../src/config.js";
import { UsageError } from "../src/errors.js";
import { TODAY, commit, git, read, write } from "./check/helpers.js";
import { captureConsole, tmpDir } from "./helpers.js";

vi.setConfig({ testTimeout: 60_000 });

const quiet = <T>(fn: () => T): T => captureConsole(fn).result;
const exists = (dir: string, file: string) => fs.existsSync(path.join(dir, file));
const opts = (dir: string, extra: object = {}) => ({ cwd: dir, owner: "Jane Doe", today: TODAY, ...extra });
const findings = (dir: string) => {
  const r = runCheck("en", { cwd: dir, today: TODAY });
  return [...r.errors, ...r.warnings].map((f) => `${f.file}:${f.line ?? "-"} [${f.rule}]`);
};

/** A repository that already has its agent rules: AGENTS.md, and CLAUDE.md as a symlink to it. */
function matureRepo(): string {
  const dir = tmpDir();
  git(dir, "init", "-q", "-b", "main");
  write(dir, "AGENTS.md", "# My project\n\nThe single source of truth for agents. See ADR-0001 maybe.\n");
  fs.symlinkSync("AGENTS.md", path.join(dir, "CLAUDE.md"));
  return dir;
}

describe("--without", () => {
  it("parses the optional documents and rejects anything else", () => {
    expect(parseWithout("design, glossary,design")).toEqual(["design", "glossary"]);
    for (const bad of ["", "decisions", "design,log"]) expect(() => parseWithout(bad), bad).toThrow(UsageError);
    const dir = tmpDir();
    write(dir, ".engkit.json", JSON.stringify({ without: ["adr"] }));
    expect(() => loadConfig(dir)).toThrow(UsageError);
  });

  it("init does not create those documents, the templates do not link them and check does not expect them", () => {
    const dir = tmpDir();
    git(dir, "init", "-q", "-b", "main");
    quiet(() => runInit("en", opts(dir, { without: ["design", "glossary"] })));
    expect(loadConfig(dir).without).toEqual(["design", "glossary"]);
    expect(exists(dir, "docs/current-design.md")).toBe(false);
    expect(exists(dir, "docs/glossary.md")).toBe(false);
    const claude = read(dir, "CLAUDE.md");
    expect(claude).not.toContain("current-design");
    expect(claude).not.toContain("glossary");
    expect(claude).not.toContain("\u0000");
    expect(claude).toContain("docs/DECISIONS.md");
    commit(dir, "init");
    expect(findings(dir)).toEqual([]);

    // running init again keeps them out
    quiet(() => runInit("en", opts(dir)));
    expect(exists(dir, "docs/current-design.md")).toBe(false);
    expect(loadConfig(dir).without).toEqual(["design", "glossary"]);
  });

  it("the team profile leaves the design row out of CONTRIBUTING.md", async () => {
    const dir = tmpDir();
    git(dir, "init", "-q", "-b", "main");
    quiet(() => runInit("en", opts(dir, { without: ["design"] })));
    await captureConsole(() => runInitProfiles("en", { ...opts(dir), profiles: ["team"], interactive: false })).result;
    const contributing = read(dir, "CONTRIBUTING.md");
    expect(contributing).not.toContain("How the system is now");
    expect(contributing).toContain("Architecture decisions");
  });
});

describe("agent rules the project already had", () => {
  it("an AGENTS.md without frontmatter (and CLAUDE.md linked to it) is left alone by init and check", () => {
    const dir = matureRepo();
    quiet(() => runInit("en", opts(dir, { layout: "dir", without: ["design", "glossary"] })));
    expect(read(dir, "AGENTS.md")).toBe("# My project\n\nThe single source of truth for agents. See ADR-0001 maybe.\n");
    expect(fs.lstatSync(path.join(dir, "CLAUDE.md")).isSymbolicLink()).toBe(true);
    commit(dir, "engkit");
    // no frontmatter, status-date or broken-ref findings for files engkit did not write
    expect(findings(dir)).toEqual([]);
  });

  it("a file engkit wrote (with its marker) that lost its frontmatter is still reported", () => {
    const dir = tmpDir();
    quiet(() => runInit("en", opts(dir)));
    const text = read(dir, "CLAUDE.md").replace(/^---[\s\S]*?---\n/, "");
    write(dir, "CLAUDE.md", text);
    expect(findings(dir)).toContain("CLAUDE.md:1 [frontmatter]");
  });
});

describe("default language", () => {
  it("is English for a new project, and stays Spanish for a project whose paths are the Spanish defaults", () => {
    const dir = tmpDir();
    quiet(() => runInit(resolveLang(undefined, loadConfig(dir)), opts(dir)));
    expect(exists(dir, "LOG.md")).toBe(true);
    expect(loadConfig(dir).lang).toBe("en");

    const bin = path.join(import.meta.dirname, "..", "dist", "cli.js");
    const old = tmpDir();
    write(old, ".engkit.json", JSON.stringify({ paths: { log: "BITACORA.md" } }));
    const r = spawnSync(process.execPath, [bin, "init", "--owner", "Ana"], { cwd: old, encoding: "utf-8" });
    expect(r.status).toBe(0);
    expect(exists(old, "docs/DECISIONES.md")).toBe(true);
  });

  it("init exits 2 for an invalid --without", () => {
    const bin = path.join(import.meta.dirname, "..", "dist", "cli.js");
    expect(spawnSync(process.execPath, [bin, "init", "--without", "decisions"], { cwd: tmpDir(), encoding: "utf-8" }).status).toBe(2);
  });
});
