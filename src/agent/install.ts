import fs from "node:fs";
import path from "node:path";
import { CONFIG_FILE, DEFAULT_PROTECTED_BRANCHES, loadConfig, targetsOf, updateConfigFile, type Target } from "../config.js";
import { DEFAULT_PATHS, type DocPaths } from "../docs/files.js";
import { templatesRoot, type Lang, readTemplate } from "../i18n/index.js";
import { CODEX_HOOKS_FILE, CODEX_RULES_FILE, CODEX_TRUST_NOTE, CURSOR_HOOKS_FILE, mergeCodexHooks, mergeCursorHooks } from "../targets/hooks.js";
import { guardFileFor, rulesDoc } from "../targets/layout.js";
import { SKILLS_DIR, agentMarkdown } from "../targets/sync.js";
import { unifiedDiff } from "./diff.js";
import { SETTINGS_FILE, mergeSettings, type MergeResult } from "./merge.js";
import { UsageError } from "../errors.js";

export const AGENT_CHOICES = ["reviewer", "builder", "both"] as const;
export type AgentChoice = (typeof AGENT_CHOICES)[number];

export interface AgentInstallOptions {
  cwd?: string;
  /** Default: the targets of `.engkit.json` (claude). */
  targets?: Target[];
  agent?: AgentChoice;
  /** Write without asking. */
  yes?: boolean;
  /** Show what would change and write nothing. */
  dryRun?: boolean;
  /** Replace an installed guard script that differs from the shipped one (after a diff and confirmation). */
  updateGuard?: boolean;
  /** Whether stdin/stderr are a terminal (injected by tests). */
  interactive?: boolean;
  /** Asks a yes/no question (injected by tests; default: @clack/prompts). */
  confirm?: (message: string) => Promise<boolean>;
  out?: (line: string) => void;
}

export interface AgentInstallResult {
  /** 0 ok, 2 settings that cannot be read, or something that needed a confirmation and there was no terminal. */
  code: 0 | 2;
  created: string[];
  skipped: string[];
  updated: string[];
}

const snippet = (lang: Lang, doc: string) => `${SNIPPET[lang][0]} ${doc} ${SNIPPET[lang][1]}`;

const SNIPPET: Record<Lang, [string, string]> = {
  es: [
    "Sugerencia para la sección de restricciones de",
    `(engkit no edita ese archivo):
  - No hacer force push ni commits o push directos a las ramas protegidas.
  - No leer ni escribir archivos .env* (salvo .env.example).
  - No usar rm -rf.`,
  ],
  en: [
    "Suggestion for the constraints section of",
    `(engkit does not edit that file):
  - No force push, and no direct commits or pushes to protected branches.
  - Do not read or write .env* files (except .env.example).
  - Do not use rm -rf.`,
  ],
};

async function defaultConfirm(message: string): Promise<boolean> {
  const { clackAsker } = await import("../prompt/asker.js");
  return clackAsker().confirm({ message, initialValue: false });
}

/**
 * Installs the agent profile for each target: subagents, one copy of the guard script and the hook settings of
 * every tool. The Codex subagents are generated afterwards by `engkit sync`.
 */
