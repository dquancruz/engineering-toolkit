import fs from "node:fs";
import path from "node:path";
import { loadProject } from "../check/project.js";
import { visibleText } from "../check/text.js";
import { docPath, layoutOf, loadConfig } from "../config.js";
import { todayISO, type DocOptions } from "../docs/context.js";
import { parseFrontmatter, setFrontmatterField } from "../docs/frontmatter.js";
import { formatPendingId, nextPendingNumber, parsePendingEntries } from "../docs/pending.js";
import { loadPendingItems, type PendingItem } from "../docs/pending-store.js";
import { UsageError } from "../errors.js";

export interface PendingListOptions {
  cwd?: string;
  /** Also the entries marked closed (single file only: in the folder layout closed items no longer exist). */
  all?: boolean;
  json?: boolean;
}

/** `engkit pending list`: the open pending items, one line each (or JSON). Returns the items listed. */
export function runPendingList(options: PendingListOptions = {}): PendingItem[] {
  const cwd = options.cwd ?? process.cwd();
  const config = loadConfig(cwd);
  const file = docPath(config, "pending");
  if (!fs.existsSync(path.join(cwd, file))) throw new UsageError(`${file} does not exist. Run "engkit init" first.`);
  const items = loadPendingItems(cwd, config).filter((i) => options.all || i.status === "open");
  if (options.json) {
    console.log(JSON.stringify(items, null, 2));
  } else if (items.length === 0) {
    console.log(options.all ? "No pending items." : "No open pending items.");
  } else {
    for (const i of items) {
      const status = options.all && layoutOf(config, "pending") === "file" ? `  ${i.status ?? "?"}` : "";
      console.log(`${i.id}  ${i.type ?? "?"}${status}  ${i.owner ?? "?"}  ${i.date ?? "?"}  ${i.title}  (${i.file}:${i.line})`);
    }
  }
  return items;
}

/** `P-07`, `07` and `7` name the same item in the single file; `P-slug` and `slug` in the folder layout. */
function resolveItem(items: PendingItem[], input: string): PendingItem {
  const raw = input.trim();
  const numberOf = (id: string) => /^P-(\d+)$/i.exec(id)?.[1];
  const wanted = numberOf(raw.toUpperCase().startsWith("P-") ? raw : `P-${raw}`);
  const found = wanted !== undefined
    ? items.find((i) => numberOf(i.id) !== undefined && Number(numberOf(i.id)) === Number(wanted))
    : items.find((i) => i.id === (raw.startsWith("P-") ? raw : `P-${raw}`));
  if (!found) throw new UsageError(`Pending item "${input}" not found. See "engkit pending list".`);
  return found;
}

/** Removes the lines of one `### P-xx` entry, up to the next heading of level 1 to 3. */
function removeEntry(text: string, line: number): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const visible = visibleText(text).split("\n");
  let end = line; // index of the line after the heading
  while (end < lines.length && !/^#{1,3}\s/.test(visible[end] ?? "")) end++;
  const before = lines.slice(0, line - 1);
  while (before.length > 0 && before[before.length - 1]!.trim() === "") before.pop();
  const after = lines.slice(end);
  const out = after.length > 0 ? [...before, "", ...after] : [...before, ""];
  return out.join(eol);
}

export interface PendingCloseOptions extends DocOptions {}

/**
 * `engkit pending close <ID>`: deletes the item (its entry in the single file, its file in the folder layout).
 * The answer is expected in an ADR or the current design; git keeps the history and `check` keeps references valid.
 */
export function runPendingClose(input: string, options: PendingCloseOptions = {}): PendingItem {
  const cwd = options.cwd ?? process.cwd();
  const config = loadConfig(cwd);
  const file = docPath(config, "pending");
  if (!fs.existsSync(path.join(cwd, file))) throw new UsageError(`${file} does not exist. Run "engkit init" first.`);
  const item = resolveItem(loadPendingItems(cwd, config), input);

  if (layoutOf(config, "pending") === "dir") {
    fs.rmSync(path.join(cwd, item.file));
    console.log(`closed  ${item.id}  (deleted ${item.file})`);
  } else {
    const abs = path.join(cwd, file);
    let text = fs.readFileSync(abs, "utf-8");
    const date = options.today ?? todayISO();
    if (parseFrontmatter(text)) {
      // keep the highest number ever given, so a closed number is never given again
      const last = Number(/^P-(\d+)$/.exec(String(parseFrontmatter(text)!.data["last_id"] ?? ""))?.[1] ?? 0);
      const highest = Math.max(last, nextPendingNumber(text) - 1);
      text = setFrontmatterField(text, "last_id", formatPendingId(highest));
      text = setFrontmatterField(text, "date", date);
    }
    text = text.replace(/\d{4}-\d{2}-\d{2}(?=\.? <!-- engkit:date -->)/, date);
    const entry = parsePendingEntries(visibleText(text)).find((e) => e.id === item.id)!;
    fs.writeFileSync(abs, removeEntry(text, entry.line), "utf-8");
    console.log(`closed  ${item.id}  (removed from ${file})`);
  }

  // references stay valid (check reads git history), but they may now be better pointing to the answer
  const project = loadProject(cwd);
  const pattern = new RegExp(`\\b${item.id.replace(/[-]/g, "\\-")}\\b(?!-)`);
  for (const doc of [...project.docs, ...project.adrs, ...project.pendingItems, ...project.specs]) {
    visibleText(doc.text)
      .split("\n")
      .forEach((line, i) => {
        if (pattern.test(line)) console.log(`note: ${doc.file}:${i + 1} still mentions ${item.id}; point it to the ADR or design that answers it if that helps.`);
      });
  }
  if (!project.git.available) {
    console.log(`note: this is not a git repository, so "engkit check" cannot know that ${item.id} existed: references to it will be reported.`);
  }
  console.log("Git keeps its history. Commit the change.");
  return item;
}
