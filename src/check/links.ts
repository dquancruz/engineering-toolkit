import { parsePendingEntries } from "../docs/pending.js";
import { parsePendingFile } from "../docs/pending-store.js";
import type { Project } from "./project.js";
import { str } from "./project.js";
import { visibleText } from "./text.js";

/** ADR id -> status. */
export const adrStatuses = (project: Project): Map<string, string | null> =>
  new Map(project.adrs.map((a) => [`ADR-${String(a.number).padStart(4, "0")}`, str(a.fm?.data["status"])]));

/** IDs of the sources register, or null when the project has none. */
export const sourceIds = (project: Project): Set<string> | null =>
  project.sources ? new Set(project.sources.entries.map((e) => e.id)) : null;

/** The pending items that exist now, with their status (in the folder layout every item is open). */
export function pendingStatuses(project: Project): { id: string; status: string | null }[] {
  if (project.pendingLayout === "dir") return project.pendingItems.map((d) => ({ id: parsePendingFile(d.file, d.text).id, status: "open" }));
  const pending = project.docs.find((d) => d.key === "pending");
  return pending
    ? parsePendingEntries(visibleText(pending.text)).map((e) => ({ id: e.id, status: e.fields["status"]?.value ?? null }))
    : [];
}

/** Pending items that exist now, plus those closed (deleted) whose ID is in git history: references to them stay valid. */
export const allQuestions = (project: Project): Set<string> =>
  new Set([...pendingStatuses(project).map((e) => e.id), ...project.closedPendingIds()]);

export const openQuestions = (project: Project): Set<string> =>
  new Set(pendingStatuses(project).filter((e) => e.status === "open").map((e) => e.id));
