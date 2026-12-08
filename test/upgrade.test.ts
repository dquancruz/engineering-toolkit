import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readBaseline } from "../src/ai/baseline.js";
import { loadConfig } from "../src/config.js";
import { GIT_ENV, git } from "./git-helpers.js";
import { fixtures, tmpDir } from "./helpers.js";

// Projects created by older releases (see fixtures/upgrade/README.md), checked with the compiled bin.
const bin = path.join(import.meta.dirname, "..", "dist", "cli.js");

/** A copy of the fixture as a git repository with everything committed, which "check" needs for its history rules. */
function oldProject(version: string) {
  const dir = tmpDir();
  fs.cpSync(path.join(fixtures, "upgrade", version), dir, { recursive: true });
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", `made with engkit ${version}`]);
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: "utf-8", env: { ...process.env, ...GIT_ENV } });
  const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf-8");
  const config = () => JSON.parse(read(".engkit.json")) as Record<string, any>;
  /** Files that differ from what the old version left, including new ones. */
  const changed = () =>
    git(dir, ["status", "--porcelain", "--untracked-files=all"])
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3))
      .sort();
  return { dir, run, read, config, changed };
}

const CASES = [
  { version: "0.6.0", profiles: "base,agent,legacy" },
  { version: "0.10.0", profiles: "base,agent,rebuild" },
  { version: "0.12.0", profiles: "base,agent,rebuild" },
];

describe.each(CASES)("a project made with $version", ({ version, profiles }) => {
  it("passes check --strict as it is", () => {
    const p = oldProject(version);
    const r = p.run("check", "--strict", "--json");
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, errors: [], warnings: [] });
    expect(r.status).toBe(0);
    expect(p.changed()).toEqual([]);
  });

  it("init runs again without touching its documents or losing settings", () => {
    const p = oldProject(version);
    const before = p.config();
    const r = p.run("init", "--profile", profiles, "--owner", "Jane Doe", "--yes");
    expect(r.status, r.stderr).toBe(0);
    expect(p.changed().filter((f) => f !== ".engkit.json")).toEqual([]);

    // the one change: the sources register of 0.6.0 moves to the section that two profiles share
    const expected = structuredClone(before);
    if (expected["legacy"]?.sources) {
      expected["sources"] = { doc: expected["legacy"].sources };
      delete expected["legacy"].sources;
    }
    expect(p.config()).toEqual(expected);
    expect(p.run("check", "--strict").status).toBe(0);
    // a second run changes nothing more
    const once = p.read(".engkit.json");
    expect(p.run("init", "--profile", profiles, "--yes").status).toBe(0);
    expect(p.read(".engkit.json")).toBe(once);
  });

  it("keeps numbering its documents and stays valid", () => {
    const p = oldProject(version);
    expect(p.run("new", "adr", "Use a queue", "--owner", "Jane Doe").stdout).toContain("ADR-0002");
    expect(p.run("new", "pendiente", "Check the backups", "--owner", "Jane Doe").stdout).toContain("P-02");
    expect(p.run("new", "rn", "No fee on holidays", "--owner", "Jane Doe").stdout).toContain("RN-0002");
    expect(p.run("index").status).toBe(0);
    const r = p.run("check");
    expect(r.status, r.stdout).toBe(0);
    // six CLI runs: on a slow macOS runner this passed 5 s
  }, 60_000);

  it("has guards that pass the current checks", () => {
    const p = oldProject(version);
    const r = p.run("agent", "test-guards", "--json");
    expect(r.status, r.stdout).toBe(0);
  }, 60_000);
});

describe("what is particular to one version", () => {
  it("0.12.0: gains no files without --target, and other targets can be added without touching its documents", () => {
    const p = oldProject("0.12.0");
    expect(p.run("sync", "--check").status).toBe(0);
    expect(p.changed()).toEqual([]);
    const documents = [p.read("CLAUDE.md"), p.read("AGENTS.md"), p.read(".claude/agents/builder.md")];
    const r = p.run("init", "--profile", "agent", "--target", "claude,cursor,codex", "--yes");
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect([p.read("CLAUDE.md"), p.read("AGENTS.md"), p.read(".claude/agents/builder.md")]).toEqual(documents);
    expect(p.run("check", "--strict").status).toBe(0);
  }, 60_000);

  it("0.6.0: reads legacy.sources without being migrated, and accepts a newer profile", () => {
    const p = oldProject("0.6.0");
    expect(loadConfig(p.dir).sources).toEqual({ doc: "docs/fuentes.md" });
    const register = p.read("docs/fuentes.md");
    expect(p.run("init", "--profile", "rebuild", "--owner", "Jane Doe").status).toBe(0);
    expect(p.read("docs/fuentes.md")).toBe(register);
    expect(p.config()).toMatchObject({ sources: { doc: "docs/fuentes.md" }, requirements: {}, rebuild: {} });
    // the new profile asks for its content with warnings, not errors
    const r = p.run("check");
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout).toContain("[rule-unplanned]");
  });

  it("0.10.0: reads its settings and its secrets baseline", () => {
    const p = oldProject("0.10.0");
    expect(loadConfig(p.dir)).toMatchObject({ ai: { enabled: true }, branch: { requireTicket: true }, rebuild: {} });
    expect(readBaseline(p.dir)).toHaveLength(1);
    expect(p.run("testplan").status).toBe(0);
    expect(p.run("check", "--strict").status).toBe(0);
  });
});
