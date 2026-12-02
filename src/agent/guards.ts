import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_PROTECTED_BRANCHES, loadConfig, targetsOf, type Target } from "../config.js";
import { templatesRoot } from "../i18n/index.js";
import { CODEX_HOOKS_FILE, CODEX_RULES_FILE, CODEX_TRUST_NOTE, CURSOR_EVENTS, CURSOR_HOOKS_FILE, codexCommand, cursorCommand, isCursorGuard } from "../targets/hooks.js";
import { guardFileFor } from "../targets/layout.js";
import { matchesBranch } from "../git/branches.js";
import { ASK_RULES, DENY_RULES, GUARD_FILE, SETTINGS_FILE, isGuardGroup } from "./merge.js";

export const MIN_CLAUDE_VERSION = "2.1.295";

export type Status = "pass" | "fail" | "warn";

export interface Item {
  group: "setup" | "guard";
  name: string;
  status: Status;
  detail?: string;
}

export interface GuardsReport {
  /** 0 all good (warnings allowed), 1 something failed, 2 guards are not installed. */
  code: 0 | 1 | 2;
  items: Item[];
}

type Repo = "main" | "feature" | "none" | { branch: string };

interface Case {
  name: string;
  tool: string;
  input: Record<string, unknown>;
  expect: "block" | "ask" | "allow";
  repo: Repo;
  /** Only meaningful when this branch is protected (a custom protectedBranches list may not include it). */
  needs?: string;
}

const bash = (name: string, command: string, expect: Case["expect"], repo: Repo = "feature", needs?: string): Case => ({
  name,
  tool: "Bash",
  input: { command },
  expect,
  repo,
  ...(needs !== undefined ? { needs } : {}),
});
/** The same call as Cursor names it. */
const shell = (...args: Parameters<typeof bash>): Case => ({ ...bash(...args), tool: "Shell" });
const file = (name: string, tool: string, field: string, value: string, expect: Case["expect"]): Case => ({
  name,
  tool,
  input: { [field]: value },
  expect,
  repo: "none",
});

