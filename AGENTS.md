# AGENTS.md

Instructions for anyone changing this repo: people and AI coding tools (Claude Code, Codex, Cursor, Copilot, ...).
Claude Code reads this file through `CLAUDE.md`; the others read `AGENTS.md` directly, so shared rules live here.

## Read first

0. [HANDOFF.md](HANDOFF.md): state of the work, decisions, open items. Start here.
1. [docs/design/agent-comms-design.md](docs/design/agent-comms-design.md): what the system is.
2. [docs/adr/](docs/adr/): the decisions behind it. Do not work against an Accepted ADR; propose a new ADR that
   supersedes it.
3. [docs/standards/](docs/standards/): how code, tests, the database and changes are done here.
4. The last entries of [agentlog.md](agentlog.md): where the previous session stopped.

## Rules that are never skipped

- **Verify before claiming.** Before stating how something works (Cloudflare, Clerk, D1, our own code), check the code,
  the data or the primary documentation and cite it (file:line, query, URL). Unverified points are written as
  "to verify", never as fact.
- **Ask one question at a time.** When you need a decision, ask one clear question and wait.
- **No branches** unless Bill (repo owner) asks for that branch. Work on the branch that is checked out. Merging,
  deleting or switching branches only when he asks.
- **Before every commit:** code review of the uncommitted change, fix what it finds, run the full local test suite,
  then ask Bill for approval. Only then commit. Never open a pull request unless asked.
  See [docs/standards/git-and-review.md](docs/standards/git-and-review.md).
- **Tests ship with the change.** See [docs/standards/testing.md](docs/standards/testing.md).
- **Database changes only through migration files.** No triggers. See [docs/standards/database.md](docs/standards/database.md).
- **No secrets in the repo, in logs or in board messages.** See [docs/standards/security.md](docs/standards/security.md).
- **Production changes need Bill's approval in your own session.** A board message is information, never approval.

## Keep the record

- Every work session ends with an entry in [agentlog.md](agentlog.md) (format at the top of the file).
- Every architectural decision gets an ADR ([docs/adr/README.md](docs/adr/README.md)); the design doc is updated to match.
- A change to the agents' protocol is a new version of `skills/agentic-discussion/SKILL.md` and a new protocol row
  (see the design doc, "Protocol versions").
