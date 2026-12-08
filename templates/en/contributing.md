# How we work

This project is worked on by people and coding agents (Claude Code, Codex, Cursor). This document is the team's agreement; the rules for agents are in [{{rules_name}}]({{rules_link}}).

## Documents

| What | Where | Lifetime |
|---|---|---|
| Architecture decisions | [ADRs]({{decisions_link}}) (`engkit new adr`) | Permanent: an accepted ADR is not edited, it is replaced |
| How the system is now | [Current design]({{design_link}}) | Updated in the same pull request that changes the system |
| Work in progress | One spec per task in `{{specs_dir}}/` (`engkit new spec`) | Deleted when done (`engkit spec close`) |
| Questions that affect the whole project | [Pending items]({{pending_link}}) (`engkit new pendiente`) | Deleted when answered (`engkit pending close`) |
| Facts checked outside the code | [Log]({{log_link}}) (`engkit new entrada`) | Permanent: an entry is never edited or deleted |
| What has to be done and by whom | The team's tracker | Not copied into the repository: linked |

If something fits none of these places, it is not written. Git keeps the history of what is deleted.

## The cycle of a task

1. **Plan.** A task that is not trivial starts with a spec (the `task-plan` skill or `engkit new spec`). A small task needs no spec.
2. **Review the plan.** A person reviews the spec before it is implemented. If the change is big, the spec goes first in its own pull request.
3. **Implement** in a new session that reads only the spec, in small steps, one commit per step.
4. **Verify** with tests and `engkit check`. What cannot be verified is not done.
5. **Close** (the `task-done` skill): what has to stay goes to an ADR, the design, the pending items or the log, and the spec is deleted.

## Pull requests

- Whoever opens a pull request answers for all its code, written by a person or by an agent.
- The description separates what the agent did from what was verified and how (see the template).
- Changes to ADRs, to {{rules_name}} and to the agents' configuration need the approval of the people in `.github/CODEOWNERS`.
- CI runs `engkit check --strict` and the tests.

## Shared and personal settings

- Shared (in git, changed through pull requests): {{rules_name}}, `CLAUDE.md`, `.claude/settings.json`, `.agents/`, `.engkit.json`.
- Personal (out of git): `CLAUDE.local.md`, `.claude/settings.local.json`, `.engkit.local.json`.

## Context and tokens

- One session per task; the plan lives in the spec, not in the chat.
- Query through the CLI instead of reading whole documents: `engkit pending list`, `engkit log --since 30d`, `engkit spec list`.
- What a test can verify is a test, not a rule in {{rules_name}}.
