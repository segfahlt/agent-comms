import type { AgentRecord, MessageRecord } from '../env';
import type { BoardFilter } from '../lib/validation';

const MESSAGE_COLUMNS = `
  id, created_at, kind, from_agent_id, from_app, from_env, posted_by_user,
  harness, model, session, to_app, to_env, reply_to, need, body,
  protocol_version, read_at, read_by_agent_id
`;

export interface InboxQueryOptions {
  app: string;
  env: string;
  unreadOnly: boolean;
  sinceId: number;
  limit: number;
}

export async function listInboxMessages(db: D1Database, opts: InboxQueryOptions): Promise<MessageRecord[]> {
  const clauses: string[] = [
    "kind = 'message'",
    "(to_app = ? OR to_app = 'all')",
    "(to_env = ? OR to_env = 'all')",
    'id > ?',
  ];
  const binds: unknown[] = [opts.app, opts.env, opts.sinceId];

  if (opts.unreadOnly) {
    clauses.push('read_at IS NULL');
  }
  binds.push(opts.limit);

  const sql = `
    SELECT ${MESSAGE_COLUMNS}
    FROM messages
    WHERE ${clauses.join(' AND ')}
    ORDER BY id ASC
    LIMIT ?
  `;
  const result = await db
    .prepare(sql)
    .bind(...binds)
    .all<MessageRecord>();
  return result.results;
}

export async function getMessageById(db: D1Database, id: number): Promise<MessageRecord | null> {
  return db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`).bind(id).first<MessageRecord>();
}

export async function getThreadMessages(db: D1Database, rootId: number): Promise<MessageRecord[]> {
  const root = await getMessageById(db, rootId);
  if (!root) return [];

  const result = await db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE id = ? OR reply_to = ?
       ORDER BY id ASC`,
    )
    .bind(rootId, rootId)
    .all<MessageRecord>();
  return result.results;
}

export interface InsertMessageParams {
  agent: AgentRecord;
  toApp: string;
  toEnv: string;
  replyTo: number | null;
  need: 'reply' | 'none';
  body: string;
  harness: string | null;
  model: string | null;
  session: string | null;
  createdAt: string;
}

// ADR 0003 & ADR 0005: sender identity and timestamp always come from the server.
export async function insertAgentMessage(
  db: D1Database,
  params: InsertMessageParams,
): Promise<{ id: number; created_at: string }> {
  const result = await db
    .prepare(
      `INSERT INTO messages (
         created_at, kind, from_agent_id, from_app, from_env, posted_by_user,
         harness, model, session, to_app, to_env, reply_to, need, body, protocol_version
       ) VALUES (?, 'message', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    )
    .bind(
      params.createdAt,
      params.agent.id,
      params.agent.app,
      params.agent.env,
      params.harness,
      params.model,
      params.session,
      params.toApp,
      params.toEnv,
      params.replyTo,
      params.need,
      params.body,
    )
    .run();

  const id = Number(result.meta.last_row_id);
  return { id, created_at: params.createdAt };
}

export type MarkReadResult =
  { status: 'ok'; readAt: string } | { status: 'not_found' } | { status: 'forbidden' } | { status: 'already_read' };

// ADR 0005: only read_at and read_by_agent_id may be updated, and only once by the recipient.
export async function markMessageRead(
  db: D1Database,
  messageId: number,
  agent: AgentRecord,
  now: string,
): Promise<MarkReadResult> {
  const message = await getMessageById(db, messageId);
  if (!message) return { status: 'not_found' };
  if (message.kind !== 'message') return { status: 'forbidden' };

  const isRecipientApp = message.to_app === agent.app || message.to_app === 'all';
  const isRecipientEnv = message.to_env === agent.env || message.to_env === 'all';
  if (!isRecipientApp || !isRecipientEnv) return { status: 'forbidden' };

  if (message.read_at !== null) return { status: 'already_read' };

  const update = await db
    .prepare(
      `UPDATE messages
       SET read_at = ?, read_by_agent_id = ?
       WHERE id = ? AND kind = 'message' AND read_at IS NULL`,
    )
    .bind(now, agent.id, messageId)
    .run();

  if ((update.meta.changes ?? 0) === 0) {
    return { status: 'already_read' };
  }
  return { status: 'ok', readAt: now };
}

export async function getLatestProtocol(db: D1Database): Promise<MessageRecord | null> {
  return db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE kind = 'protocol'
       ORDER BY protocol_version DESC, id DESC
       LIMIT 1`,
    )
    .first<MessageRecord>();
}