export async function installAgentProfile(lang: Lang, options: AgentInstallOptions = {}): Promise<AgentInstallResult> {
  const cwd = options.cwd ?? process.cwd();
  const out = options.out ?? ((l: string) => console.log(l));
  const dryRun = options.dryRun === true;
  const interactive = options.interactive ?? (process.stdin.isTTY === true && process.stderr.isTTY === true);
  const confirm = options.confirm ?? defaultConfirm;
  const choice = options.agent ?? "both";
  const result: AgentInstallResult = { code: 0, created: [], skipped: [], updated: [] };

  const existing = loadConfig(cwd);
  const paths = { ...DEFAULT_PATHS[lang], ...existing.paths } as DocPaths;
  const targets = options.targets ?? targetsOf(existing);
  const guardFile = guardFileFor(targets);

  // .engkit.json: make the protected branches visible and editable.
  if (!dryRun) {
    const hadConfig = fs.existsSync(path.join(cwd, CONFIG_FILE));
    if (!hadConfig || existing.protectedBranches === undefined || existing.lang === undefined) {
      updateConfigFile(cwd, (raw) => ({
        ...raw,
        lang: raw["lang"] ?? lang,
        protectedBranches: raw["protectedBranches"] ?? DEFAULT_PROTECTED_BRANCHES,
      }));
      out(`${hadConfig ? "updated" : "created"}  ${CONFIG_FILE}`);
    }
  }

  const note = (verb: string, file: string) => out(`${dryRun ? "would " : ""}${verb}  ${file}`);
  const read = (file: string) => (fs.existsSync(path.join(cwd, file)) ? fs.readFileSync(path.join(cwd, file), "utf-8") : null);
  const write = (file: string, content: string) => {
    const abs = path.join(cwd, file);
    const tmp = `${abs}.engkit-tmp`;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(tmp, content, "utf-8");
    fs.renameSync(tmp, abs);
  };
  const ask = async (message: string): Promise<boolean | null> => {
    if (options.yes) return true;
    if (!interactive) return null;
    return confirm(message);
  };

  /** A file of the user's project: never overwritten. */
  const create = (file: string, content: string) => {
    if (fs.existsSync(path.join(cwd, file))) {
      result.skipped.push(file);
      out(`skipped  ${file} (already exists)`);
      return;
    }
    note("create", file);
    if (!dryRun) write(file, content);
    result.created.push(file);
  };

  /** A file that engkit ships: replaced only with --update-guard, after its diff. */
  const shippedFile = async (file: string, shipped: string) => {
    const current = read(file);
    if (current === null) return create(file, shipped);
    if (current === shipped) {
      result.skipped.push(file);
      out(`skipped  ${file} (up to date)`);
    } else if (!options.updateGuard) {
      result.skipped.push(file);
      out(`skipped  ${file} (differs from the shipped version; use --update-guard to replace it)`);
    } else {
      out(unifiedDiff(current, shipped, file));
      const answer = dryRun ? false : await ask(`Replace ${file}?`);
      if (answer === true) {
        write(file, shipped);
        result.updated.push(file);
        out(`updated  ${file}`);
      } else {
        out(dryRun ? `dry-run: ${file} not written` : `not written  ${file}${answer === null ? " (no terminal: use --yes)" : ""}`);
        if (answer === null) result.code = 2;
      }
    }
  };

  /** A settings file shared with the user: merged, showing the diff first. False when it cannot be read. */
  const merged = async (file: string, merge: (current: string | null) => MergeResult): Promise<boolean> => {
    const current = read(file);
    let next: MergeResult;
    try {
      next = merge(current);
    } catch (e) {
      if (!(e instanceof UsageError)) throw e;
      out(`error: ${e.message}`);
      result.code = 2;
      return false;
    }
    for (const w of next.warnings) out(`warning: ${w}`);
    if (!next.changed) {
      result.skipped.push(file);
      out(`skipped  ${file} (guards already present)`);
      return true;
    }
    out(unifiedDiff(current ?? "", next.text, file));
    if (dryRun) {
      out(`dry-run: ${file} not written`);
      return true;
    }
    const answer = await ask(`Write these changes to ${file}?`);
    if (answer === true) {
      write(file, next.text);
      (current === null ? result.created : result.updated).push(file);
      out(`${current === null ? "created" : "updated"}  ${file}`);
    } else if (answer === null) {
      out(`not written  ${file}: no terminal to confirm. Run again with --yes to apply the diff above.`);
      result.code = 2;
    } else {
      out(`not written  ${file}: declined.`);
    }
    return true;
  };

  // 1. subagents (never overwritten). Cursor reads .claude/agents, so it gets its own only without Claude Code.
  const names = choice === "both" ? (["reviewer", "builder"] as const) : ([choice] as const);
  const agentDir = targets.includes("claude") ? ".claude/agents" : targets.includes("cursor") ? ".cursor/agents" : null;
  if (agentDir !== null) {
    for (const name of names) {
      const file = `${agentDir}/${name}.md`;
      create(file, agentMarkdown(lang, name, file, cwd, paths, targets));
    }
  }

  // 2. guard script
  const shippedRoot = path.join(templatesRoot(), "agent");
  await shippedFile(guardFile, fs.readFileSync(path.join(shippedRoot, "guard.mjs"), "utf-8"));

  // 3. the hook settings of each tool
  if (targets.includes("claude") && !(await merged(SETTINGS_FILE, mergeSettings))) return result;
  if (targets.includes("cursor") && !(await merged(CURSOR_HOOKS_FILE, (c) => mergeCursorHooks(c, guardFile)))) return result;
  if (targets.includes("codex")) {
    if (!(await merged(CODEX_HOOKS_FILE, (c) => mergeCodexHooks(c, guardFile)))) return result;
    await shippedFile(CODEX_RULES_FILE, fs.readFileSync(path.join(shippedRoot, "codex.rules"), "utf-8"));
  }

  // 4. a skill that every tool can use
  if (targets.includes("cursor") || targets.includes("codex")) {
    create(`${SKILLS_DIR}/review-rubric/SKILL.md`, readTemplate(lang, "skill-review.md"));
  }

  const doc = rulesDoc(cwd, paths, targets);
  if (!fs.existsSync(path.join(cwd, doc))) {
    out(`note: ${doc} not found; the subagents link to it. Run "engkit init" to create the base documents.`);
  }
  if (targets.includes("codex")) out(`note: ${CODEX_TRUST_NOTE}`);
  if (targets.includes("cursor") && targets.includes("claude")) {
    out(
      "note: Cursor also reads .claude/skills, where each skill has a pointer for Claude Code, so it may list a skill twice " +
        "(no deduplication is documented)."
    );
  }
  out("");
  out(snippet(lang, path.posix.basename(doc)));
  return result;
}
