import { spawnSync } from "node:child_process";
import { runGit } from "../git/exec.js";
import type { PullRequestText } from "./output.js";
import { printable } from "./payload.js";
import { EXIT_BLOCKED, EXIT_USAGE, Stop, type Session } from "./session.js";

/** The remote the pull request is opened on. */
export const REMOTE = "origin";

export interface GhRun {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export type GhRunner = (args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; input?: string }) => GhRun;

export const runGh: GhRunner = (args, options) => {
  const r = spawnSync("gh", args, { encoding: "utf-8", cwd: options.cwd, env: options.env, input: options.input ?? "" });
  return { ok: r.error === undefined && r.status === 0, stdout: r.stdout ?? "", stderr: (r.stderr ?? "").trim() || (r.error?.message ?? "") };
};

export interface Target {
  /** Branch of the pull request, on the remote. */
  head: string;
  base: string;
  /** Local commit the description was written for. */
  sha: string;
}

/** gh runs without prompts (it can never offer to push or fork) and without the Anthropic key. */
function ghEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, ...rest } = env;
  return { ...rest, GH_PROMPT_DISABLED: "1" };
}

/** The commit of `branch` on the remote, or null when the branch is not there. */
function remoteHead(session: Session, branch: string): string | null {
  const ref = `refs/heads/${branch}`;
  const r = runGit(session.root, ["ls-remote", "--heads", REMOTE, ref], { env: { ...session.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 60_000 });
  if (!r.ok) throw new Stop(EXIT_BLOCKED, `error: could not read the branches of "${REMOTE}": ${printable(r.stderr)}`);
  const line = r.stdout.split("\n").find((l) => l.split("\t")[1] === ref);
  return line?.split("\t")[0] ?? null;
}

function checkPushed(session: Session, target: Target): void {
  const sha = remoteHead(session, target.head);
  const never = "engkit never pushes.";
  if (sha === null) {
    throw new Stop(
      EXIT_BLOCKED,
      `error: the branch "${target.head}" is not on "${REMOTE}". Push it yourself (git push -u ${REMOTE} ${target.head}) and run this again; ${never}`
    );
  }
  if (sha !== target.sha) {
    throw new Stop(
      EXIT_BLOCKED,
      `error: "${target.head}" on "${REMOTE}" is not at your current commit. Push (or pull) first so the description matches the pull request; ${never}`
    );
  }
}

/** Everything that would make `gh pr create` fail or ask, checked before anything is sent to the API. */
export function checkTarget(session: Session, base: string, gh: GhRunner): Target {
  if (!session.isTTY) throw new Stop(EXIT_USAGE, "error: --create needs a terminal, to confirm before the pull request is created.");
  const { root } = session;
  const head = runGit(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]).stdout.trim();
  if (head === "") throw new Stop(EXIT_USAGE, "error: --create needs a branch (HEAD is detached).");
  if (!runGit(root, ["remote", "get-url", REMOTE]).ok) throw new Stop(EXIT_USAGE, `error: --create needs a remote called "${REMOTE}".`);
  const baseName = base.replace(/^(refs\/remotes\/)?origin\//, "").replace(/^refs\/heads\//, "");
  if (head === baseName) throw new Stop(EXIT_USAGE, `error: you are on the base branch "${baseName}".`);

  const target = { head, base: baseName, sha: runGit(root, ["rev-parse", "HEAD"]).stdout.trim() };
  checkPushed(session, target);
  if (remoteHead(session, baseName) === null) throw new Stop(EXIT_USAGE, `error: the base "${baseName}" is not a branch of "${REMOTE}".`);

  const list = gh(["pr", "list", "--head", head, "--state", "open", "--json", "url"], { cwd: root, env: ghEnv(session.env) });
  if (!list.ok) throw new Stop(EXIT_BLOCKED, `error: gh could not list pull requests (is it installed and logged in?): ${printable(list.stderr)}`);
  if (list.stdout.trim() !== "[]") {
    throw new Stop(EXIT_BLOCKED, `error: there is already an open pull request for "${head}", or gh answered something unexpected: ${printable(list.stdout.trim())}`);
  }
  return target;
}

/** Asks (default: no) and creates the pull request. `--yes` does not reach this question. */
export async function createPullRequest(session: Session, target: Target, text: PullRequestText, gh: GhRunner): Promise<void> {
  const asker = session.asker();
  if (!session.stdoutIsTTY) asker.note(`${text.title}\n\n${text.body}`, "Pull request");
  const yes = await asker.confirm({ message: `Create this pull request (${target.head} into ${target.base})?`, initialValue: false });
  if (!yes) {
    session.err("No pull request was created.\n");
    return;
  }
  if (runGit(session.root, ["rev-parse", "HEAD"]).stdout.trim() !== target.sha) {
    throw new Stop(EXIT_BLOCKED, "error: HEAD changed since the description was written. No pull request was created.");
  }
  checkPushed(session, target);
  // --head tells gh to skip any push or fork.
  const r = gh(["pr", "create", "--base", target.base, "--head", target.head, "--title", text.title, "--body-file", "-"], {
    cwd: session.root,
    env: ghEnv(session.env),
    input: `${text.body}\n`,
  });
  if (!r.ok) throw new Stop(EXIT_BLOCKED, `error: gh could not create the pull request: ${printable(r.stderr)}`);
  session.err(`created  ${printable(r.stdout.trim())}\n`);
}
