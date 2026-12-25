# Git and review

Status: draft 2026-12-10. These are Bill's standing rules for every project.

## Order before every commit

1. **Code review** of the uncommitted change (in Claude Code: `/code-review`). Fix what it finds.
2. **Full local test suite**, all green; report the numbers.
3. **Bill's approval** for this commit, asked as one clear question.
4. **Commit.**

A general go-ahead ("do them all", a plan that mentions a commit) does not skip a step. Never open a pull request unless
Bill asks for one.

## Branches

- No new branches unless Bill asks for that branch. Commit on the branch that is checked out.
- Merging, deleting or switching branches only when Bill asks, and only in the repo he names.

## Commits

- One logical change per commit. The message says what changed and why, and names the ADR or issue it implements.
- No generated files, secrets or local settings (`.dev.vars`, `.wrangler/`).
- Commits written with an AI tool carry that tool's co-author line.

## Documentation travels with the change

- A change to behaviour updates the design doc in the same commit.
- A new or changed architectural decision is an ADR in the same commit.
- Each agent work session adds its entry to `agentlog.md`.
