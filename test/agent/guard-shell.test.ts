import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testGuards } from "../../src/agent/guards.js";
import { installAgentProfile } from "../../src/agent/install.js";
import { tmpDir } from "../helpers.js";
import { repoOn, runGuard } from "./helpers.js";

/** Claude Code names the shell tool "Bash"; Cursor names it "Shell". The guard must treat them alike. */
describe.each(["Bash", "Shell"])("guard with the %s tool", (tool) => {
  const run = (command: string, branch = "feature/x", extra: Record<string, unknown> = {}) =>
    runGuard(tool, { command, ...extra }, repoOn(branch));

  it.each([
    ["git push origin main"],
    ["git push --force origin feature/x"],
    ["rm -rf build"],
    ["sh -c 'rm -rf build'"],
    ["cat .env"],
  ])("blocks %s", (command) => {
    const r = run(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("engkit-guard: blocked");
  });

  it("blocks a commit on a protected branch", () => {
    expect(run('git commit -m "change"', "main").status).toBe(2);
  });

  it("asks before discarding work", () => {
    const r = run("git reset --hard");
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe("ask");
  });

  it.each([["git status"], ["git push -u origin feature/x"], ["cat .env.example"]])("allows %s", (command) => {
    const r = run(command);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });
});

describe("guard with the working directory of a Shell call", () => {
  it("judges the branch of that folder", () => {
    const onMain = repoOn("main");
    const r = runGuard("Shell", { command: 'git commit -m "change"', working_directory: onMain }, repoOn("feature/x"));
    expect(r.status).toBe(2);
  });
});

describe("test-guards on a guard that ignores the Shell tool", () => {
  it("warns, says how to update, and does not fail", async () => {
    const dir = tmpDir();
    await installAgentProfile("en", { cwd: dir, yes: true, out: () => {} });
    const file = path.join(dir, ".claude/hooks/engkit-guard.mjs");
    const old = fs.readFileSync(file, "utf-8").replace('new Set(["Bash", "Shell"])', 'new Set(["Bash"])');
    fs.writeFileSync(file, old);

    const report = testGuards(dir);
    const shellItems = report.items.filter((i) => i.name.includes("(Shell tool)") && i.status !== "pass");
    expect(shellItems.length).toBeGreaterThan(0);
    expect(shellItems.every((i) => i.status === "warn" && i.detail!.includes("--update-guard"))).toBe(true);
    expect(report.code).toBe(0);
  }, 60_000);
});
