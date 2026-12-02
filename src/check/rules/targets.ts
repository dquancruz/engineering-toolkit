import { loadConfig } from "../../config.js";
import type { Lang } from "../../i18n/index.js";
import { MANIFEST_FILE, pending, planSync } from "../../targets/sync.js";
import type { Report } from "../types.js";
import fs from "node:fs";
import path from "node:path";

const MESSAGES = {
  create: 'Not generated yet. Run "engkit sync".',
  update: 'Out of date with its source. Run "engkit sync".',
  remove: 'Its source is gone. Run "engkit sync".',
  edited: 'Edited by hand: move the change to its source, then "engkit sync" (it asks before replacing it).',
  kept: 'No longer generated but edited by hand. Run "engkit sync" to stop tracking it.',
} as const;

/** `targets-stale`: the generated files match their sources. Only for projects that use targets. */
export function checkTargets(cwd: string, lang: Lang, report: Report): void {
  if (loadConfig(cwd).targets === undefined && !fs.existsSync(path.join(cwd, MANIFEST_FILE))) return;
  let plan;
  try {
    plan = planSync(cwd, lang);
  } catch (e) {
    report({ rule: "targets-stale", severity: "warning", file: ".", line: null, message: e instanceof Error ? e.message : String(e) });
    return;
  }
  for (const item of pending(plan)) {
    if (item.status === "current") continue;
    report({ rule: "targets-stale", severity: "warning", file: item.file, line: null, message: MESSAGES[item.status] });
  }
}
