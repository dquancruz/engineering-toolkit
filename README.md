# 🧰 Engineering Toolkit

A knowledge base, a CLI (`engkit`), a set of browser utilities and a collection of checklists for software engineering work.

This repository is my **second brain**: notes I reference regularly, a TypeScript CLI that automates repetitive tasks, and checklists that keep quality consistent.

---

## 🎯 Purpose

- Quickly find useful commands and workflows
- Document things I learn over time
- Automate repetitive engineering chores
- Reduce context switching and Googling
- Share reusable references across projects

---

## 📁 Repository Structure

```
engineering-toolkit/
├── src/                        engkit CLI (TypeScript)
│   ├── cli.ts                  entry point (bin)
│   ├── program.ts              command definitions
│   ├── config.ts               .engkit.json
│   ├── i18n/                   es/en support
│   ├── docs/                   frontmatter, ADR and pending helpers
│   ├── check/                  engkit check: project loader, git helpers and rules
│   ├── prompt/                 engkit prompt: checklist parser, warnings, secrets, interactive flow
│   ├── agent/                  agent profile: settings.json merge, diff, install, guard checks
│   ├── targets/                Claude Code, Cursor and Codex: hook files, engkit sync and the migration
│   ├── git/                    git runner and protected branch matching
│   ├── changelog/              Conventional Commits parser, sections and CHANGELOG.md editing
│   ├── env/                    .env variable name reader (never returns values)
│   ├── checklists/             parser of the checklists used by `engkit prompt --checklist`
│   ├── legacy/                 business rules, tests, defects, code evidence and the rule index
│   ├── requirements/           RNF and RES entries and the guided collector
│   ├── rebuild/                slices, strangler and data plans, test plan
│   ├── mock/                   engkit mock: specification, router, data generator, validation and server
│   ├── scaffold/               engkit scaffold: template manifest, files and commands
│   └── commands/               one module per command
├── web/                        developer utilities in the browser (separate package, see web/README.md)
├── templates/                  es/en document templates; agent/ has the guard hook and the Codex rules; team/ the CI workflow of the team profile
├── test/                       vitest tests and fixtures
├── scripts/                    CI helpers: retried installs and the test of the packed install
├── knowledge/                  Reference notes
├── checklists/                 Checklists (es/en); ai-prompt.md is the source of `engkit prompt`
├── CHANGELOG.md                Changes per release, generated with `engkit changelog`
├── ROADMAP.md                  Phases and status
├── COMPATIBILITY.md            What stays stable from 1.0
├── LICENSE, NOTICE             Apache License 2.0
└── README.md
```

---

## 🛠️ `engkit` CLI

Requires **Node.js 22 or newer**, on Linux, Windows or macOS. [COMPATIBILITY.md](COMPATIBILITY.md) says what stays stable from version 1.0.

### Install

The CLI is not published to npm. `dist/` is not versioned, so releases ship a prebuilt tarball.

**Main method: install the tarball from a GitHub Release**

```bash
npm i -g https://github.com/dquancruz/engineering-toolkit/releases/download/v0.18.0/engineering-toolkit-0.18.0.tgz
engkit --help
```

npm may print an `install-scripts` warning about `prepare`; it is harmless because the tarball already contains the built `dist/`. Replace `0.18.0` (in both places) with the version you want. Releases are listed at <https://github.com/dquancruz/engineering-toolkit/releases>. A release is created by pushing a `v*` tag; the workflow in `.github/workflows/release.yml` runs the tests, runs `npm pack`, installs that package in an empty folder to check it and attaches the `.tgz`. The tag must match the version in `package.json`; see [Release cycle](#release-cycle).

**Alternative: clone and link** (for development)

```bash
git clone git@github.com:dquancruz/engineering-toolkit.git
cd engineering-toolkit
npm ci          # also builds dist/ via the prepare script
npm link        # exposes `engkit` on your PATH
engkit --help
```

**Alternative: inside a project**

```bash
npm i github:dquancruz/engineering-toolkit    # not global; `prepare` builds dist/
npx engkit --help
```

**Known problem: `npm i -g github:dquancruz/engineering-toolkit`**

With npm 11.20.0, a global install of *any* git package that has a `prepare` script ends with a dangling symlink and no `engkit` binary: npm blocks dependency install scripts by default (see `npm help install-scripts`), and the global git install flow does not complete. It was reproduced with a minimal package that only has `prepare`, so it is not specific to this repo. Use the release tarball instead.

Development:

```bash
npm test             # builds, then runs vitest
npx tsc --noEmit
npm pack && node scripts/smoke-tarball.mjs ./*.tgz   # installs the package in an empty folder and runs it
```

CI runs the whole suite on Linux (Node 22, 24 and 26), Windows and macOS (Node 24), the smoke test of the packed install on the three, and the web app's tests (see [web/README.md](web/README.md)). Install steps are tried up to 3 times. `test/upgrade.test.ts` checks [projects made with older releases](test/fixtures/upgrade/README.md).

### Release cycle

One phase is one branch and one PR, and each phase ends in a release. There is no separate release PR.

**1. Last commit of the phase branch.** Bump the version, update the install URLs in this README and add the changelog section:

```bash
npm version <new version> --no-git-tag-version      # package.json and package-lock.json
(cd web && npm version <new version> --no-git-tag-version)   # the web app carries the same version
npm run build
node dist/cli.js --lang en changelog v<previous tag> HEAD --release v<new version>
git commit -am "chore(release): v<new version>"
```

If more commits land during review, run the same `changelog` command with `--force`. If the section changes (a `feat`, `fix`, `perf` or breaking commit), commit it again so the release commit stays last; commits of the types that are left out do not change it.

**2. Merge** the PR once CI is green, with a **merge commit** (squash or rebase would rewrite the commit IDs listed in `CHANGELOG.md`).

**3 to 6. Pull, verify, tag and check the release.** Run it as one block: every step is chained with `&&`, so it **stops** at the first one that fails, and no tag is created if the version or CI is wrong.

```bash
V=<new version>        # for example 0.6.0
run_id() { gh run list --workflow "$1" --commit "$(git rev-parse HEAD)" --limit 1 --json databaseId --jq '.[0].databaseId'; }

git switch main && git pull --ff-only &&                          # 3. pull
git log -1 &&                                                     # 4. the merge of the PR
test "$(node -p "require('./package.json').version")" = "$V" &&   #    the new version
sleep 10 &&
gh run watch "$(run_id ci.yml)" --exit-status &&                  #    CI is green on that commit
git tag "v$V" && git push origin "v$V" &&                         # 5. tag, and push only the tag
sleep 10 &&
gh run watch "$(run_id release.yml)" --exit-status &&             # 6. the release workflow
gh release view "v$V"                                             #    includes engineering-toolkit-$V.tgz
```

