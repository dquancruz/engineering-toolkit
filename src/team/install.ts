import fs from "node:fs";
import path from "node:path";
import { isWithout, loadConfig, specsDir, targetsOf } from "../config.js";
import { DEFAULT_PATHS, relativeLink, type DocPaths } from "../docs/files.js";
import { OMITTED, dropOmitted, render } from "../docs/render.js";
import { UsageError } from "../errors.js";
import { readTemplate, templatesRoot, type Lang } from "../i18n/index.js";
import { readVersion } from "../version.js";
import { rulesDoc } from "../targets/layout.js";
import { SKILLS_DIR } from "../targets/sync.js";

export const TASK_SKILLS = ["task-plan", "task-done"] as const;
export const VISUAL_SKILLS = ["handmade-images", "handmade-videos"] as const;

export interface FilesResult {
  created: string[];
  skipped: string[];
  updated: string[];
}

interface Writer {
  cwd: string;
  dryRun: boolean;
  result: FilesResult;
}

/** A file of the user's project: created once, never overwritten. */
function create(w: Writer, file: string, content: string): void {
  const abs = path.join(w.cwd, file);
  if (fs.existsSync(abs)) {
    w.result.skipped.push(file);
    console.log(`skipped  ${file} (already exists)`);
    return;
  }
  if (!w.dryRun) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, { encoding: "utf-8", flag: "wx" });
  }
  w.result.created.push(file);
  console.log(`${w.dryRun ? "would create" : "created"}  ${file}`);
}

const newResult = (): FilesResult => ({ created: [], skipped: [], updated: [] });

/** Skills in `.agents/skills/`, the source that `engkit sync` turns into each tool's files. */
export function installSkills(names: readonly string[], lang: Lang, options: { cwd?: string; dryRun?: boolean } = {}): FilesResult {
  const w: Writer = { cwd: options.cwd ?? process.cwd(), dryRun: options.dryRun === true, result: newResult() };
  for (const name of names) create(w, `${SKILLS_DIR}/${name}/SKILL.md`, readTemplate(lang, `skill-${name}.md`));
  return w.result;
}

/** `@user`, `@org/team` or an email address, as CODEOWNERS accepts them. */
const OWNER = /^(?:@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\/[A-Za-z0-9._-]+)?|[^\s@]+@[^\s@]+\.[^\s@]+)$/;

export function parseCodeowners(value: string): string[] {
  const owners = value.split(",").map((o) => o.trim()).filter((o) => o !== "");
  const bad = owners.find((o) => !OWNER.test(o));
  if (bad !== undefined || owners.length === 0) {
    throw new UsageError(`Invalid --codeowners "${bad ?? value}". Use GitHub users or teams (@ana,@org/team) or email addresses, comma separated.`);
  }
  return owners;
}

function codeowners(lang: Lang, paths: DocPaths, owners: string[] | undefined): string {
  const es = lang === "es";
  const patterns = [`/${paths.adrDir}/`, `/${paths.agents}`, `/${paths.claude}`, "/.agents/", "/.claude/", "/.codex/", "/.cursor/", "/.engkit.json"];
  const header = es
    ? [
        "# Quién aprueba los cambios a las decisiones (ADR) y a la configuración de los agentes.",
        "# Escrito por engkit init --profile team. Formato: <patrón> <@usuario, @org/equipo o correo> ...",
        "# Para que GitHub lo exija, activa \"Require review from Code Owners\" en la protección de la rama.",
      ]
    : [
        "# Who approves changes to the decisions (ADRs) and to the agents' configuration.",
        "# Written by engkit init --profile team. Format: <pattern> <@user, @org/team or email> ...",
        '# For GitHub to require it, turn on "Require review from Code Owners" in the branch protection.',
      ];
  if (!owners) {
    header.push(es ? "# TODO: quita el # de cada línea y pon los responsables (o usa --codeowners)." : "# TODO: remove the # of each line and write the owners (or use --codeowners).");
  }
  const lines = patterns.map((p) => (owners ? `${p} ${owners.join(" ")}` : `# ${p} @TODO`));
  return `${[...header, "", ...lines].join("\n")}\n`;
}

/** Lines for `.gitignore`: each person's own settings stay out of git. */
export const PERSONAL_FILES = ["CLAUDE.local.md", ".claude/settings.local.json", ".engkit.local.json"];

function mergeGitignore(w: Writer, lang: Lang): void {
  const file = ".gitignore";
  const abs = path.join(w.cwd, file);
  const current = fs.existsSync(abs) ? fs.readFileSync(abs, "utf-8") : null;
  const present = new Set((current ?? "").split(/\r?\n/).map((l) => l.trim()));
  const missing = PERSONAL_FILES.filter((f) => !present.has(f) && !present.has(`/${f}`));
  if (missing.length === 0) {
    w.result.skipped.push(file);
    console.log(`skipped  ${file} (personal settings already ignored)`);
    return;
  }
  const comment = lang === "es" ? "# Configuración personal (engkit, perfil team)" : "# Personal settings (engkit, team profile)";
  const eol = current?.includes("\r\n") ? "\r\n" : "\n";
  const block = [comment, ...missing].join(eol) + eol;
  const separator = current === null || current === "" ? "" : current.endsWith("\n") ? eol : eol + eol;
  if (!w.dryRun) fs.writeFileSync(abs, (current ?? "") + separator + block, "utf-8");
  (current === null ? w.result.created : w.result.updated).push(file);
  console.log(`${w.dryRun ? "would " : ""}${current === null ? "create" : "update"}  ${file}  (${missing.join(", ")})`);
}

export interface TeamOptions {
  cwd?: string;
  dryRun?: boolean;
  codeowners?: string[];
}

/**
 * `engkit init --profile team`: CONTRIBUTING.md with the way of working, a pull request template, CODEOWNERS for
 * the ADRs and the agent rules, the personal settings in .gitignore and a CI workflow with `engkit check --strict`.
 * Existing files are never overwritten (.gitignore only gets the missing lines).
 */
export function installTeamProfile(lang: Lang, options: TeamOptions = {}): FilesResult {
  const cwd = options.cwd ?? process.cwd();
  const w: Writer = { cwd, dryRun: options.dryRun === true, result: newResult() };
  const config = loadConfig(cwd);
  const paths = { ...DEFAULT_PATHS[lang], ...config.paths } as DocPaths;
  const rules = rulesDoc(cwd, paths, targetsOf(config));
  const contributing = "CONTRIBUTING.md";
  const link = (to: string) => relativeLink(contributing, to);

  const omit = (doc: "design" | "glossary", value: string) => (isWithout(config, doc) ? OMITTED : value);
  create(
    w,
    contributing,
    dropOmitted(render(readTemplate(lang, "contributing.md"), {
      rules_name: path.posix.basename(rules),
      rules_link: link(rules),
      decisions_link: link(paths.decisions),
      design_link: omit("design", link(paths.design)),
      pending_link: link(paths.pending),
      log_link: link(paths.log),
      specs_dir: specsDir(config),
    }))
  );
  create(w, ".github/pull_request_template.md", readTemplate(lang, "pull-request.md"));
  create(w, ".github/CODEOWNERS", codeowners(lang, paths, options.codeowners));
  mergeGitignore(w, lang);
  const workflow = fs.readFileSync(path.join(templatesRoot(), "team", "engkit-check.yml"), "utf-8");
  create(w, ".github/workflows/engkit-check.yml", render(workflow, { version: readVersion() }));
  if (!options.codeowners) console.log('note: .github/CODEOWNERS has its lines commented out until you write the owners (or use --codeowners "@user,@org/team").');
  return w.result;
}
