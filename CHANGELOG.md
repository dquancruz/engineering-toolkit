# Changelog

## [v0.18.0] - 2026-12-15

### Features

- add engkit project to log progress and tick milestones in Project Tracker (7b42696)

## [v0.17.0] - 2026-12-10

### Features

- **check:** add reviewed exceptions for the git rules (ef880a2)

## [v0.16.0] - 2026-12-08

### Breaking changes

- make English the default language (d92626e)
  commands run outside a project (checklist, prompt) and projects without "lang" whose paths are not the Spanish defaults now get English instead of Spanish.

### Features

- **new:** add engkit new hld, a high-level design template with operational safeguards (3e165ee)
- support projects that already have their own documents (b014075)

## [v0.15.0] - 2026-12-08

### Features

- add the team profile with the task skills, and engkit layout migrate (09ef3ec)

## [v0.14.0] - 2026-12-08

### Features

- add temporary specs, close pending items by deleting them, log queries and a folder layout (ba66259)

## [v0.13.0] - 2026-12-02

### Features

- support Claude Code, Cursor and Codex with --target and engkit sync (8215e10)
- **ai:** add the codex provider to engkit ai commit and ai pr (4a1721c)

### Fixes

- **agent:** analyze commands of the Shell tool in the guard (6f77814)

### Security

- **agent:** the guard analysed commands only for a tool named `Bash`. Cursor names it `Shell`, also when it runs the Claude Code hooks, so by its documentation a push to a protected branch, a force push, `rm -rf` or a commit on `main` were not blocked there (not reproduced inside Cursor). Update installed projects with `engkit init --profile agent --update-guard`; until then `agent test-guards` warns. Projects that use Cursor should also add it as a target (`--target claude,cursor`)

## [v0.12.0] - 2026-12-01

### Breaking changes

- use the same exit codes in every command (6115e0c)
  usage errors, an invalid --lang or .engkit.json, init without a terminal to confirm, evidence without the legacy profile and jira with a missing or invalid file now exit 2 (they exited 1); unexpected errors exit 70 (they exited 1); Ctrl+C during init exits 130.

### Features

- license engkit under Apache-2.0 and publish third-party notices (2f24f0b)
- **mock:** use path values in the body and fit formatted strings to their length (30126ec)

## [v0.11.0] - 2026-11-30

### Features

- **mock:** add engkit mock, a local mock server from an OpenAPI or routes file (6f6e758)
- **scaffold:** add engkit scaffold, new projects from your own templates (670cf7a)

### Security

- **mock:** listens on 127.0.0.1 by default, refuses other `Host` names there, sends no CORS headers unless asked, never connects anywhere, and logs route templates instead of headers, bodies or values
- **scaffold:** nothing is overwritten, a template cannot write outside the destination, and its commands are shown and run only after a confirmation at a terminal

## [v0.10.0] - 2026-11-30

### Features

- **ai:** add engkit ai commit and engkit ai pr, off by default (06d909b)
- **ai:** add a reviewed secrets baseline, exclude key files and allow code references (9242b27)

### Security

- **ai:** files that usually hold secrets (`.env` variants, private keys, certificate stores, package registry settings and credentials files) are never sent, not even their names
- **ai:** the diff is checked for secrets before it is sent, with no override flag; in code files an unquoted reference is not a "secret assignment", while quoted literals still block
- **ai:** exceptions are accepted one by one in `.engkit-secrets-baseline.json` (a hash and a reason, never the value), at a terminal; review its changes in every pull request

## [v0.9.0] - 2026-11-27

### Features

- **web:** add a Mermaid page with live diagrams, SVG and PNG export and code from tables (47bb6eb)

### Fixes

- **web:** draw only allowed Mermaid types and write no invisible characters (7292e81)

### Security

- **web:** draw only an explicit list of Mermaid diagram types; `eventmodeling`, `venn` and `architecture` are refused, since Mermaid puts their text into the page as HTML
- **web:** refuse `$$…$$` formulas, which made Mermaid write the surrounding text into the page as HTML
- **web:** code generated from tables has no zero-width or control characters: only visible substitutes, listed per field

## [v0.8.0] - 2026-11-26

### Features

- **web:** add browser utilities for JSON, format conversion, regex and JWT (ca0cc29)

### Fixes

- **web:** warn when a regex evaluation is slow, since Safari gives up silently (98b165c)

## [v0.7.0] - 2026-11-26

### Features

- add the requirements and rebuild profiles with engkit requirements and testplan (7dcc4c7)
- share the sources register between the legacy and requirements profiles (496cb6f)

## [v0.6.0] - 2026-11-26

### Features

- add the legacy profile with business rules, acceptance tests, defects and hashed code evidence (9556f9f)

## [v0.5.0] - 2026-11-26

### Features

- **agent:** ask before git commands that discard work (280b78a)
- add engkit branch (3eb5e9d)
- add engkit changelog and use it for the release notes (36cec89)
- add engkit env (names only, never values) (1f94a31)
- add review, DoD, system design and threat model checklists and engkit prompt --checklist (4c963c1)

## [v0.4.0] - 2026-11-26

### Features

- add agent profile, engkit agent test-guards and protectedBranches (phase 4) (d9b763e)

## [v0.3.0] - 2026-11-24

### Features

- add engkit prompt, the prompt builder (phase 3) (7d38895)

## [v0.2.0] - 2026-11-24

### Features

- add init, new adr, new pendiente and index (phase 1) (fe76a11)
- add engkit check, adr accept and new adr --supersedes (phase 2) (002fa9f)

## [v0.1.0] - 2026-11-24

### Features

- add engkit CLI base and migrate Jira tools (0a29d03)
