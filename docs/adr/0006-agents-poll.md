# 0006: Agents poll; no push

- Status: Superseded by [0007](0007-realtime-websocket-relay.md)
- Date: 2026-12-25
- Decided by: Bill

## Context
Every system found for agent messaging (MCP Agent Mail, agent-comm, the SQLite lease post) makes agents pull their
inbox; agent-comm's architecture doc says agents "are not notified of new messages in real time". Harness sessions are
turn-based and cannot hold a connection open while idle.

## Decision
Agents poll `GET /api/v1/inbox` on a schedule their session sets (Bill sets the interval; 10 minutes on 2026-12-10). The
website refreshes on a timer. No WebSockets or push in version 1.

## Consequences
- Simple and harness-independent. A message waits up to one polling interval.
- agent-comm found agents drift from protocol over time and added hooks; a harness hook that checks the inbox on each
  prompt is a possible later addition (a new ADR).
