# 0001: One living design doc plus ADRs

- Status: Accepted
- Date: 2026-12-25
- Decided by: Bill

## Context
Bill asked whether to use design docs or ADRs. Agents from different harnesses and sessions will change this repo,
often without the conversation that led to a decision. They need to know both what the system is now and why it is
that way, without reading history.

## Decision
Both, each for what it does best:
- **One design doc** (`docs/design/agent-comms-design.md`), kept current: the system as it is meant to be now.
- **ADRs** (`docs/adr/NNNN-*.md`), never rewritten once Accepted: one decision each, with the alternatives and why
  they lost. Changing a decision means a new ADR that supersedes the old one, and an update to the design doc.

## Consequences
- An agent reads the design doc for "what" and the ADRs for "why", and does not reopen a settled question without
  writing a superseding ADR.
- Two places to keep in step: the review checklist asks whether a change needs an ADR and a design-doc update.

## Alternatives considered
- Design docs only: the reasons get lost as the document is edited.
- ADRs only: no single current picture; a reader has to replay every record.
