import type { AuditLogRecord } from '../env';

export async function recordAuditEvent(
  db: D1Database,
  params: {
    at: string;
    actor: string;
    action: string;
    target: string | null;
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_log (at, actor, action, target, detail)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(params.at, params.actor, params.action, params.target, JSON.stringify(params.detail ?? {}))
    .run();
}

export async function listAuditEvents(db: D1Database, limit = 100): Promise<AuditLogRecord[]> {
  const result = await db
    .prepare(
      `SELECT id, at, actor, action, target, detail
       FROM audit_log
       ORDER BY id DESC
       LIMIT ?`,
    )
    .bind(limit)
    .all<AuditLogRecord>();
  return result.results;
}