`release.yml` runs the tests, checks that the tag matches `package.json`, builds the `.tgz`, runs the smoke test on it and creates the GitHub Release. Its notes are `engkit changelog <previous tag> <tag> --stdout` plus a compare link (GitHub's generated notes if there is no previous tag). `gh run watch` needs the run ID when it is not run in an interactive terminal; the `sleep` gives GitHub time to register the run.

**If the tag points to the wrong commit** and no release was created (`gh release view "v$V"` says it is not found), delete it and run the block again:

```bash
git push origin ":refs/tags/v$V" && git tag -d "v$V"
```

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Done, or nothing to do |
| `1` | Negative result: findings, a failed validation, something blocked, refused or failed |
| `2` | It could not run: wrong usage, input or configuration, or a missing requirement |
| `70` | Internal error: a bug in engkit. It says where to [report it](https://github.com/dquancruz/engineering-toolkit/issues), without printing the error message or your paths |
| `130` | Cancelled with Ctrl+C at a question (`mock` ends with `0`) |

The cases of each command are in [COMPATIBILITY.md](COMPATIBILITY.md#exit-codes).

### Global options

| Option | Description |
|---|---|
| `-v, --version` | Print the version |
| `--lang es\|en` | Language for templates and messages. Default: the project's, else `en` |
| `-h, --help` | Help for any command, e.g. `engkit jira report --help` |

Language precedence: `--lang` flag, then `"lang"` in `.engkit.json` in the current directory, then `es` for a project without `"lang"` whose paths are the Spanish defaults (`BITACORA.md`, `docs/DECISIONES.md`, ...), then `en`. Before 0.16.0 the default was `es`; projects made by `engkit init` store their `"lang"`, so they keep it. Teams that work only in Spanish use `--lang es` once, in `init`.
`.engkit.json` example:

```json
{ "lang": "en" }
```

### `engkit init [--profile base[,agent,legacy,requirements,rebuild,team,visual]] [--target claude[,cursor,codex]] [--with strangler,data] [--layout file|dir] [--without design,glossary] [--codeowners <owners>] [--owner "<name>"]`

Creates the base documents of a project and stores the language and the **path of each document** in `.engkit.json`. `engkit new` and `engkit index` read the paths from that file, not from the language. Existing files are never overwritten: they are reported and skipped.

```bash
engkit init                              # Spanish (default)
engkit --lang en init --owner "Jane Doe"
```

| Document (es / en) | Purpose |
|---|---|
| `docs/adr/0000-plantilla.md` / `0000-template.md` | ADR template: context, decision, consequences, alternatives, sources |
| `BITACORA.md` / `LOG.md` | Append-only log, created with no entries (only the title and an HTML comment with the instructions); each `## YYYY-MM-DD` entry separates verified from unverified |
| `CLAUDE.md`, `AGENTS.md` | Rules and constraints for coding agents; `AGENTS.md` links to `CLAUDE.md` instead of duplicating it (with [`--target cursor` or `codex`](#targets-claude-code-cursor-and-codex) it is the other way round) |
| `docs/glosario.md` / `glossary.md` | Terms, each with source, date and owner |
| `docs/pendientes.md` / `pending.md` | Open reviews and questions (`P-xx`), each with type, status and owner |
| `docs/diseno-vigente.md` / `current-design.md` | Minimal current-design skeleton with a visible date |
| `docs/DECISIONES.md` / `DECISIONS.md` | Generated ADR index (also created by `init`) |

`--owner` takes priority over `git config user.name`; without either, owner fields say `TODO`. Dates are today's date.

**Projects that already have their own documents.** `--without design,glossary` leaves out the documents the project keeps elsewhere (for example an architecture section in its `AGENTS.md`): `init` does not create them, the templates do not link them, and `check` does not expect them. It is stored as `"without"` in `.engkit.json`. A `CLAUDE.md` or `AGENTS.md` that was already there **with no frontmatter and no `engkit:` marker** is the project's own: `init` never touches it (as before) and `check` leaves it out of every rule, so a symlinked `CLAUDE.md -> AGENTS.md` keeps working. Add the way of working to it by hand (see [Working with agents](#working-with-agents-specs-pending-items-and-the-log)).

```bash
engkit init --layout dir --without design,glossary   # a repository with its own AGENTS.md and architecture notes
```

**`--layout dir`** (for teams): the pending items and the log become folders, `docs/pendientes/` and `docs/bitacora/` (`docs/pending/` and `docs/log/` in English), with **one file per pending item and per log entry**, so people working in parallel never edit the same file nor get the same number. It is stored as `"layout": { "pending": "dir", "log": "dir" }` in `.engkit.json`; without the key everything is one file, as before. A project whose pending items or log are already a single file is refused: use [`engkit layout migrate`](#engkit-layout-migrate---dry-run). See [Working with agents](#working-with-agents-specs-pending-items-and-the-log).

**Frontmatter.** Every template starts with YAML frontmatter. Keys and status values are the same in Spanish and English (only the body and headings are translated), so tools do not depend on the language:

| Key | Used in | Values |
|---|---|---|
| `id` | all | `ADR-0000`, `LOG`, `CLAUDE`, `AGENTS`, `GLOSSARY`, `PENDING`, `CURRENT-DESIGN`, `DECISIONS` |
| `status` | ADR, current design | ADR: `proposed` \| `accepted` \| `superseded`. Design: `current` \| `outdated` |
| `date` | all except the log | `YYYY-MM-DD` |
| `owner` | all | name or `TODO` |
| `source` | ADR, current design | link or reference to where the information comes from |
| `supersedes`, `superseded_by` | ADR | an ADR id such as `ADR-0003` (blank when unused) |

The log has only `id` and `owner`: its dates live in each `## YYYY-MM-DD` entry, so appending an entry never edits the frontmatter. Each pending entry (`### P-xx`) lists `type` (`review` \| `question`), `status` (`open` \| `closed`), `owner` and `date`. The pending file also gets `last_id`, the highest `P-xx` ever given. Specs have `id: SPEC-<slug>`, `owner`, `date` and `ticket`; in the folder layout a pending item has `id: P-<slug>`, `type`, `owner` and `date`, and a log entry `date` and `owner`.

The templates are generic and follow a few principles: every fact carries a source, a date and an owner; link instead of duplicating; status documents show their date; what an automated test can verify is a test, not a paragraph; write only what someone will need for a future decision and cannot be derived from the code.

The [`team`](#team-profile-engkit-init---profile-team), `agent`, [`legacy`](#legacy-profile-engkit-init---profile-legacy), [`requirements`](#requirements-profile-engkit-init---profile-requirements) and [`rebuild`](#rebuild-profile-engkit-init---profile-rebuild) profiles are additive, and so is [`visual`](#visual-profile-engkit-init---profile-visual).

#### Team profile: `engkit init --profile team`

For a project worked on by several people and agents (it works for one person too). Additive; existing files are never overwritten.

| File | Purpose |
|---|---|
| `.agents/skills/task-plan/SKILL.md` | Skill to plan a task: context through the CLI, read-only exploration, a one-page spec with `engkit new spec`, and a stop for review |
| `.agents/skills/task-done/SKILL.md` | Skill to close it: verify, move decisions, design changes, questions and facts to where they stay, `engkit check`, `engkit spec close`, and a pull request summary that separates what the agent did from what was verified |
| `CONTRIBUTING.md` | The team's agreement: which document holds what and for how long, the cycle of a task, pull requests, shared and personal settings, context and tokens |
| `.github/pull_request_template.md` | Ticket, spec, what the agent did, what was verified and how, documents checklist |
| `.github/CODEOWNERS` | Who approves changes to the ADRs, the agent rules and their configuration. With `--codeowners "@user,@org/team"` the lines are active; without it they are commented out with `@TODO` |
| `.gitignore` | Gets only the missing lines: `CLAUDE.local.md`, `.claude/settings.local.json`, `.engkit.local.json` |
| `.github/workflows/engkit-check.yml` | `engkit check --strict` on every pull request, with the full history and the engkit version that wrote it |

`engkit sync` then writes the files each tool reads for the skills (for Claude Code, `.claude/skills/<name>/SKILL.md`; Codex and Cursor read `.agents/skills`). The skills are called `task-plan` and `task-done`, not `plan` and `done`, so they do not clash with the tools' own commands. In a new project the profile also creates the base documents with `--layout dir`; in an existing one with single files it suggests `engkit layout migrate`.

```bash
engkit init --profile team --codeowners "@acme/leads"
engkit init --profile team,agent --target claude,codex
```

#### Visual profile: `engkit init --profile visual`

Two skills for images and videos that look handmade instead of AI-generated. Additive; it needs no base documents, and existing files are never overwritten.

| File | Purpose |
|---|---|
| `.agents/skills/handmade-images/SKILL.md` | Skill for illustrations, characters, posters and covers: 12 physical techniques (pencil, painted cartoon, riso, linocut, cut paper, weaving...) with the limits of each material, what gives AI away, and tested Python functions |
| `.agents/skills/handmade-videos/SKILL.md` | Skill for animations: 9 techniques with their frame rate, acting, weight and timing rules, and tested code for cut paper and cartoon |

The names are the same in both languages; the text follows `--lang`. The code in the skills needs Python with numpy, scipy and Pillow, and ffmpeg for video: engkit does not install them. `engkit sync` makes the files each tool reads, as with the team profile.

```bash
engkit init --profile visual
engkit init --lang es --profile base,visual --target claude,cursor
```

#### Agent profile: `engkit init --profile agent`

Additive (`--profile base,agent` does both; `agent` alone leaves the documents untouched). It prepares a project for coding agents with minimal guards. Everything below describes the default target, [Claude Code](https://code.claude.com/docs); [Cursor and Codex](#targets-claude-code-cursor-and-codex) come after it.

| File | What it is |
|---|---|
| `.claude/agents/reviewer.md` | Subagent with `tools: Read, Grep, Glob` (read-only): reviews and reports findings |
| `.claude/agents/builder.md` | Subagent with `tools: Read, Grep, Glob, Edit, Write, Bash`: implements scoped changes and verifies them |
| `.claude/hooks/engkit-guard.mjs` | The guard: a `PreToolUse` hook in plain Node, no dependencies |
| `.claude/settings.json` | `permissions.deny` rules and the hook registration, **merged** with what is already there |

`--agent reviewer|builder|both` picks the subagents (default `both`). Both link to `CLAUDE.md` and the ADR index (paths from `.engkit.json`) instead of copying rules; they never overwrite an existing file. Subagent files do not set `permissionMode`: enforcement lives in `settings.json`.

**What is blocked**

| Action | Enforced by |
|---|---|
| `rm` with recursive and force flags (`-rf`, `-fr`, `-r -f`, `--recursive --force`) | hook + `permissions.deny` |
| `git push --force`, `-f`, `--force-with-lease`, refspec `+branch` | hook + `permissions.deny` |
| `git push` to a protected branch (explicit, `HEAD:main`, `:main`, or no arguments while on it), `--all`, `--mirror` | hook |
| `git commit` while on a protected branch | hook |
| Reading or writing `.env*` except `.env.example` (Read, Write, Edit, MultiEdit, NotebookEdit, Grep, Glob and Bash words and redirections) | hook; `permissions.deny` for the exact names `.env`, `.env.local`, `.env.development`, `.env.production`, `.env.test`, `.env.staging` |

The patterns `.env*` live only in the hook because a deny rule on `.env.*` would also block `.env.example` and an allow rule cannot carve an exception out of a deny.

**What asks for confirmation**

| Command | Enforced by |
|---|---|
| `git clean` with `-f`, `-d`, `-x`, `-X` or `--force` (not a dry run) | `permissions.ask` + hook |
| `git reset --hard` | `permissions.ask` + hook |
| `git checkout .` / `-- .`, `git restore .` | `permissions.ask` + hook |
| `git stash drop`, `git stash clear` | `permissions.ask` + hook |

**Why `ask` and not `deny`.** These have legitimate uses (cleaning a build, dropping your own experiment), unlike `rm -rf` or a force push, which stay denied. They destroy work that git usually cannot recover, so a person should decide each time; a deny cannot be approved at the prompt and would force editing the settings. According to the [permissions documentation](https://code.claude.com/docs/en/permissions) rules are evaluated deny, then ask, then allow, so a broad `allow` such as `Bash(git *)` does not skip the question, and ask rules also prompt in `bypassPermissions`. In `dontAsk` they are denied; in a `-p` run with nobody to answer they are most likely denied too (inferred, not stated for ask rules).

**Why both.** Rules match the command text, so `git -C dir reset --hard` or `sudo git clean -fd` do not match them. The hook parses the command and answers with `permissionDecision: "ask"`, following [PreToolUse decision control](https://code.claude.com/docs/en/hooks#pretooluse-decision-control) (read on 2026-11-26; that page has no literal `"ask"` example and states no minimum version, and what a hook `"ask"` does in `bypassPermissions` or `dontAsk` was not verified). A rule may still ask where the hook would not, for example `git clean -d -n`.

**Protected branches** come from `.engkit.json` (`init` writes the default):

```json
{ "protectedBranches": ["main", "master", "release/*"] }
```

`*` is a wildcard. A custom list replaces the default one.

**Merging `.claude/settings.json`.** The file is read as JSON (if it is not valid JSON, for example because of comments, nothing is changed). `permissions.deny` and `permissions.ask` get the missing rules appended; `allow` and every other key are kept, as are the indentation and line endings. The hook group is identified by `engkit-guard.mjs`: it is added or updated in place, so running `init` again is safe. Then the **diff is printed** and you are asked to confirm (default: no). Without a terminal nothing is written unless you pass `--yes` (exit code 2). `--dry-run` prints what would be created and the diff, and writes nothing. The write is atomic. It warns if `permissions.defaultMode` is `bypassPermissions`. It does not touch `settings.local.json`.

**Upgrading to 0.13.0:** run `engkit init --profile agent --update-guard`. The earlier guard analysed commands only for a tool named `Bash`; Cursor names it `Shell`, so a push to a protected branch or `rm -rf` was not blocked there. `test-guards` warns until the guard is updated.

**Upgrading from 0.4.0:** run `engkit init --profile agent --update-guard` to add the ask rules and the new guard; until then `test-guards` fails.

`--update-guard` replaces `.claude/hooks/engkit-guard.mjs` when it differs from the shipped version, showing a diff and asking first (without it, a changed script is reported and left alone).

**Why Node and not shell.** The hook is declared in exec form, so no shell is involved and the same entry works on Linux, macOS and Windows (`node` is a real executable everywhere):

```json
{ "type": "command", "command": "node", "args": ["${CLAUDE_PROJECT_DIR}/.claude/hooks/engkit-guard.mjs"], "onFailure": "block", "timeout": 10 }
```

A shell script would need a Bash version and a PowerShell version of a command parser that is hard to test; one `.mjs` file is tested the same way Claude Code runs it. The script is copied into the project, so it works for teammates who do not have `engkit`; they do need `node` in the PATH, and if it is missing `onFailure: "block"` blocks the guarded tools (fail closed). `onFailure` requires Claude Code 2.1.295 or newer. The guard also exits 2 on any internal error or unreadable input.

**Limits** (these are guards against accidents, not a security boundary, as the Claude Code permissions documentation says about Bash rules):

- Scripts that delete or read files on their own (`python -c`, `node -e`), `find -delete`, git or shell aliases, shell variables and globs that expand to a secret file are not covered.
- `echo .env` is blocked (a false positive on purpose); text inside a message such as `git commit -m "document .env"` is not.
- Only `git commit` is guarded on protected branches; `git merge`, `cherry-pick`, `revert`, `am` and `pull` are not.
- PowerShell and `cmd` commands (`Remove-Item -Recurse -Force`, `rd /s`) are not parsed.
- For tools other than Bash the guard checks every short string in the tool input, so a search pattern that is exactly `.env` is blocked too. The input field names of MultiEdit, NotebookEdit, Grep and Glob were not verified against the documentation, which is why it does not depend on them.

**Sources used** (read on 2026-11-24; the pages show no version): `code.claude.com/docs/en/hooks`, `settings`, `permissions` and `sub-agents`. The behavior was also checked live with Claude Code 2.1.331: `rm -rf` and a `.env` read are refused by the hook, and the `Read(./.env)` deny rule refuses the read on its own.

##### `engkit agent test-guards [--json]`

Checks the installation without risk. It starts the hook configured in `.claude/settings.json` like Claude Code does (command and args, JSON on stdin) with synthetic inputs and a throwaway git repository (on `main`, on a working branch, and on a sample branch per extra protected pattern) as working directory. **Nothing is executed**: the guard only receives the text of the command. It checks that:

- every blocked case exits **2** with a reason, every command that discards work exits **0** answering `"ask"`, and every allowed one (`rm file`, `git push origin feature/x`, `cat .env.example`...) exits **0**;
- `permissions.deny` and `permissions.ask` have the rules, the hook has `"onFailure": "block"`, the script exists and `node` starts;
- `claude --version` is at least **2.1.295** (a warning if it is older or `claude` is not installed).

Exit code: `0` all good, `1` a check failed, `2` the guards are not installed. It cannot test Claude Code's own permission engine, only that the rules are there.

With the default target, `init` does not edit an existing `CLAUDE.md` or `AGENTS.md`: it prints a suggested text for the constraints section.

#### Targets: Claude Code, Cursor and Codex

`--target` takes a list (`claude`, `cursor`, `codex`) and stores it as `"targets"` in `.engkit.json`; later runs of `init` and `sync` use it. The default is `claude`, and **with it alone nothing changes** from the sections above.

```bash
engkit init --profile base,agent --target claude,cursor,codex
```

**Cursor** is now documented as [Grok Build](https://docs.grok.com/build/agents-window/rules) (`cursor.com/docs` redirects there, read on 2026-12-02). The `cursor` target is for the **editor** (Agents Window) and its `.cursor/` folder; its terminal tool was not covered. **Nothing below was tried inside Cursor or Codex**: it follows their documentation and is tested with synthetic hook inputs.

**One source, several tools**

| Source | Claude Code | Cursor | Codex |
|---|---|---|---|
| `AGENTS.md`: the rules | `CLAUDE.md` imports it (`@AGENTS.md`) | reads it | reads it |
| `.agents/skills/<name>/SKILL.md` | generated pointer in `.claude/skills/` | reads it | reads it |
| `.agents/rules/<name>.md` | `.claude/rules/<name>.md` | `.cursor/rules/<name>.mdc` | index in a block of `AGENTS.md` |
| Subagents `reviewer`, `builder` | `.claude/agents/*.md` | reads those; its own in `.cursor/agents/` without the `claude` target | `.codex/agents/*.toml`, generated from the `.md` |
| Guard (one script) | `.claude/settings.json` | `.cursor/hooks.json` | `.codex/hooks.json` and `.codex/rules/engkit.rules` |

The guard script is `.claude/hooks/engkit-guard.mjs`, or `.agents/hooks/engkit-guard.mjs` without the `claude` target. `AGENTS.md` is the main file only when the targets include `cursor` or `codex`. With them, `init` also adds the skill `review-rubric`.

**Path rules** are Markdown files with a one-line `description` and `paths`, a list of globs:

```markdown
---
description: API rules
paths:
  - "src/api/**/*.ts"
---
Validate every input.
```

**`engkit sync [--dry-run] [--check] [--migrate]`** regenerates the files above from their sources and records their hashes in `.engkit-targets.json` (commit it). A generated file that someone edited, or one that engkit did not write, is **never replaced without its diff and a yes at a terminal** (no flag skips it). A file whose source is gone is removed only if it was not edited. `--check` writes nothing and exits 1 when something is out of date; `engkit check` reports the same as the warning `targets-stale`. Exit codes: 0 done, 1 out of date, declined or left as it was, 2 bad input.

**Projects created before.** Nothing changes until you ask. Adding `--target` keeps your `CLAUDE.md` and `AGENTS.md` as they are (the new files link to `CLAUDE.md`). `engkit sync --migrate` then moves the rules to `AGENTS.md` and leaves the import in `CLAUDE.md`: it shows both diffs and asks. It refuses if `AGENTS.md` is no longer the pointer that `init` wrote, and says how to do it by hand.

**What each tool enforces**

| | Claude Code | Cursor | Codex |
|---|---|---|---|
| Blocks (`rm -rf`, force push, protected branches, `.env*`) | hook + deny rules | `beforeShellExecution`, `beforeReadFile`, `preToolUse`, with `failClosed` | `PreToolUse` on `Bash` and `apply_patch` |
| Asks before discarding work | hook + ask rules | hook | **rules only** (Codex hooks have no "ask") |
| Read-only reviewer | `tools: Read, Grep, Glob` | `readonly: true` (new installs) | **not enforced** |

Limits to know:

- **Codex rules are experimental** and match only the start of a command: `git -C dir reset --hard`, `git reset -q --hard` or `sudo git clean -fd` are **not covered** and run without asking. What a `prompt` rule does in `codex exec` is not documented.
- **Codex needs trust.** It loads project hooks and rules only in a trusted project, and runs a hook only after you review it with `/hooks`, again each time it changes. Until then there is no guard. `init`, `sync` and `test-guards` say so; `check` has no rule, because engkit cannot read that state.
- **Codex hooks are not fail-closed** by documentation: the guard exits 2 on any error it can catch, but a timeout or a missing `node` may let the command run.
- **Codex reviewer:** a custom agent inherits the sandbox of the session, and `sandbox_mode` in its file does not override it ([subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)), so the file only asks it not to edit.
- **Cursor reviewer:** its documentation has no `tools` field; `readonly: true` is what restricts it. A reviewer installed before 0.13.0 does not have that line: add it.
- **Cursor and skills:** Cursor also reads `.claude/skills`, and documents no deduplication, so with both targets it may list each skill twice (the pointer and the original).
- **Cursor and Claude hooks:** by default Cursor also runs the hooks of `.claude/settings.json`. Both run and a denial wins. Whether it supports their `args` form is not documented, which is why `.cursor/hooks.json` is written too.
- **Cursor and `allow`:** its hook format requires an answer, so the guard answers `allow` when it has no objection. Whether that skips Cursor's own approval prompt is not documented: **check it before relying on those prompts**.
- **`AGENTS.md` size:** Codex reads 32 KiB by default; `sync` warns past that.

With these targets `test-guards` also checks each hook file and runs the guard as that tool calls it (for Codex, the configured command line itself). It cannot start Cursor or Codex.

Sources (read on 2026-12-02): [Cursor hooks](https://docs.grok.com/build/agents-window/hooks), [skills](https://docs.grok.com/build/agents-window/skills), [subagents](https://docs.grok.com/build/agents-window/subagents), [third-party hooks](https://docs.grok.com/build/agents-window/reference/third-party-hooks); [Codex hooks](https://learn.chatgpt.com/docs/hooks), [rules](https://learn.chatgpt.com/docs/agent-configuration/rules), [skills](https://learn.chatgpt.com/docs/build-skills), [AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md); [Claude Code memory](https://code.claude.com/docs/en/memory) and [skills](https://code.claude.com/docs/en/skills).

### `engkit new adr "<title>"`

Creates the next ADR, e.g. `docs/adr/0007-title-in-kebab-case.md`, with `status: proposed`. The number is the highest existing one plus one (the `0000` template does not count). It starts from the project's own ADR template when it exists. Accents and symbols are removed from the file name. `--owner "<name>"` as in `init`. It also regenerates the ADR index.

`--supersedes <ID>` (e.g. `ADR-0003`) creates the new ADR with `supersedes: ADR-0003` and marks the old one `status: superseded` with `superseded_by: <new ADR>`. Nothing else in the old ADR changes (not even its `date`). Only an `accepted` ADR can be superseded; nothing is written if it is not.

Exit code: `0` ok, `1` `--supersedes` names an ADR that is not accepted, `2` invalid input or project not initialized.

### `engkit new pendiente [title]` (alias `new pending`)

Appends an entry with the next ID (`P-01` ... `P-99`, `P-100`, ...) to the pending file and refreshes its date. The highest number ever given is kept in the `last_id` frontmatter field, so the number of a [closed](#engkit-pending-list---all---json-and-engkit-pending-close-id) item is never given again. Options: `--type review|question` (default `question`), `--owner "<name>"`.

In the [folder layout](#engkit-init---profile-baseagentlegacyrequirementsrebuildteamvisual---target-claudecursorcodex---with-stranglerdata---layout-filedir---without-designglossary---codeowners-owners---owner-name) it creates `<folder>/<slug>.md` instead, with the ID `P-<slug>` taken from the title (required), and `id`, `type`, `owner` and `date` in its frontmatter.

Exit code (also of the other `new` commands): `0` ok, `2` invalid input, missing profile or project not initialized.

### `engkit new hld "<title>" [--risk low|medium|high] [--dir <folder>]`

Creates a high-level design document, e.g. `docs/hld/refund-flow.md`, with `status: draft`. It does not need `engkit init` and never overwrites a file: if the file exists, nothing is written. `--dir` (default `docs/hld`) must be a folder inside the project. `--owner "<name>"` as in `init`.

The template has 14 sections: context and scope, requirements, architecture, data model, interfaces, business rules and configurable policies, **administrative operations and exception handling** (overrides with a role, a reason, limits, approval and audit, and break-glass access), security, audit and observability, resilience, deployment and rollback, testing, risks and decisions, open questions and approvals. It also has a table of diagram conventions (C4, sequence, state and ER diagrams in Mermaid, BPMN 2.0 for business processes with roles and approvals) and an example Mermaid state diagram.

`--risk` (default `medium`) sets how deep the safeguards go: every section is always considered, and one that does not apply gets a line saying why. `low` is an internal tool that is easy to revert; `medium` has business rules that affect users; `high` involves money, personal data, legal compliance or irreversible closures.

Frontmatter: `id` (`HLD-<slug>`), `status` (`draft` \| `review` \| `approved`), `date`, `owner`, `risk` (`low` \| `medium` \| `high`). `engkit check` does not check HLD files.

An HLD is a durable design for a large or risky system; for a single task use a [spec](#engkit-new-spec-title---ticket-id), which is deleted when the task ends.

Exit code: `0` ok, `2` invalid input or the file already exists.

### Working with agents: specs, pending items and the log

Two kinds of documents: **durable** ones say how the system is now (ADRs, current design, glossary, log) and **temporary** ones live while a piece of work lasts (specs and pending items). Temporary documents are **deleted** when the work ends: what is worth keeping goes first to an ADR or the current design, and git keeps their history. That keeps the number of files small and the context an agent reads short. Agents query the documents through the CLI (`engkit pending list`, `engkit log --since 30d`) instead of reading them whole; the agent rules template (`AGENTS.md` / `CLAUDE.md`) says so.

#### `engkit new spec "<title>" [--ticket <id>]`

Creates `docs/specs/<slug>.md` (folder: `"specs": { "dir": "..." }` in `.engkit.json`) with `id: SPEC-<slug>`, `owner`, `date` and `ticket`, and the sections goal, scope, plan in small steps, verification, open questions and "on closing" (new decisions to an ADR, design changes to the current design, open questions to the pending items). Keep it to one page: whoever carries it out, a person or an agent, starts a new session reading only that file. Works without `engkit init`.

#### `engkit spec list [--json]` and `engkit spec close <spec> [--force]`

`list` prints each spec with its owner, date and age, unticked boxes and ticket. `close` takes the slug, `SPEC-<slug>` or the path and **deletes** the file, only when every checkbox is ticked (boxes in comments and code blocks do not count); otherwise it lists them and exits `1`. `--force` deletes it anyway and says so. `check` warns (`spec-stale`) about a spec older than `specs.staleDays` (default 30) or without a valid date.

Exit codes: `new spec` `2` invalid title or a spec with that title exists; `spec close` `1` unticked boxes, `2` not found.

#### `engkit pending list [--all] [--json]` and `engkit pending close <ID>`

`list` prints the open items, one line each (`--all` adds the entries marked `closed` of the single file). `close` **deletes** an item: its entry in the single file (keeping `last_id`, so the number is not given again) or its file in the folder layout. It takes `P-07`, `07` or `7`, and `P-<slug>` or `<slug>` in the folder layout, and lists the documents that still mention the item. References to it stay valid: `check` takes the IDs found in git history as existing (see `broken-ref`). Entries marked `status: closed` by hand keep working as before.

Exit code: `0` ok, `2` unknown ID or project not initialized.

#### `engkit layout migrate [--dry-run]`

Moves an existing project to the folder layout. Each open pending item becomes `<folder>/<number>-<slug>.md` and **keeps its ID** (`P-07`), so references stay valid; entries marked `closed` are left out. Each log entry becomes `<folder>/<date>-<slug>.md` with its `date` and `owner` in the frontmatter and its lists one heading level up. The single files are deleted, the links of `CLAUDE.md` and `AGENTS.md` are updated, and `.engkit.json` gets `"layout"` plus `"layout.previous"` with the old paths, whose git history still counts for closed pending items. `--dry-run` lists what would happen. Commit the new files together with the deletions.

Exit code: `0` done or nothing to do, `2` project not initialized, a document missing, or a folder in the way.

#### `engkit new entrada [title]` (alias `new entry`) and `engkit log [--since 30d] [--all] [--json]` (alias `bitacora`)

`new entrada` adds a dated entry with "verified" and "unverified" lists. In the single file it is appended as `## YYYY-MM-DD: title` with an `- owner:` line, and no earlier line is touched; in the folder layout it creates `<folder>/<date>-<slug>.md` with `date` and `owner` in its frontmatter. Write in the log only what git does not keep: facts checked outside the code, agreements, what someone said that is not confirmed.

`engkit log` prints the entries since a date (`30d` by default; `8w`, `6m` or `YYYY-MM-DD`), each with its date, owner, title and facts, leaving out template `TODO` lines. Older entries written as `## YYYY-MM-DD` without a title or owner are read too.

Exit code: `0` ok, `2` invalid `--since`, project not initialized, or the log does not match `layout.log`.

### `engkit adr accept <ID>`

Moves an ADR from `proposed` to `accepted` and sets its `date` to today. `<ID>` can be `ADR-0003`, `0003` or `3`. It fails if the ADR is not `proposed`, or if its `owner` is `TODO` or empty (`check` would reject it). It regenerates the ADR index.

After the acceptance is **committed**, the ADR is immutable: `engkit check` allows only `status: accepted` → `superseded` and adding `superseded_by` (use `engkit new adr ... --supersedes`). Any other change is an error.

Exit code: `0` ok, `1` not `proposed` or without owner, `2` invalid or unknown ID.

### `engkit index`

With the legacy profile it also regenerates the [rule index](#rule-index). Regenerates the ADR index (number, title, status, date, supersedes / superseded by). It is a generated file and says so in its header: do not edit it. `new adr` and `adr accept` run it for you; `check` warns (`index-stale`) when it is out of date.

Exit code: `0` ok, `2` project not initialized.

### `engkit check [--json] [--strict] [--allow-unavailable-evidence]`

Verifies the project documents. Output is one line per finding, `file:line  severity  [rule]  message`, and exits **0** without errors, **1** with errors and **2** when the project cannot be checked (not initialized: run `engkit init`; or an invalid `.engkit.json`). `--json` prints `{ ok, errors[], warnings[], summary }`. `--strict` turns warnings into errors.

| Rule | Severity | What it verifies |
|---|---|---|
| `adr-immutable` | error | After acceptance, an ADR only changes `status` → `superseded` and gains `superseded_by`. Any other change (body, `date`, `owner`, `id`, `supersedes`, going back to `proposed`...) is an error |
| `status-date` | error | Status documents and ADRs have a real `date` (YYYY-MM-DD); the visible "status as of" date matches the frontmatter |
| `unique-id` | error | No duplicate ADR numbers/ids, `P-xx` or document ids; an ADR's id matches its file number |
| `broken-ref` | error | Every `ADR-xxxx` and `P-xx` (`P-<slug>` in the folder layout) reference (body, `supersedes`, `superseded_by`) points to something that exists, also in specs, pending items and log entries. Code blocks, inline code and HTML comments are ignored. A pending item that was closed counts as existing when its ID is in git history; in a shallow clone an unknown one is a **warning** |
| `log-append-only` | error | In every version of the log, the earlier lines are unchanged: lines are only added at the end. In the folder layout, a committed entry is never edited or deleted |
| `log-entry` | error | Folder layout: each log entry has a real `date` (a missing `owner` is a warning) |
| `pending-owner` | error | Every `open` pending item has an owner (in the folder layout every item is open) |
| `pending-entry` | error | Pending items have a valid `type`, `status` and `date` (in the folder layout: frontmatter with `type` and `date`; its `id` must be `P-<file name>`) |
| `todo-field` | error | `owner` and `date` are present and not `TODO` |
| `frontmatter` | error | Every managed document has frontmatter with an `id` (and an ADR has a valid `status`) |
| `supersede-coherence` | error | `supersedes`, `superseded_by` and `status: superseded` agree with each other; a superseded ADR has `superseded_by` |
| `adr-deleted` | warning | An ADR file was deleted from the ADR folder (found with `git log --diff-filter=D`) |
| `index-stale` | warning | The generated ADR index does not match the ADRs |
| `git-history` | warning | The git-based rules could not run or cannot be trusted (see below) |
| `missing-doc` | warning | A document configured in `.engkit.json` does not exist |
| `spec-stale` | warning | A spec is older than `specs.staleDays` (default 30) or has no valid `date` |
| `targets-stale` | warning | Only with [targets](#targets-claude-code-cursor-and-codex): the generated files match their sources |
| `exception` | warning | A finding of a git rule covered by an entry of `"exceptions"`, with its reason (see [Exceptions](#exceptions-for-the-git-rules)). It stays a warning with `--strict` |
| `exception-unused` | warning | An entry of `"exceptions"` that matches no finding |

With the optional profiles there are more rules: see [Legacy](#legacy-profile-engkit-init---profile-legacy), [Requirements](#requirements-profile-engkit-init---profile-requirements) and [Rebuild](#rebuild-profile-engkit-init---profile-rebuild).

**How the git rules work.** For each ADR, `check` lists the commits that touched the file (following renames) and finds the first one where `status` is `accepted`. From there, every step (commit to commit, and finally the working tree against `HEAD`) must be an allowed change, so an edit that is later reverted is still caught, and an uncommitted edit is caught before you commit. The log is checked the same way: each version must start with all the lines of the previous one. Commit order is used, not dates.

**When there is no usable history,** the rules never pass silently:

| Situation | Result |
|---|---|
| Not a git repository, or no `git` | `git-history` warning; `adr-immutable`, `log-append-only` and `adr-deleted` are skipped, the rest runs |
| ADR accepted only in the working tree (not committed yet) | `adr-immutable` warning: it cannot be verified until the acceptance is committed |
| Untracked or never-committed log | nothing to compare yet |
| Shallow clone | `git-history` warning: the history is incomplete. In CI use `fetch-depth: 0` |
| `--strict` | all of the above become errors |

Known limits: history is assumed to be mostly linear, and correcting an accepted ADR in place needs a reviewed [exception](#exceptions-for-the-git-rules) (or a superseding ADR). With no owner (`git config user.name` empty and no `--owner`), documents are created with `owner: TODO` and `check` fails until it is set.

#### Exceptions for the git rules

A change already committed cannot be undone without rewriting history: a typo fixed in an accepted ADR, a wrong line corrected in the log, an ADR created by mistake and deleted. To accept one such change after reviewing it, add an entry to `"exceptions"` in `.engkit.json`, in the same pull request as the change or after it:

```json
"exceptions": [
  { "rule": "adr-immutable", "file": "docs/adr/0003-use-postgresql.md", "commit": "a1b2c3d", "reason": "Typo in the decision, the meaning is the same" }
]
```

| Key | Value |
|---|---|
| `rule` | `adr-immutable`, `log-append-only`, `adr-deleted` or `rule-deleted`: the rules that read git history. The others look at the files as they are now, so the file is fixed instead |
| `file` | The project path that `check` reports |
| `commit` | The commit that made the change (7 to 40 characters of its ID, as `check` shows it in "changed in ...") |
| `reason` | Why it is accepted. Required |

- The finding becomes an `exception` warning that shows the reason and the original message every time `check` runs, so the exception stays visible. It stays a warning with `--strict`, so CI passes.
- An entry covers **that commit only**: a later change to the same file is reported again, and an ADR or log entry is still checked after the excepted step. A change that is only in the working tree cannot be excepted: commit it first.
- An entry that matches no finding (a wrong commit, file or rule, or a change that is allowed) is an `exception-unused` warning, an error with `--strict`. It is not reported in a shallow clone or outside git, where the history is incomplete.
- Unknown keys, an invalid commit ID, another rule or an empty reason make `.engkit.json` invalid (exit 2).

Use it in CI:

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0        # full history, needed by adr-immutable and log-append-only
- run: npm i -g https://github.com/dquancruz/engineering-toolkit/releases/download/v0.12.0/engineering-toolkit-0.12.0.tgz
- run: engkit check --strict
```

### Legacy profile: `engkit init --profile legacy`

For documenting a system that will be maintained or rebuilt: what it does (business rules), how that is checked (acceptance tests), what is wrong with it (defects) and where each fact comes from. Run it with the base documents (`engkit init --profile base,legacy`), which `check` needs. It adds a `legacy` section and `evidenceRoots` to `.engkit.json`, creates the [sources register](#sources-register) if no profile did it yet, adds `.engkit.local.json` to `.gitignore` and never overwrites a file.

| es / en | ID | Content |
|---|---|---|
| `docs/reglas/` / `docs/rules/` | `RN-0001` | One business rule per file |
| `docs/pruebas/` / `docs/acceptance/` | `PA-0001` | One acceptance test per file (given, when, then) |
| `docs/defectos/` / `docs/defects/` | `D-0001` | One defect of the old system per file |
| `docs/fuentes.md` / `sources.md` | `F-01` | [Sources register](#sources-register), shared with `requirements` |
| `docs/REGLAS.md` / `RULES.md` | | Generated rule index |

Open questions stay in the pending file (`P-xx`). One file per item keeps diffs and history per rule and avoids merge conflicts when rules are added in parallel; a repeated ID is caught by `check`. Files are named `<ID>-description.md`.

```bash
engkit new rn "Late fee after 30 days" --area billing
engkit evidence add RN-0001 erp:src/billing/fee.cbl:120-128
engkit new pa "Fee on day 31" --rule RN-0001 --source F-02
engkit new defecto "Fee is charged twice" --rule RN-0001     # alias: new defect
engkit index && engkit check --strict
```

`new` takes the highest number plus one, counting deleted files, so an ID is not reused. `--rule`, `--source`, `--defect` and `--question` are repeatable and must exist.

#### Sources

Evidence that is not code, and the expected result of every test, cite entries of the [sources register](#sources-register).

**Why a test cannot take its expected result from code.** Every PA names `expected_source`: one or more `F-xx` that are not of type `code`. An expected value copied from the code under test only confirms that the code does what it does, defects included, so it can never fail for the right reason. It has to come from somewhere that can disagree with the code: a person, a document, real data. `check` rejects a missing `expected_source`, an unknown ID, a source of type `code`, a code reference (`erp:path:10`) in the field and a source whose entry cites one. It cannot know whether a person or a document actually got the value from the code; that is for the reviewer.

#### States and links

| Item | `status` | Other fields |
|---|---|---|
| Rule | `draft`, `confirmed`, `modified`, `discarded`, `disputed` | `area`, `evidence`, `questions`, `decision` (ADR) |
| Test | `draft`, `ready` | `rules`, `defects`, `expected_source` |
| Defect | `suspected`, `confirmed`, `discarded` | `decision`: `preserve`, `fix`, `undecided`; `rules`, `evidence`, `questions` |

`modified` means the new system changes the rule on purpose: `decision: ADR-0004` explains why, and the rule keeps the evidence of the **old** behaviour. Rules are discarded, not deleted. All items need `owner` and `date`.

Each link is written on one side only (`PA → RN`, `PA → D`, `D → RN`, `RN`/`D → P`); the index computes the reverse.

| Condition | `check` rule | Severity |
|---|---|---|
| `confirmed` or `modified` rule without evidence | `rule-evidence` | error |
| `modified` rule without `decision: ADR-xxxx` | `rule-decision` | error |
| ... the ADR does not exist | `broken-ref` | error |
| ... the ADR is not `accepted` | `rule-decision` | warning |
| `disputed` rule without an open `P-xx` | `rule-question` | error |
| `confirmed` or `modified` rule with an open `P-xx` | `rule-question` | warning |
| `confirmed` or `modified` rule without a PA | `rule-untested` | warning |
| PA without rules | `test-rule` | error |
| PA without a valid `expected_source` | `expected-source` / `broken-ref` | error |
| PA pointing to a `discarded` rule (any PA status) | `test-discarded-rule` | warning |
| `confirmed` defect without evidence | `defect-evidence` | error |
| `undecided` defect without an open `P-xx` | `defect-question` | warning |
| `fix` defect without a PA | `defect-untested` | warning |
| A source entry with a missing or invalid field | `source-entry` | error |
| Unknown `RN`, `PA`, `D`, `F`, `P` or `ADR` ID, in a field or a body | `broken-ref` | error |
| Rule file deleted in git history | `rule-deleted` | warning |
| `.md` file in an item folder with another name | `legacy-file` | warning |

(`discarded` defects are exempt from the two decision warnings.) `unique-id`, `frontmatter`, `todo-field` and `status-date` also apply. These rules run only when `.engkit.json` has a `legacy` section, so other projects that mention `D-0001` are not affected.

#### Code evidence

Code is cited, never copied. A reference is `<root>:<path>:<line>` or `<root>:<path>:<start>-<end>`, and `engkit evidence add` records next to it a hash of those lines (and the commit, when the file is tracked and clean there):

```yaml
evidence:
  - ref: erp:src/billing/fee.cbl:120-128
    hash: "3f9a1c0b7d2e"
    commit: "8be12aa04c1f"
  - source: F-02          # evidence that is not code
```

Roots say where the old code is; paths are relative to the project or absolute. `self` is the project itself.

```json
{ "evidenceRoots": { "erp": { "path": "../old-erp", "repo": "git@example.com:org/old-erp.git" } } }
```

A machine with the code elsewhere overrides the path in `.engkit.local.json` (not versioned), with the same shape. `repo` is informative only.

The hash is 12 hex characters of SHA-256 over the bytes of the lines without leading and trailing spaces, so re-indenting or changing line endings does not matter and the file's encoding does not either.

| Situation | `check` |
|---|---|
| The hash matches those lines | ok |
| It matches exactly one other place | `evidence-moved` (warning), with the new lines |
| It matches several places | `evidence-ambiguous` (warning) |
| The range has fewer than 12 non-space characters (`}`, `END-IF.`) | `evidence-weak` (warning) |
| The content is gone, or the file or lines are missing | `evidence-changed` / `evidence-missing`: **error** for `confirmed` and `modified` rules and `confirmed` defects, warning otherwise |
| No hash (written by hand) | `evidence-unrecorded` (warning) |
| Invalid reference, unknown root, unquoted hash | `evidence-invalid` (error) |
| The root folder is not available | `evidence-unavailable`: one warning per root with the number of references **not verified** |

With `--strict` warnings become errors, including `evidence-unavailable`. In a CI that does not have the old code, say so explicitly with `engkit check --strict --allow-unavailable-evidence`: that one warning stays a warning and the report still says how many references were not verified.

`engkit evidence update [IDs...]` rewrites the line numbers of references that **moved**. Content that **changed** is recorded again only for the items named in `--accept <ID>`: read the rule against the new code first. Exit code: `0` up to date, `1` something needs review (also a root that is not available), `2` bad input or no legacy profile.

`engkit evidence add` ends with `0` recorded or unchanged, `1` the lines differ from the recorded ones, `2` bad input, no legacy profile or root not available.

A reference cannot leave its root (`..`, absolute paths and symlinks pointing outside are rejected) and `.env` files cannot be cited. `engkit` reads the cited files to hash them and never prints or stores their content. Note that a `.engkit.json` can point a root anywhere on your disk, so review changes to `evidenceRoots` as you would review code.

#### Rule index

`engkit index` also writes `docs/REGLAS.md` (`RULES.md`): ID, title, area, status, number of evidences, tests, defects, open questions and owner, ordered by area and ID, with totals per status. It says nothing about whether evidence is current, because that depends on each machine's roots. Resolve merge conflicts in it by regenerating it.

### Sources register

`docs/fuentes.md` (`sources.md`) says where each fact comes from. It is shared by the `legacy` and `requirements` profiles: the first one that needs it creates it, and an existing file is never touched. Its path is in a section of its own:

```json
{ "sources": { "doc": "docs/fuentes.md" } }
```

Each entry says what the source is and how it was obtained. All four fields are required:

```markdown
### F-02: Billing manager

- type: person
- obtained_by: Jane Doe
- obtained_on: 2026-03-09
- method: interview
```

`type` is `code`, `database`, `schema`, `data`, `document` or `person`. Stored procedures and other code kept in a database are `code`. `check` reports a missing or invalid field (`source-entry`), repeated IDs and references to entries that do not exist.

**Projects created with 0.6.0** keep the path in `legacy.sources`. They keep working unchanged (both places are read; if both exist they must be equal). Running `engkit init` with any profile moves it to `sources.doc` and leaves the file alone. After that, engkit 0.6.0 no longer accepts the configuration, so upgrade everyone who uses the project.

### Requirements profile: `engkit init --profile requirements`

Non-functional requirements and fixed constraints, for a new system or a rebuild. It adds a `requirements` section to `.engkit.json`, the document `docs/requisitos.md` (`requirements.md`) and, if it does not exist yet, the [sources register](#sources-register). It creates nothing else of the legacy profile. Run it with the base documents (`--profile base,requirements`), which `check` needs.

```markdown
## Non-functional requirements

### RNF-01: Invoice search

- category: performance
- status: confirmed
- measure: p95 latency with 200 concurrent users
- target: <= 300 ms
- verify: PA-0012
- source: F-02
- owner: Jane Doe
- date: 2026-03-09

## Fixed constraints <!-- engkit:constraints -->

### RES-01: Deployment region

- kind: region
- value: eu-west-1
- decided_by: Legal
- origin: ADR-0002
- owner: Jane Doe
- date: 2026-03-09
```

`category`: `users`, `sensitive-data`, `performance`, `availability`, `integrations`, `maintenance`. `status`: `draft`, `confirmed`, `not-applicable` (with `reason`). `kind`: `cloud`, `region`, `identity`, `database`, `other`. `verify` is a `PA-xxxx` or a command in backticks.

**Sources.** `source` and `origin` take ADR IDs and `F-xx` IDs of the [sources register](#sources-register), with the same types as in a legacy project (`code` too, though it is unusual in a new system).

| Condition | `check` rule | Severity |
|---|---|---|
| Missing title, `category`, `status`, `owner`; `confirmed` without `measure` or `target`; `not-applicable` without `reason`; invalid `kind`, `value` or `verify` | `requirement-field` | error |
| ... a `maintenance` requirement without `owner` (who will maintain the system) | `requirement-field` | error |
| Constraint without `decided_by` or `origin` | `constraint-origin` | error |
| `origin`, `source` or `verify` cites something that does not exist | `broken-ref` | error |
| The cited ADR is not `accepted` | `origin-adr` | warning |
| A category with no requirement | `requirement-coverage` | warning |
| `users`, `performance` or `availability` target without a number | `requirement-measurable` | warning |
| `confirmed` without `source` | `requirement-source` | warning |
| `confirmed` `performance` or `availability` without `verify` | `requirement-unverified` | warning |

#### `engkit requirements [--from <file>] [--dry-run]`

Without `--from` it asks, category by category and then for constraints (needs a terminal). What you do not know stays `draft` and it offers to open a `P-xx` question. Nothing is written until the end. With `--from`, a YAML or JSON file:

```yaml
requirements:
  - category: performance
    title: Invoice search
    status: confirmed        # draft by default
    measure: p95 latency
    target: <= 300 ms
    verify: PA-0012
    source: F-02
constraints:
  - kind: region
    title: Deployment region
    value: eu-west-1
    decided_by: Legal
    origin: [ADR-0002]
```

New entries are **appended** with new IDs; existing ones are never edited, and an entry with the same category (or kind) and title is skipped. Unknown keys are errors. Possible secrets block the write, as in `engkit prompt` (`--allow-secrets` overrides). Exit code: `0` ok, `1` possible secret, `2` bad input or no terminal, `130` cancelled.

### Rebuild profile: `engkit init --profile rebuild`

For rebuilding a system. It is `requirements` + `legacy` (both added, with a notice, when missing) + a plan made of vertical slices and a test plan. `--with strangler` and `--with data` add the optional plans, now or later.

| es / en | Content |
|---|---|
| `docs/reconstruccion/plan.md` / `rebuild/plan.md` | Goal, exclusions, global done criteria, risks `K-01` and links |
| `docs/reconstruccion/rebanadas/` / `rebuild/slices/` | One vertical slice per file, `SL-01` |
| `docs/reconstruccion/estrangulador.md` / `rebuild/strangler.md` | `--with strangler` |
| `docs/reconstruccion/datos/` / `rebuild/data/` | `--with data`: one file per target table |
| `docs/plan-de-pruebas.md` / `test-plan.md` | Generated by `engkit testplan` |

The plan links IDs and does not copy their content. What is **in** scope is the union of the slices; what is left **out** is declared in the plan's frontmatter:

```yaml
excluded:
  - rule: RN-0007
    reason: replaced by an external service
    decision: ADR-0005       # optional
```

A slice (`engkit new slice "<title>" --rule RN-0001 --test PA-0001`, alias `new rebanada`):

```yaml
id: SL-01
status: planned              # planned | in-progress | done | dropped
order: 1
rules: [RN-0001]
tests: [PA-0001]
requirements: [RNF-01]
constraints: [RES-01]
decisions: [ADR-0003]
risks: [K-01]
questions: [P-04]
done:
  - text: The agreed cases pass
    verify: PA-0001          # PA or `command`
```

Risks are `### K-01: title` entries with `probability` and `impact` (`low`, `medium`, `high`), `mitigation` and `owner`.

| Condition | `check` rule | Severity |
|---|---|---|
| `confirmed` or `modified` rule in no slice and not excluded | `rule-unplanned` | warning |
| Slice without tests | `slice-untested` | warning |
| A slice rule that none of its tests covers | `slice-rule-untested` | warning |
| Slice with a `discarded` rule | `slice-discarded-rule` | warning |
| A rule both in a slice and excluded | `plan-excluded` | warning |
| Slice without done criteria, or a criterion without `text` or `verify` | `slice-done` | error |
| `done` slice with a test that is not `ready` | `slice-done` | error |
| Exclusion without a reason | `plan-excluded` | error |
| Missing or repeated `order` | `slice-order` | error |
| Incomplete risk | `risk-entry` | error |
| Unknown ID | `broken-ref` | error |
| Test plan out of date | `testplan-stale` | warning |

`dropped` slices plan nothing and are not required to be complete.

#### Strangler plan (`--with strangler`)

```yaml
tables:
  - table: billing.invoices
    writer: legacy           # legacy | new: exactly one
    order: 1
    handover: { to: new, date: 2027-02-01, owner: Jane Doe, slice: SL-02, status: planned }
    verify: "`npm run test:grants -- billing.invoices`"
```

**One writer per table** (`single-writer`, error): each table appears once, comparing names without case, quotes or brackets (`[Billing].[Invoices]` is `billing.invoices`); `writer` is a single value; with `status: done` it equals `to`, and with `planned` it does not. A handover without `to`, `date`, `owner`, `slice` or `status` is an error (`handover`). Warnings: a planned date in the past, dates that contradict the order, no `verify`, a dropped slice, and an unqualified name that may be the same table as a qualified one.

**Limit:** `check` validates the plan, not the database. That nothing else writes a table is only shown by the test named in `verify`, which engkit does not run.

#### Data plan (`--with data`)

One file per target table, with the field mapping, cleaning rules (`C-x`), transformations (`T-x`, such as 1:N splits or merged duplicates), control totals and how counts are taken:

```yaml
target: billing.invoices
date: 2026-03-09
owner: Jane Doe
sources: [FACT.FACTURAS]
fields:
  - { from: FACT.FACTURAS.NUM, to: number }
  - { from: FACT.FACTURAS.FLAG, dropped: unused, source: F-05 }
cleaning:
  - { id: C-1, rule: exclude voided invoices without amount, source: F-01 }
transformations:
  - { id: T-1, rule: one invoice per currency (1:N) }
totals:
  - { name: amount_cents }
  - { name: tax_cents, difference: C-1 }     # the rule that explains an expected difference
counts:
  command: "`npm run counts -- invoices`"
  results: counts/invoices.json
```

**engkit never connects to a database or runs your command.** Your script queries it and writes only numbers:

```json
{
  "definition": "9c1f0a52b7de",
  "taken_at": "2027-01-10",
  "source": 10000,
  "excluded": { "C-1": 120 },
  "adjustments": { "T-1": 35 },
  "target": 9915,
  "totals": {
    "amount_cents": { "source": 5000000, "target": 5000000 },
    "tax_cents": { "source": 900000, "target": 891000 }
  }
}
```

`check` verifies **`source + sum(adjustments) − sum(excluded) = target`**. `excluded` cites cleaning rules and takes numbers from 0; `adjustments` are signed and cite `C-x` or `T-x` rules. `definition` comes from `engkit data hash <data file>` and identifies the mapping, rules, totals and command: after editing them the old results are reported as stale.

| Condition | `check` rule | Severity |
|---|---|---|
| The equation does not hold, or `excluded` / `adjustments` cite an undeclared rule | `data-results` | error |
| A total differs and has no `difference` rule; a declared total is missing or an undeclared one appears | `data-results` | error |
| Anything but the fields above, or a value that is not a number | `data-results` | error |
| Missing `target`, `sources` or rule text; a field without `to` or `dropped` (with reason); repeated table or rule | `data-plan` | error |
| No `counts`, or no results file | `data-counts` | warning |
| Results taken with another definition | `data-stale` | warning |

Totals are compared as written (no rounding); exponents are not accepted. Messages never repeat a value of the results file. **Limit:** `check` trusts that the numbers came from the declared command.

#### `engkit testplan [--slice <SL>] [--stdout] [--format md|json]`

Writes the test plan: per slice, in order, a table of its tests (`PA`, title, rules, expected source, status) and its done criteria; then the global criteria, requirement verification, data counts, write handovers and **Gaps** (rules without a test or a slice, slices without a test, requirements and criteria without verification). It links each PA instead of copying it. `--stdout`, `--slice` and `--format json` only print. Exit code: `0` ok, `2` the project cannot be read.

### `engkit prompt`

Builds a well-formed prompt for an AI from eight elements: **goal, context, material, limits, autonomy** (when to stop and ask), **definition of done, verification** and **shape of the response**. The prompt is printed as Markdown on **stdout**; questions, warnings and messages go to **stderr**, so you can pipe it: `engkit prompt --from p.yaml | pbcopy`. Headings use the language of the checklist (`--lang`); what you type is kept as is.

**Handing work between agents.** `--preset build` is for the agent that works: its own branch, opens the pull request, does not merge, and leaves the state in git, pending items and ADRs. `--preset peer-review` is for the other one: it reads those and edits nothing.

**Single source.** The questions, examples, checks, "weak" and "checkable" wording and the presets live in [`checklists/es/ai-prompt.md`](checklists/es/ai-prompt.md) and [`checklists/en/ai-prompt.md`](checklists/en/ai-prompt.md). The tool reads them, nothing is duplicated in the code: edit the Markdown to change what it asks, warns about or preloads. The format is described in [`checklists/README.md`](checklists/README.md).

**Guided mode** (needs a terminal): `engkit prompt` asks one question per element, showing the question, an example and the checks. In multi-line fields press **Enter twice** to submit; **Ctrl+C** cancels (exit 130). It starts by offering a preset; the preset's limits and verification are pre-filled and editable. At the end it shows the warnings and lets you fix the weak elements, then offers to save.

**Non-interactive mode**: with `--from <file.yaml|json>` or any element flag nothing is asked. Flags override the file, element by element (lists are replaced).

```bash
engkit prompt --from prompt.yaml
engkit prompt --preset bugfix --goal "Fix the 500 on POST /orders" \
  --done "POST /orders without items returns 400 and the new test passes" \
  --verify '`npm test`' --material @adr:ADR-0001 --limit @claude --save fix-orders
```

| Option | Description |
|---|---|
| `--from <file>` | Answers file (`.yaml`, `.yml` or `.json`) |
| `--preset <id>` | `research`, `feature`, `bugfix`, `refactor`, `review`, `build` or `peer-review`: adds typical limits and verification before yours |
| `--goal`, `--context`, `--autonomy`, `--done`, `--response` | One value per element |
| `--material`, `--limit`, `--verify` | Repeatable |
| `--checklist <id>` | Repeatable: add the limits and verification of a checklist (see below) |
| `--save [name]` | Save the prompt and its answers (see below) |
| `--no-gitignore` | Do not add the prompts folder to `.gitignore` |
| `--allow-secrets` | Print and save even if a possible secret is detected |
| `--no-env-scan` | Do not compare the prompt with values from `.env` files |
| `--strict` | Exit 1 when there are warnings about empty or weak elements |

Answers file (keys are always in English; unknown keys are an error):

```yaml
preset: bugfix            # optional
goal: Fix the 500 on POST /orders when items is missing
context: Only happens with mobile clients v1.
material:
  - "@adr:ADR-0001"        # a path, see "Project integration"
  - src/orders/handler.ts
limits:
  - "@claude"
  - Do not change the database schema
autonomy: Stop and ask if the public API has to change.
done: POST /orders without items returns 400 and the new test passes
verify: "`npm test`"       # text or a list
response: A 3-line summary and a table of changed files.
```

**Warnings** never block (exit 0, or 1 with `--strict`): an empty element (with specific messages for "no limits set" and "does not say when to stop and ask"), vague wording taken from the checklist (`improve`, `make it work`...), a definition of done that is not checkable (no command in backticks, no number and no checkable wording) and a verification without a command.

**Project integration** (needs `.engkit.json`). The guided mode offers the **accepted ADRs** and the **open pending items** as material, and `CLAUDE.md` as a limit (it says when `CLAUDE.md` has no rules yet). Only a path is added, never the content of the document:

```
- docs/adr/0001-use-postgresql.md (ADR-0001: Use PostgreSQL)
- docs/pending.md:19 (P-01: Confirm retention period)
- Follow the rules and constraints in CLAUDE.md.
```

In files and flags use `@adr:ADR-0003`, `@pending:P-04` and `@claude`. A reference that does not resolve is an error (exit 2), and so is an ADR that is not accepted (use its path as plain text to include it anyway). Without those tokens nothing is added automatically.

**Checklists.** `--checklist <id>` (or `<id>:<variant>`) adds the short "For a prompt" block of a [checklist](checklists/README.md) to the limits and verification, after the preset's items and before yours. It is never automatic: in guided mode the one that fits the preset is offered, and the default answer is no.

| Checklist | Variants | Offered with preset |
|---|---|---|
| `code-review` | `feature`, `bugfix`, `refactor`, `docs`, `dependencies` | `review` (asks the PR type) |
| `definition-of-done` | | `feature`, `bugfix`, `refactor` |
| `system-design` | | only with the flag |
| `threat-model` | | only with the flag |

With only `--checklist` the mode is still guided, with the items pre-filled. A saved answers file contains the added items, so `--from` rebuilds the same prompt without the flag.

**Secrets.** Before anything is printed or saved the prompt is checked for private keys, AWS, GitHub, Anthropic, OpenAI, Slack, Google and Stripe keys, JWTs, URLs with credentials, `api_key=`/`password=`-style assignments, and for **values from your `.env` files** (variables whose name suggests a secret, or whose value looks like a token; `.env.example` is ignored). If one is found, **nothing is printed or saved**, the findings are shown on stderr masked (`ghp_***`, or `.env:API_TOKEN`, never the value) and the exit code is 1. `--allow-secrets` overrides it. This is a heuristic, not a replacement for a real secret scanner. The `.env` files are only read in memory to compare; use `--no-env-scan` to skip it.

**Saving.** `--save [name]` writes `prompts/YYYY-MM-DD-<name>.md` and a `.yaml` with the answers next to it, never overwriting a file; `engkit prompt --from prompts/<file>.yaml` rebuilds the same prompt. In a git repository the folder is added to `.gitignore` the first time (and the command says so): generated prompts are working artifacts, may carry internal context, and only point to your documents instead of copying them. To keep one, move its `.yaml` to a versioned folder. Change the folder with `"promptsDir": "docs/prompts"` in `.engkit.json`.

Exit codes: **0** ok, **1** blocked (secret, or warnings with `--strict`), **2** bad input or no terminal (use `--from` or flags), **130** cancelled.

### `engkit branch [ticket] <description...>`

Creates and switches to `<type>/<TICKET>-<description>`, or `<type>/<description>` without a ticket. The name is printed on stdout.

```bash
engkit branch ABC-123 "Agregar paginación" --type fix   # fix/ABC-123-agregar-paginacion
engkit branch update dependencies --type chore          # chore/update-dependencies
engkit branch "Add login" --dry-run                     # only prints feature/add-login
```

| Option | Description |
|---|---|
| `--type <type>` | Prefix. Default: `branch.defaultType` |
| `--ticket <id>` | Ticket ID; without it the first word is used if it matches the pattern |
| `--from <ref>` | Base commit or branch (no upstream is set) |
| `--dry-run` | Only print the name |

Settings in `.engkit.json`, all optional (these are the defaults):

```json
{
  "branch": {
    "types": ["feature", "fix", "chore", "docs", "refactor", "test"],
    "defaultType": "feature",
    "ticketPattern": "[A-Z][A-Z0-9]+-\\d+",
    "requireTicket": false
  }
}
```

`ticketPattern` must match the whole ID and is case-sensitive: with the default, `abc-123` is part of the description. With `"requireTicket": true` a branch without a ticket is refused. The description is lower-cased, loses its accents and is cut at 60 characters. If a custom `types` list lacks `feature`, its first entry is the default.

It **refuses** to create a branch whose name matches `protectedBranches` (compared ignoring case, also with `--dry-run`) or that already exists. Exit code: **0** ok, **1** refused or git failed, **2** bad input or no repository.

### `engkit changelog <from> <to>`

Adds a section to `CHANGELOG.md` from the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) in `<from>..<to>`.

```bash
engkit --lang en changelog v1.1.0 HEAD --release v1.2.0
engkit changelog v1.1.0 v1.2.0 --stdout
engkit changelog v1.0.0 --from-start       # first release: everything up to v1.0.0
```

| Option | Description |
|---|---|
| `--release <name>` | Heading name. Default: `<to>` if it is a tag, else `Unreleased` |
| `--from-start` | Take only `<to>` and read its whole history |
| `--stdout` | Print the section and write nothing |
| `--force` | Rewrite the section when the release is already in the file |
| `--all` | Also list `docs`, `refactor`, `test`, `build`, `ci`, `style`, `chore` and `revert` |

Sections: breaking changes (`type!:` or a `BREAKING CHANGE:` footer, whatever the type), features, fixes, performance and **other**, which holds every message that does not follow the convention or has an unknown type, so nothing is dropped silently. Merge commits are skipped, and the number of commits left out by type is reported on stderr. The section date is the date of the `<to>` commit, so the same history gives the same text. New sections go above the previous releases and no other line changes. Headings follow `--lang`. `@name` is wrapped in backticks and `<` is escaped, so publishing the text notifies nobody.

Exit code: **0** ok, **1** the release is already in the file, **2** bad input, no repository or shallow clone.

### `engkit env example` and `engkit env check [files...]`

Work with the **names** of the variables in `.env*` files. **Values are never printed or written**: output has only variable names, file names, line numbers and fixed messages.

- `env example` creates `.env.example` with `NAME=` lines from `.env` and `.env.*`, or appends the missing names to it. Existing lines are not changed; values and comments are not copied. It does not write through a symlink.
- `env check` lists what each file lacks compared with `.env.example` (without one, with all the compared files together) and warns about variables that are not in the example. A variable with an empty value counts as present. `--json` prints `{ ok, reference, files[], errors[] }`.

Files ending in `.example`, `.sample`, `.template`, `.dist`, `.bak`, `.orig`, `.swp`, `.swo` or `~` are not sources.

**It fails closed.** Quoted multi-line values and PEM blocks are skipped as values. Any line that cannot be read for certain (unknown syntax, unclosed quote, unquoted multi-line value, backslash continuation) makes that file yield no names: only `file:line` and the reason are shown, and `env example` writes nothing. **Limit:** an unquoted multi-line secret is invalid dotenv; it is detected in the usual cases, but a continuation line that looks exactly like a valid assignment cannot be told apart from one. Quote multi-line values.

Exit code: **0** ok, **1** missing variables (`check`), **2** a file could not be read, or there is nothing to do.

With the [agent profile](#agent-profile-engkit-init---profile-agent), an agent can run `engkit env check` (it prints names only), but the guard blocks commands that name an `.env` file.

### `engkit ai commit` and `engkit ai pr`

Write a commit message or a pull request description with the [Anthropic API](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/typescript) or the [Codex CLI](#provider-codex). **Off by default**, and every real call costs money. What follows describes the default provider, `anthropic`.

> **Once you turn it on, the diff, file names and commit messages are sent to an external service. Check your organization's policy first.** What Anthropic keeps depends on your account; see [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention).

Turn it on per project in `.engkit.json` and export your key (`ANTHROPIC_API_KEY` is read from the environment only, never from a file, and is never printed):

```json
{ "ai": { "enabled": true } }
```

```bash
engkit ai commit --dry-run    # checks and shows what would be sent; sends nothing
engkit ai commit              # asks before sending, then asks before committing
engkit ai pr                  # title and description of this branch's pull request, only printed
engkit ai pr --with-diff      # sends the diff too
engkit ai pr --create         # creates it with gh, after a confirmation
engkit ai baseline add --reason "fake tokens of the tests"   # accept reviewed findings
```

| Setting in `ai` | Default | Meaning |
|---|---|---|
| `enabled` | none (off) | must be `true` |
| `provider` | `anthropic` | `anthropic` or [`codex`](#provider-codex) |
| `model` | `claude-sonnet-5-5` | any [model ID](https://platform.claude.com/docs/en/models/overview) |
| `language` | `auto` | `auto` follows the last 20 commit subjects (they are sent too; English without history), or `es`, `en` |
| `maxDiffChars` | `100000` | most characters sent in one request |
| `maxOutputTokens` | `1024` (commit), `4096` (pr) | `max_tokens`, 1 to 16000; one value replaces both defaults |
| `baseBranch` | default branch of `origin`, else `main` or `master` | base of `ai pr` (`--base` wins) |

**What is sent.** `ai commit`: the diff of `git diff --staged` and the list of files. `ai pr`: branch names, the full commit messages of `base..HEAD` (trailers included) and the list of changed files with line counts; the diff only with `--with-diff`. Never sent, with no option to change it:

- Files that usually hold secrets, **not even their names**, renames from or to them included: `.env*` (`.env.example` too), `*.env`, `*.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `.npmrc`, `.pypirc`, `credentials*.json`. The patterns ignore case and apply to every folder of a path. A commit message or another file that mentions one of those names is sent as written.
- The content of lockfiles (npm, yarn, pnpm, bun, Deno, Cargo, Poetry, uv, Pipenv, Composer, Bundler, Go, NuGet, Gradle, Nix, Pub, CocoaPods, Mix) and of binaries; only their names.

**Secrets.** Everything that would be sent (added, removed and context lines, names, messages) goes through the secret check of [`engkit prompt`](#engkit-prompt), plus your `.env` values and the API key in use. If something is found, nothing is sent; there is no `--allow-secrets` here.

The "secret assignment" rule (a name containing `token`, `secret`, `password`, `api_key`... that is assigned a value) depends on the file. All other patterns work the same everywhere.

| Where | Not a finding | Still blocks |
|---|---|---|
| Code: `.ts .tsx .js .mjs .cjs .py .go .java .cs .rb .php` | an unquoted identifier, member access or call, such as a token limit read from `request.maxTokens`, `await getToken()` or `os.getenv("DB_PASSWORD")` | quoted literals, also concatenated, as a fallback or as an argument; unquoted values that are not references (numbers, `abcd-efgh-ijkl`); assignments inside a string or a comment |
| Everything else (`.yaml .yml .ini .properties .toml .conf`, `.json`, `.sh`, `.md`..., commit messages and names) | nothing: the rule applies as in `engkit prompt` | any value of 12 characters or more |

Only literals that start with 12 characters of the kind a token is made of (letters, digits, `/ + _ = . -`) are reported, and an upper-case name that is the only argument of a call or index is read as the name of a variable. The check reads one line at a time: it does not know that a line is inside a multi-line string or comment opened earlier, nor that an expression continues on the next line, and it does not match quoted keys (`"password": "..."`). It is a heuristic, not a replacement for a secret scanner.

**Reviewed exceptions: `.engkit-secrets-baseline.json`.** For findings that are not secrets (fake values in tests, examples):

```bash
git add <files>
engkit ai baseline add --reason "fake tokens used by the tests"
```

It checks the **staged** changes, shows each new finding masked, asks (default no; it needs a terminal and has no `--yes`) and appends one entry per finding:

```json
{
  "version": 1,
  "findings": [
    { "fingerprint": "<SHA-256 of file, rule and value>", "file": "test/auth.test.ts", "rule": "GitHub token", "reason": "fake tokens used by the tests" }
  ]
}
```

- The value is never stored. An entry accepts only that value, under that rule, in that file; a renamed file or a changed value blocks again. For a private key the value includes the lines of the key.
- An entry without a reason (or with unknown fields) is an error. Your `.env` values, your API key and findings in commit messages or names cannot be accepted.
- **Review the file's changes in every pull request.** An entry lets that value be sent from then on, and anyone who can edit the file can add one. A fingerprint of a weak password can also be guessed offline: never accept a real secret, remove it and replace it.

**Size.** Over `maxDiffChars` nothing is sent and nothing is cut: the largest files are listed. Split the commit or raise the limit.

**Confirmations.** Before sending, the files, characters, approximate tokens (characters / 3, computed locally), model and destination host are shown, and the default answer is no. `--yes` skips only that question.

The terminal requirement of the second questions (and of `baseline add`) keeps scripts and agents from confirming by accident. It is not a security boundary: a program that creates its own terminal can answer.

- `ai commit` prints the message to stdout and, only if it is a [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/), asks again: commit, edit in the git editor, or cancel (default). This needs a terminal. If the staged changes changed meanwhile, nothing is committed. Git hooks run as usual.
- `ai pr` prints the title, a blank line and the description, with `@mentions` wrapped in backticks. `--create` needs a terminal, [`gh`](https://cli.github.com/) logged in, and the branch pushed to `origin` at your current commit; it checks this before sending anything, asks again (default no) and calls `gh pr create --head`, so nothing is ever pushed or forked. It expects `origin` to be the repository of the pull request (not a fork).

**Approximate cost per call.** Calculated on 2026-11-30 from the [pricing page](https://platform.claude.com/docs/en/about-claude/pricing); check it for current prices. "Typical" is 5,000 input and 300 output tokens; "at the limits" is a full default request (about 33,000 input tokens) using every default output token. Retries and other content can change it.

| Model | Price per million tokens (input / output) | Typical call | `commit` at the limits | `pr` at the limits |
|---|---|---|---|---|
| `claude-haiku-5-5` (prompts up to 100K tokens) | $0.10 / $0.50 | $0.0007 | $0.004 | $0.005 |
| `claude-sonnet-5-5` (default) | $2 / $10 | $0.013 | $0.08 | $0.11 |
| `claude-opus-5-5` | $4 / $20 | $0.026 | $0.15 | $0.21 |
| `claude-fable-5-2` | $8 / $40 | $0.052 | $0.31 | $0.43 |

Thinking tokens [count against `max_tokens`](https://platform.claude.com/docs/en/build-with-claude/thinking). For `claude-sonnet-5-5` and `claude-haiku-5-5` engkit turns thinking off. Other models keep their default: Opus 5.5 and Fable 5.2 always think, so the answer may be cut with the default limits; raise `maxOutputTokens` if so. A declined or cut answer is an error: no other model is tried.

Exit codes: **0** ok, **1** blocked (secret, size, answered no to sending) or failed, **2** not enabled, bad input or missing requirement, **130** cancelled.

#### Provider `codex`

```json
{ "ai": { "enabled": true, "provider": "codex" } }
```

The request goes through your [Codex CLI](https://learn.chatgpt.com/docs/non-interactive-mode) to OpenAI, with your Codex login or `CODEX_API_KEY`. Same protections as above: off by default, the secret and size checks, the same files left out, the confirmation, `--dry-run`. engkit says if the CLI is not installed or has no session before asking anything. `ai.model` is passed with `--model` (default: the CLI's); `ai.maxOutputTokens` does not apply and token counts are not reported.

**Codex is an agent, not an API: it could read files on its own.** engkit runs `codex exec` in an empty temporary folder, with `--sandbox read-only --ephemeral --ignore-user-config --ignore-rules`, web search and tools (shell included) disabled, the prompt on stdin, and without `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` and similar keys. This **reduces** the risk and does not remove it: a read-only sandbox allows reading, and what the CLI does inside was not verified (no test calls it). Your global `~/.codex/AGENTS.md` may still be sent. Flags were taken from `codex exec --help` of 0.172.0. On Windows only a `codex.exe` on the PATH is found, not an npm `.cmd` shim.

A `cursor` provider is pending (see the [roadmap](ROADMAP.md)). An example of review in CI, not active: [`knowledge/ci-cd/codex-review.md`](knowledge/ci-cd/codex-review.md).

### `engkit mock <openapi.yaml|json>`

A local mock server for an API, built from an OpenAPI 3.0 or 3.1 file or from a plain list of routes.

```bash
engkit mock openapi.yaml                       # http://127.0.0.1:4010
engkit mock openapi.yaml --port 0 --validate reject --delay 100-500
engkit mock routes.json --fail "GET /health=503" --cors http://localhost:5173
```

| Option | Description (default) |
|---|---|
| `--port <port>` | Port; `0` picks a free one (`4010`) |
| `--host <host>` | Address to listen on (`127.0.0.1`). Any other address prints a warning: there is no authentication |
| `--seed <number>` | Seed of the generated data, delays and random errors (`1`) |
| `--delay <ms\|min-max>` | Simulated latency, up to 60000 ms |
| `--fail "<METHOD> <path>=<code>"` | A route always answers that status (repeatable); the path is the one in the file |
| `--error-rate <0-1>`, `--error-status <code>` | Random errors (`0`, `500`) |
| `--validate warn\|reject` | Check requests: log the problems, or also answer `400` (off) |
| `--cors <origin>` | Let browser pages of that one origin call the server (off; `*` is not accepted) |
| `--base-path <path>` | Prefix of every route (the path of `servers[0].url`; its host is ignored) |

**Responses.** The status is the lowest declared `2xx`. The body is the media type's `example`, else the first of its `examples`, else data from the schema (which uses nested `example`, `default`, `const` and `enum` when present). A request can ask for another response with `Prefer: code=404` or `Prefer: example=<name>`; a code the route does not declare gets a generic error body. `--fail` wins over `Prefer`, and `Prefer` over `--error-rate`.

**Path values.** In generated data, a field of the body named like a path parameter takes the value of the request: with `/users/{id}`, `GET /users/1` answers `"id": 1`. It wins over the field's `example` and `default`, never over its `const` or `enum`. It applies to the fields of the body itself (also through `$ref`, `allOf`, `oneOf` and `anyOf`), not to nested objects or lists, and only when the field can hold the value (type, limits, `pattern` and the formats below; a field with a `pattern` ignores values over 256 characters). Otherwise the field is generated as usual. An `example` of the whole response, or of the whole object, and the bodies of a routes file are never changed.

**Formats.** Strings with `format` `email`, `date`, `date-time`, `time`, `uuid`, `uri`, `url`, `hostname`, `ipv4`, `ipv6` or `byte` look like it, using reserved addresses and domains for the network ones. `minLength` and `maxLength` are applied to plain strings, `email`, `uri` and `url`, and a `date-time` drops its milliseconds to fit 20 characters; when a limit does not allow the format (a `date` of 4 characters), the format wins. The other formats keep their own length.

**Determinism.** The same seed, method, route and path values give the same data, whatever the order of the requests. Dates start from a fixed day, not from the clock. Delays and random errors follow the order of arrival.

**Routes file** (`{id}` marks a variable segment; `status` defaults to 200, `delayMs` overrides `--delay`):

```json
{ "routes": [ { "method": "GET", "path": "/users/{id}", "status": 200, "headers": {}, "body": { "name": "Ana" }, "delayMs": 100 } ] }
```

**Safety**

- The server never connects anywhere: only references inside the file (`#/...`) are read (a file with any other `$ref` does not start), `externalValue` is not fetched, and callbacks and webhooks are ignored.
- The log has the method, the route template (`/users/{id}`), the status and the time. It never shows headers, bodies, query values or path values; unknown paths appear as `(no route)`.
- On loopback, requests whose `Host` is not `localhost`, `127.0.0.1` or `[::1]` get `403`, so a web page cannot reach the server through DNS rebinding.
- Request bodies are limited to 1 MB.

**What is not covered**

- `--validate` checks path, query and header parameters (default styles) and JSON bodies. It does not check authentication, cookies, `format`, objects in parameters or non-JSON bodies. What it skips in your file is listed at start-up. Problems name the place and the rule, never the value received.
- Generated strings ignore `pattern`, so they may not match it.
- Swagger 2.0, `$dynamicRef` and references relative to a schema's own `$id` are not supported.
- A schema with a very slow `pattern` can block the server while it checks a request.

Validation uses [`ajv`](https://ajv.js.org/), the only new dependency: a partial validator of our own could accept invalid requests without saying so. The server, the router and the data generator are plain Node.

Exit code: `0` stopped with Ctrl+C, `2` it could not start.

### `engkit scaffold <template> <destination>`

Creates a project from one of your own templates. `engkit` ships no project templates.

```bash
engkit scaffold --list
engkit scaffold node-api ../invoices --dry-run          # files, commands and conflicts; creates nothing
engkit scaffold node-api ../invoices --var name=invoices
```

| Option | Description |
|---|---|
| `--templates <dir>` | Templates folder. Otherwise `scaffold.templatesDir` of `.engkit.json`, otherwise `~/.engkit/templates` |
| `--var <name=value>` | Value of a variable (repeatable). At a terminal the others are asked; without one their defaults are used |
| `--owner <name>` | Value of `{{engkit.owner}}` (default: `git config user.name`, else `TODO`) |
| `--dry-run` | Show what would be created and run |
| `--no-run` | Create the files and do not run the template's commands |
| `--list` | List the templates of the folder |

```json
{ "scaffold": { "templatesDir": "~/work/templates" } }
```

The path may be absolute, start with `~`, or be relative to the project. The command always prints which folder it uses.

**Template format**

```
node-api/
  engkit-template.yaml
  files/                      # copied to the destination
    package.json
    src/{{engkit.name}}.js
```

```yaml
description: Minimal Node API
variables:
  name:
    description: Package name
    default: "{{engkit.dest}}"        # defaults may use dest, date and owner
    pattern: "[a-z0-9-]+"             # the whole value must match
  license: { default: MIT }
init:                                  # optional: run "engkit init" in the new project
  profiles: [base, agent]              # also "agent: reviewer" and, for rebuild, "with: [data]"
commands:                              # optional: program and arguments, no shell
  - [npm, install]
```

Every key is optional, but `engkit-template.yaml` must exist. `{{engkit.<name>}}` is replaced in file contents and file names; any other braces (`{{ title }}`, `${{ github.ref }}`) stay as they are, and an unknown `engkit.` name is an error. `dest` (the name of the destination folder), `date` and `owner` are filled in. Binary files are copied unchanged.

**What it guarantees**

- **Nothing is overwritten.** If any file of the template already exists in the destination, no file is created. If writing fails halfway, what this run created is removed.
- A template cannot write outside the destination or inside `.git`: symbolic links in the template, links to follow in the destination, and values that would add separators to a file name are refused.
- **Commands run only after you say yes at a terminal** (default: no; no flag skips the question). Before asking, they are shown with the template files they name, the `scripts` of the template's `package.json` for package managers and its Makefiles for `make`. This cannot show everything a command does: installing packages can run their own scripts, and a command may read other files. They run one by one, without a shell, and stop at the first failure. On Windows only `npm`, `npx` and `.exe` programs can be run.
- `init` runs inside `engkit` after the files are copied and before the commands. It needs a new or empty destination, keeps the files the template brought, and the agent profile still asks before writing `.claude/settings.json` (without a terminal it stops there, and no command runs).

**Using a template from a git repository.** `engkit` does not download templates. Clone it yourself into your templates folder and **review it before using it**:

```bash
git clone <repository> ~/.engkit/templates/node-api      # without --recurse-submodules
cd ~/.engkit/templates/node-api
git log -1                                               # note the commit you reviewed
cat engkit-template.yaml                                 # commands and init profiles
find files                                               # every file, including hidden ones
engkit scaffold node-api /tmp/try --dry-run --no-run
```

Read the commands and every file that can run code later (`--dry-run` without `--no-run` marks them): `package.json` scripts, `.claude/`, git hooks, CI workflows, editor settings, shell scripts. After a `git pull`, review the changes again.

Exit code: `0` ok, `1` something exists, or `init` or a command failed, `2` bad input, `130` cancelled.

### `engkit project login|list|log|status|done`

Talks to [Project Tracker](https://github.com/dquancruz/project-tracker), my app for keeping track of my projects, so progress gets logged where the work happens.

```bash
engkit project login --url https://my-api.up.railway.app   # asks for the token (Profile → API tokens)
engkit project list                                         # projects, and how many are in progress against the limit
engkit project log "Deployed the API to Railway"            # journal entry for the project of this repo
engkit project log --kind blocker "Railway build pulls Expo"
engkit project status                                       # milestones, last activity, latest entries
engkit project done deploy                                  # tick the milestone whose title contains "deploy"
```

- **Which project:** `--project <slug>` (or the id, or a unique part of the name). Without it, the project whose `repo` link points to a GitHub remote of the current folder (`origin` first).
- **The token** is read from a hidden prompt, or from stdin when piped, never from an argument. `login` checks it against the API before saving it in `$XDG_CONFIG_HOME/engkit/project-tracker.json` (default `~/.config`), readable by the owner only. `logout` deletes the file; revoke the token in the app to disable it. Tokens cannot create or revoke other tokens.
- **Environment:** `PROJECT_TRACKER_URL` and `PROJECT_TRACKER_TOKEN` take precedence over the saved login (CI, scripts). The URL must be https, except `http://localhost`.
- `--kind` takes `progress` (default), `decision`, `blocker` or `idea`. Entries show up in the app as coming from engkit.
- `list --json` and `status --json` print the data for programs.

Exit codes: 0 ok; 1 the API refused the request, or `done` found no milestone or several; 2 not logged in, bad URL or token, project not found or ambiguous, or the API could not be reached.

### `engkit jira report <csv> [person]`

Turns a Jira CSV export (English or Spanish headers) into a JSON report and a summary of defects. Only Bug/Defect/Error rows are kept when the type column exists. `person` filters by assignee **or** reporter.

```bash
engkit jira report Jira.csv
engkit jira report Jira.csv "Jane Doe" --out ./out
```

| Option | Description |
|---|---|
| `--out <dir>` | Directory for the output files. Default: `reports/`, relative to the current directory |

Writes `report_<csv>[_<person>]_<timestamp>.json` and `summary_<csv>[_<person>]_<timestamp>.json`.

| Environment variable | Required | Description |
|---|---|---|
| `JIRA_BASE_URL` | No | Base URL of your Jira instance, e.g. `https://your-company.atlassian.net`. When set, each defect gets `url = <JIRA_BASE_URL>/browse/<KEY>`; otherwise `url` is `null`. `engkit` does not load `.env` files: export the variable in your shell. |

How to export the CSV from Jira: open your project, go to **Issues** (or filter the bugs you want), choose **Export → CSV (All fields)**.

Report structure:

```json
{
  "generated_at": "2026-05-06T...",
  "source_file": "Jira.csv",
  "filter_person": "Jane Doe",
  "total_processed": 12,
  "summary": {
    "byStatus":   { "Open": 5, "In Progress": 4, "Reopened": 3 },
    "byPriority": { "High": 4, "Medium": 6, "Low": 2 },
    "byAssignee": { "Jane Doe": 8, "Unassigned": 4 },
    "byReporter": { "John Smith": 7, "Alex Roe": 5 }
  },
  "defects": [
    {
      "key": "PROJ-123",
      "url": "https://your-company.atlassian.net/browse/PROJ-123",
      "summary": "Login fails on Safari",
      "type": "Bug",
      "status": "Open",
      "priority": "High",
      "assignee": "Jane Doe",
      "reporter": "John Smith",
      "created": { "iso": "2026-04-01T10:00:00.000Z", "readable": "April 1, 2026 at 10:00 AM" },
      "last_updated": { "iso": "2026-05-05T15:30:00.000Z", "readable": "May 5, 2026 at 03:30 PM" }
    }
  ]
}
```

Exit code: `0` ok (also when the person has no defects), `2` the CSV is missing, invalid or empty.

### `engkit jira oncall <report> [name] [sprint]`

Turns a report JSON from `engkit jira report` into a Markdown oncall ticket, ordered by priority (Blocker, Highest, High, Medium, Low). Prints the ticket and saves it.

```bash
engkit jira oncall reports/report_Jira_2026-05-13T19-06-42.json
engkit jira oncall reports/report_Jira_2026-05-13T19-06-42.json "Daniel Quan" "Sprint 42"
```

| Option | Description |
|---|---|
| `--out <dir>` | Directory for the ticket. Default: `tickets/`, relative to the current directory |

Defaults: name `Oncall Engineer`, sprint `Current Sprint`. Output file: `oncall_<name>_<timestamp>.md`.

Exit code: `0` ok (also when the report has no defects), `2` the report is missing or invalid.

**Workflow:** Jira CSV → `engkit jira report` (JSON) → `engkit jira oncall` (ticket)

### Migrating from the old `tools/` scripts

- `npm start -- <args>` in `tools/jira-defects-report` is now `engkit jira report <args>`; `tools/oncall-ticket-creator` is now `engkit jira oncall <args>`. Report and ticket contents are unchanged.
- Output goes to `reports/` and `tickets/` **in the current directory** (previously the tool's own folder). Use `--out <dir>` to choose another directory.
- The usage error for a missing argument now comes from the CLI parser, so its wording differs.

---

## 🌐 Web utilities

[`web/`](web/README.md) is a static site with a JSON formatter and type generator, a JSON / YAML / TOML / CSV / XML converter, a regex tester, a JWT decoder and, on a second page, Mermaid diagrams (live drawing, SVG and PNG export, and code generated from tables). Everything runs in the browser: nothing typed is sent anywhere. It is a separate package, is not part of the `engkit` install, and is not deployed automatically.

```bash
cd web && npm ci && npm run dev
```

---

## 🗺️ Roadmap

Notes that exist: [secure coding](knowledge/security/secure-coding.md), [CDK security](knowledge/cloud/cdk-security.md), [Raspberry Pi](knowledge/iot/raspberry-pi.md), Git and Markdown. The ones below do not exist yet.

### Knowledge

- Linux, Docker, SQL, Node.js
- Cloud, DevOps
- Game development
- Productivity
- Regex
- Shell aliases, PowerShell
- System design
- More CI/CD templates (there is one: [AI review with Codex](knowledge/ci-cd/codex-review.md))
- Interview prep

### Tools

See [ROADMAP.md](ROADMAP.md) for the phased plan of the `engkit` CLI and its status.

### Checklists

Code review, Definition of Done, system design and threat model are available in [`checklists/`](checklists/README.md).

---

## ✍️ Documentation Style

Each file should include:

- Command or concept
- Short description
- Example usage
- Common scenarios
- Gotchas, warnings, or tips

### Example

```
git reset --hard HEAD~1
Revert last commit locally and discard changes
WARNING: This is destructive and cannot be undone
```

---

## 📌 Naming Conventions

- Use kebab-case for file names
- Use clear, descriptive names
- Group related topics into folders
- Keep files focused and easy to scan
- Prefer multiple small files over one massive file

---

## 🧠 Philosophy

Write it down once.  
Never waste time re-learning the same thing twice.

This toolkit evolves with my skills, projects, and experience as an engineer.

---

## 📄 License

[Apache License 2.0](LICENSE). Copyright 2026 Daniel Quan Cruz (see [NOTICE](NOTICE)).

The CLI's production dependencies are installed by npm, each with its own licence. `test/licenses.test.ts` fails if one is not Apache-2.0, BSD-3-Clause, ISC, MIT or Unlicense. The web app is explained in [web/README.md](web/README.md#licences).

---

## 🤝 Contribution (Personal Rules)

- Keep it practical
- Keep it concise
- Prefer real-world examples
- Update notes when better practices are learned
- Treat this repo as a living document

---

Built for learning.  
Built for speed.  
Built for future me.
