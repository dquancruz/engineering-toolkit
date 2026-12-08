---
id: {{id}}
owner: {{owner_yaml}}
date: {{date}}
ticket: {{ticket_yaml}}
---

# {{title}}

<!--
A temporary document: it guides one task while it lasts and is deleted at the end with `engkit spec close {{slug}}`.
Keep it short (one page): whoever carries it out, a person or an agent, starts a new session reading only this.
Do not copy the ticket: link it. Do not repeat the ADRs: link them.
-->

## Goal

TODO: what changes, for whom and why, in two or three sentences.

## Scope

- In: TODO
- Out: TODO

## Plan

<!-- Small steps; each one leaves the project working and can be checked on its own. -->

1. TODO

## Verification

<!-- How to show it is done: tests, commands or criteria someone can observe. -->

- [ ] TODO

## Open questions

<!-- Tick each one when it is answered and write the answer. If it affects the whole project, move it to `engkit new pendiente`. -->

- [ ] TODO

## On closing

<!-- What has to outlive the spec. `engkit spec close` does not delete it while a box is unticked. -->

- [ ] New decisions are in an ADR (`engkit new adr`).
- [ ] Changes to components or boundaries are in the current design.
- [ ] Questions still open are in the pending items (`engkit new pendiente`).
