import { CONFIG_FILE, type CheckException } from "../config.js";
import { shortSha } from "./git.js";
import type { Report } from "./types.js";

/** A change found in history that a rule does not allow. */
export interface HistoryViolation {
  rule: CheckException["rule"];
  file: string;
  line: number | null;
  message: string;
  /** Full id of the commit that made the change (none for a change still in the working tree). */
  sha: string | null;
}

/**
 * The exceptions of `.engkit.json` for one run of `check`. A violation that matches an entry (rule, file and the
 * commit that made the change) is reported as an `exception` warning instead, with the reason, so it stays visible.
 * Only committed changes can be excepted: history cannot be fixed without rewriting it, everything else can.
 */
export class Exceptions {
  private readonly used = new Set<number>();

  constructor(private readonly list: readonly CheckException[]) {}

  /** Reports the violation, as an error (or the given severity) or as an `exception` warning. Returns whether it was excepted. */
  report(v: HistoryViolation, report: Report, severity: "error" | "warning" = "error"): boolean {
    const index = v.sha === null ? -1 : this.list.findIndex((e) => e.rule === v.rule && e.file === v.file && v.sha!.startsWith(e.commit));
    if (index === -1) {
      report({ rule: v.rule, severity, file: v.file, line: v.line, message: v.message });
      return false;
    }
    this.used.add(index);
    const entry = this.list[index]!;
    report({
      rule: "exception",
      severity: "warning",
      file: v.file,
      line: v.line,
      message: `${v.rule} excepted for commit ${shortSha(v.sha!)} in ${CONFIG_FILE} (exceptions[${index}]): ${entry.reason}. Finding: ${v.message}`,
    });
    return true;
  }

  /** `exception-unused` (warning): entries that matched nothing, so they do not linger after the history changes. */
  reportUnused(report: Report): void {
    this.list.forEach((e, index) => {
      if (this.used.has(index)) return;
      report({
        rule: "exception-unused",
        severity: "warning",
        file: CONFIG_FILE,
        line: null,
        message: `exceptions[${index}] (${e.rule}, ${e.file}, commit ${e.commit}) matches no finding: the commit is not in the history, it did not change that file, or the change is allowed. Remove the entry.`,
      });
    });
  }
}
