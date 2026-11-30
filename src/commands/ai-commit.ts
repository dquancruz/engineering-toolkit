import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectChanges } from "../ai/diff.js";
import { conventionalProblem } from "../ai/output.js";
import { changeSections, envValues } from "../ai/payload.js";
import { SUBJECT_SAMPLE, commitSystem, subjectSection } from "../ai/prompts.js";
import { EXIT_BLOCKED, EXIT_OK, EXIT_USAGE, Stop, send, withSession, type AiDeps, type AiOptions } from "../ai/session.js";
import { runGit } from "../git/exec.js";
import type { Lang } from "../i18n/index.js";

/** Changes when the index or HEAD change, so a message is never committed over something else. */
function fingerprint(root: string): string {
  const head = runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"]).stdout;
  const index = runGit(root, ["diff", "--cached", "--raw", "-z", "--no-abbrev", "--no-renames", "--"]);
  if (!index.ok) throw new Stop(EXIT_USAGE, `error: git diff failed: ${index.stderr}`);
  return `${head}\n${index.stdout}`;
}

/**
 * `git commit` with `message`; with `edit`, the editor opens first. Hooks run as usual.
 * git writes to stderr, so stdout carries only the message.
 */
function commit(root: string, message: string, edit: boolean, env: NodeJS.ProcessEnv): boolean {
  if (!edit) {
    const r = spawnSync("git", ["-C", root, "commit", "--cleanup=whitespace", "-F", "-"], { input: `${message}\n`, stdio: ["pipe", 2, 2], env });
    return r.status === 0;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "engkit-commit-"));
  try {
    const file = path.join(dir, "COMMIT_EDITMSG");
    fs.writeFileSync(file, `${message}\n`, "utf-8");
    return spawnSync("git", ["-C", root, "commit", "--cleanup=strip", "--edit", "-F", file], { stdio: ["inherit", 2, 2], env }).status === 0;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** `engkit ai commit`. Returns the exit code: 0 ok, 1 blocked or failed, 2 not enabled or bad input, 130 cancelled. */
export async function runAiCommit(lang: Lang, options: AiOptions, deps: AiDeps = {}): Promise<number> {
  return withSession(lang, deps, async (session) => {
    const { root, err } = session;
    if (runGit(root, ["ls-files", "--unmerged"]).stdout !== "") throw new Stop(EXIT_USAGE, "error: resolve the merge conflicts first.");

    const before = fingerprint(root);
    const changes = collectChanges(root, ["--cached"], true);
    if (changes.files.length + changes.omitted.length === 0) {
      throw new Stop(
        EXIT_USAGE,
        changes.sensitive.length > 0
          ? "error: only sensitive files (.env, keys, credentials) are staged, and they are never sent. Write the message yourself."
          : 'error: nothing is staged. Stage your changes with "git add" first.'
      );
    }

    const language = session.config.language ?? "auto";
    const log = runGit(root, ["log", "--no-merges", `-${SUBJECT_SAMPLE}`, "--format=%s"]);
    const subjects = language === "auto" && log.ok ? log.stdout.split("\n").filter(Boolean) : [];

    const message = await send(session, {
      command: "commit",
      system: commitSystem(language, subjects.length > 0),
      sections: [...subjectSection(subjects), ...changeSections(changes)],
      changes,
      envValues: envValues(root, session.cwd, changes),
      options,
    });
    if (message === null) return EXIT_OK;

    session.out(`${message}\n`);
    const problem = conventionalProblem(message);
    if (problem !== null) throw new Stop(EXIT_BLOCKED, `error: this is not a Conventional Commit (${problem}), so no commit is offered.`);

    // --yes skips only the question before sending: a commit always needs a person.
    if (!session.isTTY) {
      err("Not committed: confirming a commit needs a terminal.\n");
      return EXIT_OK;
    }
    const asker = session.asker();
    if (!session.stdoutIsTTY) asker.note(message, "Commit message");
    const choice = await asker.select({
      message: "Commit with this message?",
      options: [
        { value: "commit", label: "Commit" },
        { value: "edit", label: "Edit it in the git editor, then commit" },
        { value: "cancel", label: "Do not commit" },
      ],
      initialValue: "cancel",
    });
    if (choice !== "commit" && choice !== "edit") {
      err("Not committed.\n");
      return EXIT_OK;
    }
    if (fingerprint(root) !== before) {
      throw new Stop(EXIT_BLOCKED, "error: the staged changes or HEAD changed since the message was written. Not committed; run the command again.");
    }
    if (!commit(root, message, choice === "edit", session.env)) throw new Stop(EXIT_BLOCKED, "error: git did not create the commit.");
    return EXIT_OK;
  });
}
