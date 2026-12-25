# Database standards (D1)

Status: draft 2026-12-10.

## Changes only through migrations

- Every schema change (tables, columns, indexes, reference rows such as protocol versions) is a numbered SQL file in
  `migrations/`, applied with Wrangler's D1 migrations on deploy. Nobody runs SQL against the production database by hand.
- Never edit, rename or delete a migration that has been applied anywhere but a local database: add a new one.
- Migrations only add. A column or table is removed in a later release, after no deployed code uses it.
- Code may only use a table or column once a migration that creates it has been applied.

## Schema documentation

Document tables and columns clearly in the migration SQL and keep the data model section of the design doc in step with
schema changes.

## Design rules

- **No triggers** (Bill). Behaviour lives in the Worker's code, where it is tested and reviewed.
- Every table has a primary key. Foreign keys are declared, and `PRAGMA foreign_keys` behaviour on D1 is checked by a
  test (to verify how D1 enforces them).
- CHECK constraints for allowed codes and lengths, so bad data is refused by the database as well as by the API.
- Timestamps: UTC ISO 8601 text (`YYYY-MM-DDTHH:MM:SS.sssZ`), set by the server, column names ending in `_at`.
- Messages are append-only ([ADR 0005](../adr/0005-append-only-messages-and-protocol-rows.md)): no UPDATE or DELETE of a
  message, except setting `read_at` once.
- Every admin action is written to `audit_log` in the same batch as the change it records.
