import { BASELINE_FILE, applyBaseline, entryFor, notAcceptable, readBaseline, writeBaseline, type BaselineEntry } from "../ai/baseline.js";
import { collectChanges } from "../ai/diff.js";
import { changeSections, envValues, otherKeys, printable, scanPayload, type PayloadFinding } from "../ai/payload.js";
import { EXIT_BLOCKED, EXIT_OK, EXIT_USAGE, Stop, withSession, type AiDeps } from "../ai/session.js";
import type { Lang } from "../i18n/index.js";
import { scanLines } from "../prompt/secrets.js";

export interface BaselineOptions {
  reason: string;
}

const describe = (f: PayloadFinding) => `[${f.label}, line ${f.line}] ${f.kind}: ${f.excerpt}`;

/**
 * `engkit ai baseline add`: accepts the findings of the staged changes, after showing them masked and asking a
 * person. Sends nothing. Returns the exit code: 0 ok, 1 refused or nothing could be added, 2 bad input.
 */
export async function runAiBaselineAdd(lang: Lang, options: BaselineOptions, deps: AiDeps = {}): Promise<number> {
  return withSession(lang, deps, async (session) => {
    const { root, err } = session;
    const reason = options.reason.trim();
    if (reason === "") throw new Stop(EXIT_USAGE, "error: --reason must say why these findings are accepted.");

    const changes = collectChanges(root, ["--cached"], true);
    const env = envValues(root, session.cwd, changes);
    // the reason is written to a file of the repository
    if (scanLines([reason], env).length > 0 || [session.apiKey, ...otherKeys(session.env)].some((key) => key !== undefined && options.reason.includes(key))) {
      throw new Stop(EXIT_USAGE, "error: --reason looks like it contains a secret. Describe it without the value.");
    }

    const baseline = readBaseline(root);
    const { rest } = applyBaseline(scanPayload(changeSections(changes), env, session.apiKey, otherKeys(session.env)), baseline);
    const entries = new Map<string, BaselineEntry>();
    let refused = 0;
    for (const f of rest) {
      const why = notAcceptable(f);
      if (why !== null) {
        refused++;
        err(`refused  ${describe(f)}  (cannot be accepted: ${why})\n`);
        continue;
      }
      const entry = entryFor(f as PayloadFinding & { file: string }, reason);
      err(`finding  ${describe(f)}  ${entry.fingerprint.slice(0, 12)}\n`);
      entries.set(entry.fingerprint, entry);
    }

    if (entries.size === 0) {
      err(rest.length === 0 ? "No new findings in the staged changes: nothing to add.\n" : "Nothing was added.\n");
      return refused > 0 ? EXIT_BLOCKED : EXIT_OK;
    }
    if (!session.isTTY) throw new Stop(EXIT_USAGE, "error: accepting findings needs a terminal. Nothing was added.");
    const yes = await session.asker().confirm({
      message: `Are these ${entries.size} finding(s) safe to send, for the reason "${printable(reason)}"?`,
      initialValue: false,
    });
    if (!yes) throw new Stop(EXIT_BLOCKED, "Nothing was added.");

    writeBaseline(root, [...baseline, ...entries.values()]);
    err(`added    ${entries.size} to ${BASELINE_FILE}. Commit it, and review its changes in the pull request.\n`);
    return refused > 0 ? EXIT_BLOCKED : EXIT_OK;
  });
}
