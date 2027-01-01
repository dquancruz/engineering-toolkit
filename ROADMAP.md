# Roadmap

Goal: a single CLI, `engkit`, that gathers my engineering tools. Requires Node.js 22 or newer.

One phase = one branch = one PR. Status is updated in the PR that finishes each phase.

| Phase | Scope | Status |
|---|---|---|
| 0 | **CLI base**: `engkit` skeleton (`--help`, `--version`, `--lang`, `.engkit.json`, es/en i18n), Jira tools migrated to `engkit jira report` / `engkit jira oncall`, `prepare` script, smoke tests, CI, `csv-parse` fix | Done |
| 1 | **Base documents**: `engkit init`, `engkit new adr\|pendiente`, `engkit index` (ADR, BITACORA, CLAUDE.md/AGENTS.md, glossary, pending items, current design) | Done |
| 2 | **Verifier**: `engkit check` (ADR immutability, dates, unique IDs, references, append-only log, owners, TODO fields, deleted ADRs), `engkit adr accept`, `engkit new adr --supersedes` | Done |
| 3 | **Prompt builder**: `engkit prompt` (guided and non-interactive, task presets, warnings, project links, secret detection, `checklists/{es,en}/ai-prompt.md` as source) | Done |
| 4 | **Agent profile**: `engkit init --profile agent` (reviewer and builder subagents, Claude Code permissions and a Node guard hook, settings merge with diff), `engkit agent test-guards`, `protectedBranches` | Done |
| 5 | **Git workflow and checklists**: `engkit branch`, `engkit changelog`, `engkit env`; code review, DoD, system design and threat model checklists, `engkit prompt --checklist`, `ask` rules for git commands that discard work, `CHANGELOG.md` | Done |
| 6 | **Legacy profile**: `engkit init --profile legacy`, business rules, acceptance tests, defects and sources register, `engkit new rn\|pa\|defecto`, hashed code evidence with `engkit evidence`, rule index, extra `check` rules | Done |
| 7 | **Requirements and rebuild profiles**: non-functional requirements and constraints, rebuild plan with vertical slices, strangler and data plans, `engkit requirements`, `engkit testplan` | Done |
| 8 | **Utilities web app** (`web/`): JSON formatter and type generator, format converter, regex tester, JWT decoder (static site, nothing leaves the browser) | Done |
| 9 | **Mermaid in the web app**: live diagrams with syntax errors, SVG and PNG export, Mermaid code from tables, on its own page | Done |
| 10 | **AI features**: `engkit ai commit`, `engkit ai pr`, off by default (needs `ANTHROPIC_API_KEY`) | Done |
| 11 | **The rest**: `engkit mock`, `engkit scaffold` | Done |
| 12 | **Road to 1.0**: the checklist below | In review |
| 13 | **Claude Code, Cursor and Codex**: `--target`, `engkit sync`, guards for each tool, `codex` provider of `engkit ai`, handoff presets, notes and checklists | Done |
| 14 | **Working with agents**: temporary specs (`engkit new spec`, `engkit spec list\|close`, `spec-stale`), pending items closed by deleting them (`engkit pending list\|close`), log entries and queries (`engkit new entrada`, `engkit log`), and an optional folder layout (`init --layout dir`) with one file per pending item and per log entry, so a team never edits the same file | Done |
| 15 | **Team profile**: `engkit init --profile team` (`task-plan` and `task-done` skills that call the commands of phase 14, CONTRIBUTING.md with the way of working, pull request template, CODEOWNERS for ADRs and agent rules, ignored personal settings, a CI workflow with `engkit check --strict`), `engkit layout migrate` from one file to folders | Done |
| 16 | **Projects that already have their own documents**: `init --without design,glossary` (`"without"` in `.engkit.json`), agent rules files without frontmatter left to the project, and English as the default language (`es` kept for projects with the Spanish default paths) | Done |
| 17 | **Reviewed exceptions for `check`**: an `exceptions` list in `.engkit.json` (rule, file, commit, reason) for the git rules, reported as `exception` warnings that stay warnings with `--strict`, and `exception-unused` | In review |
| 18 | **Project Tracker**: `engkit project login\|list\|log\|status\|done` (journal entries, milestones and the in-progress limit of [Project Tracker](https://github.com/dquancruz/project-tracker) from the terminal; token in a file readable by the owner only, or `PROJECT_TRACKER_URL`/`PROJECT_TRACKER_TOKEN`; project found from the GitHub remote) | In review |
| 19 | **Visual profile**: `engkit init --profile visual` (`handmade-images` and `handmade-videos` skills, in Spanish and English, for images and animations that follow a real technique instead of the usual AI look) | In review |

## Road to 1.0

Phase 12 ships as 0.12.0. Version 1.0.0 is a separate release, made once all of these are met:

- [ ] `engkit mock` and `engkit scaffold` used in at least one real project, and about 4 weeks without incompatible changes. **Pending, the owner's to confirm. Restarted with 0.16.0 (English by default, merged 2026-12-08; the owner's decision of 2026-12-10); ends 2027-01-05.** The first period started on 2026-12-01. The change of 0.12.0 to the data `mock` generates does not restart the period, and neither does its change to the exit codes: both go in before 0.12.0 is published (confirmed by the owner for the exit codes on 2026-12-01).
- [x] A written compatibility policy for command flags, exit codes, `.engkit.json`, frontmatter, the template manifest and the secrets baseline ([COMPATIBILITY.md](COMPATIBILITY.md)).
- [x] The whole test suite passing on Linux, Windows and macOS (CI; the browser tests of the web app run on Linux only).
- [x] Installing from the packed `.tgz` and upgrading a 0.x project, both tested on a clean machine (CI runners; projects made with 0.6.0 and 0.10.0).
- [x] License: Apache-2.0, with the `LICENSE` and `NOTICE` files and the `author` field.

## Decisions

- `--target` defaults to `claude`, and with it alone a project is as before. `AGENTS.md` is the main file (and `CLAUDE.md` imports it) only with `cursor` or `codex`; existing projects move only with `engkit sync --migrate`.
- Generated files are tracked by hash; a hand edit is replaced only after a confirmation at a terminal. Claude Code gets a pointer to each skill, not a copy or a link (links are fragile on Windows).
- Codex has no "ask" in hooks: discarding work asks through `.codex/rules` (experimental, prefix match only), so the decision of 0.5.0 to ask rather than block holds.
- No `check` rule for the trust Codex needs: engkit cannot read it, and a permanent warning would break `--strict`.
- The `codex` provider runs the CLI in an empty folder with tools disabled; it is documented as a reduction of risk, not a guarantee.
- The `cursor` provider and its CI example wait: Cursor became Grok Build on 2026-11-30 and the headless documentation had not settled.
- Phase 13 is additive and does not restart the stability period.

- Exit codes mean the same in every command (since 0.12.0): `0` done or nothing to do, `1` a negative result, `2` it could not run because of usage, input, configuration or a missing requirement, `70` a bug in engkit, `130` cancelled with Ctrl+C (`mock` stops with `0`). An unexpected error never prints its message or any path of the user: it says where to report it.

- `engkit mock` listens on 127.0.0.1 by default, refuses other `Host` names there, has CORS off, and never connects anywhere: only local `$ref`. Its log has route templates, never headers, bodies or values.
- The mock server, router and data generator are plain Node; `ajv` is used only for `--validate`, because a partial validator could accept invalid requests silently. `format` is not validated.
- A `scaffold` template is a folder with `engkit-template.yaml` and `files/`; variables are `{{engkit.name}}` so they do not clash with other template languages.
- `scaffold` creates nothing if any file exists. With `init`, the destination must be new or empty. Commands are argument lists without a shell or variables, shown first and confirmed at a terminal; no flag skips the question.
- No remote templates: they are cloned and reviewed by hand (arbitrary code through commands and files, mutable references, git transports and submodules, symlinks and credentials are the risks avoided).
- The version after Phase 11 is 0.11.0 and after Phase 12 it is 0.12.0; 1.0.0 waits for "Road to 1.0".
- Apache-2.0. `elkjs` (EPL-2.0 or GPL-3.0), which `mermaid` installs, is not distributed: the build replaces it with a stub and a test checks it (see `web/README.md`).
- From 1.0 the public interface and the rules for changing it are in `COMPATIBILITY.md`.
- CI runs the whole CLI suite and the web unit and build tests on Linux, Windows and macOS; the browser tests run on Linux only, in Microsoft's Playwright image. macOS (`ci-macos.yml`) runs after each merge to main, weekly and by hand, not on pull requests: its runners are often unavailable and a cancelled job must not block a PR.
- `mock` gives a path value only to the fields of the body itself that can hold it; examples of a whole response or object, `const` and `enum` are not replaced.

- `engkit ai` is off unless `.engkit.json` has `ai.enabled: true`. It sends the least it can: `ai pr` sends no diff without `--with-diff`; `.env`, key and credential files are never sent (not even their names), lockfiles and binaries only by name; none of this is configurable.
- The secret check of `engkit prompt` blocks the request with no override flag. In code files an unquoted reference is not a "secret assignment" (this replaced a closed list of environment references, which blocked ordinary code, like reading a token limit from a request object); configuration and unknown file types keep the strict rule.
- Other false positives are accepted one by one in `.engkit-secrets-baseline.json` (hash of file, rule and value, with a reason), reviewed in each pull request. `engkit prompt` is unchanged and has no baseline.
- `--dry-run` never calls the API. `--yes` skips only the question before sending: committing, creating a pull request and accepting a finding are always asked at a terminal. That stops unattended runs, it is not a security boundary. engkit never pushes.
- Official SDK (`@anthropic-ai/sdk`), default model `claude-sonnet-5-5` (`ai.model`). Thinking is turned off for Sonnet 5.5 and Haiku 5.5 so it does not use up the small output limit. No refusal fallback: the diff only goes to the model shown before sending. SDK logging and tracing are off.
- No test calls the API: commands use a fake client, the SDK adapter a fake `fetch`.

- `web/` is a separate package (Vite, Preact, TypeScript) with its own lockfile: no workspaces, nothing shared with the CLI, nothing in the npm tarball. Its logic is in `web/src/core` should the CLI need it later.
- Web privacy is enforced and tested: a Content-Security-Policy with `connect-src 'none'`, a reviewed scan of the build and browser tests. Libraries with network or `eval` code are avoided (`csv-parse` instead of `papaparse`).
- The JWT tool only decodes; it does not verify signatures.
- Mermaid has its own page, build, policy and budget (1 000 KB gzip), so the other tools keep theirs (150 KB) and a strict `style-src`. Only that page allows inline styles; no page allows `unsafe-eval`.
- ELK and KaTeX are left out of the Mermaid page (size, and the licence of `elkjs`). Mermaid is pinned: its reviewed list of the network scan holds exact counts.

- `requirements` is an independent profile (new systems need it without legacy); `rebuild` adds it and `legacy`.
- The sources register is shared by `legacy` and `requirements` (`sources.doc` in `.engkit.json`). `legacy.sources` from 0.6.0 is still read and `engkit init` moves it.
- One file per slice. A rule excluded from the rebuild with a reason is not reported as unplanned. The test plan links the tests instead of copying them.
- engkit never connects to a database: data counts are verified from a results file of numbers that the project's own script writes (`source + adjustments - excluded = target`).
- A strangler plan lists each table once with a single writer; the plan is validated, the database is not.

- Legacy profile: one file per rule, test and defect (diffs, history and merges per item). Code evidence is `<root>:<path>:<lines>` plus a hash of the lines, never a copy; roots are configured in `.engkit.json` and overridden per machine in `.engkit.local.json`. An unavailable root is reported as not verified and fails `--strict` unless `--allow-unavailable-evidence` is passed.
- The expected result of an acceptance test must come from a source that is not code (`expected_source`).
- Legacy rules and reference kinds apply only to projects with a `legacy` section in `.engkit.json`, which is separate from `paths`.

- Git commands that discard work (`git clean`, `reset --hard`, `checkout .`, `restore .`, `stash drop|clear`) are `ask`, not `deny`: they are legitimate but unrecoverable, so a person decides. Both `permissions.ask` and the guard (`permissionDecision: "ask"`) cover them, because rules do not match forms such as `git -C dir reset --hard`.
- Every phase ends with a `chore(release)` commit, in the same PR, that bumps the version and adds its `CHANGELOG.md` section with `engkit changelog`. The release workflow builds the notes with the same command. PRs are merged with merge commits.
- `engkit env` reads and writes variable names only and fails closed on anything it cannot parse for certain.
- `engkit prompt` adds checklist items only on request (`--checklist`, or accepting the offer in guided mode), and only the short prompt block of each checklist.

- The agent guards are one dependency-free Node script (`.claude/hooks/engkit-guard.mjs`) registered in exec form with `"onFailure": "block"`, so one entry works on Linux, macOS and Windows and fails closed. Deny rules in `permissions.deny` back it up for exact cases; `.env*` patterns and branch checks live only in the hook. Protected branches are `protectedBranches` in `.engkit.json` (default `main`, `master`; `*` wildcard). `engkit init` merges into an existing `.claude/settings.json` showing a diff first and never edits `CLAUDE.md` or `AGENTS.md`.

- `engkit prompt` uses `@clack/prompts` behind an `Asker` interface (small, native multi-line input). Generated prompts go to `prompts/`, git-ignored by default; a detected secret blocks the output unless `--allow-secrets`.

- Frontmatter keys (`id`, `status`, `date`, `owner`, `source`, `supersedes`, `superseded_by`) and status values are English and identical in es and en; only bodies and headings are translated.
- `engkit init` stores the path of every document in `.engkit.json`; other commands read paths from there, not from the language.
- The log has no `date` in its frontmatter (entries carry their own date), so appending never edits existing lines.

- Phase 14 separates **durable** documents (ADRs, current design, glossary, log) from **temporary** ones (specs and pending items), which are deleted when the work ends: git keeps their history, and what is worth keeping goes to an ADR or the current design first.
- A spec is one file in `specs.dir` (default `docs/specs`), with id `SPEC-<slug>`. `engkit spec close` deletes it only when every checkbox is ticked (`--force` skips that, and says so). `spec-stale` warns about specs older than `specs.staleDays` (default 30).
- Closing a pending item deletes it (`engkit pending close`). References to it stay valid: `check` takes the IDs that existed in git history as known. Without full history an unknown `P-` reference is a warning, not an error, because it may be closed. In the single file the highest number used is kept in the `last_id` frontmatter field, so a number is never given twice.
- `"layout": { "pending": "dir", "log": "dir" }` puts each pending item and each log entry in its own file, so people working in parallel never edit the same file and never get the same number. In that layout the ID of a pending item comes from its title (`P-<slug>`), and every log entry is append-only on its own (editing or deleting a committed entry is a `log-append-only` error). The single file stays the default, and nothing changes for projects without the key.
- Agents query documents through the CLI instead of reading them whole: `engkit pending list` and `engkit log --since 30d` print short lists, and the agent rules template says so.
- Phase 14 is built on the branch of phase 13 (it changes the agent rules template that phase 13 adds).

- Phase 16 comes from trying phase 15 on a real repository (finance-tracker) that already had its own `AGENTS.md` (with `CLAUDE.md` and others as symlinks) and its architecture in it: `check` demanded frontmatter in that file and warned forever about documents left out on purpose. A file engkit wrote keeps its `engkit:date` marker, so one that lost its frontmatter is still reported.
- **English is the default language since 0.16.0.** It is an incompatible change for a project without `"lang"` whose paths are not the Spanish defaults, and for commands run outside a project (`checklist`, `prompt`). It restarts the four weeks without incompatible changes of the 1.0 checklist (the owner confirmed it on 2026-12-10).
- Phase 17: exceptions cover only the rules that read git history (`adr-immutable`, `log-append-only`, `adr-deleted`, `rule-deleted`). The other rules look at the files as they are, so the file is fixed instead and nothing can be silenced for good.
- An exception is bound to the commit that made the change, not to a line: a later change to the same file is reported again, and an ADR or log entry is still checked after the excepted step. A change only in the working tree cannot be excepted.
- An excepted finding is reported as `exception` (a warning that `--strict` leaves as a warning, with the reason and the original message), so it stays visible without breaking CI. An entry that matches nothing is `exception-unused`, which `--strict` turns into an error; it is not reported in a shallow clone or outside git.
- Phase 17 is additive (a new key and two warnings that only appear with it), so it does not restart the stability period.
- Phase 15: the task skills are `task-plan` and `task-done` (not `plan` and `done`, which the tools may use for their own commands). They come only with the team profile: an `agent` profile without it stays exactly as before, which the upgrade tests check. They live in `.agents/skills/` and `engkit sync` makes each tool's files.
- The team profile writes a CI workflow that installs the engkit version that wrote it; CODEOWNERS lines stay commented out until owners are given, so GitHub does not request reviews from `@TODO`.
- `engkit layout migrate` keeps the numbers of the pending items (`P-07` in `07-<slug>.md`, accepted by `unique-id`), drops closed entries, and keeps the old paths in `layout.previous` so their history still makes references valid.
- Phase 19: the visual skills come only with the `visual` profile, so no other profile changes. It needs no base documents: without `.engkit.json` it creates one with only the language. Additive, so it does not restart the stability period.

- One CLI with subcommands; the Jira tools live inside it.
- Templates and checklists in Spanish and English, selected with `--lang es|en` (default `es`); `engkit init` stores the language in `.engkit.json`.
- Not published to npm. Main install method: `npm i -g <URL of the .tgz attached to a GitHub Release>`, built by the `release.yml` workflow on `v*` tags. Alternatives: clone + `npm link`, and `npm i github:...` inside a project. `npm i -g github:...` does not complete with npm 11.20.0 (see README, Install).
- JSON, type converter, regex and JWT utilities are a separate web app, not CLI commands.
- AI features come last and read `ANTHROPIC_API_KEY`; without it they fail with a clear message.

## Pending after Phase 13 (the owner's: they need real tools or tokens)

- [ ] In Cursor: check that it runs `.cursor/hooks.json` (try `git push origin main`), that an `allow` from a hook does not skip its own approval prompt, and that it reads `.claude/agents`, `.agents/skills` and the `.mdc` rules. See whether skills show twice.
- [ ] In Cursor: check what it does with the exec-form hook of `.claude/settings.json`.
- [ ] In Codex: trust a test project, review the hooks with `/hooks`, and try a blocked command, an `apply_patch` on `.env`, a rule that must prompt (also in `codex exec`), the skills and the subagents.
- [ ] On Windows: the Codex hook command line and the `codex` provider (npm installs `codex.cmd`, which engkit does not start).
- [ ] A real `engkit ai commit` with `"provider": "codex"`, checking that the CLI reads no files (needs a Codex login).
- [ ] Try `knowledge/ci-cd/codex-review.md` on a test repository (needs `OPENAI_API_KEY`).
- [ ] `cursor` provider of `engkit ai` and its CI example, once the headless documentation of Grok Build settles (binary name, output format, login check, key variable). Needs a login or key to try.

## Future ideas

- **Web end-to-end tests in the official Playwright image.** Run the browser tests of `web/` inside the official Playwright Docker image, which already has the browsers and their system packages, so CI no longer depends on the apt mirror.
