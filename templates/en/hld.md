---
id: {{id}}
status: draft
date: {{date}}
owner: {{owner_yaml}}
risk: {{risk}}
---

# {{title}}

Status as of {{date}}. Risk level: **{{risk_label}}**.

<!--
High-level design (HLD). Every section is always considered; what changes with the risk level is the depth.
If a section does not apply, write one line saying why instead of deleting it.
Each section ends with its decisions made and its open questions. Decisions that are hard to reverse go in an ADR (engkit new adr).
status: draft | review | approved.
-->

## Risk level and safeguards

| Level | When it applies | Minimum safeguards |
| --- | --- | --- |
| Low (`low`) | Internal tool, no sensitive data, easy to revert | Configurable parameters, basic logs, rollback |
| Medium (`medium`) | Business rules that affect users, deadlines, permissions | The above + overrides with a role, a reason and an audit trail |
| High (`high`) | Money, personal data, legal compliance, irreversible closures | The above + two-person approval, hard limits, alerts and a periodic review of exceptions |

## Diagram conventions

Diagrams are written as code (Mermaid, PlantUML) or in BPMN 2.0 and versioned with this document, so they change in the same PR as the design. Each diagram has a title, one line saying what it shows and a legend if it uses colours or symbols.

| What to show | Diagram | Suggested tool | Section |
| --- | --- | --- | --- |
| The system and its external actors | Context (C4 level 1) | Mermaid `C4Context` or `flowchart` | 3 |
| Services, databases and who calls whom | Containers / components (C4 levels 2-3) | Mermaid `flowchart`, Structurizr | 3 |
| Step-by-step interaction between components | Sequence | Mermaid `sequenceDiagram` | 3, 5 |
| States of an entity and their transitions | State machine | Mermaid `stateDiagram-v2` | 3, 6 |
| Entities and relationships | Entity-relationship | Mermaid `erDiagram` | 4 |
| Business process with roles, decisions and approvals | BPMN 2.0 (pools and lanes) | Camunda Modeler, bpmn.io | 2, 7 |
| Infrastructure and deployment | Deployment | Mermaid `flowchart`, draw.io with the cloud provider's icons | 11 |
| Phases and deliveries | Schedule | Mermaid `gantt` or `timeline` | 11, 14 |

BPMN is kept for business processes where roles and approvals matter (for example, requesting and approving an exception). For technical flows Mermaid is enough, and GitHub, GitLab and Confluence render it directly.

<!-- Example state machine with deadlines and overrides; replace it with your system's states or delete it. -->

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> InReview: individual deadline ends (7 days)
    InReview --> Closed: department deadline ends (14 days)
    Open --> Extended: override approved
    InReview --> Extended: override approved
    Extended --> InReview: extension ends
    Closed --> Reopened: override with two-person approval
    Reopened --> Closed: reopening ends
    Closed --> [*]
