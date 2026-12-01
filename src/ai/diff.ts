import { runGit } from "../git/exec.js";
import { isLockfile, isSensitivePath } from "./exclude.js";
import { UsageError } from "../errors.js";

export class CollectError extends UsageError {}

export interface ChangedFile {
  path: string;
  /** Set for renames. */
  oldPath?: string;
  added: number;
  deleted: number;
  /** Patch of this file; empty when it was not asked for. */
  patch: string;
}

export interface Changes {
  files: ChangedFile[];
  /** Left out: only the name is sent. */
  omitted: { path: string; reason: "lockfile" | "binary" }[];
  /** Files that hold secrets, left out. Their names are never sent. */
  sensitive: string[];
}

// No external diff tools or text conversions: reading a repository must not run its programs.
const SAFE = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--submodule=short", "-M"];

function git(root: string, args: string[]): string {
  const r = runGit(root, ["--literal-pathspecs", "-c", "core.quotePath=false", ...args]);
  if (!r.ok) throw new CollectError(`git ${args[0]} failed: ${r.stderr}`);
  return r.stdout;
}

interface Stat {
  path: string;
  oldPath?: string;
  added: string;
  deleted: string;
}

/** `--numstat -z`: "a\td\tpath\0", or for renames "a\td\t\0old\0new\0". */
function parseNumstat(text: string): Stat[] {
  const parts = text.split("\0");
  const out: Stat[] = [];
  for (let i = 0; i < parts.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]!);
    if (!m) continue;
    const [, added, deleted, name] = m as unknown as [string, string, string, string];
    if (name !== "") out.push({ path: name, added, deleted });
    else out.push({ oldPath: parts[++i]!, path: parts[++i]!, added, deleted });
  }
  return out;
}

/**
 * The changes selected by `selector` (`["--cached"]` or `["base...HEAD"]`), without sensitive files,
 * lockfiles and binaries.
 */
export function collectChanges(root: string, selector: string[], withPatch: boolean): Changes {
  const stats = parseNumstat(git(root, ["diff", ...SAFE, "--numstat", "-z", ...selector, "--"]));
  const changes: Changes = { files: [], omitted: [], sensitive: [] };
  for (const s of stats) {
    const names = s.oldPath === undefined ? [s.path] : [s.oldPath, s.path];
    if (names.some(isSensitivePath)) {
      changes.sensitive.push(...names);
    } else if (names.some(isLockfile)) {
      changes.omitted.push({ path: s.path, reason: "lockfile" });
    } else if (s.added === "-" || s.deleted === "-") {
      changes.omitted.push({ path: s.path, reason: "binary" });
    } else {
      const patch = withPatch
        ? git(root, ["diff", ...SAFE, "--src-prefix=a/", "--dst-prefix=b/", ...selector, "--", ...names])
        : "";
      // a file forced to text by .gitattributes is still binary
      if (patch.includes("\0")) {
        changes.omitted.push({ path: s.path, reason: "binary" });
        continue;
      }
      changes.files.push({
        path: s.path,
        ...(s.oldPath !== undefined ? { oldPath: s.oldPath } : {}),
        added: Number(s.added),
        deleted: Number(s.deleted),
        patch,
      });
    }
  }
  return changes;
}
