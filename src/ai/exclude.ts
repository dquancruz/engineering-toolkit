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

/** Files that hold secrets, matched without case against every segment of a path. */
const SENSITIVE = [
  /^\.env/, // .env, .env.local, .env.example, .envrc
  /\.env$/,
  /\.env\./,
  /\.(pem|key|p12|pfx)$/,
  /^id_(rsa|ed25519)/,
  /^\.(npmrc|pypirc)$/,
  /^credentials.*\.json$/,
];

/** Neither the content nor the name of these files is sent. */
export const isSensitivePath = (file: string): boolean =>
  file.split("/").some((segment) => SENSITIVE.some((re) => re.test(segment.toLowerCase())));

export const isLockfile = (file: string): boolean => LOCKFILES.has(file.slice(file.lastIndexOf("/") + 1).toLowerCase());
