import fs from "node:fs";
import path from "node:path";
import { TARGETS, type Target } from "../config.js";
import { UsageError } from "../errors.js";

/** Parses `--target claude,cursor`. */
export function parseTargets(value: string): Target[] {
  const parts = value.split(",").map((p) => p.trim()).filter((p) => p !== "");
  const unknown = parts.find((p) => !(TARGETS as readonly string[]).includes(p));
  if (unknown !== undefined || parts.length === 0) {
    throw new UsageError(`Invalid --target "${unknown ?? value}". Use: ${TARGETS.join(", ")} (combine with commas).`);
  }
  return TARGETS.filter((t) => parts.includes(t));
}

/** With Cursor or Codex in the targets, AGENTS.md holds the rules and CLAUDE.md imports it. */
export const wantsAgentsPrimary = (targets: Target[]) => targets.includes("cursor") || targets.includes("codex");

/** One copy of the guard, where it has always been when Claude Code is a target. */
export const guardFileFor = (targets: Target[]) =>
  targets.includes("claude") ? ".claude/hooks/engkit-guard.mjs" : ".agents/hooks/engkit-guard.mjs";

/** Whether CLAUDE.md has a line that imports the AGENTS.md of the project. */
export function claudeImportsAgents(cwd: string, claude: string, agents: string): boolean {
  const file = path.join(cwd, claude);
  if (!fs.existsSync(file)) return false;
  return fs
    .readFileSync(file, "utf-8")
    .split(/\r?\n/)
    .some((line) => {
      const m = /^@(\S+)\s*$/.exec(line);
      return m !== null && path.posix.join(path.posix.dirname(claude), m[1]!) === path.posix.normalize(agents);
    });
}

/**
 * The document that holds the rules: AGENTS.md when CLAUDE.md imports it, or when neither exists yet and the
 * targets call for it; CLAUDE.md otherwise (also in a project that has not been migrated).
 */
export function rulesDoc(cwd: string, paths: { claude: string; agents: string }, targets: Target[]): string {
  if (claudeImportsAgents(cwd, paths.claude, paths.agents)) return paths.agents;
  if (wantsAgentsPrimary(targets) && !fs.existsSync(path.join(cwd, paths.claude))) return paths.agents;
  return paths.claude;
}
