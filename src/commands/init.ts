import fs from "node:fs";
import path from "node:path";
import { CONFIG_FILE, LAYOUT_DOCS, layoutOf, type OptionalDoc, loadConfig, migrateSourcesConfig, targetsOf, updateConfigFile, type Layout, type Target } from "../config.js";
import { claudeImportsAgents, wantsAgentsPrimary } from "../targets/layout.js";
import { claudeImport } from "../targets/migrate.js";
import { runSync } from "./sync.js";
import { resolveOwner, todayISO, type DocOptions } from "../docs/context.js";
import { DEFAULT_PATHS, DIR_PATHS, DOC_KEYS, TEMPLATE_DOCS, relativeLink, type DocPaths } from "../docs/files.js";
import { yamlScalar } from "../docs/frontmatter.js";
import { OMITTED, dropOmitted, render } from "../docs/render.js";
import type { Lang } from "../i18n/index.js";
import { readTemplate } from "../i18n/index.js";
import { AGENT_CHOICES, installAgentProfile, type AgentChoice } from "../agent/install.js";
import { generateIndex } from "./index-cmd.js";
import { runInitLegacy } from "./legacy.js";
import { REBUILD_EXTRAS, runInitRebuild, runInitRequirements, type RebuildExtra } from "./rebuild.js";
import { UsageError } from "../errors.js";
import { TASK_SKILLS, VISUAL_SKILLS, installSkills, installTeamProfile } from "../team/install.js";

export { AGENT_CHOICES };

export const PROFILES = ["base", "agent", "legacy", "requirements", "rebuild", "team", "visual"] as const;
export type Profile = (typeof PROFILES)[number];

/** Parses `--profile base,agent`. */
export function parseProfiles(value: string): Profile[] {
  const out: Profile[] = [];
  for (const part of value.split(",").map((p) => p.trim()).filter((p) => p !== "")) {
    if (!(PROFILES as readonly string[]).includes(part)) {
      throw new UsageError(`Invalid profile "${part}". Use: ${PROFILES.join(", ")} (combine with commas, e.g. base,agent).`);
    }
    if (!out.includes(part as Profile)) out.push(part as Profile);
  }
  if (out.length === 0) throw new UsageError(`Empty --profile. Use: ${PROFILES.join(", ")}.`);
  return out;
}

/** Parses `--with strangler,data`. */
export function parseExtras(value: string): RebuildExtra[] {
  const parts = [...new Set(value.split(",").map((p) => p.trim()).filter((p) => p !== ""))];
  const unknown = parts.find((p) => !(REBUILD_EXTRAS as readonly string[]).includes(p));
  if (unknown !== undefined || parts.length === 0) {
    throw new UsageError(`Invalid --with "${unknown ?? value}". Use: ${REBUILD_EXTRAS.join(", ")}.`);
  }
  return parts as RebuildExtra[];
}

export interface InitOptions extends DocOptions {
  profiles?: Profile[];
  /** "dir": one file per pending item and per log entry (stored as "layout" in .engkit.json). */
  layout?: Layout;
  /** Base documents the project does without (stored as "without" in .engkit.json). */
  without?: OptionalDoc[];
  /** Print what would be created and write nothing. */
  dryRun?: boolean;
  /** `--target`: stored in `.engkit.json`. Without it, what is stored there (claude). */
  targets?: Target[];
}

export interface InitProfilesOptions extends InitOptions {
  agent?: AgentChoice;
  yes?: boolean;
  updateGuard?: boolean;
  /** Optional plans of the rebuild profile. */
  extras?: RebuildExtra[];
  /** Team profile: owners written in .github/CODEOWNERS. */
  codeowners?: string[];
  interactive?: boolean;
  confirm?: (message: string) => Promise<boolean>;
}

export interface InitResult {
  created: string[];
  skipped: string[];
}

/** Placeholders available to every template, with links relative to `file`. */
function templateVars(file: string, paths: DocPaths, owner: string, date: string, without: readonly string[] = []): Record<string, string> {
  const link = (to: string) => (Object.entries(paths).some(([k, p]) => p === to && without.includes(k)) ? OMITTED : relativeLink(file, to));
  return {
    date,
    owner,
    owner_yaml: yamlScalar(owner),
    decisions_link: link(paths.decisions),
    log_link: link(paths.log),
    glossary_link: link(paths.glossary),
    pending_link: link(paths.pending),
    design_link: link(paths.design),
    claude_link: link(paths.claude),
    agents_link: link(paths.agents),
  };
}

/**
 * Creates the base documents for `lang` and stores their paths in `.engkit.json`.
 * Existing files are never overwritten.
 */
