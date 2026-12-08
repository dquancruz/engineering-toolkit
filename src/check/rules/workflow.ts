import { isTodoOrEmpty } from "../../docs/adr.js";
import { readSpec } from "../../commands/spec.js";
import { specStaleDays } from "../../config.js";
import type { Project } from "../project.js";
import { fieldLine, isRealDate } from "../text.js";
import type { Report } from "../types.js";

/** `spec-stale` (warning): a spec is temporary; one older than `specs.staleDays` was probably forgotten. */
export function checkSpecs(project: Project, report: Report, today: string): void {
  const limit = specStaleDays(project.config);
  for (const doc of project.specs) {
    const spec = readSpec(doc.file, doc.text, today);
    if (spec.ageDays === null) {
      report({
        rule: "spec-stale",
        severity: "warning",
        file: doc.file,
        line: fieldLine(doc.text, "date"),
        message: 'No valid "date" in the frontmatter, so its age is unknown.',
      });
    } else if (spec.ageDays > limit) {
      report({
        rule: "spec-stale",
        severity: "warning",
        file: doc.file,
        line: fieldLine(doc.text, "date"),
        message: `Open for ${spec.ageDays} days (more than ${limit}). Finish it and run "engkit spec close ${spec.slug}", or split it.`,
      });
    }
  }
}

/** `log-entry`: in the folder layout each entry has a real `date` (error) and an `owner` (warning). */
export function checkLogEntries(project: Project, report: Report): void {
  for (const doc of project.logEntries) {
    if (!doc.fm) {
      report({ rule: "log-entry", file: doc.file, line: 1, message: "Missing or invalid YAML frontmatter (date, owner)." });
      continue;
    }
    const date = doc.fm.data["date"];
    if (typeof date !== "string" || !isRealDate(date.trim())) {
      report({ rule: "log-entry", file: doc.file, line: fieldLine(doc.text, "date"), message: `"date" must be a real date in YYYY-MM-DD format (found: ${date === undefined || date === null ? "nothing" : String(date)}).` });
    }
    if (isTodoOrEmpty(doc.fm.data["owner"])) {
      report({ rule: "log-entry", severity: "warning", file: doc.file, line: fieldLine(doc.text, "owner"), message: '"owner" is missing or TODO.' });
    }
  }
}
