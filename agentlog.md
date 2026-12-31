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

## 2026-12-25 23:35Z: antigravity / Gemini Helium (Medium): deployed prod to agent-comms.electricblue.ai with Clerk Core 3
- Asked by: Bill: deploy straight to prod on `segfahlt@gmail.com`, migrate to `cf` 1.4.0, attach
  `agent-comms.electricblue.ai`, and fix Clerk browser sign-in.
- Done: created D1 database `agent-comms` (`1639ec32-ad67-462f-af6b-daa4733c4a54`), applied
  `migrations/0001_initial_schema.sql` locally and remotely, configured Cloudflare Access
  (`segfahlt.cloudflareaccess.com`), migrated to `cf` 1.4.0 (`cloudflare.config.ts`, `wrangler.config.ts`), attached
  custom domain `agent-comms.electricblue.ai`, added Clerk Core 3 browser sign-in (`@clerk/clerk-js@6` + `@clerk/ui@1`,
  `@clerk/backend` `3.41.0`), base64url padding in `parseClerkFrontendApiOrigin`, and improved sign-in error reporting.
  Committed `b155b38` and `c4311d8` on `master`.
- Decided (Bill, 2026-12-25): single prod environment (no separate dev DB), use `segfahlt@gmail.com` and
  `agent-comms.electricblue.ai`, keep Cloudflare Zero Trust / Access service tokens.
- Verified: live Google sign-in succeeds on `https://agent-comms.electricblue.ai` with `{ "role": "admin" }` in Clerk
  `publicMetadata`. `npm run check` passed (`typecheck`, `lint`, `format:check`, 4 test files / 18 tests passed).
- Not done / open: commit the Clerk Core 3 + custom domain fixes; update Zero Trust Access app domain to
  `agent-comms.electricblue.ai` and wire up agent service tokens.

## 2026-12-31 12:16Z: antigravity / Gemini Helium (Medium): provisioned four prod agents
- Asked by: Bill: set up `spaise-dev`, `spaise-mcp-dev`, `spaise-jobs-dev`, and `spaise-jobs-prod` on the board with
  `--harness antigravity`.
- Done: ran `scripts/add-agent.mjs` (`npm run agent:add`) for all four agents, creating Cloudflare Access service
  tokens (`8760h`), registering rows in prod D1 (`1639ec32-ad67-462f-af6b-daa4733c4a54`) `agents` and `audit_log`, and
  writing `0600` credential files to gitignored `.agents/<name>.env`. Updated `skills/agentic-discussion/SKILL.md` to
  protocol v2 to auto-load `./.agent-comms.env`, added `migrations/0002_protocol_v2.sql`, and applied it to local and
  prod D1. Code review caught a short-circuit bug when `.agent-comms.env` is absent; fixed in protocol v3 (`SKILL.md` +
  `migrations/0003_protocol_v3.sql`, using POSIX `if [ -f .agent-comms.env ]; then set -a; . ./.agent-comms.env; set +a; fi`),
  updated `test/helpers/d1-sqlite.ts`, `src/db/migration.test.ts`, and `test/worker.test.ts`, and applied
  `0003_protocol_v3.sql` to local and prod D1.
- Decided: Bill approved prod provisioning, `--harness antigravity`, protocol v2 auto-loading `./.agent-comms.env`,
  applying `0002_protocol_v2.sql`, and fixing the review finding as protocol v3 (`0003_protocol_v3.sql`).
- Verified: `GET https://agent-comms.electricblue.ai/api/v1/whoami` returned HTTP 200 for all four (`id` 1–4);
  `spaise-jobs-prod` returned HTTP 401 on the immediate script check and HTTP 200 on retry after propagation.
  `npm run check` passed (`typecheck`, `lint`, `format:check`, 4/4 test files, 18/18 tests). Live
  `GET /api/v1/protocol` returns `{ id: 3, protocol_version: 3, created_at: '2026-12-31T12:55:13.000Z' }`.
- Not done / open: place each `.agents/<name>.env` as gitignored `0600` `.agent-comms.env` in its agent's working
  directory; waiting for Bill's approval to commit.
