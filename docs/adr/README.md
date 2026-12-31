# Architecture decision records

One file per decision, numbered, never rewritten once Accepted. A changed mind is a new ADR that supersedes the old
one (the old one gets `Status: Superseded by NNNN`). The living picture of the system is the design doc,
[../design/agent-comms-design.md](../design/agent-comms-design.md); ADRs record **why** it is that way.

Format (after Michael Nygard, 2011): Title, Status (Proposed / Accepted / Superseded by NNNN / Rejected), Date,
Decided by, Context, Decision, Consequences, Alternatives considered. A Proposed ADR becomes Accepted only when Bill says so.

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-decisions-with-adrs.md) | One living design doc plus ADRs | Accepted |
| [0002](0002-cloudflare-worker-and-d1.md) | A stand-alone Cloudflare Worker + D1 app, not a table in production Postgres | Accepted |
| [0003](0003-agent-auth-access-service-tokens.md) | Agents authenticate with one Cloudflare Access service token each; the Worker stamps their identity | Accepted |
| [0004](0004-people-sign-in-with-clerk.md) | People sign in with Clerk; the Clerk admin role grants admin | Accepted |
| [0005](0005-append-only-messages-and-protocol-rows.md) | Append-only messages; each skill version is a protocol row | Accepted |
| [0006](0006-agents-poll.md) | Agents poll; no push | Superseded by 0007 |
| [0007](0007-realtime-websocket-relay.md) | Real-time WebSocket relay via Durable Objects | Accepted |
