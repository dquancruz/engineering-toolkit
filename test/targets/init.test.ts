import { describe, expect, it, vi } from "vitest";
import { runCheck } from "../../src/commands/check.js";
import { loadConfig } from "../../src/config.js";
import { parseTargets } from "../../src/targets/layout.js";
import { loadProjectInfo } from "../../src/prompt/project.js";
import { LANGS } from "../../src/i18n/index.js";
import { exists, init, project, read, write } from "./helpers.js";

vi.setConfig({ testTimeout: 60_000 });

const NEW_FILES = [".cursor", ".codex", ".agents", ".claude/skills", ".claude/rules", ".engkit-targets.json"];

describe("--target", () => {
  it("parses a list in a fixed order and rejects unknown names", () => {
    expect(parseTargets("codex, claude")).toEqual(["claude", "codex"]);
    expect(() => parseTargets("copilot")).toThrow('Invalid --target "copilot"');
    expect(() => parseTargets("")).toThrow("Invalid --target");
  });

  it("without it, a project is as before: CLAUDE.md has the rules and nothing else is added", async () => {
    const dir = await project();
    expect(loadConfig(dir).targets).toBeUndefined();
    expect(read(dir, "CLAUDE.md")).toContain("## Rules");
    expect(read(dir, "AGENTS.md")).toContain("[CLAUDE.md](CLAUDE.md)");
    expect(read(dir, ".claude/agents/builder.md")).toContain("[CLAUDE.md](../../CLAUDE.md)");
    for (const file of NEW_FILES) expect(exists(dir, file), file).toBe(false);
  });

  it.each(LANGS)("with all three, AGENTS.md has the rules and check passes (%s)", async (lang) => {
    const dir = await project(["claude", "cursor", "codex"], lang);
    expect(loadConfig(dir).targets).toEqual(["claude", "cursor", "codex"]);
    expect(read(dir, "CLAUDE.md")).toMatch(/^@AGENTS\.md$/m);
    expect(read(dir, "AGENTS.md")).toContain(lang === "en" ? "## Rules" : "## Reglas");
    expect(read(dir, ".claude/agents/builder.md")).toContain("[AGENTS.md](../../AGENTS.md)");
    for (const file of [".claude/settings.json", ".claude/hooks/engkit-guard.mjs", ".cursor/hooks.json", ".codex/hooks.json", ".codex/rules/engkit.rules"]) {
      expect(exists(dir, file), file).toBe(true);
    }
    // Cursor reads the subagents of Claude Code
    expect(exists(dir, ".cursor/agents")).toBe(false);
    expect(read(dir, ".codex/agents/reviewer.toml")).toContain('name = "reviewer"');
    expect(read(dir, ".codex/agents/reviewer.toml")).not.toContain("sandbox_mode =");
    expect(read(dir, ".claude/skills/review-rubric/SKILL.md")).toContain("../../../.agents/skills/review-rubric/SKILL.md");
    expect(runCheck(lang, { cwd: dir, today: "2026-12-02" }).errors).toEqual([]);
  });

  it("codex alone: the guard lives in .agents and there are no Claude files besides the documents", async () => {
    const dir = await project(["codex"]);
    expect(exists(dir, ".agents/hooks/engkit-guard.mjs")).toBe(true);
    expect(exists(dir, ".claude")).toBe(false);
    expect(read(dir, ".codex/hooks.json")).toContain(".agents/hooks/engkit-guard.mjs");
    expect(read(dir, ".codex/agents/builder.toml")).toContain("the engkit template agent-builder.md");
  });

  it("cursor alone: its own subagents, with a read-only reviewer", async () => {
    const dir = await project(["cursor"]);
    expect(read(dir, ".cursor/agents/reviewer.md")).toContain("readonly: true");
    expect(exists(dir, ".claude")).toBe(false);
    expect(exists(dir, ".codex")).toBe(false);
  });

  it("is stored, so a later init keeps the targets", async () => {
    const dir = await project(["codex"]);
    const r = await init(dir, undefined);
    expect(r.code).toBe(0);
    expect(loadConfig(dir).targets).toEqual(["codex"]);
  });

  it("says that Codex needs trust", async () => {
    const dir = await project(["claude"]);
    expect((await init(dir, ["claude", "codex"])).out).toContain("/hooks");
  });

  it("adding a target to a project with rules in CLAUDE.md changes neither document", async () => {
    const dir = await project();
    const before = [read(dir, "CLAUDE.md"), read(dir, "AGENTS.md")];
    const r = await init(dir, ["claude", "codex"]);
    expect([read(dir, "CLAUDE.md"), read(dir, "AGENTS.md")]).toEqual(before);
    expect(r.out).toContain("engkit sync --migrate");
  });

  it("merges into hook files that are there, and is stable", async () => {
    const dir = await project(["claude"]);
    write(dir, ".cursor/hooks.json", JSON.stringify({ version: 1, hooks: { preToolUse: [{ command: "mine.sh" }] } }));
    await init(dir, ["claude", "cursor"]);
    const text = read(dir, ".cursor/hooks.json");
    expect(JSON.parse(text).hooks.preToolUse.map((h: { command: string }) => h.command)).toEqual([
      "mine.sh",
      "node .claude/hooks/engkit-guard.mjs --format cursor",
    ]);
    await init(dir, undefined);
    expect(read(dir, ".cursor/hooks.json")).toBe(text);
  });

  it("does not touch an invalid hook file", async () => {
    const dir = await project(["claude"]);
    write(dir, ".codex/hooks.json", "{ nope");
    const r = await init(dir, ["claude", "codex"]);
    expect(r.code).toBe(2);
    expect(read(dir, ".codex/hooks.json")).toBe("{ nope");
  });

  it("prompt @claude points to the document that has the rules", async () => {
    const dir = await project(["claude", "codex"]);
    write(dir, "AGENTS.md", "# AGENTS.md\n\n## Rules\n\n- one\n");
    expect(loadProjectInfo(dir)?.claude).toEqual({ file: "AGENTS.md", rules: 1 });
  });
});
