import { SELF_ROOT, evidenceRoots, loadConfig } from "../config.js";
import { CheckSetupError, loadProject } from "../check/project.js";
import { gitState } from "../check/git.js";
import { checkEvidence } from "../check/rules/evidence.js";
import { checkLegacyDocuments, checkLegacyLinks, checkRuleDeleted, checkRulesIndexStale } from "../check/rules/legacy.js";
import { EvidenceReader } from "../legacy/evidence.js";
import { checkDataPlan } from "../check/rules/data.js";
import { checkRebuildPlan, checkTestPlanStale } from "../check/rules/rebuild.js";
import { checkRequirements } from "../check/rules/requirements.js";
import { checkStrangler } from "../check/rules/strangler.js";
import { checkSources } from "../check/rules/sources.js";
import { checkTargets } from "../check/rules/targets.js";
import { todayISO } from "../docs/context.js";
import { checkFrontmatter, checkStatusDates, checkTodoFields } from "../check/rules/documents.js";
import { checkAdrDeleted, checkAdrImmutable, checkLogAppendOnly, gitLimitation } from "../check/rules/history.js";
import { checkUniqueIds } from "../check/rules/ids.js";
import { checkIndexStale } from "../check/rules/index-stale.js";
import { checkPending } from "../check/rules/pending.js";
import { checkLogEntries, checkSpecs } from "../check/rules/workflow.js";
import { checkReferences, checkSupersedeCoherence } from "../check/rules/refs.js";
import { Exceptions } from "../check/exceptions.js";
import type { Finding, Report } from "../check/types.js";
import type { Lang } from "../i18n/index.js";

export { CheckSetupError };

export interface CheckOptions {
  cwd?: string;
  /** Warnings count as errors (for CI). */
  strict?: boolean;
  /** With `strict`, an evidence root that is not available stays a warning. */
  allowUnavailableEvidence?: boolean;
  /** Override "today" (YYYY-MM-DD), used for overdue handovers. */
  today?: string;
}

export interface CheckResult {
  ok: boolean;
  errors: Finding[];
  warnings: Finding[];
  summary: { errors: number; warnings: number; files: number; unverifiedEvidence?: number };
}

/** Runs every rule. Throws CheckSetupError when the project cannot be checked at all. */
export function runCheck(lang: Lang, options: CheckOptions = {}): CheckResult {
  const cwd = options.cwd ?? process.cwd();
  const project = loadProject(cwd);
  const storedLang = loadConfig(cwd).lang ?? lang;
  const findings: Finding[] = [];
  const report: Report = (f) => {
    findings.push({ severity: "error", ...f } as Finding);
  };

  for (const file of project.missing) {
    report({ rule: "missing-doc", severity: "warning", file, line: null, message: "Configured in .engkit.json but not found." });
  }

  checkFrontmatter(project, report);
  checkTodoFields(project, report);
  checkStatusDates(project, report);
  checkUniqueIds(project, report);
  checkReferences(project, report);
  checkSupersedeCoherence(project, report);
  checkPending(project, report);
  checkLogEntries(project, report);
  checkSpecs(project, report, options.today ?? todayISO());
  checkIndexStale(project, storedLang, report);

  let unverified: number | undefined;
  if (project.legacy) {
    let roots;
    try {
      roots = evidenceRoots(cwd);
    } catch (e) {
      throw new CheckSetupError(e instanceof Error ? e.message : String(e));
    }
    checkLegacyDocuments(project.legacy, report);
    checkLegacyLinks(project, project.legacy, [SELF_ROOT, ...Object.keys(roots)], report);
    checkRulesIndexStale(project, project.legacy, storedLang, report);
    unverified = checkEvidence(project.legacy, new EvidenceReader(cwd, roots), report);
  }

  checkSources(project, report);
  checkRequirements(project, report);
  if (project.rebuild) {
    checkRebuildPlan(project, report);
    checkStrangler(project, report, options.today ?? todayISO());
    checkDataPlan(project, report);
    checkTestPlanStale(project, storedLang, report);
  }

  checkTargets(cwd, storedLang, report);

  const git = gitState(cwd);
  const limitation = gitLimitation(git);
  if (limitation) {
    const also = project.legacy ? " The same applies to rule-deleted." : "";
    report({ rule: "git-history", severity: "warning", file: ".", line: null, message: limitation + also });
  }
  const exceptions = new Exceptions(project.config.exceptions ?? []);
  if (git.available) {
    checkAdrImmutable(project, report, exceptions);
    checkLogAppendOnly(project, report, exceptions);
    checkAdrDeleted(project, report, exceptions);
    if (project.legacy) checkRuleDeleted(project, project.legacy, report, exceptions);
    // with incomplete history an entry may only look unused
    if (!git.shallow) exceptions.reportUnused(report);
  }

  if (options.strict) {
    for (const f of findings) {
      if (options.allowUnavailableEvidence && f.rule === "evidence-unavailable") continue;
      // a reviewed exception stays a warning: it is visible, and CI with --strict still passes
      if (f.rule === "exception") continue;
      f.severity = "error";
    }
  }

  const order = (f: Finding) => [f.file, f.line ?? 0, f.rule] as const;
  findings.sort((a, b) => {
    const [fa, la, ra] = order(a);
    const [fb, lb, rb] = order(b);
    return fa.localeCompare(fb) || la - lb || ra.localeCompare(rb);
  });

  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity === "warning");
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      errors: errors.length,
      warnings: warnings.length,
      files: new Set(findings.map((f) => f.file)).size,
      ...(unverified !== undefined ? { unverifiedEvidence: unverified } : {}),
    },
  };
}

export function formatReport(result: CheckResult): string {
  const all = [...result.errors, ...result.warnings].sort((a, b) =>
    a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0) || a.rule.localeCompare(b.rule)
  );
  const lines: string[] = [];
  for (const f of all) {
    const where = f.line === null ? f.file : `${f.file}:${f.line}`;
    lines.push(`${where}  ${f.severity}  [${f.rule}]  ${f.message}`);
  }
  const { errors, warnings, files } = result.summary;
  if (all.length === 0) lines.push("✔ No problems found.");
  else lines.push("", `${errors} error(s), ${warnings} warning(s) in ${files} file(s).`);
  if (result.summary.unverifiedEvidence) {
    lines.push(`${result.summary.unverifiedEvidence} evidence reference(s) were NOT verified.`);
  }
  return lines.join("\n");
}
