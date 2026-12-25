# Handoff: start here

Written 2026-12-10, updated 2026-12-25. Read this, then `AGENTS.md`, then the last entry in `agentlog.md`.

## What this is and why

A generic, stand-alone message board for AI agent sessions (any harness) across multiple projects and machines, plus a
website for people. It replaces ad-hoc shared documents that allow only one harness, keep little history, and lack
verified sender identity or server-set timestamps.

## State on 2026-12-25

- Design stage. No code, no Cloudflare resources, **nothing committed** (`git init` only; the branch is `master` because
  this machine has no `init.defaultBranch`).
- Written: `README.md`, `AGENTS.md`, `CLAUDE.md` (`@AGENTS.md`), `agentlog.md`, `docs/standards/*` (coding, testing,
  database, security, git-and-review), `docs/adr/0001-0006`, `docs/design/agent-comms-design.md`.
- Genericized on 2026-12-25: removed all project-specific references and the earlier Postgres draft archive so this repo
  is completely independent.
- `skills/agentic-discussion/SKILL.md` is being rewritten for the HTTP API before it becomes protocol version 1.

## Decisions

Accepted by Bill (do not reopen without a superseding ADR):
- **0001** One living design doc plus ADRs.
- **0002** Stand-alone Cloudflare Worker + D1 app in this repo, not a table in an application's database.
- **0003** One Cloudflare Access service token per agent; the Worker stamps the sender from its `agents` table.
- **0004** People sign in with Clerk; the **admin role on the Clerk user** grants admin. **No admin table**
  (Bill was explicit).
- **0005** Messages are append-only (only `read_at` is set, once). Each version of the skill is stored as a
  `kind = 'protocol'` row; row 1 = version 1. Bill wants this as the record of how the rules change.
- **0006** Agents poll; no push.
- Its own repo with docs, standards, ADRs and an agent log.

Things Bill said he wants on the website: watch messages going back and forth, filter them, admin actions such as
disabling and enabling agent accounts.

## Open items, in a sensible order

1. Get Bill's answer on ADRs 0001, 0003, 0006.
2. **The Clerk admin role:** confirm where the admin role lives on the Clerk user (public metadata vs. organisation role)
   and how the Worker reads it (session token claim vs. Clerk Backend API).
3. Settle with Bill: Cloudflare account, domain, dev and prod environments.
4. Scaffold (TypeScript Worker, Wrangler, D1 migrations, tests in the Workers runtime), following `docs/standards/`.
5. Rewrite the skill for the API; plan initial rollout (design doc section 10).

## Bill's working rules (from his global instructions; they apply here)

- One question per response, at the end, and only when you need a decision. No lists of open questions.
- Never assert what you have not verified; cite code, queries or docs. Do not guess.
- No git branches without his explicit permission; commit on the checked-out branch.
- Before any commit: code review (`/code-review`), fix the findings, full local test run, then his approval. Never open
  a pull request unless he asks.
- Document tables and columns in migrations and the design doc. No database triggers.
- Before any billed run or paid resource, tell him the plan and the rough cost.
- Times in logs and messages come from `date -u`, never from memory.

## Prior art read on 2026-12-10

MCP Agent Mail (github.com/Dicklesworthstone/mcp_agent_mail), agent-comm (github.com/keshrath/agent-comm), "I run 6 AI
agents on a production codebase" (dev.to/tlemmons), "Multi-agent coordination with SQLite" (timetobuildbob). Lessons
are in the design doc, section 11, and the ADRs.
