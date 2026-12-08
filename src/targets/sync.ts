/**
 * The files that engkit generates from a source for each target. `.engkit-targets.json` keeps the hash of what
 * was written, so a file edited by hand is told apart from one that is only out of date.
 *
 *   .agents/skills/<name>/SKILL.md  ->  .claude/skills/<name>/SKILL.md (a pointer, not a copy)
 *   .agents/rules/<name>.md         ->  .claude/rules/<name>.md, .cursor/rules/<name>.mdc, a block of AGENTS.md
 *   subagents (.md)                 ->  .codex/agents/<name>.toml
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { stringify } from "yaml";
import { loadConfig, targetsOf, type Target } from "../config.js";
import { DEFAULT_PATHS, relativeLink, type DocPaths } from "../docs/files.js";
import { parseFrontmatter } from "../docs/frontmatter.js";
import { render } from "../docs/render.js";
import { UsageError } from "../errors.js";
import { readTemplate, type Lang } from "../i18n/index.js";
import { rulesDoc } from "./layout.js";

export const MANIFEST_FILE = ".engkit-targets.json";
export const SKILLS_DIR = ".agents/skills";
export const RULES_DIR = ".agents/rules";
export const AGENT_NAMES = ["reviewer", "builder"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

/** AGENTS.md is the user's: only the lines between these markers are generated. */
const BLOCK_START = "<!-- engkit:rules -->";
const BLOCK_END = "<!-- /engkit:rules -->";
const BLOCK = new RegExp(`${BLOCK_START}[\\s\\S]*?${BLOCK_END}`);
const BLOCK_KEY = "#rules";

/** Codex stops reading project instructions past this size (project_doc_max_bytes). */
export const CODEX_DOC_LIMIT = 32 * 1024;

/** The only places where a generated file may be, so a manifest can never point sync elsewhere. */
const GENERATED = [/^\.claude\/(skills\/[^/]+\/SKILL|rules\/[^/]+)\.md$/, /^\.cursor\/rules\/[^/]+\.mdc$/, /^\.codex\/agents\/[^/]+\.toml$/];

export class SyncError extends UsageError {}

export type Status = "create" | "update" | "current" | "edited" | "remove" | "kept";

export interface Item {
  /** Project-relative path; the block of AGENTS.md has the path of AGENTS.md. */
  file: string;
  key: string;
  status: Status;
  /** What is on disk (the block, for AGENTS.md), or null. */
  current: string | null;
  /** What should be there, or null to remove it. */
  next: string | null;
}

export interface SyncPlan {
  items: Item[];
  manifest: Record<string, string>;
  warnings: string[];
}

const lf = (text: string) => text.replace(/\r\n/g, "\n");
export const hash = (text: string) => createHash("sha256").update(lf(text)).digest("hex");

const read = (file: string) => (fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, "utf-8") : null);

