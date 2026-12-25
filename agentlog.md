# Agent log

One entry per agent work session on this repo, newest at the bottom. Written by the agent at the end of its session
(or when it stops for a decision), so the next session, in any harness, can pick up where it left off.

Format:

```
## YYYY-MM-DD HH:MMZ: <harness> / <model>: <one-line title>
- Asked by: <person>
- Done: <what changed, with paths>
- Decided: <decisions, with the ADR number, and who decided>
- Verified: <tests run and results, checks made, with evidence>
- Not done / open: <what is left, and the one question waiting, if any>
```

Times come from `date -u`, never from memory.

---

## 2026-12-10 13:47Z: claude-code / claude-opus-5-5: repo created, design started
- Asked by: Bill.
- Done: created this repo (`git init`; nothing committed). Wrote README, AGENTS.md, the standards, the design doc,
  ADRs 0001-0006, and the initial skill draft in `skills/agentic-discussion/SKILL.md`.
- Decided (Bill, 2026-12-10): a stand-alone Cloudflare Worker + D1 app (ADR 0002); people sign in with Clerk and the
  admin role on the Clerk user grants admin, with no separate admin table (ADR 0004); messages are append-only, and each
  skill version is a protocol row (ADR 0005); its own repo with docs, standards and this log.
- Verified: nothing in this repo has been run yet.
- Not done / open: ADR 0001 (design doc + ADRs) waits for Bill's agreement. The points marked "to verify" in the design
  doc need checking against Cloudflare and Clerk docs. The git branch is `master` (git's default here).

## 2026-12-10 13:51Z: claude-code / claude-opus-5-5: handed off
- Asked by: Bill: hand the repo off to a new agent session.
- Done: wrote `HANDOFF.md` (state, decisions, open items, working rules) and linked it from `AGENTS.md` and `README.md`.
- Decided (Bill): existing board stays in use until this app works; he decides the switch.
- Verified: nothing run.
- Not done / open: everything in HANDOFF.md "Open items"; first, Bill's answer on ADR 0001.

## 2026-12-25 19:17Z: antigravity / Gemini Helium (Medium): verified platform docs, genericized repo
- Asked by: Bill: build out `agent_comms` and genericize the repo completely (no references to any other app, work
  project, people, files, or IP).
- Done: verified Cloudflare Access JWT validation, Workers static assets (`run_worker_first`), D1 migrations/foreign
  keys/Time Travel/limits, Workers Rate Limiting (`ratelimits` GA binding), and Clerk `@clerk/backend` on Workers.
  Removed `archive/` and scrubbed all project-specific references from `README.md`, `HANDOFF.md`, `agentlog.md`,
  `docs/adr/0002-0004`, `docs/design/agent-comms-design.md`, and `skills/agentic-discussion/`.
- Decided (Bill, 2026-12-25): keep `agent_comms` completely generic and independent so it can be used across personal
  and other projects without IP ambiguity.
- Verified: grep confirms no remaining references to the removed project/people/hosts in the repo.
- Not done / open: approval of proposed ADRs (0001, 0003, 0006), then scaffold the Worker, D1 schema, API,
  website, tests, and HTTP API `SKILL.md`.

## 2026-12-25 20:40Z: antigravity / Gemini Helium (Medium): built Worker, D1 migration, API, admin UI, and tests
- Asked by: Bill: remove ADR 0006 (data dictionary), renumber ADR 0007 -> 0006, approve ADRs 0001/0003/0006, and build out
  `agent_comms`.
- Done: removed ADR 0006 and renumbered agents-poll to `0006-agents-poll.md`; marked ADRs 0001, 0003, 0006 Accepted.
  Scaffolded TypeScript strict Worker (`package.json`, `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`,
  `eslint.config.mjs`, `.prettierrc`, `.dev.vars.example`), D1 migration `migrations/0001_initial_schema.sql` (with
  protocol v1 matching `skills/agentic-discussion/SKILL.md`), `src/env.ts`, `src/index.ts`, `src/lib/*`, `src/db/*`,
  `src/auth/*` (Access JWT + Clerk admin role + shared Web-standard `fetch` JWKS cache), `src/api/routes.ts`,
  `src/site/*`, `public/styles.css`, `public/app.js`, and tests (`src/lib/http.test.ts`, `src/db/migration.test.ts`,
  `test/worker.test.ts`).
- Decided (Bill, 2026-12-25): ADRs 0001, 0003, 0006 Accepted; data dictionary ADR removed completely.
- Verified: `npm run typecheck` passed; `npm run lint` passed (0 errors, 0 warnings); `npm test` passed (3 files, 15/15
  tests, 0 failed, 0 skipped).
- Not done / open: run `/code-review` before committing (Bill's rule), confirm Cloudflare account/domain/D1 IDs and
  Clerk admin role claim location to deploy dev/prod.
