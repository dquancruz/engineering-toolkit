import fs from "node:fs";
import path from "node:path";
import { unifiedDiff } from "../agent/diff.js";
import { CONFIG_FILE, loadConfig } from "../config.js";
import { UsageError } from "../errors.js";
import type { Lang } from "../i18n/index.js";
import { CODEX_TRUST_NOTE } from "../targets/hooks.js";
import { migrateToAgents } from "../targets/migrate.js";
import { applySync, pending, planSync, type AgentName, type Item } from "../targets/sync.js";

export interface SyncOptions {
  cwd?: string;
  /** Show what would change and write nothing. */
  dryRun?: boolean;
  /** Write nothing; exit 1 when something is out of date. */
  check?: boolean;
  /** Move the rules of CLAUDE.md to AGENTS.md first. */
  migrate?: boolean;
  agents?: readonly AgentName[];
  /** Leave out the note about trust in Codex (`init` has already given it). */
  noTrustNote?: boolean;
  interactive?: boolean;
  confirm?: (message: string) => Promise<boolean>;
  out?: (line: string) => void;
}

async function defaultConfirm(message: string): Promise<boolean> {
  const { clackAsker } = await import("../prompt/asker.js");
  return clackAsker().confirm({ message, initialValue: false });
}

const VERB: Record<Item["status"], string> = {
  create: "create",
  update: "update",
  current: "current",
  edited: "edited by hand",
  remove: "remove",
  kept: "no longer generated, kept (edited by hand)",
};

/**
 * `engkit sync`: regenerates the files of each target from their sources. A file edited by hand is replaced
 * only after its diff and a confirmation at a terminal; no flag skips that question.
 * Returns the exit code: 0 done or nothing to do, 1 out of date (--check) or left as it was, 2 bad input.
 */
export async function runSync(lang: Lang, options: SyncOptions = {}): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const out = options.out ?? ((l: string) => console.log(l));
  const interactive = options.interactive ?? (process.stdin.isTTY === true && process.stderr.isTTY === true);
  const confirm = options.confirm ?? defaultConfirm;
  const config = loadConfig(cwd);
  if (!fs.existsSync(path.join(cwd, CONFIG_FILE))) throw new UsageError('The project is not initialized. Run "engkit init" first.');
  const storedLang = config.lang ?? lang;
  const readOnly = options.dryRun === true || options.check === true;
  const agents = options.agents ? { agents: options.agents } : {};

  if (options.migrate) {
    const code = await migrateToAgents(storedLang, { cwd, readOnly, interactive, confirm, out });
    if (code !== 0) return code;
  }

  const plan = planSync(cwd, storedLang, agents);
  for (const w of plan.warnings) out(`warning: ${w}`);
  const changes = pending(plan);
  if (changes.length === 0) {
    if (!readOnly) await applySync(cwd, plan, async () => false);
    out("Everything is up to date.");
    return 0;
  }
  if (readOnly) {
    for (const i of changes) out(`${options.check ? "stale" : "would"}  ${i.file}  (${VERB[i.status]})`);
    return options.check ? 1 : 0;
  }

  const { written, skipped } = await applySync(cwd, plan, async (item) => {
    out(unifiedDiff(item.current ?? "", item.next ?? "", item.file));
    return interactive ? confirm(`${item.file} was edited by hand. Replace it?`) : false;
  });
  for (const i of written) out(`${i.key !== i.file ? "updated" : i.status === "create" ? "created" : i.status === "remove" ? "removed" : "updated"}  ${i.file}`);
  for (const i of skipped) out(`not written  ${i.file}  (${VERB[i.status]}${i.status === "edited" && !interactive ? "; no terminal to confirm" : ""})`);
  if (!options.noTrustNote && written.some((i) => i.file.startsWith(".codex/"))) out(`note: ${CODEX_TRUST_NOTE}`);
  return skipped.some((i) => i.status === "edited") ? 1 : 0;
}
