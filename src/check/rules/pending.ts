import path from "node:path";
import { isTodoOrEmpty } from "../../docs/adr.js";
import { parsePendingEntries } from "../../docs/pending.js";
import { parsePendingFile } from "../../docs/pending-store.js";
import type { Project } from "../project.js";
import { fieldLine, isRealDate, visibleText } from "../text.js";
import type { Report } from "../types.js";

const TYPES = ["review", "question"];
const STATUSES = ["open", "closed"];

/** `pending-entry` (valid fields) and `pending-owner` (every open item has an owner), in either layout. */
export function checkPending(project: Project, report: Report): void {
  if (project.pendingLayout === "dir") {
    checkPendingFolder(project, report);
    return;
  }
  const doc = project.docs.find((d) => d.key === "pending");
  if (!doc) return;

  for (const entry of parsePendingEntries(visibleText(doc.text))) {
    const at = (key: string) => entry.fields[key]?.line ?? entry.line;
    const type = entry.fields["type"]?.value;
    const status = entry.fields["status"]?.value;
    const date = entry.fields["date"]?.value;

    if (!type || !TYPES.includes(type)) {
      report({ rule: "pending-entry", file: doc.file, line: at("type"), message: `${entry.id}: "type" must be ${TYPES.join(" | ")} (found: ${type ?? "nothing"}).` });
    }
    if (!status || !STATUSES.includes(status)) {
      report({ rule: "pending-entry", file: doc.file, line: at("status"), message: `${entry.id}: "status" must be ${STATUSES.join(" | ")} (found: ${status ?? "nothing"}).` });
    }
    if (date !== undefined && !isRealDate(date)) {
      report({ rule: "pending-entry", file: doc.file, line: at("date"), message: `${entry.id}: "date" must be a real date in YYYY-MM-DD format (found: ${date}).` });
    }
    if (status === "open" && isTodoOrEmpty(entry.fields["owner"]?.value)) {
      report({ rule: "pending-owner", file: doc.file, line: at("owner"), message: `${entry.id} is open and has no owner.` });
    }
  }
}

/** Folder layout: one file per item, with `id`, `type`, `owner` and `date` in its frontmatter. Every item is open. */
function checkPendingFolder(project: Project, report: Report): void {
  for (const doc of project.pendingItems) {
    if (!doc.fm) {
      report({ rule: "pending-entry", file: doc.file, line: 1, message: "Missing or invalid YAML frontmatter (id, type, owner, date)." });
      continue;
    }
    const item = parsePendingFile(doc.file, doc.text);
    const stem = path.posix.basename(doc.file, ".md");
    const expected = `P-${stem}`;
    // items moved by "engkit layout migrate" keep their number: P-07 in 07-<slug>.md
    const number = /^P-(\d+)$/.exec(item.id)?.[1];
    const migrated = number !== undefined && (stem === number || stem.startsWith(`${number}-`));
    if (item.id !== expected && !migrated) {
      report({ rule: "unique-id", file: doc.file, line: fieldLine(doc.text, "id"), message: `The id (${item.id}) does not match the file name (${expected}).` });
    }
    if (!item.type || !TYPES.includes(item.type)) {
      report({ rule: "pending-entry", file: doc.file, line: fieldLine(doc.text, "type"), message: `${item.id}: "type" must be ${TYPES.join(" | ")} (found: ${item.type ?? "nothing"}).` });
    }
    if (item.date === null || !isRealDate(item.date)) {
      report({ rule: "pending-entry", file: doc.file, line: fieldLine(doc.text, "date"), message: `${item.id}: "date" must be a real date in YYYY-MM-DD format (found: ${item.date ?? "nothing"}).` });
    }
    if (isTodoOrEmpty(item.owner)) {
      report({ rule: "pending-owner", file: doc.file, line: fieldLine(doc.text, "owner"), message: `${item.id} is open and has no owner.` });
    }
  }
}
