import fs from "node:fs";
import path from "node:path";
import { visibleText } from "../check/text.js";
import { CONFIG_FILE, LAYOUT_DOCS, docPath, layoutOf, loadConfig, updateConfigFile, type LayoutDoc } from "../config.js";
import { slugify } from "../docs/adr.js";
import { todayISO } from "../docs/context.js";
import { DIR_PATHS, relativeLink } from "../docs/files.js";
import { yamlScalar } from "../docs/frontmatter.js";
import { parseLogFile } from "../docs/log-store.js";
import { parseRegister } from "../docs/register.js";
import { UsageError } from "../errors.js";
import { DEFAULT_LANG, type Lang } from "../i18n/index.js";

export interface MigrateOptions {
  cwd?: string;
  dryRun?: boolean;
  today?: string;
}

interface NewFile {
  file: string;
  content: string;
}

/** Lines of the section that starts at `start` (0-based), up to the next heading matched by `stop`. */
function sectionLines(lines: string[], visible: string[], start: number, stop: RegExp): string[] {
  let end = start + 1;
  while (end < lines.length && !stop.test(visible[end] ?? "")) end++;
  return lines.slice(start + 1, end);
}

/** Without blank lines at the ends, and never two in a row (removed field lines leave gaps). */
const trimBlank = (lines: string[]) => {
  const out = lines.filter((l, i) => !(l.trim() === "" && i > 0 && lines[i - 1]!.trim() === ""));
  while (out.length > 0 && out[0]!.trim() === "") out.shift();
  while (out.length > 0 && out[out.length - 1]!.trim() === "") out.pop();
  return out;
};

const frontmatter = (fields: [string, string][]) => `---\n${fields.map(([k, v]) => (v === "" ? `${k}:` : `${k}: ${yamlScalar(v)}`)).join("\n")}\n---\n`;

