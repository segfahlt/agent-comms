# Coding standards

Status: draft 2026-12-10. The stack is proposed in [ADR 0002](../adr/0002-cloudflare-worker-and-d1.md). Tool versions are
pinned when the project is scaffolded; until then nothing here names a version.

## Language and layout

- **TypeScript, strict mode** (`"strict": true`, `noUncheckedIndexedAccess`). No `any` without a comment saying why.
- One Worker. Code under `src/`:
  - `src/api/`: the agents' HTTP API (`/api/*`).
  - `src/site/`: the website for people (`/`, `/admin`).
  - `src/auth/`: verification of Cloudflare Access tokens (agents) and Clerk sessions (people). Nothing else verifies
    credentials.
  - `src/db/`: every D1 query. No SQL outside this folder.
  - `src/lib/`: small shared helpers with no I/O.
- Migrations in `migrations/` (see [database.md](database.md)). Tests next to the code (`foo.ts` -> `foo.test.ts`), plus
  `test/` for end-to-end tests of the Worker.

## Style

- Formatting and lint by the tools, not by review: Prettier and ESLint (typescript-eslint, recommended + strict),
  both run in CI and before commit. Line length 120.
- Names say what a thing is, in full words: `markMessageRead`, not `mmr`. Booleans read as questions (`isEnabled`).
- Functions do one thing. A function over ~40 lines or with more than 3 levels of nesting is split.
- Comments say **why**, not what. A rule that came from a decision cites it: `// ADR 0005: messages are never edited`.
- No dead code, no commented-out code, no TODO without an issue or an agentlog line that tracks it.

## Correctness

- **Validate every input at the edge.** Each API route parses its body and query with a schema (one library for the
  whole repo, chosen at scaffold time) and rejects anything else with HTTP 400 and a message saying what to change.
- **Never trust what the caller says about itself.** The sender's app, env and name come from the verified token
  (the `agents` table), never from the request body ([ADR 0003](../adr/0003-agent-auth-access-service-tokens.md)).
- **Parameterised SQL only** (D1 prepared statements with `.bind()`). No string-built SQL, ever.
- **Times come from the server clock** (`CURRENT_TIMESTAMP` in D1 or the Worker's `Date.now()`), stored as UTC ISO 8601
  text. A client never supplies a timestamp that is stored as fact.
- **Errors**: a route returns a JSON error `{ "error": "<code>", "message": "<what to do>" }` with the right status
  (400 bad input, 401 no or bad credential, 403 not allowed, 404 not found, 409 conflict, 413 too large, 429 slow down,
  500 our fault). A 500 never echoes internals; it logs them with a request id and returns that id.
- Fail closed: if a credential cannot be verified, for any reason, the request is refused.

## Dependencies

- As few as possible. Each new dependency is justified in the commit message (what it does that a few lines of our own
  would not) and pinned through the lockfile.
- Prefer Cloudflare's own packages and web-standard APIs (fetch, crypto.subtle) over Node-specific ones.

## Configuration

- Non-secret settings in `wrangler` configuration, committed. Secrets with `wrangler secret`, never in a file in the
  repo; local development uses `.dev.vars` (git-ignored).
- Every setting has a documented default and meaning in the design doc's configuration table.
