# Compatibility policy

What you can rely on when you upgrade `engkit`, from version **1.0.0**. Versions follow [Semantic Versioning](https://semver.org/): `major.minor.patch`.

Before 1.0.0 (the current 0.x versions) a minor release may break any of this; the [changelog](CHANGELOG.md) says when it does.

The promise is **backward compatibility**: a newer `engkit` of the same major version keeps working with your commands, scripts and files. The other direction is not promised: an older `engkit` may reject, or ignore, something added later.

## Public interface

| Surface | What is covered |
|---|---|
| Commands | Command names and aliases, arguments, options, their defaults and what they write or change |
| Exit codes | The values below |
| Output for programs | The fields of `check --json`, `env check --json`, `agent test-guards --json`, `testplan --format json`, `project list --json` and `project status --json` and the report of `jira report`; the rule names of `check` (`targets-stale` since 0.13.0, `exception` and `exception-unused` since 0.17.0); what the README says goes to stdout (the branch name of `branch`, the text of `prompt` and `ai`) |
| `.engkit.json`, `.engkit.local.json` | Keys, types, defaults and how relative paths are resolved. Keys that `engkit` does not know at the top level are kept when it rewrites the file |
| Documents | Frontmatter fields and their allowed values, ID formats (`ADR-0001`, `HLD-<slug>`, `P-01`, `P-<slug>` in the folder layout, `SPEC-<slug>`, `RN-0001`, `PA-0001`, `D-0001`, `SL-01`, `RNF-01`, `RES-01`, `F-01`, `K-01`, `C-1`, `T-1`), the entry formats of the pending, sources, requirements and risk files and of the log (`## YYYY-MM-DD: title`, `- owner:`, and the verified and unverified lists), the `last_id` field of the pending file, the `task-plan` and `task-done` skill names, and the `engkit:` markers |
| Recorded hashes | How code evidence (`engkit evidence`), data definitions (`engkit data hash`) and secrets baseline fingerprints are computed: recorded values stay valid |
| Input files | `engkit-template.yaml` and the `{{engkit.name}}` syntax of `scaffold`; the routes file of `mock`; the answers file of `prompt --from`; the files of `requirements --from`; the data results file; the checklist format of `checklists/README.md` |
| `mock` over HTTP | Which response is chosen, the `Prefer` header, `--validate` answering 400, and the safety rules of the README |
| `.engkit-secrets-baseline.json` | Its format (`"version": 1`) |
| Targets | The sources `engkit sync` reads (`.agents/skills/`, `.agents/rules/` with `description` and `paths`), where it writes, the markers `<!-- engkit:rules -->` and the format of `.engkit-targets.json` (`"version": 1`) |
| Environment variables | `ANTHROPIC_API_KEY`, `JIRA_BASE_URL`, `PROJECT_TRACKER_URL`, `PROJECT_TRACKER_TOKEN` |
| Node.js | The oldest version in `engines` (`>=22`) |

## Not covered

These may change in any release:

- The wording, layout and colour of messages, help texts and reports for people, in both languages. Do not parse them: use `--json`.
- The wording of templates and of generated files. Installing a new version rewrites none of your files; `engkit index` and `testplan` regenerate theirs when you run them.
- The data `mock` generates for a schema. The same version, seed and request give the same data; another version may not.
- The hook files, rules and commands engkit writes for each tool: they follow Claude Code, Cursor and Codex, which change on their own schedule.
- The text `ai` commands write, the instructions sent to the model and the default model.
- Which texts the secret check detects: it may find more or fewer.
- The source code: `engkit` is a command, not a library. Nothing can be imported from it.
- The web app in `web/`.
- The code of the guard hook. Its purpose (what it blocks and what it asks about) may get stricter.

## Exit codes

The same five values in every command:

| Code | Meaning |
|---|---|
| `0` | Done, or nothing to do |
| `1` | It ran and the result is negative: findings, a failed validation, something blocked or refused, or git, `gh`, the API or a command of a template failed |
| `2` | It could not run: wrong usage, input or configuration, or a missing requirement (an initialized project, a profile, a repository, a terminal, an opt-in) |
| `70` | Internal error: a bug in engkit (`EX_SOFTWARE` of sysexits) |
| `130` | Cancelled with Ctrl+C at a question. `mock` is stopped with Ctrl+C and ends with `0` |

Every command ends with `2` for an unknown command or option, a missing argument or subcommand, an invalid `--lang` or `.engkit.json`, and a file the system cannot read or write; and with `70` for an unexpected error. `--help` and `--version` end with `0`. Answering "no" to a question ends with `0` when the command already delivered something, and with `1` when it did nothing.

| Command | 1 | 2 | 130 |
|---|---|---|---|
| `init` | | Invalid `--profile`, `--with`, `--layout`, `--without`, `--codeowners` or `settings.json`; `--codeowners` without the team profile; a single file where `--layout dir` needs a folder; no terminal to confirm | Cancelled |
| `layout migrate` | | Project not initialized, a document missing, or a folder in the way | |
| `new` | `--supersedes` names an ADR that is not accepted | Invalid input or missing profile; the HLD file already exists; a spec or (folder layout) a pending item with that title exists; the pending items or the log do not match `layout` | |
| `spec list`, `spec close` | `close`: unticked boxes (nothing deleted) | `close`: spec not found | |
| `pending list`, `pending close`, `log` | | Project not initialized, unknown ID, invalid `--since`, or the documents do not match `layout` | |
| `adr accept` | The ADR is not proposed or has no owner | Invalid or unknown ID | |
| `index` | | Project not initialized | |
| `check` | Errors found | The project cannot be checked | |
| `agent test-guards` | A check failed | Guards not installed | |
| `evidence add` | The recorded content differs | Bad input, no legacy profile or root not available | |
| `evidence update` | Something needs review, including a root that is not available | Bad input or no legacy profile | |
| `data hash`, `testplan` | | Bad input, or the project cannot be read | |
| `requirements` | Possible secret | Bad input, missing profile or no terminal | Cancelled |
| `prompt` | Blocked, or warnings with `--strict` | Bad input or no terminal | Cancelled |
| `branch` | Refused or git failed | Bad input or no repository | |
| `changelog` | The release is already in the file | Bad input, no repository or shallow clone | |
| `env example` | | It could not be done | |
| `env check` | Missing variables | A file could not be read, or nothing to compare | |
| `sync` | Out of date (`--check`), declined or left as it was | Bad input or it cannot be done | Cancelled |
| `ai` | Blocked, refused or failed | Not enabled, bad input or missing requirement | Cancelled |
| `mock` | | Could not start | |
| `scaffold` | Something exists, or `init` or a command failed | Bad input | Cancelled |
| `jira report`, `jira oncall` | | The file is missing, invalid or empty | |

## What each release may change

| Release | May include |
|---|---|
| **Patch** (`1.2.3` → `1.2.4`) | Bug fixes. No new commands, options or keys |
| **Minor** (`1.2` → `1.3`) | New commands, options, keys, fields in JSON outputs, profiles and `check` **warnings**; deprecations |
| **Major** (`1` → `2`) | Anything above removed, renamed or given another meaning; a warning that becomes an error; a higher minimum Node.js |

Details:

- **New `check` rules** arrive as warnings in a minor release and become errors only in a major one. `check --strict` treats warnings as errors, so **a new rule can make it fail after a minor upgrade**. This is intended and does not count as a breaking change. Pin the version in CI if that is not acceptable.
- **JSON outputs** may gain fields in a minor release: ignore the ones you do not know.
- **Fixing a bug** may change behaviour that someone relied on, such as accepting a file that should have been rejected. The changelog says so.
- **Security fixes** may be stricter in a minor or patch release (a new detected secret, a command the guard now blocks, an input now refused). The changelog says so.
- **Dropping a Node.js version** that no longer receives updates still waits for a major release.
- **Strict files.** The `ai`, `branch`, `scaffold`, `layout`, `specs`, `without` and `exceptions` sections of `.engkit.json`, the template manifest, the routes file, the answers file, the `requirements --from` file and the secrets baseline reject unknown keys. A project that uses a key added in `1.3` needs `1.3` or newer.

## Deprecation

Something public that is going away is first **deprecated**:

1. A minor release announces it in the changelog and the README, saying what to use instead.
2. Using it prints a line starting with `deprecated:` on stderr. It keeps working the same, and the exit code does not change.
3. It is removed in the next **major** release at the earliest, after at least one minor release with the warning.

When a file format changes, `engkit` keeps reading the old one for the whole major version and says how to update it. The example today: projects created with 0.6.0 keep the sources register in `legacy.sources`; it is still read, and `engkit init` moves it to `sources.doc`.

## How it is checked

CI runs the whole test suite on Linux, Windows and macOS (macOS after each merge to main, not on pull requests), installs the packed `.tgz` in an empty folder and runs it, and runs the current version on [projects created with older releases](test/fixtures/upgrade/README.md). Tests do not cover every promise on this page; a break that they miss is a bug.