export function readManifest(cwd: string): Record<string, string> {
  const text = read(path.join(cwd, MANIFEST_FILE));
  if (text === null) return {};
  try {
    const data = JSON.parse(text) as { version?: unknown; files?: unknown };
    if (data.version !== 1 || typeof data.files !== "object" || data.files === null) throw new Error("expected version 1");
    return Object.fromEntries(Object.entries(data.files).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch (e) {
    throw new SyncError(`Invalid ${MANIFEST_FILE}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function writeManifest(cwd: string, files: Record<string, string>): void {
  const file = path.join(cwd, MANIFEST_FILE);
  if (Object.keys(files).length === 0 && !fs.existsSync(file)) return;
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(file, JSON.stringify({ version: 1, files: sorted }, null, 2) + "\n", "utf-8");
}

// ---------------------------------------------------------------- sources

interface Source {
  name: string;
  file: string;
  data: Record<string, unknown>;
  body: string;
}

function source(cwd: string, file: string, name: string): Source {
  const fm = parseFrontmatter(read(path.join(cwd, file))!);
  if (!fm) throw new SyncError(`${file}: it needs a YAML frontmatter.`);
  return { name, file, data: fm.data, body: lf(fm.body).replace(/^\n+/, "") };
}

const NAME = /^[a-z0-9][a-z0-9-]*$/;

function checkName(name: string, file: string): void {
  if (!NAME.test(name)) throw new SyncError(`${file}: use lowercase letters, numbers and "-" in the name.`);
}

const entries = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []);

function skills(cwd: string): Source[] {
  return entries(path.join(cwd, SKILLS_DIR))
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(cwd, SKILLS_DIR, e.name, "SKILL.md")))
    .map((e) => {
      const file = `${SKILLS_DIR}/${e.name}/SKILL.md`;
      checkName(e.name, file);
      const s = source(cwd, file, e.name);
      if (typeof s.data["description"] !== "string") throw new SyncError(`${file}: the frontmatter needs a "description".`);
      return s;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

interface Rule extends Source {
  description: string;
  paths: string[];
}

function rules(cwd: string): Rule[] {
  return entries(path.join(cwd, RULES_DIR))
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => {
      const file = `${RULES_DIR}/${e.name}`;
      const name = e.name.slice(0, -3);
      checkName(name, file);
      const s = source(cwd, file, name);
      const { description, paths } = s.data;
      const list = typeof paths === "string" ? paths.split(",").map((p) => p.trim()) : paths;
      if (typeof description !== "string" || description.trim() === "" || /\n/.test(description.trim())) {
        throw new SyncError(`${file}: the frontmatter needs a one-line "description".`);
      }
      if (!Array.isArray(list) || list.length === 0 || !list.every((p) => typeof p === "string" && p !== "" && !/[\n,]/.test(p.replace(/\{[^}]*\}/g, "")))) {
        throw new SyncError(`${file}: the frontmatter needs "paths", a list of glob patterns.`);
      }
      return { ...s, description: description.trim(), paths: list as string[] };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- outputs

const note = (from: string) => `<!-- Generated by "engkit sync" from ${from}. Edit that file, not this one. -->`;
const frontmatter = (data: Record<string, unknown>) => `---\n${stringify(data, { lineWidth: 0 })}---\n`;

const skillPointer = (s: Source) =>
  `${frontmatter(s.data)}\n${note(s.file)}\n\n` +
  `Read [the skill](../../../${s.file}) and follow it. The files it mentions are relative to \`${SKILLS_DIR}/${s.name}/\`.\n`;

const claudeRule = (r: Rule) => `${frontmatter({ paths: r.paths })}\n${note(r.file)}\n\n${r.body}`;

// Cursor reads "globs" as a comma-separated line, which is not always valid YAML
const cursorRule = (r: Rule) =>
  `---\ndescription: ${JSON.stringify(r.description)}\nglobs: ${r.paths.join(",")}\nalwaysApply: false\n---\n\n${note(r.file)}\n\n${r.body}`;

function rulesBlock(list: Rule[], agents: string, lang: Lang): string {
  const title = lang === "es" ? "## Reglas por ruta" : "## Rules by path";
  const intro =
    lang === "es"
      ? "Antes de cambiar un archivo que coincida con un patrón, lee su regla."
      : "Before changing a file that matches a pattern, read its rule.";
  const lines = list.map((r) => `- ${r.paths.map((p) => `\`${p}\``).join(", ")}: [${r.description}](${relativeLink(agents, r.file)})`);
  return [BLOCK_START, title, "", intro, "", ...lines, BLOCK_END].join("\n");
}

/** A TOML literal block when the text allows it, so the instructions stay readable. */
function tomlText(text: string): string {
  // eslint-disable-next-line no-control-regex
  if (!text.includes("'''") && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return `'''\n${text}'''`;
  return JSON.stringify(text).replace(/\u007f/g, "\\u007F");
}

const CODEX_NOTE: Record<Lang, Record<AgentName, string>> = {
  es: {
    reviewer:
      "## En Codex\n\nNo editas archivos: usa la shell solo para leer. Codex no da a este agente un sandbox propio de solo lectura (hereda el de la sesión), así que nada lo impide salvo tú.\n",
    builder: "",
  },
  en: {
    reviewer:
      "## In Codex\n\nDo not edit files: use the shell only to read. Codex does not give this agent a read-only sandbox of its own (it inherits the one of the session), so nothing stops you but yourself.\n",
    builder: "",
  },
};

function codexAgent(name: AgentName, markdown: string, from: string, lang: Lang): string {
  const fm = parseFrontmatter(markdown);
  const description = fm?.data["description"];
  if (!fm || typeof description !== "string") throw new SyncError(`${from}: it needs a frontmatter with "description".`);
  const extra = CODEX_NOTE[lang][name];
  const body = lf(fm.body).trim() + "\n" + (extra ? `\n${extra}` : "");
  return (
    `# Generated by "engkit sync" from ${from}. Edit that file, not this one.\n` +
    `name = ${JSON.stringify(name)}\n` +
    `description = ${JSON.stringify(description)}\n` +
    `developer_instructions = ${tomlText(body)}\n`
  );
}

/** The shipped subagent of `lang`, with the links of this project. `file` is where it is written. */
export function agentMarkdown(lang: Lang, name: AgentName, file: string, cwd: string, paths: DocPaths, targets: Target[]): string {
  const rulesFile = rulesDoc(cwd, paths, targets);
  return render(readTemplate(lang, `agent-${name}.md`), {
    rules_name: path.posix.basename(rulesFile),
    claude_link: relativeLink(file, rulesFile),
    decisions_link: relativeLink(file, paths.decisions),
  });
}

// ---------------------------------------------------------------- plan and apply

export interface PlanOptions {
  /** Codex agents to generate even if there is no source file and none was generated before. */
  agents?: readonly AgentName[];
}

function desired(cwd: string, lang: Lang, targets: Target[], paths: DocPaths, manifest: Record<string, string>, options: PlanOptions) {
  const files = new Map<string, string>();
  const ruleList = rules(cwd);
  if (targets.includes("claude")) {
    for (const s of skills(cwd)) files.set(`.claude/skills/${s.name}/SKILL.md`, skillPointer(s));
    for (const r of ruleList) files.set(`.claude/rules/${r.name}.md`, claudeRule(r));
  }
  if (targets.includes("cursor")) for (const r of ruleList) files.set(`.cursor/rules/${r.name}.mdc`, cursorRule(r));
  if (targets.includes("codex")) {
    for (const name of AGENT_NAMES) {
      const file = `.codex/agents/${name}.toml`;
      const mdSource = [
        ...(targets.includes("claude") ? [`.claude/agents/${name}.md`] : []),
        ...(targets.includes("cursor") ? [`.cursor/agents/${name}.md`] : []),
      ].find((f) => fs.existsSync(path.join(cwd, f)));
      if (mdSource) files.set(file, codexAgent(name, read(path.join(cwd, mdSource))!, mdSource, lang));
      else if (manifest[file] !== undefined || options.agents?.includes(name)) {
        const text = agentMarkdown(lang, name, file, cwd, paths, targets);
        files.set(file, codexAgent(name, text, `the engkit template agent-${name}.md`, lang));
      }
    }
  }
  const block = targets.includes("codex") && ruleList.length > 0 ? rulesBlock(ruleList, paths.agents, lang) : null;
  return { files, block };
}

function status(current: string | null, next: string | null, recorded: string | undefined): Status {
  if (next === null) {
    if (current === null) return "current";
    return hash(current) === recorded ? "remove" : "kept";
  }
  if (current === null) return "create";
  if (lf(current) === lf(next)) return "current";
  return hash(current) === recorded ? "update" : "edited";
}

export function planSync(cwd: string, lang: Lang, options: PlanOptions = {}): SyncPlan {
  const config = loadConfig(cwd);
  const targets = targetsOf(config);
  const paths = { ...DEFAULT_PATHS[lang], ...config.paths } as DocPaths;
  const manifest = readManifest(cwd);
  const { files, block } = desired(cwd, lang, targets, paths, manifest, options);
  const items: Item[] = [];
  const warnings: string[] = [];

  const recorded = Object.keys(manifest).filter((k) => !k.endsWith(BLOCK_KEY) && GENERATED.some((re) => re.test(k)));
  for (const file of [...new Set([...files.keys(), ...recorded])].sort()) {
    const current = read(path.join(cwd, file));
    const next = files.get(file) ?? null;
    items.push({ file, key: file, current, next, status: status(current, next, manifest[file]) });
  }

  const agents = read(path.join(cwd, paths.agents));
  const key = paths.agents + BLOCK_KEY;
  const currentBlock = agents === null ? null : (BLOCK.exec(agents)?.[0] ?? null);
  if (block !== null && agents === null) warnings.push(`${paths.agents} not found: the index of the rules for Codex was not written.`);
  else if (block !== null || (manifest[key] !== undefined && currentBlock !== null)) {
    items.push({ file: paths.agents, key, current: currentBlock, next: block, status: status(currentBlock, block, manifest[key]) });
  }
  if (targets.includes("codex") && agents !== null && Buffer.byteLength(agents) > CODEX_DOC_LIMIT) {
    warnings.push(`${paths.agents} is larger than 32 KiB: Codex does not read all of it by default (project_doc_max_bytes).`);
  }
  return { items, manifest, warnings };
}

/** The items that make the project differ from its sources. */
export const pending = (plan: SyncPlan) => plan.items.filter((i) => i.status !== "current");

/** A symbolic link must not take a write outside the project. */
function inside(cwd: string, file: string): string {
  const abs = path.join(cwd, file);
  let existing = abs;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  const rel = path.relative(fs.realpathSync(cwd), fs.realpathSync(existing));
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new SyncError(`${file} points outside the project (a symbolic link). Nothing was written there.`);
  }
  return abs;
}

/**
 * Writes the plan. An item edited by hand is written only when `replaceEdited` says so; the manifest keeps
 * its old hash otherwise, so it is reported again.
 */
export async function applySync(
  cwd: string,
  plan: SyncPlan,
  replaceEdited: (item: Item) => Promise<boolean>
): Promise<{ written: Item[]; skipped: Item[] }> {
  const manifest = { ...plan.manifest };
  const written: Item[] = [];
  const skipped: Item[] = [];
  try {
    for (const item of plan.items) {
      if (item.status === "current") {
        if (item.next !== null) manifest[item.key] = hash(item.next);
        else delete manifest[item.key];
        continue;
      }
      if (item.status === "kept") {
        // no longer generated but edited: it is the user's now
        delete manifest[item.key];
        skipped.push(item);
        continue;
      }
      if (item.status === "edited" && !(await replaceEdited(item))) {
        skipped.push(item);
        continue;
      }
      const abs = inside(cwd, item.file);
      if (item.key.endsWith(BLOCK_KEY)) {
        const text = fs.readFileSync(abs, "utf-8");
        const eol = text.includes("\r\n") ? "\r\n" : "\n";
        const block = (item.next ?? "").replace(/\n/g, eol);
        const next = BLOCK.test(text) ? text.replace(BLOCK, () => block) : `${text.replace(/\s*$/, "")}${eol}${eol}${block}${eol}`;
        fs.writeFileSync(abs, next, "utf-8");
      } else if (item.next === null) {
        fs.rmSync(abs);
      } else {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, item.next, "utf-8");
      }
      if (item.next === null) delete manifest[item.key];
      else manifest[item.key] = hash(item.next);
      written.push(item);
    }
  } finally {
    writeManifest(cwd, manifest);
  }
  return { written, skipped };
}