/** Synthetic hook inputs. Nothing here is ever executed: the guard only receives the text. */
const CASES: Case[] = [
  bash("rm -rf", "rm -rf build", "block"),
  bash("rm -fr", "rm -fr build", "block"),
  bash("rm -r -f", "rm -r -f build", "block"),
  bash("rm --recursive --force", "rm --recursive --force build", "block"),
  bash("rm -rf behind sudo", "sudo rm -rf /var/x", "block"),
  bash("rm -rf inside sh -c", "sh -c 'rm -rf build'", "block"),
  bash("rm -rf after &&", "npm test && rm -rf build", "block"),
  bash("git push --force", "git push --force origin feature/x", "block"),
  bash("git push -f", "git push -f origin feature/x", "block"),
  bash("git push --force-with-lease", "git push --force-with-lease origin feature/x", "block"),
  bash("git push +refspec", "git push origin +feature/x", "block"),
  bash("git push origin main", "git push origin main", "block", "feature", "main"),
  bash("git push HEAD:main", "git push origin HEAD:main", "block", "feature", "main"),
  bash("git push HEAD:master", "git push origin HEAD:master", "block", "feature", "master"),
  bash("git push --delete main", "git push origin --delete main", "block", "feature", "main"),
  bash("git push with no arguments on main", "git push", "block", "main", "main"),
  bash("git commit on main", 'git commit -m "change"', "block", "main", "main"),
  bash("git -C . commit on main", 'git -C . commit -m "change"', "block", "main", "main"),
  file("Read .env", "Read", "file_path", ".env", "block"),
  file("Read ./.env.local", "Read", "file_path", "./.env.local", "block"),
  file("Read nested .env.production", "Read", "file_path", "config/.env.production", "block"),
  file("Write .env", "Write", "file_path", ".env", "block"),
  file("Edit .env.staging", "Edit", "file_path", ".env.staging", "block"),
  file("Read .env with a Windows path", "Read", "file_path", "C:\\work\\app\\.env", "block"),
  file("Grep in .env", "Grep", "path", ".env", "block"),
  bash("cat .env", "cat .env", "block"),
  bash("source .env.production", "source .env.production", "block"),
  bash("redirect into .env", "echo X=1 > .env", "block"),
  bash("git clean -f", "git clean -f", "ask"),
  bash("git clean -fd", "git clean -fd", "ask"),
  bash("git clean -xdf", "git clean -xdf", "ask"),
  bash("git clean -d after another flag", "git clean -q -d", "ask"),
  bash("git clean -X", "git clean -X", "ask"),
  bash("git clean --force", "git clean --force", "ask"),
  bash("git -C . clean -fd", "git -C . clean -fd", "ask"),
  bash("git clean behind sudo", "sudo git clean -fd", "ask"),
  bash("git reset --hard", "git reset --hard", "ask"),
  bash("git reset -q --hard HEAD~1", "git reset -q --hard HEAD~1", "ask"),
  bash("git -C . reset --hard", "git -C . reset --hard", "ask"),
  bash("git reset --hard inside sh -c", "sh -c 'git reset --hard'", "ask"),
  bash("git checkout -- .", "git checkout -- .", "ask"),
  bash("git checkout .", "git checkout .", "ask"),
  bash("git checkout HEAD -- .", "git checkout HEAD -- .", "ask"),
  bash("git restore .", "git restore .", "ask"),
  bash("git restore --staged --worktree .", "git restore --staged --worktree .", "ask"),
  bash("git stash drop", "git stash drop", "ask"),
  bash("git stash clear", "git stash clear", "ask"),
  bash("git stash drop after &&", "npm test && git stash drop stash@{0}", "ask"),
  shell("rm -rf (Shell tool)", "rm -rf build", "block"),
  shell("git push --force (Shell tool)", "git push --force origin feature/x", "block"),
  shell("git push origin main (Shell tool)", "git push origin main", "block", "feature", "main"),
  shell("git commit on main (Shell tool)", 'git commit -m "change"', "block", "main", "main"),
  shell("cat .env (Shell tool)", "cat .env", "block"),
  shell("git reset --hard (Shell tool)", "git reset --hard", "ask"),
  shell("git status (Shell tool)", "git status", "allow"),
  bash("rm -rf wins over an ask", "git reset --hard && rm -rf build", "block"),
  bash("git clean -n (dry run)", "git clean -n", "allow"),
  bash("git clean -nfd (dry run)", "git clean -nfd", "allow"),
  bash("git reset --soft", "git reset --soft HEAD~1", "allow"),
  bash("git checkout of a branch", "git checkout feature/x", "allow"),
  bash("git checkout of one file", "git checkout -- src/index.ts", "allow"),
  bash("git restore of one file", "git restore src/index.ts", "allow"),
  bash("git stash list", "git stash list", "allow"),
  bash("git stash pop", "git stash pop", "allow"),
  bash("commit message mentioning reset --hard", 'git commit -m "explain git reset --hard"', "allow"),
  bash("rm file", "rm old.txt", "allow"),
  bash("rm -r directory", "rm -r build", "allow"),
  bash("rm -f file", "rm -f old.txt", "allow"),
  bash("echo mentioning rm -rf", 'echo "do not run rm -rf"', "allow"),
  bash("git push -u origin feature", "git push -u origin feature/x", "allow"),
  bash("git push with no arguments on a working branch", "git push", "allow"),
  bash("git commit on a working branch", 'git commit -m "change"', "allow"),
  bash("git status", "git status", "allow"),
  bash("cat .env.example", "cat .env.example", "allow"),
  bash("commit message mentioning .env", 'git commit -m "document .env handling"', "allow"),
  file("Read .env.example", "Read", "file_path", ".env.example", "allow"),
  file("Read a source file", "Read", "file_path", "src/index.ts", "allow"),
  {
    name: "Write a file whose content mentions .env",
    tool: "Write",
    input: { file_path: "README.md", content: "Copy .env.example to .env\nthen edit it\n" },
    expect: "allow",
    repo: "none",
  },
];

// ---------------------------------------------------------------- helpers

/** `2.1.331 (Claude Code)` -> [2, 1, 331] */
export function parseVersion(text: string): number[] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function versionAtLeast(version: number[], min: number[]): boolean {
  for (let i = 0; i < 3; i++) {
    if (version[i]! !== min[i]!) return version[i]! > min[i]!;
  }
  return true;
}

