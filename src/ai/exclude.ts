/** What is never sent. These rules are fixed: no option or setting changes them. */

const LOCKFILES = new Set(
  [
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "bun.lockb",
    "deno.lock",
    "Cargo.lock",
    "poetry.lock",
    "uv.lock",
    "Pipfile.lock",
    "composer.lock",
    "Gemfile.lock",
    "go.sum",
    "go.work.sum",
    "packages.lock.json",
    "gradle.lockfile",
    "flake.lock",
    "pubspec.lock",
    "Podfile.lock",
    "mix.lock",
  ].map((n) => n.toLowerCase())
);

/** `.env*` in any segment of the path, `.env.example` included. */
export const isEnvPath = (file: string): boolean => file.split("/").some((s) => s.toLowerCase().startsWith(".env"));

export const isLockfile = (file: string): boolean => LOCKFILES.has(file.slice(file.lastIndexOf("/") + 1).toLowerCase());
