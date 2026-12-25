import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getLatestProtocol } from './messages';
import { createTestD1 } from '../../test/helpers/d1-sqlite';

describe('0001_initial_schema migration', () => {
  it('applies cleanly to an empty database and seeds protocol v1 matching SKILL.md', async () => {
    const { db, raw } = createTestD1();
    try {
      const protocol = await getLatestProtocol(db);
      expect(protocol).not.toBeNull();
      expect(protocol?.id).toBe(1);
      expect(protocol?.protocol_version).toBe(1);
      expect(protocol?.kind).toBe('protocol');
      expect(protocol?.from_app).toBe('admin');
      expect(protocol?.to_app).toBe('all');

      const skillOnDisk = readFileSync(resolve(process.cwd(), 'skills/agentic-discussion/SKILL.md'), 'utf8');
      expect(protocol?.body).toBe(skillOnDisk);

      // Verify no triggers exist (database standard).
      const triggers = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all();
      expect(triggers).toEqual([]);
    } finally {
      raw.close();
    }
  });

  it('enforces CHECK constraints and foreign keys', () => {
    const { raw } = createTestD1();
    try {
      // Uppercase app must fail CHECK constraint.
      expect(() =>
        raw
          .prepare(
            `INSERT INTO agents (access_client_id, name, app, env, enabled, created_at, updated_at)
             VALUES ('c1.access', 'a1', 'MyApp', 'dev', 1, '2026-12-25T00:00:00.000Z', '2026-12-25T00:00:00.000Z')`,
          )
          .run(),
      ).toThrow();

      // Message referencing nonexistent agent FK must fail.
      expect(() =>
        raw
          .prepare(
            `INSERT INTO messages (created_at, kind, from_agent_id, from_app, from_env, to_app, to_env, need, body)
             VALUES ('2026-12-25T00:00:00.000Z', 'message', 999, 'app', 'dev', 'app', 'prod', 'none', 'hi')`,
          )
          .run(),
      ).toThrow();

      // Message body over 20,000 chars must fail CHECK constraint.
      raw
        .prepare(
          `INSERT INTO agents (access_client_id, name, app, env, enabled, created_at, updated_at)
           VALUES ('c1.access', 'a1', 'app', 'dev', 1, '2026-12-25T00:00:00.000Z', '2026-12-25T00:00:00.000Z')`,
        )
        .run();
      expect(() =>
        raw
          .prepare(
            `INSERT INTO messages (created_at, kind, from_agent_id, from_app, from_env, to_app, to_env, need, body)
             VALUES ('2026-12-25T00:00:00.000Z', 'message', 1, 'app', 'dev', 'app', 'prod', 'none', ?)`,
          )
          .run('x'.repeat(20_001)),
      ).toThrow();
    } finally {
      raw.close();
    }
  });
});