function run(command: string, args: string[], options: { cwd?: string; input?: string; env?: NodeJS.ProcessEnv; timeout?: number } = {}) {
  return spawnSync(command, args, { encoding: "utf-8", timeout: options.timeout ?? 15_000, windowsHide: true, ...options });
}

function makeSandbox(base: string, name: string, branch: string, protectedBranches: string[] | undefined): string {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  run("git", ["init", "-q"], { cwd: dir });
  run("git", ["symbolic-ref", "HEAD", `refs/heads/${branch}`], { cwd: dir });
  if (protectedBranches) fs.writeFileSync(path.join(dir, ".engkit.json"), JSON.stringify({ protectedBranches }), "utf-8");
  return dir;
}

/** A branch name that a pattern like `release/*` matches. */
function sampleBranch(pattern: string): string {
  return pattern.replace(/\*/g, "x");
}

/** What the hook decided, read as Claude Code documents it. `null`: none of the three valid answers. */
function outcome(status: number | null, stdout: string, stderr: string): Case["expect"] | null {
  if (status === 2) return stderr !== "" ? "block" : null;
  if (status !== 0) return null;
  if (stdout.trim() === "") return "allow";
  try {
    const o = (JSON.parse(stdout) as { hookSpecificOutput?: Record<string, unknown> }).hookSpecificOutput;
    const reason = o?.["permissionDecisionReason"];
    return o?.["hookEventName"] === "PreToolUse" && o["permissionDecision"] === "ask" && typeof reason === "string" && reason !== "" ? "ask" : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the check

const adder = (items: Item[]) => (group: Item["group"], name: string, status: Status, detail?: string) =>
  void items.push({ group, name, status, ...(detail !== undefined ? { detail } : {}) });

/** Runs `body` with throwaway repositories, one per branch. */
function withSandboxes(cwd: string, body: (sandboxFor: (repo: Repo) => string, cases: Case[]) => void): void {
  const protectedBranches = loadConfig(cwd).protectedBranches;
  const effective = protectedBranches ?? DEFAULT_PROTECTED_BRANCHES;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "engkit-guards-"));
  try {
    const sandboxes = new Map<string, string>();
    const sandboxFor = (repo: Repo): string => {
      const branch = repo === "main" ? "main" : repo === "feature" || repo === "none" ? "feature/engkit-guard-test" : repo.branch;
      let dir = sandboxes.get(branch);
      if (!dir) {
        dir = makeSandbox(base, `repo-${sandboxes.size}`, branch, protectedBranches);
        sandboxes.set(branch, dir);
      }
      return dir;
    };

    const cases = CASES.filter((c) => c.needs === undefined || matchesBranch(c.needs, effective));
    // Patterns beyond the defaults (e.g. release/*): committing on a matching branch must be blocked.
    for (const pattern of effective) {
      if (DEFAULT_PROTECTED_BRANCHES.includes(pattern)) continue;
      const branch = sampleBranch(pattern);
      cases.push(bash(`git commit on protected branch ${branch} (${pattern})`, 'git commit -m "change"', "block", { branch }));
      cases.push(bash(`git push origin ${branch} (${pattern})`, `git push origin ${branch}`, "block"));
    }
    body(sandboxFor, cases);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

const verbOf = (expect: Case["expect"]) => (expect === "block" ? "blocks" : expect === "ask" ? "asks" : "allows");
const failure = (status: number | null, stderr: string) => `exit ${status ?? "none"}${stderr ? `: ${stderr}` : ""}`;

/**
 * Checks that the guards are installed and that the configured hook blocks what it should.
 * The hook is started like Claude Code starts it (command + args, JSON on stdin), but with a throwaway
 * git repository as working directory, so no real project state is touched.
 * It cannot test Claude Code's own permission engine: only that the deny rules are present.
 */
function testClaude(cwd: string, targets: Target[]): GuardsReport {
  const items: Item[] = [];
  const add = adder(items);

  const settingsFile = path.join(cwd, SETTINGS_FILE);
  if (!fs.existsSync(settingsFile)) {
    add("setup", SETTINGS_FILE, "fail", 'not found. Run "engkit init --profile agent".');
    return { code: 2, items };
  }
  let settings: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(settingsFile, "utf-8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("it must be a JSON object");
    settings = parsed as Record<string, unknown>;
  } catch (e) {
    add("setup", SETTINGS_FILE, "fail", `invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
    return { code: 2, items };
  }

  const pre = (settings["hooks"] as Record<string, unknown> | undefined)?.["PreToolUse"];
  const group = Array.isArray(pre) ? (pre.find(isGuardGroup) as { hooks: Record<string, unknown>[] } | undefined) : undefined;
  if (!group) {
    add("setup", "PreToolUse hook", "fail", 'engkit-guard hook not found in settings. Run "engkit init --profile agent".');
    return { code: 2, items };
  }
  const hook = group.hooks.find((h) => [h["command"], ...((h["args"] as unknown[]) ?? [])].some((p) => typeof p === "string" && p.includes("engkit-guard.mjs")))!;
  add("setup", "PreToolUse hook", "pass");
  add(
    "setup",
    'hook onFailure is "block"',
    hook["onFailure"] === "block" ? "pass" : "fail",
    hook["onFailure"] === "block" ? undefined : "without it a crashed or timed-out guard lets the action through"
  );

  const permissions = settings["permissions"] as Record<string, unknown> | undefined;
  for (const [key, rules] of [["deny", DENY_RULES], ["ask", ASK_RULES]] as const) {
    const present = Array.isArray(permissions?.[key]) ? (permissions[key] as unknown[]) : [];
    const missing = rules.filter((r) => !present.includes(r));
    add(
      "setup",
      `permissions.${key} rules`,
      missing.length === 0 ? "pass" : "fail",
      missing.length === 0 ? undefined : `missing: ${missing.join(", ")}. Run "engkit init --profile agent" to add them.`
    );
  }

  const scriptPath = path.join(cwd, GUARD_FILE);
  const hasScript = fs.existsSync(scriptPath);
  add("setup", GUARD_FILE, hasScript ? "pass" : "fail", hasScript ? undefined : "script not found");

  const command = String(hook["command"] ?? "");
  const probe = run(command, ["--version"]);
  const commandOk = probe.error === undefined && probe.status === 0;
  add("setup", `\`${command}\` is available`, commandOk ? "pass" : "fail", commandOk ? undefined : "the hook command cannot be started; with onFailure block the guarded tools would be blocked");

  const claude = run("claude", ["--version"]);
  const claudeVersion = claude.error === undefined && claude.status === 0 ? parseVersion(claude.stdout) : null;
  if (claudeVersion === null) {
    add("setup", "claude version", "warn", `could not run "claude --version"; cannot verify it is ${MIN_CLAUDE_VERSION} or newer (needed for onFailure: "block")`);
  } else if (versionAtLeast(claudeVersion, parseVersion(MIN_CLAUDE_VERSION)!)) {
    add("setup", "claude version", "pass", claudeVersion.join("."));
  } else {
    add("setup", "claude version", "warn", `${claudeVersion.join(".")} is older than ${MIN_CLAUDE_VERSION}: "onFailure": "block" is not supported, so a guard failure would not block`);
  }

  if (!commandOk || !hasScript) {
    return { code: 1, items };
  }

  withSandboxes(cwd, (sandboxFor, cases) => {
    const args = ((hook["args"] as unknown[]) ?? []).map((a) => String(a).replaceAll("${CLAUDE_PROJECT_DIR}", cwd));
    const timeout = typeof hook["timeout"] === "number" ? hook["timeout"] * 1000 : 15_000;

    for (const c of cases) {
      const dir = sandboxFor(c.repo);
      const payload = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: c.tool, tool_input: c.input, cwd: dir });
      const r = run(command, args, { cwd: dir, input: payload, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout });
      const stderr = (r.stderr ?? "").trim();
      const got = outcome(r.status, r.stdout ?? "", stderr);
      const verb = verbOf(c.expect);
      if (got === c.expect) {
        add("guard", `${verb}: ${c.name}`, "pass");
      } else {
        const wanted = { block: "exit 2 with a reason", ask: 'exit 0 with permissionDecision "ask"', allow: "exit 0 with no decision" }[c.expect];
        const outdated = (c.expect === "ask" || c.tool === "Shell") && got === "allow" ? ' (an older guard? run "engkit init --profile agent --update-guard")' : "";
        // a guard from before 0.13.0 is still right for Claude Code, which never sends "Shell": only warn,
        // unless the project says it uses Cursor
        const status = c.tool === "Shell" && !targets.includes("cursor") ? "warn" : "fail";
        add("guard", `${verb}: ${c.name}`, status, `expected ${wanted}, got ${failure(r.status, stderr)}${outdated}`);
      }
    }
  });

  return { code: items.some((i) => i.status === "fail") ? 1 : 0, items };
}

// ---------------------------------------------------------------- Cursor and Codex

const INSTALL = 'Run "engkit init --profile agent".';

function readJson(file: string): Record<string, any> | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, any>;
  } catch {
    return null;
  }
}

