---
id: REQUIREMENTS
date: 2026-12-02
owner: Jane Doe
---

# Requirements

Status as of 2026-12-02. <!-- engkit:date -->

<!--
Add them with `engkit requirements`. Each entry is `### RNF-01: title` followed by `- field: value` lines.
Requirements: category (users | sensitive-data | performance | availability | integrations | maintenance),
status (draft | confirmed | not-applicable), measure, target (with a number when possible), verify (PA or `command`),
source (F-xx or ADR), reason (only when not applicable), owner, date.
Constraints: `### RES-01: title` with kind (cloud | region | identity | database | other), value, decided_by,
origin (F-xx or ADR, required), owner, date.
-->

## Non-functional requirements

### RNF-01: Invoice search

- category: performance
- status: confirmed
- measure: p95 latency
- target: <= 300 ms
- verify: PA-0001
- source: F-01
- owner: Jane Doe
- date: 2026-12-02

### RNF-02: No users requirement

- category: users
- status: not-applicable
- reason: a test project
- owner: Jane Doe
- date: 2026-12-02

### RNF-03: No sensitive-data requirement

- category: sensitive-data
- status: not-applicable
- reason: a test project
- owner: Jane Doe
- date: 2026-12-02

### RNF-04: No availability requirement

- category: availability
- status: not-applicable
- reason: a test project
- owner: Jane Doe
- date: 2026-12-02

### RNF-05: No integrations requirement

- category: integrations
- status: not-applicable
- reason: a test project
- owner: Jane Doe
- date: 2026-12-02

### RNF-06: No maintenance requirement

- category: maintenance
- status: not-applicable
- reason: a test project
- owner: Jane Doe
- date: 2026-12-02

## Fixed constraints <!-- engkit:constraints -->

### RES-01: Deployment region

- kind: region
- value: eu-west-1
- decided_by: Legal
- origin: ADR-0001
- owner: Jane Doe
- date: 2026-12-02
