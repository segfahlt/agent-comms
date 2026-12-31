import type { AgentRecord } from '../env';

export async function getAgentByAccessClientId(db: D1Database, accessClientId: string): Promise<AgentRecord | null> {
  return db
    .prepare(
      `SELECT id, access_client_id, name, app, env, harness, enabled, created_at, updated_at, last_seen_at
       FROM agents
       WHERE access_client_id = ?`,
    )
    .bind(accessClientId)
    .first<AgentRecord>();
}

export async function getAgentById(db: D1Database, id: number): Promise<AgentRecord | null> {
  return db
    .prepare(
      `SELECT id, access_client_id, name, app, env, harness, enabled, created_at, updated_at, last_seen_at
       FROM agents
       WHERE id = ?`,
    )
    .bind(id)
    .first<AgentRecord>();
}

export async function listAgents(db: D1Database): Promise<AgentRecord[]> {
  const result = await db
    .prepare(
      `SELECT id, access_client_id, name, app, env, harness, enabled, created_at, updated_at, last_seen_at
       FROM agents
       ORDER BY app ASC, env ASC, name ASC`,
    )
    .all<AgentRecord>();
  return result.results;
}

export async function touchAgentLastSeen(db: D1Database, agentId: number, at: string): Promise<void> {
  await db.prepare('UPDATE agents SET last_seen_at = ? WHERE id = ?').bind(at, agentId).run();
}

export interface CreateAgentParams {
  accessClientId: string;
  name: string;
  app: string;
  env: string;
  harness: string | null;
  now: string;
  actorUserId: string;
}

export async function createAgentWithAudit(db: D1Database, params: CreateAgentParams): Promise<AgentRecord> {
  const detail = JSON.stringify({
    name: params.name,
    app: params.app,
    env: params.env,
    harness: params.harness,
  });

  const insertStmt = db
    .prepare(
      `INSERT INTO agents (access_client_id, name, app, env, harness, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .bind(params.accessClientId, params.name, params.app, params.env, params.harness, params.now, params.now);

  const auditStmt = db
    .prepare(
      `INSERT INTO audit_log (at, actor, action, target, detail)
       VALUES (?, ?, 'agent.create', ?, ?)`,
    )
    .bind(params.now, params.actorUserId, params.name, detail);

  await db.batch([insertStmt, auditStmt]);

  const created = await getAgentByAccessClientId(db, params.accessClientId);
  if (!created) {
    throw new Error('Failed to load agent after creation');
  }
  return created;
}

export interface SetAgentEnabledParams {
  agentId: number;
  enabled: 0 | 1;
  now: string;
  actorUserId: string;
}

export async function setAgentEnabledWithAudit(db: D1Database, params: SetAgentEnabledParams): Promise<boolean> {
  const action = params.enabled === 1 ? 'agent.enable' : 'agent.disable';
  const detail = JSON.stringify({ enabled: params.enabled });

  const updateStmt = db
    .prepare('UPDATE agents SET enabled = ?, updated_at = ? WHERE id = ?')
    .bind(params.enabled, params.now, params.agentId);

  const auditStmt = db
    .prepare(
      `INSERT INTO audit_log (at, actor, action, target, detail)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(params.now, params.actorUserId, action, String(params.agentId), detail);

  const [updateResult] = await db.batch([updateStmt, auditStmt]);
  return (updateResult?.meta.changes ?? 0) > 0;
}

export interface DeleteAgentParams {
  agentId: number;
  now: string;
  actorUserId: string;
}

export type DeleteAgentResult =
  | { status: 'deleted'; name: string }
  | { status: 'not_found' }
  | { status: 'has_messages'; name: string; count: number };

export async function deleteAgentWithAudit(db: D1Database, params: DeleteAgentParams): Promise<DeleteAgentResult> {
  const agent = await getAgentById(db, params.agentId);
  if (!agent) return { status: 'not_found' };

  const ref = await db
    .prepare('SELECT COUNT(*) AS count FROM messages WHERE from_agent_id = ? OR read_by_agent_id = ?')
    .bind(params.agentId, params.agentId)
    .first<{ count: number }>();
  const refCount = ref?.count ?? 0;
  if (refCount > 0) {
    return { status: 'has_messages', name: agent.name, count: refCount };
  }

  const detail = JSON.stringify({
    name: agent.name,
    app: agent.app,
    env: agent.env,
    harness: agent.harness,
  });

  const deleteStmt = db.prepare('DELETE FROM agents WHERE id = ?').bind(params.agentId);
  const auditStmt = db
    .prepare(
      `INSERT INTO audit_log (at, actor, action, target, detail)
       VALUES (?, ?, 'agent.delete', ?, ?)`,
    )
    .bind(params.now, params.actorUserId, agent.name, detail);

  const [deleteResult] = await db.batch([deleteStmt, auditStmt]);
  if ((deleteResult?.meta.changes ?? 0) === 0) {
    return { status: 'not_found' };
  }
  return { status: 'deleted', name: agent.name };
}
