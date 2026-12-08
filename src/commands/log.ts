import fs from "node:fs";
import path from "node:path";
import { CONFIG_FILE, docPath, layoutOf, loadConfig } from "../config.js";
import { slugify } from "../docs/adr.js";
import { resolveOwner, todayISO, type DocOptions } from "../docs/context.js";
import { yamlScalar } from "../docs/frontmatter.js";
import { loadLogEntries, type LogEntry } from "../docs/log-store.js";
import { render } from "../docs/render.js";
import { readTemplate, type Lang } from "../i18n/index.js";
import { UsageError } from "../errors.js";

/** Checks that the log exists with the configured layout. Returns its project-relative path. */
function logPath(cwd: string): { file: string; dir: boolean } {
  const config = loadConfig(cwd);
  const file = docPath(config, "log");
  const abs = path.join(cwd, file);
  const dir = layoutOf(config, "log") === "dir";
  if (!fs.existsSync(abs)) throw new UsageError(`${file} does not exist. Run "engkit init" first.`);
  if (fs.statSync(abs).isDirectory() !== dir) {
    throw new UsageError(`${file} is a ${dir ? "file" : "folder"}, but "layout.log" in ${CONFIG_FILE} is "${dir ? "dir" : "file"}".`);
  }
  return { file, dir };
}

/**
 * `engkit new entrada [title]`: in the single file, appends a dated entry at the end (earlier lines are never
 * touched); in the folder layout, creates `<folder>/<date>-<slug>.md`.
 */
export function runNewLogEntry(title: string | undefined, lang: Lang, options: DocOptions = {}): string {
  const cwd = options.cwd ?? process.cwd();
  const { file, dir } = logPath(cwd);
  const date = options.today ?? todayISO();
  const owner = resolveOwner(options.owner, cwd);
  const heading = (title ?? "").trim();
  const es = lang === "es";

  if (dir) {
    const base = `${date}-${slugify(heading) || (es ? "entrada" : "entry")}`;
    let name = `${base}.md`;
    for (let n = 2; fs.existsSync(path.join(cwd, file, name)); n++) name = `${base}-${n}.md`;
    const entry = path.posix.join(file, name);
    const content = render(readTemplate(lang, "log-entry.md"), {
      date,
      owner_yaml: yamlScalar(owner),
      title: heading || (es ? "TODO: título" : "TODO: title"),
    });
    fs.writeFileSync(path.join(cwd, entry), content, { encoding: "utf-8", flag: "wx" });
    console.log(`created  ${entry}`);
    if (owner === "TODO") console.log('note: no owner found (git config user.name is empty); owner is "TODO". Use --owner "<name>".');
    return entry;
  }

  const abs = path.join(cwd, file);
  const text = fs.readFileSync(abs, "utf-8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = [
    `## ${date}${heading ? `: ${heading}` : ""}`,
    "",
    `- owner: ${owner}`,
    "",
    `### ${es ? "Verificado" : "Verified"}`,
    "",
    `- ${es ? "TODO: qué se comprobó, y cómo o con qué fuente." : "TODO: what was checked, and how or with which source."}`,
    "",
    `### ${es ? "No verificado" : "Unverified"}`,
    "",
    `- ${es ? "TODO: qué se supone o se oyó, y quién lo dijo." : "TODO: what is assumed or was heard, and who said it."}`,
    "",
  ];
  // append only: the existing text is kept byte for byte, so log-append-only stays satisfied
  const separator = text === "" ? "" : text.endsWith("\n") ? eol : eol + eol;
  fs.appendFileSync(abs, separator + lines.join(eol), "utf-8");
  console.log(`added  entry of ${date} to ${file}`);
  if (owner === "TODO") console.log('note: no owner found (git config user.name is empty); owner is "TODO". Use --owner "<name>".');
  return file;
}

/** `30d`, `8w`, `6m` or a date. Returns the first date included (YYYY-MM-DD). */
export function parseSince(value: string, today: string): string {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = /^(\d+)([dwm])$/.exec(v);
  if (!m) throw new UsageError(`Invalid --since "${value}". Use a number of days, weeks or months (30d, 8w, 6m) or a date (YYYY-MM-DD).`);
  const [y, mo, d] = today.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d));
  const n = Number(m[1]);
  if (m[2] === "d") date.setUTCDate(date.getUTCDate() - n);
  if (m[2] === "w") date.setUTCDate(date.getUTCDate() - 7 * n);
  if (m[2] === "m") date.setUTCMonth(date.getUTCMonth() - n);
  return date.toISOString().slice(0, 10);
}

export interface LogOptions {
  cwd?: string;
  /** `30d`, `8w`, `6m` or YYYY-MM-DD (default: 30d). */
  since?: string;
  /** Every entry, whatever its date. */
  all?: boolean;
  json?: boolean;
  today?: string;
}

/** `engkit log`: the entries of the log since a date, short (title, owner and the two lists). */
export function runLog(options: LogOptions = {}): LogEntry[] {
  const cwd = options.cwd ?? process.cwd();
  logPath(cwd);
  const since = options.all ? null : parseSince(options.since ?? "30d", options.today ?? todayISO());
  const entries = loadLogEntries(cwd, loadConfig(cwd)).filter((e) => since === null || e.date >= since);
  if (options.json) {
    console.log(JSON.stringify(entries, null, 2));
    return entries;
  }
  if (entries.length === 0) {
    console.log(since === null ? "The log has no entries." : `No log entries since ${since}.`);
    return entries;
  }
  const out: string[] = [];
  for (const e of entries) {
    out.push(`${e.date}  ${e.owner ?? "?"}  ${e.title || "-"}  (${e.file}${e.line > 1 ? `:${e.line}` : ""})`);
    for (const v of e.verified) out.push(`  verified: ${v}`);
    for (const u of e.unverified) out.push(`  not verified: ${u}`);
  }
  console.log(out.join("\n"));
  return entries;
}
