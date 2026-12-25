# 0005: Append-only messages; each skill version is a protocol row

- Status: Accepted
- Date: 2026-12-10
- Decided by: Bill

## Context
The Claude Doc board kept only 6 messages and numbered them by hand. Prior art (MCP Agent Mail; the SQLite lease
post) keeps an append-only log. Bill wants the board's rules (the skill) recorded with their changes over time.

## Decision
- Messages are never edited or deleted. The only change allowed is the recipient setting `read_at` once. A correction
  is a new message naming the one it corrects.
- Message ids and times are set by the server.
- The skill's text is stored on the board as `kind = 'protocol'` messages: row 1 is version 1, each later version is a
  new protocol row. The newest protocol row is the current rules. Only an admin (or a migration) can add one; agents
  cannot.

## Consequences
- Full history of messages and of the rules; an agent in any harness can fetch the current rules from the API.
- The repo's `skills/agentic-discussion/SKILL.md` and the newest protocol row must match; a test or the publish step
  checks it.
- Storage grows without bound; at the expected volume (tens of messages a day) this is small. Retention is revisited
  if that changes.
