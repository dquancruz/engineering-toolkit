import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { testGuards } from "../../src/agent/guards.js";
import { codexCommand } from "../../src/targets/hooks.js";
import { guardScript, repoOn } from "../agent/helpers.js";
import { tmpDir } from "../helpers.js";
import { project, read, write } from "./helpers.js";

vi.setConfig({ testTimeout: 120_000 });

function guard(format: string, input: Record<string, unknown>, dir: string) {
  const r = spawnSync(process.execPath, [guardScript, "--format", format], {
    input: JSON.stringify(input),
    cwd: dir,
    encoding: "utf-8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: "", CURSOR_PROJECT_DIR: format === "cursor" ? dir : "" },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe("guard --format cursor", () => {
  const shell = (command: string, branch = "feature/x") => {
    const dir = repoOn(branch);
    return guard("cursor", { hook_event_name: "beforeShellExecution", command, cwd: dir }, dir);
  };
  it("denies with exit 2", () => {
    expect(shell("git push origin main").status).toBe(2);
    expect(shell('git commit -m "x"', "main").status).toBe(2);
  });
  it("asks and allows with a permission", () => {
    expect(JSON.parse(shell("git reset --hard").stdout).permission).toBe("ask");
    expect(JSON.parse(shell("git status").stdout)).toEqual({ permission: "allow" });
  });
  it("judges the path of a file, never its content", () => {
    const dir = tmpDir();
    const file = (file_path: string, content: string, attachments: unknown[] = []) =>
      guard("cursor", { hook_event_name: "beforeReadFile", file_path, content, attachments }, dir).status;
    expect(file("/p/.env", "X=1")).toBe(2);
    expect(file("/p/a.txt", ".env")).toBe(0);
    expect(file("/p/a.txt", "x", [{ type: "file", file_path: "/p/.env.local" }])).toBe(2);
    expect(guard("cursor", { hook_event_name: "preToolUse", tool_name: "Delete", tool_input: { path: ".env" } }, dir).status).toBe(2);
  });
});

describe("guard --format codex", () => {
  const call = (tool_name: string, command: string) => {
    const dir = repoOn("feature/x");
    return guard("codex", { hook_event_name: "PreToolUse", tool_name, tool_input: { command }, cwd: dir }, dir);
  };
  it("blocks a patch of an .env file and a push to main", () => {
    expect(call("apply_patch", "*** Begin Patch\r\n*** Update File: api/.env\r\n@@\r\n*** End Patch\r\n").status).toBe(2);
    expect(call("Bash", "git push origin main").status).toBe(2);
  });
  it("never answers ask, which Codex does not support", () => {
    const r = call("Bash", "git reset --hard");
    expect([r.status, r.stdout]).toEqual([0, ""]);
  });
  it("blocks a patch it cannot read", () => {
    const dir = tmpDir();
    expect(guard("codex", { tool_name: "apply_patch", tool_input: {} }, dir).status).toBe(2);
  });

  const line = (dir: string, command: string, cwd = dir) =>
    spawnSync(codexCommand(".agents/hooks/engkit-guard.mjs"), {
      shell: true,
      cwd,
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }),
      encoding: "utf-8",
    });

  it("the command line works from a subfolder and reads the settings of the root", () => {
    const dir = repoOn("release/1", ["release/*"]);
    fs.mkdirSync(path.join(dir, ".agents/hooks"), { recursive: true });
    fs.copyFileSync(guardScript, path.join(dir, ".agents/hooks/engkit-guard.mjs"));
    fs.mkdirSync(path.join(dir, "sub"));
    expect(line(dir, 'git commit -m "x"', path.join(dir, "sub")).status).toBe(2);
    expect(line(dir, "git status", path.join(dir, "sub")).status).toBe(0);
  });

  it("the command line fails closed without a script or a repository", () => {
    expect(line(repoOn("feature/x"), "git status").status).toBe(2);
    expect(line(tmpDir(), "git status").status).toBe(2);
  });
});

describe("test-guards with every target", () => {
  it("passes on a new project, with warnings about what it cannot check", async () => {
    const dir = await project(["claude", "cursor", "codex"]);
    const r = testGuards(dir);
    expect(r.items.filter((i) => i.status === "fail")).toEqual([]);
    expect(r.code).toBe(0);
    expect(r.items.find((i) => i.name === "codex: trust")?.status).toBe("warn");
    expect(r.items.some((i) => i.name.startsWith("cursor blocks:"))).toBe(true);
  });

  it("does not need Claude files for a codex project", async () => {
    const r = testGuards(await project(["codex"]));
    expect(r.code).toBe(0);
    expect(r.items.every((i) => !i.name.includes("settings.json"))).toBe(true);
  });

  it("fails when a hook stops being fail-closed or the rules are gone", async () => {
    const dir = await project(["cursor", "codex"]);
    write(dir, ".cursor/hooks.json", read(dir, ".cursor/hooks.json").replaceAll('"failClosed": true', '"failClosed": false'));
    fs.rmSync(path.join(dir, ".codex/rules/engkit.rules"));
    expect(testGuards(dir).code).toBe(1);
  });

  it("says 2 when a target has no hooks", async () => {
    const dir = await project(["codex"]);
    fs.rmSync(path.join(dir, ".codex/hooks.json"));
    expect(testGuards(dir).code).toBe(2);
  });
});
