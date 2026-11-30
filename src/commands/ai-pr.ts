import { collectChanges } from "../ai/diff.js";
import { parsePullRequest } from "../ai/output.js";
import { changeSections, envValues, printable, type Section } from "../ai/payload.js";
import { SUBJECT_SAMPLE, prSystem, subjectSection } from "../ai/prompts.js";
import { REMOTE, checkTarget, createPullRequest, runGh, type GhRunner, type Target } from "../ai/pull-request.js";
import { EXIT_OK, EXIT_USAGE, Stop, send, withSession, type AiDeps, type AiOptions, type Session } from "../ai/session.js";
import { AiError } from "../ai/client.js";
import { isCommit, runGit } from "../git/exec.js";
import type { Lang } from "../i18n/index.js";
import { readCommits } from "./changelog.js";

export interface AiPrOptions extends AiOptions {
  base?: string;
  /** Send the diff too, with the same exclusions and limit. */
  withDiff?: boolean;
  create?: boolean;
}

export interface AiPrDeps extends AiDeps {
  gh?: GhRunner;
}

/** `--base`, then `ai.baseBranch`, then the default branch of the remote, then main or master. */
function resolveBase(session: Session, flag: string | undefined): string {
  const given = flag ?? session.config.baseBranch;
  if (given !== undefined) {
    if (!isCommit(session.root, given)) throw new Stop(EXIT_USAGE, `error: the base "${printable(given)}" is not a commit or branch.`);
    return given;
  }
  const remoteDefault = runGit(session.root, ["symbolic-ref", "--quiet", "--short", `refs/remotes/${REMOTE}/HEAD`]).stdout.trim();
  const found = [remoteDefault, "main", "master"].find((ref) => ref !== "" && isCommit(session.root, ref));
  if (found === undefined) throw new Stop(EXIT_USAGE, 'error: no base branch found. Use --base <ref> or "ai.baseBranch" in .engkit.json.');
  return found;
}

/** `engkit ai pr`. Returns the exit code: 0 ok, 1 blocked or failed, 2 not enabled or bad input, 130 cancelled. */
export async function runAiPr(lang: Lang, options: AiPrOptions, deps: AiPrDeps = {}): Promise<number> {
  return withSession(lang, deps, async (session) => {
    const { root } = session;
    const gh = deps.gh ?? runGh;
    if (runGit(root, ["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true") {
      throw new Stop(EXIT_USAGE, "error: this is a shallow clone, so commits would be missing. Fetch the full history first.");
    }
    const requested = resolveBase(session, options.base);
    // The pull request is compared with the branch on the remote, which a local base may be behind.
    const tracked = `refs/remotes/${REMOTE}/${requested.replace(/^refs\/heads\//, "")}`;
    const base = options.create && isCommit(root, tracked) ? tracked : requested;
    if (!isCommit(root, "HEAD")) throw new Stop(EXIT_USAGE, "error: there are no commits yet.");
    if (!runGit(root, ["merge-base", base, "HEAD"]).ok) throw new Stop(EXIT_USAGE, `error: "${printable(requested)}" has no history in common with HEAD.`);

    const commits = readCommits(root, `${base}..HEAD`);
    if (commits === null) throw new Stop(EXIT_USAGE, "error: git log failed.");
    if (commits.length === 0) throw new Stop(EXIT_USAGE, `error: there are no commits between "${printable(requested)}" and HEAD.`);

    const changes = collectChanges(root, [`${base}...HEAD`], options.withDiff === true);
    const language = session.config.language ?? "auto";
    const log = runGit(root, ["log", "--no-merges", `-${SUBJECT_SAMPLE}`, "--format=%s", "--end-of-options", base, "--"]);
    const subjects = language === "auto" && log.ok ? log.stdout.split("\n").filter(Boolean) : [];
    const branch = runGit(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]).stdout.trim();

    const sections: Section[] = [
      ...subjectSection(subjects),
      { title: "Branches", label: "branch names", text: `${branch === "" ? "(detached HEAD)" : branch} into ${requested}` },
      ...commits.map((c) => ({
        title: "Commits of the branch, oldest first",
        label: `message of commit ${c.sha.slice(0, 7)}`,
        text: `--- commit\n${c.message.trim()}`,
      })),
      ...changeSections(changes),
    ];

    let target: Target | undefined;
    const answer = await send(session, {
      command: "pr",
      system: prSystem(language, subjects.length > 0, options.withDiff === true),
      sections,
      changes,
      envValues: envValues(root, session.cwd, changes),
      options,
      ...(options.create
        ? {
            preflight: () => {
              target = checkTarget(session, requested, gh);
            },
          }
        : {}),
    });
    if (answer === null) return EXIT_OK;

    const text = parsePullRequest(answer);
    if (text === null) throw new AiError("the answer does not have a title and a description.");
    session.out(`${text.title}\n\n${text.body}\n`);
    if (target !== undefined) await createPullRequest(session, target, text, gh);
    return EXIT_OK;
  });
}