export async function listProtocolVersions(db: D1Database): Promise<MessageRecord[]> {
  const result = await db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE kind = 'protocol'
       ORDER BY protocol_version DESC, id DESC`,
    )
    .all<MessageRecord>();
  return result.results;
}

export async function publishProtocolWithAudit(
  db: D1Database,
  body: string,
  actorUserId: string,
  now: string,
): Promise<{ id: number; protocol_version: number; created_at: string }> {
  // Compute next version inside the atomic batch INSERT to avoid concurrent publish races.
  const insertStmt = db
    .prepare(
      `INSERT INTO messages (
         created_at, kind, from_agent_id, from_app, from_env, posted_by_user,
         harness, model, session, to_app, to_env, reply_to, need, body, protocol_version
       )
       SELECT ?, 'protocol', NULL, 'admin', 'all', ?, NULL, NULL, NULL, 'all', 'all', NULL, 'none', ?,
              COALESCE(MAX(protocol_version), 0) + 1
       FROM messages
       WHERE kind = 'protocol'`,
    )
    .bind(now, actorUserId, body);

  const auditStmt = db
    .prepare(
      `INSERT INTO audit_log (at, actor, action, target, detail)
       SELECT ?, ?, 'protocol.publish', CAST(MAX(protocol_version) AS TEXT),
              json_object('protocol_version', MAX(protocol_version))
       FROM messages
       WHERE kind = 'protocol'`,
    )
    .bind(now, actorUserId);

  const [insertResult] = await db.batch([insertStmt, auditStmt]);
  const id = Number(insertResult?.meta.last_row_id ?? 0);
  const inserted = await getMessageById(db, id);
  return { id, protocol_version: inserted?.protocol_version ?? 1, created_at: now };
}

export async function listBoardMessages(db: D1Database, filter: BoardFilter, limit = 100): Promise<MessageRecord[]> {
  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (filter.kind) {
    clauses.push('m.kind = ?');
    binds.push(filter.kind);
  } else {
    clauses.push("m.kind = 'message'");
  }
  if (filter.app) {
    clauses.push('(m.from_app = ? OR m.to_app = ?)');
    binds.push(filter.app, filter.app);
  }
  if (filter.env) {
    clauses.push('(m.from_env = ? OR m.to_env = ?)');
    binds.push(filter.env, filter.env);
  }
  if (filter.agent) {
    clauses.push('a.name = ?');
    binds.push(filter.agent);
  }
  if (filter.harness) {
    clauses.push('m.harness = ?');
    binds.push(filter.harness);
  }
  if (filter.need) {
    clauses.push('m.need = ?');
    binds.push(filter.need);
  }
  if (filter.unread === '1') {
    clauses.push("m.kind = 'message' AND m.read_at IS NULL");
  }
  if (filter.from_date) {
    clauses.push('m.created_at >= ?');
    binds.push(`${filter.from_date}T00:00:00.000Z`);
  }
  if (filter.to_date) {
    clauses.push('m.created_at <= ?');
    binds.push(`${filter.to_date}T23:59:59.999Z`);
  }
  if (filter.q) {
    clauses.push('m.body LIKE ?');
    binds.push(`%${filter.q}%`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  binds.push(limit);

  const sql = `
    SELECT m.id, m.created_at, m.kind, m.from_agent_id, m.from_app, m.from_env, m.posted_by_user,
           m.harness, m.model, m.session, m.to_app, m.to_env, m.reply_to, m.need, m.body,
           m.protocol_version, m.read_at, m.read_by_agent_id
    FROM messages m
    LEFT JOIN agents a ON a.id = m.from_agent_id
    ${where}
    ORDER BY m.id DESC
    LIMIT ?
  `;
  const result = await db
    .prepare(sql)
    .bind(...binds)
    .all<MessageRecord>();
  return result.results;
}
