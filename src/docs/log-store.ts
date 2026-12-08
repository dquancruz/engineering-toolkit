import fs from "node:fs";
import path from "node:path";
import { visibleText } from "../check/text.js";
import { layoutOf, type EngkitConfig } from "../config.js";
import { parseFrontmatter } from "./frontmatter.js";
import { itemFiles } from "./pending-store.js";

/** One entry of the log, from either layout. */
export interface LogEntry {
  date: string;
  title: string;
  owner: string | null;
  verified: string[];
  unverified: string[];
  /** Project-relative file with "/" separators. */
  file: string;
  line: number;
}

type Section = "verified" | "unverified" | null;

/** Which list a heading opens: "No verificado" / "Not verified" first, since it contains the other word. */
function sectionOf(heading: string): Section {
  const h = heading.toLowerCase();
  if (/\bno verificado\b|\bnot verified\b|\bunverified\b/.test(h)) return "unverified";
  if (/\bverificado\b|\bverified\b/.test(h)) return "verified";
  return null;
}

const bullet = (raw: string): string | null => {
  const m = /^\s*[-*]\s+(.*)$/.exec(raw);
  return m ? m[1]!.replace(/<!--.*?-->/g, "").trim() : null;
};

/** Collects the bullets under "Verified" / "Not verified" headings of `lines` (raw and visible, same length). */
function collect(entry: LogEntry, raw: string[], visible: string[], from: number, to: number): void {
  let section: Section = null;
  for (let i = from; i < to; i++) {
    const heading = /^#{2,6}\s+(.*)$/.exec(visible[i] ?? "");
    if (heading) {
      section = sectionOf(heading[1]!);
      continue;
    }
    if (section === null || !(visible[i] ?? "").trim()) continue;
    const owner = /^\s*[-*]\s+owner:\s*(.*)$/.exec(visible[i] ?? "");
    if (owner) continue;
    const text = bullet(raw[i] ?? "");
    // template placeholders are not facts
    if (text && !/^TODO\b/.test(text)) entry[section].push(text);
  }
}

/** Entries of a single log file: `## YYYY-MM-DD` or `## YYYY-MM-DD: title`, an optional `- owner:` line. */
export function parseLogFile(file: string, text: string): LogEntry[] {
  const raw = text.replace(/\r\n/g, "\n").split("\n");
  const visible = visibleText(text).split("\n");
  const fileOwner = parseFrontmatter(text)?.data["owner"];
  const starts: { index: number; date: string; title: string }[] = [];
  visible.forEach((line, i) => {
    const m = /^##\s+(\d{4}-\d{2}-\d{2})\b\s*(?:[:·—–-]\s*)?(.*)$/.exec(line);
    if (m) starts.push({ index: i, date: m[1]!, title: (raw[i] ?? "").replace(/^##\s+\d{4}-\d{2}-\d{2}\b\s*(?:[:·—–-]\s*)?/, "").trim() });
  });
  return starts.map((start, n) => {
    const end = starts[n + 1]?.index ?? raw.length;
    let owner: string | null = null;
    for (let i = start.index + 1; i < end; i++) {
      const m = /^\s*[-*]\s+owner:\s*(.*)$/.exec(visible[i] ?? "");
      if (m) {
        owner = m[1]!.trim() || null;
        break;
      }
      if (/^#{1,6}\s/.test(visible[i] ?? "")) break;
    }
    const entry: LogEntry = {
      date: start.date,
      title: start.title,
      owner: owner ?? (fileOwner === undefined || fileOwner === null ? null : String(fileOwner)),
      verified: [],
      unverified: [],
      file,
      line: start.index + 1,
    };
    collect(entry, raw, visible, start.index + 1, end);
    return entry;
  });
}

/** An entry of the folder layout: `date` and `owner` in the frontmatter, `# title`, then the two lists. */
export function parseLogEntryFile(file: string, text: string): LogEntry | null {
  const fm = parseFrontmatter(text);
  const date = fm?.data["date"];
  const dateText = date instanceof Date ? date.toISOString().slice(0, 10) : String(date ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return null;
  const raw = text.replace(/\r\n/g, "\n").split("\n");
  const visible = visibleText(text).split("\n");
  const titleIndex = visible.findIndex((l) => /^#\s+/.test(l));
  const owner = fm?.data["owner"];
  const entry: LogEntry = {
    date: dateText,
    title: titleIndex === -1 ? "" : (raw[titleIndex] ?? "").replace(/^#\s+/, "").trim(),
    owner: owner === undefined || owner === null || String(owner).trim() === "" ? null : String(owner),
    verified: [],
    unverified: [],
    file,
    line: 1,
  };
  collect(entry, raw, visible, 0, raw.length);
  return entry;
}

/** Every entry of the log, oldest first (entries without a valid date are skipped). */
export function loadLogEntries(cwd: string, config: EngkitConfig): LogEntry[] {
  const where = config.paths?.log;
  if (!where) return [];
  let entries: LogEntry[];
  if (layoutOf(config, "log") === "dir") {
    entries = itemFiles(cwd, where).flatMap((file) => {
      const entry = parseLogEntryFile(file, fs.readFileSync(path.join(cwd, file), "utf-8"));
      return entry ? [entry] : [];
    });
  } else {
    const abs = path.join(cwd, where);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return [];
    entries = parseLogFile(where, fs.readFileSync(abs, "utf-8"));
  }
  const stem = (f: string) => f.replace(/\.md$/, "");
  return entries.sort((a, b) => a.date.localeCompare(b.date) || stem(a.file).localeCompare(stem(b.file)) || a.line - b.line);
}
