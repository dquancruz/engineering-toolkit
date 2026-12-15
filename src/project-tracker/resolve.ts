import { UsageError } from "../errors.js";
import { runGit } from "../git/exec.js";
import type { ProjectSummary } from "./client.js";

/** `owner/repo` (lower case) of a GitHub URL in https, ssh or scp form; null for anything else. */
export function githubSlug(url: string): string | null {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?(?:www\.)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i.exec(
    url.trim()
  );
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** GitHub slugs of the remotes of the repository at `cwd` (origin first). Empty outside a repository. */
export function remoteSlugs(cwd: string): string[] {
  const r = runGit(cwd, ["remote", "-v"]);
  if (!r.ok) return [];
  const rows = r.stdout
    .split("\n")
    .map((line) => line.split(/\s+/))
    .filter((cols) => cols.length >= 2)
    .sort((a, b) => Number(b[0] === "origin") - Number(a[0] === "origin"));
  const slugs = rows.map((cols) => githubSlug(cols[1]!)).filter((s): s is string => s !== null);
  return [...new Set(slugs)];
}

/**
 * The project the command is about: --project (slug, id or a unique part of the name), or else the one
 * whose "repo" link points to a GitHub remote of the current repository.
 */
export function resolveProject(projects: ProjectSummary[], flag: string | undefined, cwd: string): ProjectSummary {
  if (flag !== undefined) {
    const wanted = flag.trim().toLowerCase();
    const exact = projects.find((p) => p.slug === wanted || p.id === wanted || p.name.toLowerCase() === wanted);
    if (exact) return exact;
    const partial = projects.filter((p) => p.name.toLowerCase().includes(wanted) || p.slug.includes(wanted));
    if (partial.length === 1) return partial[0]!;
    if (partial.length > 1) {
      throw new UsageError(`"${flag}" matches ${partial.length} projects: ${partial.map((p) => p.slug).join(", ")}. Use the slug.`);
    }
    throw new UsageError(`No project "${flag}". See "engkit project list".`);
  }

  const slugs = remoteSlugs(cwd);
  if (slugs.length === 0) {
    throw new UsageError('Use --project <slug>: this folder is not a git repository with a GitHub remote.');
  }
  const matches = projects.filter((p) => p.links.some((l) => l.kind === "repo" && slugs.includes(githubSlug(l.url) ?? "")));
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    throw new UsageError(`More than one project links ${slugs[0]}: ${matches.map((p) => p.slug).join(", ")}. Use --project.`);
  }
  throw new UsageError(
    `No project has a "repo" link to ${slugs.join(" or ")}. Add the link in Project Tracker or use --project <slug>.`
  );
}