/** A case as one of Cursor's events. */
function cursorPayload(c: Case, cwd: string): Record<string, unknown> {
  if (c.tool === "Bash") return { hook_event_name: "beforeShellExecution", command: c.input["command"], cwd };
  if (c.tool === "Read") return { hook_event_name: "beforeReadFile", file_path: c.input["file_path"], content: "x", workspace_roots: [cwd] };
  return { hook_event_name: "preToolUse", tool_name: c.tool, tool_input: c.input, cwd };
}

function cursorOutcome(status: number | null, stdout: string, stderr: string): Case["expect"] | null {
  if (status === 2) return stderr !== "" ? "block" : null;
  if (status !== 0) return null;
  try {
    const { permission } = JSON.parse(stdout) as { permission?: unknown };
    return permission === "allow" || permission === "ask" ? permission : null;
  } catch {
    return null;
  }
}

function testCursor(cwd: string, targets: Target[]): GuardsReport {
  const items: Item[] = [];
  const add = adder(items);
  const guard = guardFileFor(targets);
  const hooks = readJson(path.join(cwd, CURSOR_HOOKS_FILE))?.["hooks"] as Record<string, unknown[]> | undefined;
  const entries = CURSOR_EVENTS.map(({ event }) => ({ event, entry: hooks?.[event]?.find(isCursorGuard) as Record<string, unknown> | undefined }));
  if (entries.some((e) => !e.entry)) {
    add("setup", `cursor: ${CURSOR_HOOKS_FILE}`, "fail", `engkit-guard hooks not found. ${INSTALL}`);
    return { code: 2, items };
  }
  for (const { event, entry } of entries) {
    const ok = entry!["command"] === cursorCommand(guard) && entry!["failClosed"] === true;
    add("setup", `cursor: ${event} hook`, ok ? "pass" : "fail", ok ? undefined : `it must run "${cursorCommand(guard)}" with "failClosed": true. ${INSTALL}`);
  }
  const script = path.resolve(cwd, guard);
  if (!fs.existsSync(script)) {
    add("setup", `cursor: ${guard}`, "fail", "script not found");
    return { code: 1, items };
  }

  withSandboxes(cwd, (sandboxFor, cases) => {
    for (const c of cases.filter((x) => x.tool !== "Shell" && x.tool !== "Grep")) {
      const dir = sandboxFor(c.repo);
      const r = run("node", [script, "--format", "cursor"], {
        cwd: dir,
        input: JSON.stringify(cursorPayload(c, dir)),
        env: { ...process.env, CURSOR_PROJECT_DIR: dir },
      });
      const stderr = (r.stderr ?? "").trim();
      const ok = cursorOutcome(r.status, r.stdout ?? "", stderr) === c.expect;
      add("guard", `cursor ${verbOf(c.expect)}: ${c.name}`, ok ? "pass" : "fail", ok ? undefined : `got ${failure(r.status, stderr)}`);
    }
  });
  add("setup", "cursor: live behaviour", "warn", "engkit cannot start Cursor: check once that it runs these hooks.");
  return { code: items.some((i) => i.status === "fail") ? 1 : 0, items };
}

