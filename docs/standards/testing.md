# Testing standards

Status: draft 2026-12-10. Test tooling is chosen at scaffold time (Cloudflare documents a Vitest integration that runs
tests inside the Workers runtime; to verify then which package and version).

## Rules

- **Every change that adds or changes behaviour ships with tests in the same commit.** A feature or fix without a test is
  not done. Exceptions (docs, pure styling, copy) are named in the commit message ("no tests: docs only").
- **A bug fix starts with a test that fails without the fix.**
- **Never weaken a test to make it pass.** Do not delete a failing test, loosen an assertion or mock the code under
  test. Fix the code, or explain in the commit why the test was wrong.
- **Run the full suite before asking for a commit** and report the result with the numbers (passed, failed, skipped).
  A skipped test is reported with its reason.
- Tests never touch production. Local and CI runs use a local D1 (Miniflare) and fake credentials.

## What to test, where

| Change | Test |
|---|---|
| A helper in `src/lib/` | Unit test next to it. |
| A query in `src/db/` | Against a local D1 with the migrations applied: the rows it writes and reads. |
| An API route | Through the Worker's `fetch`: status, body, and the rows in D1 afterwards. |
| Auth (`src/auth/`) | Each refusal path: missing, malformed, expired, wrong audience, wrong signature, disabled agent, non-admin user. A test for each way in that should fail. |
| A migration | Applies to an empty database and applies cleanly after the previous migrations ([database.md](database.md)). |
| The website | Rendering of the pages and the admin actions through `fetch`; one browser test of the main flows when the site exists. |
| The skill | Its documented commands, run as written against a local Worker (the archived Postgres draft did this for its psql commands). |

## Security tests are required

For every route: a request with no credential, with an agent token on an admin route, with a person's session on an
agent route, and with a disabled agent. Each must be refused with the right status. These tests are never deleted.

## Coverage

No percentage target. Review asks: is every branch that refuses a request tested, and every write checked in the
database afterwards?