export function runInit(lang: Lang, options: InitOptions = {}): InitResult {
  const cwd = options.cwd ?? process.cwd();
  const date = options.today ?? todayISO();
  const owner = resolveOwner(options.owner, cwd);
  const result: InitResult = { created: [], skipped: [] };

  // Paths already stored in .engkit.json win; the rest come from the language defaults.
  const existing = loadConfig(cwd);
  const folders = {
    pending: options.layout ?? layoutOf(existing, "pending"),
    log: options.layout ?? layoutOf(existing, "log"),
  };
  const defaults = { ...DEFAULT_PATHS[lang] };
  for (const key of LAYOUT_DOCS) if (folders[key] === "dir") defaults[key] = DIR_PATHS[lang][key];
  const paths = { ...defaults, ...existing.paths } as DocPaths;
  for (const key of LAYOUT_DOCS) {
    const abs = path.join(cwd, paths[key]);
    const isFile = (fs.existsSync(abs) && !fs.statSync(abs).isDirectory()) || paths[key].endsWith(".md");
    if (folders[key] === "dir" && isFile) {
      throw new UsageError(
        `${paths[key]} is a single file; the folder layout needs a folder. Run "engkit layout migrate" to move its entries, ` +
          `or leave out --layout.`
      );
    }
  }

  const without = [...new Set([...(existing.without ?? []), ...(options.without ?? [])])];
  const dryRun = options.dryRun === true;
  const hadConfig = fs.existsSync(path.join(cwd, CONFIG_FILE));
  if (!dryRun) {
    updateConfigFile(cwd, (raw) => ({
      ...raw,
      lang: raw["lang"] ?? lang,
      paths: Object.fromEntries(DOC_KEYS.map((k) => [k, paths[k]])),
      ...(options.layout !== undefined
        ? { layout: { ...(raw["layout"] as object | undefined), pending: options.layout, log: options.layout } }
        : {}),
      ...(without.length > 0 ? { without } : {}),
    }));
  }
  console.log(`${dryRun ? "would " : ""}${hadConfig ? "update" : "create"}  ${CONFIG_FILE}`);

  const write = (file: string, content: string) => {
    const abs = path.join(cwd, file);
    if (fs.existsSync(abs)) {
      result.skipped.push(file);
      console.log(`skipped  ${file} (already exists)`);
      return;
    }
    if (!dryRun) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, "utf-8");
    }
    result.created.push(file);
    console.log(`${dryRun ? "would create" : "created"}  ${file}`);
  };

  if (!dryRun) fs.mkdirSync(path.join(cwd, paths.adrDir), { recursive: true });
  const targets = options.targets ?? targetsOf(existing);
  // with Cursor or Codex, AGENTS.md holds the rules; a CLAUDE.md that is already there is never replaced
  const agentsPrimary = wantsAgentsPrimary(targets) && !fs.existsSync(path.join(cwd, paths.claude));
  for (const key of LAYOUT_DOCS) {
    if (folders[key] !== "dir") continue;
    // an empty folder is not kept by git: a .gitkeep holds it until the first item
    if (fs.existsSync(path.join(cwd, paths[key]))) {
      result.skipped.push(paths[key]);
      console.log(`skipped  ${paths[key]}/ (already exists)`);
    } else {
      write(`${paths[key]}/.gitkeep`, "");
    }
  }
  for (const { key, template } of TEMPLATE_DOCS) {
    if ((key === "pending" || key === "log") && folders[key] === "dir") continue;
    if ((without as readonly string[]).includes(key)) continue;
    const file = paths[key];
    const vars = templateVars(file, paths, owner, date, without);
    if (agentsPrimary && key === "claude") write(file, claudeImport(lang, paths, { date, owner_yaml: vars["owner_yaml"]! }));
    else write(file, dropOmitted(render(readTemplate(lang, agentsPrimary && key === "agents" ? "agents-main.md" : template), vars)));
  }
  if (wantsAgentsPrimary(targets) && !agentsPrimary && !claudeImportsAgents(cwd, paths.claude, paths.agents) && !dryRun) {
    console.log(
      `note: the rules are still in ${paths.claude}, and ${paths.agents} points to them. ` +
        `To make ${paths.agents} the main file: engkit sync --migrate`
    );
  }

  // Generated ADR index (empty at first). Never overwrites an existing one.
  if (!fs.existsSync(path.join(cwd, paths.decisions))) {
    write(paths.decisions, dryRun ? "" : generateIndex(lang, path.join(cwd, paths.adrDir), paths, date));
  } else {
    result.skipped.push(paths.decisions);
    console.log(`skipped  ${paths.decisions} (already exists)`);
  }

  if (owner === "TODO") {
    console.log('note: no owner found (git config user.name is empty); fields say "TODO". Use --owner "<name>".');
  }
  return result;
}

/**
 * Runs the selected profiles. `base` creates the documents; `agent` adds the subagents and the Claude Code
 * guards and is additive (it never touches the base documents). Returns the exit code.
 */
