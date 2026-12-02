import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCheck } from "../../src/commands/check.js";
import { tmpDir } from "../helpers.js";
import { RULE, SKILL, exists, init, project, read, sync, write } from "./helpers.js";

vi.setConfig({ testTimeout: 60_000 });

const OUTPUTS = [".claude/rules/api.md", ".cursor/rules/api.mdc", ".claude/skills/deploy/SKILL.md"];

async function withSources() {
  const dir = await project(["claude", "cursor", "codex"]);
  write(dir, ".agents/rules/api.md", RULE);
  write(dir, ".agents/skills/deploy/SKILL.md", SKILL);
  await sync(dir);
  return dir;
}
const stale = (dir: string) => runCheck("en", { cwd: dir, today: "2026-12-02" }).warnings.filter((w) => w.rule === "targets-stale");

describe("engkit sync", () => {
  it("generates each tool's files from .agents, and is stable", async () => {
    const dir = await withSources();
    expect(read(dir, ".claude/rules/api.md")).toContain('paths:\n  - src/api/**/*.ts\n  - src/http/*.ts\n---');
    expect(read(dir, ".cursor/rules/api.mdc")).toContain('description: "API rules"\nglobs: src/api/**/*.ts,src/http/*.ts\nalwaysApply: false');
    const pointer = read(dir, ".claude/skills/deploy/SKILL.md");
    expect(pointer).toContain("description: How to deploy this project.");
    expect(pointer).not.toContain("Run the script");
    expect(read(dir, "AGENTS.md")).toContain("- `src/api/**/*.ts`, `src/http/*.ts`: [API rules](.agents/rules/api.md)");
    expect((await sync(dir, { check: true })).code).toBe(0);
    expect(stale(dir)).toEqual([]);
  });

  it("says that Codex needs trust when it writes its files", async () => {
    const dir = await withSources();
    write(dir, ".claude/agents/builder.md", "---\ndescription: Mine.\n---\nWork.\n");
    expect((await sync(dir)).out).toContain("/hooks");
  });

  it("--check and --dry-run write nothing; check warns", async () => {
    const dir = await withSources();
    write(dir, ".agents/rules/api.md", RULE.replace("Validate every input.", "Validate and limit every input."));
    const before = read(dir, ".cursor/rules/api.mdc");
    const checked = await sync(dir, { check: true });
    expect(checked.code).toBe(1);
    expect(checked.out).toContain("stale  .cursor/rules/api.mdc");
    expect((await sync(dir, { dryRun: true })).code).toBe(0);
    expect(read(dir, ".cursor/rules/api.mdc")).toBe(before);
    expect(stale(dir).map((w) => w.file)).toContain(".cursor/rules/api.mdc");
    expect((await sync(dir)).code).toBe(0);
    expect(read(dir, ".cursor/rules/api.mdc")).toContain("limit every input");
  });

  it("never overwrites a hand edit without a confirmation at a terminal", async () => {
    const dir = await withSources();
    write(dir, ".claude/rules/api.md", "mine\n");
    const noTty = await sync(dir);
    expect(noTty.code).toBe(1);
    expect(noTty.out).toContain("edited by hand");
    expect(read(dir, ".claude/rules/api.md")).toBe("mine\n");

    const declined = await sync(dir, { interactive: true, confirm: async () => false });
    expect(declined.code).toBe(1);
    expect(read(dir, ".claude/rules/api.md")).toBe("mine\n");
    expect(stale(dir)[0]?.message).toContain("Edited by hand");

    const accepted = await sync(dir, { interactive: true, confirm: async () => true });
    expect(accepted.code).toBe(0);
    expect(read(dir, ".claude/rules/api.md")).toContain("Validate every input.");
  });

  it("treats a file it did not write as a hand edit", async () => {
    const dir = await project(["claude"]);
    write(dir, ".agents/skills/deploy/SKILL.md", SKILL);
    write(dir, ".claude/skills/deploy/SKILL.md", "my own skill\n");
    expect((await sync(dir)).code).toBe(1);
    expect(read(dir, ".claude/skills/deploy/SKILL.md")).toBe("my own skill\n");
  });

  it("removes what has no source any more, but keeps an edited file", async () => {
    const dir = await withSources();
    write(dir, ".claude/rules/api.md", "mine\n");
    fs.rmSync(path.join(dir, ".agents/rules/api.md"));
    const r = await sync(dir);
    expect(r.code).toBe(0);
    expect(exists(dir, ".cursor/rules/api.mdc")).toBe(false);
    expect(read(dir, ".claude/rules/api.md")).toBe("mine\n");
    expect(read(dir, "AGENTS.md")).not.toContain("engkit:rules");
    expect((await sync(dir, { check: true })).code).toBe(0);
  });

  it("regenerates a Codex subagent from the edited Claude one", async () => {
    const dir = await withSources();
    write(dir, ".claude/agents/builder.md", "---\nname: builder\ndescription: Mine.\n---\nUse tabs and \"quotes\" and \\ slashes.\n");
    await sync(dir);
    expect(read(dir, ".codex/agents/builder.toml")).toContain('description = "Mine."');
    expect(read(dir, ".codex/agents/builder.toml")).toContain("'''\nUse tabs and \"quotes\" and \\ slashes.\n'''");
  });

  it("ignores the line endings that git may change", async () => {
    const dir = await withSources();
    for (const file of OUTPUTS) write(dir, file, read(dir, file).replace(/\n/g, "\r\n"));
    expect((await sync(dir, { check: true })).code).toBe(0);
  });

  it("deletes only generated places, whatever the manifest says", async () => {
    const dir = await withSources();
    const text = "important\n";
    write(dir, "src/keep.ts", text);
    const manifest = JSON.parse(read(dir, ".engkit-targets.json"));
    const { createHash } = await import("node:crypto");
    manifest.files["src/keep.ts"] = createHash("sha256").update(text).digest("hex");
    write(dir, ".engkit-targets.json", JSON.stringify(manifest));
    await sync(dir);
    expect(read(dir, "src/keep.ts")).toBe(text);
  });

  it.skipIf(process.platform === "win32")("does not write through a link that leaves the project", async () => {
    const dir = await project(["claude"]);
    const outside = tmpDir();
    fs.mkdirSync(path.join(dir, ".claude/skills"), { recursive: true });
    fs.symlinkSync(outside, path.join(dir, ".claude/skills/deploy"));
    write(dir, ".agents/skills/deploy/SKILL.md", SKILL);
    await expect(sync(dir)).rejects.toThrow("outside the project");
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it.each([
    [".agents/rules/Bad.md", RULE, "lowercase"],
    [".agents/rules/a.md", "no frontmatter\n", "frontmatter"],
    [".agents/rules/a.md", "---\ndescription: x\n---\n", '"paths"'],
    [".agents/skills/a/SKILL.md", "---\nname: a\n---\n", '"description"'],
  ])("rejects the source %s", async (file, text, message) => {
    const dir = await project(["claude"]);
    write(dir, file, text);
    await expect(sync(dir)).rejects.toThrow(message);
  });

  it("warns when AGENTS.md is too long for Codex", async () => {
    const dir = await project(["codex"]);
    write(dir, "AGENTS.md", `${read(dir, "AGENTS.md")}${"x".repeat(33 * 1024)}\n`);
    expect((await sync(dir)).out).toContain("32 KiB");
  });
});

describe("engkit sync --migrate", () => {
  const yes = { interactive: true, confirm: async () => true };

  async function old(lang: "es" | "en" = "en") {
    const dir = await project(undefined, lang);
    write(dir, "CLAUDE.md", read(dir, "CLAUDE.md").replace(/- TODO:.*/, "- Never touch the ledger."));
    await init(dir, ["claude", "codex"], {}, lang);
    return dir;
  }

  it.each(["es", "en"] as const)("moves the rules to AGENTS.md and imports it (%s)", async (lang) => {
    const dir = await old(lang);
    const r = await sync(dir, { migrate: true, ...yes });
    expect(r.code, r.out).toBe(0);
    expect(read(dir, "AGENTS.md")).toContain("- Never touch the ledger.");
    expect(read(dir, "AGENTS.md")).toMatch(/^---\nid: AGENTS\n/);
    expect(read(dir, "AGENTS.md")).not.toContain("[AGENTS.md](AGENTS.md)");
    expect(read(dir, "CLAUDE.md")).toMatch(/^@AGENTS\.md$/m);
    expect(read(dir, "CLAUDE.md")).not.toContain("ledger");
    expect(runCheck(lang, { cwd: dir, today: "2026-12-02" }).errors).toEqual([]);
    expect((await sync(dir, { migrate: true, ...yes })).out).toContain("nothing to migrate");
  });

  it("needs a terminal, and writes nothing when declined or read only", async () => {
    const dir = await old();
    const before = read(dir, "CLAUDE.md");
    expect((await sync(dir, { migrate: true })).code).toBe(2);
    expect((await sync(dir, { migrate: true, interactive: true, confirm: async () => false })).code).toBe(1);
    expect((await sync(dir, { migrate: true, dryRun: true })).code).toBe(0);
    expect(read(dir, "CLAUDE.md")).toBe(before);
  });

  it("refuses when AGENTS.md has content of its own", async () => {
    const dir = await old();
    write(dir, "AGENTS.md", `${read(dir, "AGENTS.md")}\n- A rule only here.\n`);
    const r = await sync(dir, { migrate: true, ...yes });
    expect(r.code).toBe(2);
    expect(r.out).toContain("content of its own");
    expect(read(dir, "CLAUDE.md")).toContain("ledger");
  });

  it("refuses for a Claude-only project", async () => {
    const dir = await project();
    expect((await sync(dir, { migrate: true, ...yes })).code).toBe(2);
  });
});
