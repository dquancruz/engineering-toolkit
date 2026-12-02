/** `engkit sync --migrate`: moves the rules of CLAUDE.md to AGENTS.md, and CLAUDE.md imports them. */
import fs from "node:fs";
import path from "node:path";
import { unifiedDiff } from "../agent/diff.js";
import { loadConfig, targetsOf } from "../config.js";
import { DEFAULT_PATHS, relativeLink, type DocPaths } from "../docs/files.js";
import { render } from "../docs/render.js";
import { LANGS, readTemplate, type Lang } from "../i18n/index.js";
import { claudeImportsAgents, wantsAgentsPrimary } from "./layout.js";

export interface MigrateOptions {
  cwd: string;
  readOnly: boolean;
  interactive: boolean;
  confirm: (message: string) => Promise<boolean>;
  out: (line: string) => void;
}

const FRONTMATTER = /^---\n[\s\S]*?\n---\n/;

const split = (text: string) => {
  const lf = text.replace(/\r\n/g, "\n");
  const fm = FRONTMATTER.exec(lf)?.[0] ?? "";
  return { fm, body: lf.slice(fm.length).replace(/^\n+/, "") };
};

const comparable = (body: string) => body.replace(/\d{4}-\d{2}-\d{2}/g, "DATE").trim();

/** Whether AGENTS.md still is the pointer that `init` wrote, so replacing its body loses nothing. */
function isPointer(body: string, paths: DocPaths): boolean {
  return LANGS.some((lang) => {
    const shipped = split(
      render(readTemplate(lang, "agents.md"), {
        date: "DATE",
        owner_yaml: "x",
        claude_link: relativeLink(paths.agents, paths.claude),
        decisions_link: relativeLink(paths.agents, paths.decisions),
      })
    ).body;
    return comparable(shipped) === comparable(body);
  });
}

const rulesBody = (body: string) =>
  body
    .replace(/^# CLAUDE\.md[ \t]*$/m, "# AGENTS.md")
    .replace(/(Rules for working on this project) with Claude Code\./, "$1 with coding agents.")
    .replace(/(Reglas para trabajar en este proyecto) con Claude Code\./, "$1 con agentes de código.")
    // the bullet that says AGENTS.md points to this file
    .replace(/^- \[AGENTS\.md\]\([^)]*\) (points to this file|apunta a este archivo)\.\n?/m, "");

export function claudeImport(lang: Lang, paths: DocPaths, vars: { date: string; owner_yaml: string }): string {
  return render(readTemplate(lang, "claude-import.md"), { ...vars, agents_link: relativeLink(paths.claude, paths.agents) });
}

/** Returns the exit code: 0 migrated or nothing to do, 1 declined, 2 it cannot be done safely. */
export async function migrateToAgents(lang: Lang, options: MigrateOptions): Promise<number> {
  const { cwd, out } = options;
  const config = loadConfig(cwd);
  const paths = { ...DEFAULT_PATHS[lang], ...config.paths } as DocPaths;
  const refuse = (why: string) => {
    out(`Not migrated: ${why}`);
    return 2;
  };
  if (!wantsAgentsPrimary(targetsOf(config))) return refuse('add "cursor" or "codex" to "targets" first (engkit init --target claude,codex).');
  if (claudeImportsAgents(cwd, paths.claude, paths.agents)) {
    out(`${paths.claude} already imports ${paths.agents}: nothing to migrate.`);
    return 0;
  }
  const claudeAbs = path.join(cwd, paths.claude);
  const agentsAbs = path.join(cwd, paths.agents);
  if (!fs.existsSync(claudeAbs) || !fs.existsSync(agentsAbs)) return refuse(`${paths.claude} and ${paths.agents} must both exist.`);

  const claudeText = fs.readFileSync(claudeAbs, "utf-8");
  const agentsText = fs.readFileSync(agentsAbs, "utf-8");
  const claude = split(claudeText);
  const agents = split(agentsText);
  const byHand =
    `Move the rules of ${paths.claude} to ${paths.agents} yourself, and leave in ${paths.claude} ` +
    `its frontmatter and the line "@${relativeLink(paths.claude, paths.agents)}".`;
  if (path.posix.dirname(paths.claude) !== path.posix.dirname(paths.agents)) {
    return refuse(`the two files are in different folders, so their links would break. ${byHand}`);
  }
  if (!isPointer(agents.body, paths)) return refuse(`${paths.agents} has content of its own, which would be lost. ${byHand}`);

  const owner = /^owner:\s*(.*)$/m.exec(claude.fm)?.[1] ?? "TODO";
  const date = /^date:\s*(.*)$/m.exec(claude.fm)?.[1] ?? "TODO";
  const nextAgents = `${agents.fm}\n${rulesBody(claude.body)}`;
  const nextClaude = claudeImport(lang, paths, { date, owner_yaml: owner });
  const withEol = (text: string, like: string) => (like.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text);

  out(unifiedDiff(agentsText, withEol(nextAgents, agentsText), paths.agents));
  out(unifiedDiff(claudeText, withEol(nextClaude, claudeText), paths.claude));
  const imports = [...claude.body.matchAll(/^@\S+/gm)];
  if (imports.length > 0) out(`warning: ${paths.agents} will have "@" imports, which only Claude Code is known to follow.`);
  if (options.readOnly) {
    out("Nothing was migrated (read only).");
    return 0;
  }
  if (!options.interactive) return refuse("confirming needs a terminal.");
  if (!(await options.confirm(`Write these changes to ${paths.agents} and ${paths.claude}?`))) {
    out("Not migrated.");
    return 1;
  }
  fs.writeFileSync(agentsAbs, withEol(nextAgents, agentsText), "utf-8");
  fs.writeFileSync(claudeAbs, withEol(nextClaude, claudeText), "utf-8");
  out(`updated  ${paths.agents}\nupdated  ${paths.claude}`);
  return 0;
}