export async function runInitProfiles(lang: Lang, options: InitProfilesOptions = {}): Promise<number> {
  const profiles = options.profiles ?? ["base"];
  let code = 0;
  if (options.extras?.length && !profiles.includes("rebuild")) throw new UsageError('--with only applies to "--profile rebuild".');
  // projects created with 0.6.0 keep the sources register inside "legacy": move it to the shared section
  const moved = migrateSourcesConfig(options.cwd ?? process.cwd(), options.dryRun === true);
  if (moved !== null) {
    console.log(`${options.dryRun ? "would " : ""}update  ${CONFIG_FILE}  (moved "legacy.sources" to "sources.doc": ${moved})`);
  }
  const cwd = options.cwd ?? process.cwd();
  if (options.targets) {
    const before = targetsOf(loadConfig(cwd));
    const removed = before.filter((t) => !options.targets!.includes(t));
    if (!options.dryRun) updateConfigFile(cwd, (raw) => ({ ...raw, lang: raw["lang"] ?? lang, targets: options.targets }));
    console.log(`${options.dryRun ? "would " : ""}set  targets: ${options.targets.join(", ")}`);
    if (removed.length > 0 && loadConfig(cwd).paths) {
      console.log(`note: removed target(s) ${removed.join(", ")}: their hooks and subagents stay; delete them if you no longer want them.`);
    }
  }
  // the team profile needs the base documents; in a new project it puts them in the folder layout
  const fresh = !loadConfig(cwd).paths;
  const team = profiles.includes("team");
  if (!team && options.codeowners !== undefined) throw new UsageError('--codeowners only applies to "--profile team".');
  if (profiles.includes("base") || (team && fresh)) {
    runInit(lang, { ...options, ...(team && fresh && options.layout === undefined ? { layout: "dir" as const } : {}) });
  }
  if (profiles.includes("legacy")) runInitLegacy(lang, options);
  if (profiles.includes("requirements")) runInitRequirements(lang, options);
  if (profiles.includes("rebuild")) {
    runInitRebuild(lang, { ...options, legacyDone: profiles.includes("legacy"), requirementsDone: profiles.includes("requirements") });
  }
  let agents: AgentChoice | undefined;
  if (profiles.includes("agent")) {
    agents = options.agent ?? "both";
    const result = await installAgentProfile(lang, {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.agent !== undefined ? { agent: options.agent } : {}),
      ...(options.yes !== undefined ? { yes: options.yes } : {}),
      ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
      ...(options.updateGuard !== undefined ? { updateGuard: options.updateGuard } : {}),
      ...(options.interactive !== undefined ? { interactive: options.interactive } : {}),
      ...(options.confirm !== undefined ? { confirm: options.confirm } : {}),
      ...(options.targets !== undefined ? { targets: options.targets } : {}),
    });
    code = result.code;
  }

  // the task skills only with the team profile and the visual ones only with theirs: other profiles stay as before
  const visual = profiles.includes("visual");
  const skills = [...(team ? TASK_SKILLS : []), ...(visual ? VISUAL_SKILLS : [])];
  let skillsCreated = false;
  if (code === 0 && skills.length > 0) {
    // "visual" works without the base documents, but "engkit sync" needs the configuration file
    if (!options.dryRun && !fs.existsSync(path.join(cwd, CONFIG_FILE))) {
      updateConfigFile(cwd, (raw) => ({ ...raw, lang }));
      console.log(`created  ${CONFIG_FILE}`);
    }
    skillsCreated = installSkills(skills, lang, { cwd, ...(options.dryRun ? { dryRun: true } : {}) }).created.length > 0;
  }
  if (team && code === 0) {
    installTeamProfile(lang, { cwd, ...(options.dryRun ? { dryRun: true } : {}), ...(options.codeowners ? { codeowners: options.codeowners } : {}) });
    const config = loadConfig(cwd);
    if (!fresh && (layoutOf(config, "pending") === "file" || layoutOf(config, "log") === "file")) {
      console.log('note: the pending items or the log are a single file; in a team, "engkit layout migrate" gives one file per item so people do not edit the same file.');
    }
  }

  // generated files, for projects that chose targets or got new skills: otherwise everything is as before
  const targets = options.targets ?? loadConfig(cwd).targets;
  if ((targets || skillsCreated) && code === 0) {
    if (options.dryRun) console.log('dry-run: the files generated from sources are not listed; see "engkit sync --dry-run" afterwards');
    else {
      const synced = await runSync(lang, {
        cwd,
        noTrustNote: profiles.includes("agent"),
        ...(agents !== undefined ? { agents: agents === "both" ? ["reviewer", "builder"] : [agents] } : {}),
        ...(options.interactive !== undefined ? { interactive: options.interactive } : {}),
        ...(options.confirm !== undefined ? { confirm: options.confirm } : {}),
      });
      if (synced !== 0) code = 2;
    }
  }
  return code;
}