```

## 1. Context and scope

- [ ] Problem being solved and why now
- [ ] Measurable goals (what changes and how we know it worked)
- [ ] Out of scope, stated explicitly
- [ ] Actors: end users, internal roles (support, operations, admin) and external systems
- [ ] Assumptions and dependencies

## 2. Requirements

- [ ] Functional: end-user use cases
- [ ] Internal functional: support and operations use cases (look up, correct, extend, reopen)
- [ ] Non-functional: availability, latency, expected volume, data retention
- [ ] Constraints: legal, budget, stack or team

## 3. Proposed architecture

- [ ] Context and container diagrams (C4) showing who calls whom
- [ ] Main flow step by step, with a sequence diagram
- [ ] State flows: the entity's states and allowed transitions in a state diagram (including those only an internal role can make)
- [ ] Alternatives considered and why they were rejected

## 4. Data model

- [ ] Main entities and relationships, with an ER diagram
- [ ] Original value vs effective value: anything that can be changed by exception is stored as a separate record, without overwriting the original
- [ ] Traceability fields: created by, modified by, dates
- [ ] Soft vs hard delete, and retention

## 5. Interfaces and APIs

- [ ] Public endpoints or events (end user)
- [ ] Separate administrative endpoints, with their own authorization and never exposed in the user's UI
- [ ] Contracts: inputs, outputs, errors and versioning
- [ ] External integrations and what happens when they fail

## 6. Business rules and configurable policies

- [ ] List of rules (deadlines, limits, amounts, terminal states)
- [ ] Which are configuration parameters and which stay fixed in code, with the reason
- [ ] Who can change the global configuration, how it is audited and whether it applies to cases in progress or only to new ones
- [ ] Default values and valid ranges of each parameter

## 7. Administrative operations and exception handling

This defines everything the internal team can do and the user cannot, so that nobody has to touch the code or the database directly.

| Item | What to document |
| --- | --- |
| Exception cases | Real situations that justify it (e.g. extend a deadline, reopen a closure, pause the count) |
| Authorized roles | Who can request and who can approve; never the end user |
| Justification | Mandatory reason and ticket or case number |
| Limits | Hard caps (e.g. at most +7 days, at most 2 extensions per case) |
| Approval | When two-person approval (four-eyes) is required; always for irreversible actions |
| Validity | Whether the override expires on its own or is permanent |
| Visibility | How the affected record is marked and who is notified |
| Channel | Internal console or admin endpoint, separate from the user's UI |
| Reversal | How a wrongly applied override is undone |

- [ ] Real break-glass procedure (emergency access to infrastructure): who activates it, how it is recorded and the mandatory review afterwards
- [ ] Exception request and approval process in BPMN, with one lane per role
- [ ] Alert threshold: if exceptions exceed a given number per period, the business rule is reviewed

## 8. Security and access control

- [ ] Authentication and authorization (RBAC or ABAC); role × action matrix
- [ ] Least privilege: each internal role only with what it needs
- [ ] Sensitive data: encryption in transit and at rest, masking in logs and in the internal console
- [ ] Input validation in admin endpoints too (do not trust that "only support uses them")
- [ ] Main threats and how they are mitigated (see `checklists/en/threat-model.md`)

## 9. Audit and observability

- [ ] Immutable audit log: who, when, which action, previous value, new value, reason and ticket
- [ ] Log retention and who can read it
- [ ] Technical logs, metrics and traces of the main flows
- [ ] Business metrics, including the number of overrides per period, per role and per reason
- [ ] Alerts: what triggers an alert and who receives it
- [ ] Dashboard or query for support, so they do not need database access

## 10. Resilience and recovery

- [ ] Failure modes of each component and their effect on the user
- [ ] Retries, idempotency and timeouts
- [ ] Scheduled jobs (e.g. the automatic closure): what happens if they fail or run twice
- [ ] Backup, restore and recovery objectives (RPO and RTO)
- [ ] Runbook for the most likely incidents

## 11. Deployment, migration and rollback

- [ ] Deployment strategy (phased, feature flags, canary)
- [ ] Data migrations and whether they are reversible
- [ ] Rollback plan and the condition that triggers it
- [ ] Configuration per environment (dev, QA, prod) and deployment diagram

## 12. Testing

- [ ] Unit, integration and end-to-end tests of the main flows
- [ ] Edge cases of the rules (exact expiry dates, closures, time zones)
- [ ] Permission tests: an end user cannot run admin actions
- [ ] Override tests: limits, approval and audit record

## 13. Risks and decisions

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Exceptions become the norm | Support is overloaded and the rule loses its meaning | Caps, friction and a volume alert |
| Override wrongly applied | Wrong data or complaints | Reversal, two-person approval and audit trail |

- [ ] Design decisions with their reason, or links to the ADRs
- [ ] Technical debt accepted knowingly

## 14. Open questions and approvals

- [ ] Open questions, each with an owner
- [ ] Reviewers: technical, business, security and operations or support
- [ ] Document version history
