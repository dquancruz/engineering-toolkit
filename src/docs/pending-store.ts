import fs from "node:fs";
import path from "node:path";
import { deletedFiles, fileHistory, filesAtHead, gitState, showAt } from "../check/git.js";
import { visibleText } from "../check/text.js";
import { layoutOf, type EngkitConfig, type Layout } from "../config.js";
import { parseFrontmatter } from "./frontmatter.js";
import { parsePendingEntries } from "./pending.js";

/** One pending item, from either layout. */
export interface PendingItem {
  id: string;
  title: string;
  type: string | null;
  /** In the folder layout an item that exists is open (closing deletes it). */
  status: string | null;
  owner: string | null;
  date: string | null;
  /** Project-relative file with "/" separators. */
  file: string;
  /** Line of the heading (single file) or 1 (folder). */
  line: number;
}

/** IDs of the folder layout: `P-` and the slug of the title. */
export const PENDING_SLUG_ID = /^P-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** References to pending items in a text: numbered IDs, plus slug IDs in the folder layout. */
export function pendingRefPattern(layout: Layout): RegExp {
  return layout === "dir" ? /\bP-[a-z0-9]+(?:-[a-z0-9]+)*\b/g : /\bP-\d{2,}\b/g;
}

/** Markdown files of a folder layout, sorted (README.md and files starting with "." or "_" are not items). */
export function itemFiles(cwd: string, dir: string): string[] {
  const abs = path.join(cwd, dir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return [];
  return fs
    .readdirSync(abs)
    .filter((name) => name.endsWith(".md") && !/^[._]/.test(name) && name.toLowerCase() !== "readme.md")
    .sort()
    .map((name) => path.posix.join(dir, name));
}

const text = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/** Title of `# P-x: title` (or the whole heading). */
export function headingTitle(body: string): string {
  const m = /^#\s+(.*)$/m.exec(visibleText(body));
  if (!m) return "";
  return m[1]!.replace(/^P-[A-Za-z0-9-]+\s*:\s*/, "").trim();
}

/** A pending item of the folder layout. The ID comes from the file name when the frontmatter has none. */
export function parsePendingFile(file: string, content: string): PendingItem {
  const fm = parseFrontmatter(content);
  const data = fm?.data ?? {};
  return {
    id: text(data["id"]) ?? `P-${path.posix.basename(file, ".md")}`,
    title: headingTitle(content),
    type: text(data["type"]),
    status: "open",
    owner: text(data["owner"]),
    date: text(data["date"]),
    file,
    line: 1,
  };
}

/** Every pending item of the project (none when `paths.pending` is not configured or missing). */
export function loadPendingItems(cwd: string, config: EngkitConfig): PendingItem[] {
  const where = config.paths?.pending;
  if (!where) return [];
  if (layoutOf(config, "pending") === "dir") {
    return itemFiles(cwd, where).map((file) => parsePendingFile(file, fs.readFileSync(path.join(cwd, file), "utf-8")));
  }
  const abs = path.join(cwd, where);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return [];
  return parsePendingEntries(visibleText(fs.readFileSync(abs, "utf-8"))).map((e) => ({
    id: e.id,
    title: e.title,
    type: e.fields["type"]?.value ?? null,
    status: e.fields["status"]?.value ?? null,
    owner: e.fields["owner"]?.value ?? null,
    date: e.fields["date"]?.value ?? null,
    file: where,
    line: e.line,
  }));
}

/** The IDs of every committed version of a single pending file. */
function addFileHistory(cwd: string, file: string, ids: Set<string>): void {
  for (const version of fileHistory(cwd, file)) {
    const old = showAt(cwd, version.sha, version.path);
    if (old !== null) for (const e of parsePendingEntries(visibleText(old))) ids.add(e.id);
  }
}

/**
 * IDs of pending items that existed in git history (closed ones included), so references to a closed item
 * stay valid. Null when git cannot tell (no repository or no git); a shallow clone gives what it has.
 */
export function historicalPendingIds(cwd: string, config: EngkitConfig): Set<string> | null {
  const where = config.paths?.pending;
  if (!where || !gitState(cwd).available) return null;
  const ids = new Set<string>();
  if (layoutOf(config, "pending") === "dir") {
    for (const del of deletedFiles(cwd, where)) {
      if (!del.path.endsWith(".md")) continue;
      const old = showAt(cwd, `${del.sha}^`, del.path);
      if (old !== null) ids.add(parsePendingFile(del.path, old).id);
    }
    // closed but not committed yet: still in the last commit
    for (const file of filesAtHead(cwd, where)) {
      if (!file.endsWith(".md") || fs.existsSync(path.join(cwd, file))) continue;
      const old = showAt(cwd, "HEAD", file);
      if (old !== null) ids.add(parsePendingFile(file, old).id);
    }
    // the single file used before "engkit layout migrate"
    const previous = config.layout?.previous?.pending;
    if (previous) addFileHistory(cwd, previous, ids);
    return ids;
  }
  addFileHistory(cwd, where, ids);
  return ids;
}