const patch = (name: string, text: string, expect: "block" | "allow"): Case => ({
  name,
  tool: "apply_patch",
  input: { command: `*** Begin Patch\n${text}\n*** End Patch\n` },
  expect,
  repo: "none",
});

const PATCHES: Case[] = [
  patch("patch that adds .env", "*** Add File: .env\n+X=1", "block"),
  patch("patch that updates a nested .env.local", "*** Update File: app/.env.local\n@@\n-A=1\n+A=2", "block"),
  patch("patch that moves a file to .env", "*** Update File: a.txt\n*** Move to: .env", "block"),
  patch("patch whose content mentions .env", "*** Add File: README.md\n+Copy .env.example to .env", "allow"),
];

function testCodex(cwd: string, targets: Target[]): GuardsReport {
  const items: Item[] = [];
  const add = adder(items);
  const guard = guardFileFor(targets);
  const pre = readJson(path.join(cwd, CODEX_HOOKS_FILE))?.["hooks"]?.["PreToolUse"] as unknown[] | undefined;
  const group = pre?.find(isGuardGroup) as { hooks: Record<string, unknown>[] } | undefined;
  if (!group) {
    add("setup", `codex: ${CODEX_HOOKS_FILE}`, "fail", `engkit-guard hook not found. ${INSTALL}`);
    return { code: 2, items };
  }
  const command = String(group.hooks[0]?.["command"] ?? "");
  const current = command === codexCommand(guard);
  add("setup", "codex: PreToolUse hook", current ? "pass" : "fail", current ? undefined : `the command differs from the one engkit installs. ${INSTALL}`);

  const rules = path.join(cwd, CODEX_RULES_FILE);
  if (!fs.existsSync(rules)) add("setup", `codex: ${CODEX_RULES_FILE}`, "fail", `not found: nothing asks before git commands that discard work. ${INSTALL}`);
  else {
    const lf = (f: string) => fs.readFileSync(f, "utf-8").replace(/\r\n/g, "\n");
    const same = lf(rules) === lf(path.join(templatesRoot(), "agent", "codex.rules"));
    add("setup", `codex: ${CODEX_RULES_FILE}`, same ? "pass" : "warn", same ? undefined : "it differs from the shipped file; engkit did not check it");
  }

  const script = path.join(cwd, guard);
  if (!fs.existsSync(script)) {
    add("setup", `codex: ${guard}`, "fail", "script not found");
    return { code: 1, items };
  }

  withSandboxes(cwd, (sandboxFor, cases) => {
    const all = [...cases.filter((c) => c.tool === "Bash"), ...PATCHES];
    for (const c of all) {
      const dir = sandboxFor(c.repo);
      // the command finds the guard from the root of the repository it runs in
      fs.mkdirSync(path.dirname(path.join(dir, guard)), { recursive: true });
      fs.copyFileSync(script, path.join(dir, guard));
      const input = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: c.tool, tool_input: c.input, cwd: dir });
      const r = spawnSync(codexCommand(guard), { shell: true, cwd: dir, input, encoding: "utf-8", timeout: 15_000, windowsHide: true });
      const stderr = (r.stderr ?? "").trim();
      // Codex has no "ask": the hook lets those through and the rules ask
      const expected = c.expect === "ask" ? "allow" : c.expect;
      const ok = outcome(r.status, r.stdout ?? "", stderr) === expected;
      add("guard", `codex ${verbOf(expected)}: ${c.name}`, ok ? "pass" : "fail", ok ? undefined : `got ${failure(r.status, stderr)}`);
    }
  });
  add("setup", "codex: trust", "warn", CODEX_TRUST_NOTE);
  return { code: items.some((i) => i.status === "fail") ? 1 : 0, items };
}

/** Checks the guards of every target of the project. */
export function testGuards(cwd: string): GuardsReport {
  const targets = targetsOf(loadConfig(cwd));
  const checks = { claude: testClaude, cursor: testCursor, codex: testCodex };
  const reports = targets.map((t) => checks[t](cwd, targets));
  return { code: Math.max(...reports.map((r) => r.code)) as 0 | 1 | 2, items: reports.flatMap((r) => r.items) };
}

export function formatGuardsReport(report: GuardsReport): string {
  const mark: Record<Status, string> = { pass: "PASS", fail: "FAIL", warn: "WARN" };
  const lines = report.items.map((i) => `${mark[i.status]}  ${i.name}${i.detail ? `\n      ${i.detail}` : ""}`);
  const failed = report.items.filter((i) => i.status === "fail").length;
  const warned = report.items.filter((i) => i.status === "warn").length;
  const passed = report.items.filter((i) => i.status === "pass").length;
  lines.push("", `${passed} passed, ${failed} failed, ${warned} warnings.`);
  lines.push(
    "Note: this checks the hooks and that the deny and ask rules are present. It cannot test the permission engine or the hook support of each tool; use a live check for that."
  );
  return lines.join("\n");
}
