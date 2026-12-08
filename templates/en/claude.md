---
id: CLAUDE
date: {{date}}
owner: {{owner_yaml}}
---

# CLAUDE.md

Rules for working on this project with Claude Code. Status as of {{date}}. <!-- engkit:date -->

<!--
Write only what cannot be derived from the code and someone will need to decide.
Link instead of duplicating: decisions live in the ADRs, not here.
What an automated test can verify must be a test, not a rule in this file.
-->

## Rules

- TODO: rules to follow when working on this project.

## Constraints

- TODO: what must not be done or touched (and why, with a link to the source).

## Way of working

- A task that is not trivial starts with `engkit new spec "<title>"`: work from that file and, at the end, move what has to stay to an ADR or the current design and close it with `engkit spec close <spec>`.
- For the open pending items use `engkit pending list`, and for the log `engkit log --since 30d`: do not read those documents whole.
- Close an answered pending item with `engkit pending close <ID>` after putting the answer in an ADR or the current design.

## Decisions

Architecture decisions are in [the ADR index]({{decisions_link}}). Before proposing a design change, review the ADRs with status `accepted`.

## Project documents

- [Log]({{log_link}})
- [Glossary]({{glossary_link}})
- [Pending]({{pending_link}})
- [Current design]({{design_link}})
- [AGENTS.md]({{agents_link}}) points to this file.