/** One file per open entry of the pending file; closed entries are left out (git keeps them). */
function pendingFiles(file: string, text: string, dir: string, today: string, out: (l: string) => void): NewFile[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const visible = visibleText(text).split("\n");
  const files: NewFile[] = [];
  for (const entry of parseRegister(text, "P")) {
    const field = (k: string) => entry.fields[k]?.value ?? "";
    if (field("status") === "closed") {
      out(`drop  ${entry.id} (closed; git keeps it in the history of ${file})`);
      continue;
    }
    const number = /^P-(\d+)$/.exec(entry.id)![1]!;
    const slug = slugify(entry.title);
    const name = `${number}${slug ? `-${slug}` : ""}.md`;
    const fieldLines = new Set(Object.values(entry.fields).map((f) => f.line - 1));
    const body = trimBlank(
      sectionLines(lines, visible, entry.line - 1, /^#{1,3}\s/).filter((_, i) => !fieldLines.has(entry.line + i))
    );
    const content =
      frontmatter([
        ["id", entry.id],
        ["type", field("type") || "question"],
        ["owner", field("owner") || "TODO"],
        ["date", field("date") || today],
      ]) + `\n# ${entry.id}: ${entry.title || "TODO"}\n\n${body.length > 0 ? `${body.join("\n")}\n` : ""}`;
    files.push({ file: path.posix.join(dir, name), content });
  }
  return files;
}

/** One file per entry of the log, with its date and owner in the frontmatter and its lists one level up. */
function logFiles(file: string, text: string, dir: string, lang: Lang): NewFile[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const visible = visibleText(text).split("\n");
  const used = new Set<string>();
  const dateHeading = /^##\s+\d{4}-\d{2}-\d{2}\b/;
  return parseLogFile(file, text).map((entry) => {
    const body = trimBlank(
      sectionLines(lines, visible, entry.line - 1, dateHeading)
        .filter((l) => !/^\s*[-*]\s+owner:/.test(l))
        .map((l) => l.replace(/^###(#*)\s/, "##$1 "))
    );
    const base = `${entry.date}-${slugify(entry.title) || (lang === "es" ? "entrada" : "entry")}`;
    let name = `${base}.md`;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}.md`;
    used.add(name);
    const title = entry.title || (lang === "es" ? `Entrada del ${entry.date}` : `Entry of ${entry.date}`);
    const content =
      frontmatter([
        ["date", entry.date],
        ["owner", entry.owner ?? "TODO"],
      ]) + `\n# ${title}\n\n${body.length > 0 ? `${body.join("\n")}\n` : ""}`;
    return { file: path.posix.join(dir, name), content };
  });
}

/**
 * `engkit layout migrate`: moves the pending items and the log from one file each to the folder layout
 * (one file per open item and per entry), deletes the single files, updates `.engkit.json` and the links of
 * CLAUDE.md and AGENTS.md. Pending items keep their numbers; closed ones are left out. Returns the exit code.
 */
export function runLayoutMigrate(options: MigrateOptions = {}): number {
  const cwd = options.cwd ?? process.cwd();
  const dryRun = options.dryRun === true;
  const out = (line: string) => console.log(dryRun ? `would ${line}` : line);
  const config = loadConfig(cwd);
  if (!fs.existsSync(path.join(cwd, CONFIG_FILE)) || !config.paths) throw new UsageError('The project is not initialized. Run "engkit init" first.');
  const lang = config.lang ?? DEFAULT_LANG;
  const today = options.today ?? todayISO();

  const todo = LAYOUT_DOCS.filter((doc) => layoutOf(config, doc) === "file");
  if (todo.length === 0) {
    console.log("Nothing to do: the pending items and the log already use the folder layout.");
    return 0;
  }

  const plan: { doc: LayoutDoc; from: string; to: string; files: NewFile[] }[] = [];
  for (const doc of todo) {
    const from = docPath(config, doc);
    const abs = path.join(cwd, from);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new UsageError(`${from} does not exist or is not a file.`);
    const to = DIR_PATHS[lang][doc];
    const toAbs = path.join(cwd, to);
    if (fs.existsSync(toAbs) && (!fs.statSync(toAbs).isDirectory() || fs.readdirSync(toAbs).length > 0)) {
      throw new UsageError(`${to} already exists and is not an empty folder. Move it away first.`);
    }
    const text = fs.readFileSync(abs, "utf-8");
    const files = doc === "pending" ? pendingFiles(from, text, to, today, out) : logFiles(from, text, to, lang);
    plan.push({ doc, from, to, files });
  }

  for (const step of plan) {
    const abs = path.join(cwd, step.to);
    if (!dryRun) fs.mkdirSync(abs, { recursive: true });
    for (const f of step.files) {
      if (!dryRun) fs.writeFileSync(path.join(cwd, f.file), f.content, { encoding: "utf-8", flag: "wx" });
      out(`create  ${f.file}`);
    }
    if (step.files.length === 0) {
      if (!dryRun) fs.writeFileSync(path.join(abs, ".gitkeep"), "");
      out(`create  ${step.to}/.gitkeep`);
    }
    if (!dryRun) fs.rmSync(path.join(cwd, step.from));
    out(`delete  ${step.from}`);
  }

  // links of the agent rules to the old files now point to the folders
  for (const key of ["claude", "agents"] as const) {
    const file = config.paths[key];
    if (!file || !fs.existsSync(path.join(cwd, file))) continue;
    let text = fs.readFileSync(path.join(cwd, file), "utf-8");
    const before = text;
    for (const step of plan) {
      const oldLink = `](${relativeLink(file, step.from)})`;
      text = text.split(oldLink).join(`](${relativeLink(file, step.to)})`);
    }
    if (text !== before) {
      if (!dryRun) fs.writeFileSync(path.join(cwd, file), text, "utf-8");
      out(`update  ${file}  (links)`);
    }
  }

  if (!dryRun) {
    updateConfigFile(cwd, (raw) => {
      const paths = { ...(raw["paths"] as Record<string, unknown>) };
      const layout = { ...(raw["layout"] as Record<string, unknown> | undefined) };
      const previous = { ...(layout["previous"] as Record<string, unknown> | undefined) };
      for (const step of plan) {
        paths[step.doc] = step.to;
        layout[step.doc] = "dir";
        previous[step.doc] = step.from;
      }
      return { ...raw, paths, layout: { ...layout, previous } };
    });
  }
  out(`update  ${CONFIG_FILE}  (layout: dir; the old files are kept in "layout.previous" so their history still counts)`);
  if (!dryRun) {
    console.log("Review the new files and commit them together with the deletions. Run \"engkit check\" afterwards.");
    const ownerTodo = plan.some((s) => s.files.some((f) => /^owner: TODO$/m.test(f.content)));
    if (ownerTodo) console.log('note: some items have "owner: TODO"; check reports them until they get an owner.');
  }
  return 0;
}
