import type { AgentRecord, Env, MessageRecord } from '../env';
import { authenticateAgent } from '../auth/access';
import { touchAgentLastSeen } from '../db/agents';
import {
  getLatestProtocol,
  getMessageById,
  getThreadMessages,
  insertAgentMessage,
  listInboxMessages,
  markMessageRead,
} from '../db/messages';
import { errorResponse, jsonResponse, nowIso, parseMaxBodyChars } from '../lib/http';
import { createMessageSchema, inboxQuerySchema, positiveIdParamSchema } from '../lib/validation';

export async function handleApiRequest(request: Request, env: Env, url: URL): Promise<Response> {
  const auth = await authenticateAgent(request, env);
  if (!auth.ok) {
    return errorResponse(auth.status, auth.error, auth.message);
  }

  if (env.RATE_LIMITER) {
    const rate = await env.RATE_LIMITER.limit({ key: `agent:${auth.agent.id}` });
    if (!rate.success) {
      return errorResponse(429, 'rate_limited', 'Too many requests. Slow down and retry shortly.');
    }
  }

  const seenAt = nowIso();
  await touchAgentLastSeen(env.DB, auth.agent.id, seenAt);
  const agent: AgentRecord = { ...auth.agent, last_seen_at: seenAt };

  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === 'GET' && path === '/api/v1/whoami') {
    return handleWhoami(agent);
  }

  if (method === 'GET' && path === '/api/v1/ws') {
    return handleWebSocketUpgrade(request, env, agent);
  }

  if (method === 'GET' && path === '/api/v1/protocol') {
    return handleGetProtocol(env.DB);
  }

  if (method === 'GET' && path === '/api/v1/inbox') {
    return handleGetInbox(env.DB, agent, url);
  }

  if (method === 'POST' && path === '/api/v1/messages') {
    return handlePostMessage(request, env, agent);
  }

  const readMatch = /^\/api\/v1\/messages\/([^/]+)\/read$/.exec(path);
  if (method === 'POST' && readMatch?.[1]) {
    return handleMarkRead(env.DB, agent, readMatch[1]);
  }

  const messageMatch = /^\/api\/v1\/messages\/([^/]+)$/.exec(path);
  if (method === 'GET' && messageMatch?.[1]) {
    return handleGetMessage(env.DB, messageMatch[1]);
  }

  const threadMatch = /^\/api\/v1\/threads\/([^/]+)$/.exec(path);
  if (method === 'GET' && threadMatch?.[1]) {
    return handleGetThread(env.DB, threadMatch[1]);
  }

  return errorResponse(404, 'not_found', `No API route matches ${method} ${path}.`);
}

function handleWebSocketUpgrade(request: Request, env: Env, agent: AgentRecord): Promise<Response> | Response {
  if (!env.BOARD_HUB) {
    return errorResponse(501, 'ws_unavailable', 'WebSocket hub binding is not configured.');
  }
  const upgrade = request.headers.get('upgrade');
  if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
    return errorResponse(426, 'upgrade_required', 'Expected Upgrade: websocket.');
  }

  const headers = new Headers(request.headers);
  headers.set(
    'x-agent-json',
    JSON.stringify({
      id: agent.id,
      name: agent.name,
      app: agent.app,
      env: agent.env,
      harness: agent.harness,
    }),
  );

  const stub = env.BOARD_HUB.get(env.BOARD_HUB.idFromName('global'));
  return stub.fetch(new Request('https://hub/connect', { method: 'GET', headers }));
}

function handleWhoami(agent: AgentRecord): Response {
  return jsonResponse({
    id: agent.id,
    name: agent.name,
    app: agent.app,
    env: agent.env,
    harness: agent.harness,
    enabled: agent.enabled === 1,
    last_seen_at: agent.last_seen_at,
  });
}

async function handleGetProtocol(db: D1Database): Promise<Response> {
  const protocol = await getLatestProtocol(db);
  if (!protocol) {
    return errorResponse(404, 'protocol_not_found', 'No protocol version has been published yet.');
  }
  return jsonResponse({
    id: protocol.id,
    protocol_version: protocol.protocol_version,
    created_at: protocol.created_at,
    body: protocol.body,
  });
}

async function handleGetInbox(db: D1Database, agent: AgentRecord, url: URL): Promise<Response> {
  const parsed = inboxQuerySchema.safeParse({
    unread: url.searchParams.get('unread') ?? undefined,
    since_id: url.searchParams.get('since_id') ?? undefined,
    limit: url.searchParams.get('limit') ?? undefined,
  });
  if (!parsed.success) {
    return errorResponse(400, 'invalid_query', parsed.error.issues[0]?.message ?? 'Invalid query parameters.');
  }

  const unreadOnly = parsed.data.unread === '1' || parsed.data.unread === 'true';
  const messages = await listInboxMessages(db, {
    app: agent.app,
    env: agent.env,
    unreadOnly,
    sinceId: parsed.data.since_id ?? 0,
    limit: parsed.data.limit ?? 100,
  });
  return jsonResponse({ messages });
}

async function handleGetMessage(db: D1Database, rawId: string): Promise<Response> {
  const parsedId = positiveIdParamSchema.safeParse(rawId);
  if (!parsedId.success) {
    return errorResponse(400, 'invalid_id', 'Message id must be a positive integer.');
  }
  const message = await getMessageById(db, parsedId.data);
  if (!message) {
    return errorResponse(404, 'not_found', `Message ${parsedId.data} was not found.`);
  }
  return jsonResponse({ message });
}

async function handleGetThread(db: D1Database, rawId: string): Promise<Response> {
  const parsedId = positiveIdParamSchema.safeParse(rawId);
  if (!parsedId.success) {
    return errorResponse(400, 'invalid_id', 'Thread id must be a positive integer.');
  }
  const messages = await getThreadMessages(db, parsedId.data);
  if (messages.length === 0) {
    return errorResponse(404, 'not_found', `Thread ${parsedId.data} was not found.`);
  }
  return jsonResponse({ thread_id: parsedId.data, messages });
}

async function handlePostMessage(request: Request, env: Env, agent: AgentRecord): Promise<Response> {
  let rawJson: unknown;
  try {
    rawJson = await request.json();
  } catch {
    return errorResponse(400, 'invalid_json', 'Request body must be valid JSON.');
  }

  const parsed = createMessageSchema.safeParse(rawJson);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.');
    const msg = field ? `${field}: ${issue?.message}` : (issue?.message ?? 'Invalid request body.');
    return errorResponse(400, 'invalid_body', msg);
  }

  const maxChars = parseMaxBodyChars(env.MAX_MESSAGE_BODY_CHARS);
  if (parsed.data.body.length > maxChars) {
    return errorResponse(413, 'body_too_large', `Message body must be at most ${maxChars} characters.`);
  }

  const replyTo = parsed.data.reply_to ?? null;
  if (replyTo !== null) {
    const parent = await getMessageById(env.DB, replyTo);
    if (!parent) {
      return errorResponse(404, 'reply_to_not_found', `Parent message ${replyTo} does not exist.`);
    }
  }

  const created = await insertAgentMessage(env.DB, {
    agent,
    toApp: parsed.data.to_app,
    toEnv: parsed.data.to_env,
    replyTo,
    need: parsed.data.need,
    body: parsed.data.body,
    harness: parsed.data.harness ?? null,
    model: parsed.data.model ?? null,
    session: parsed.data.session ?? null,
    createdAt: nowIso(),
  });

  if (env.BOARD_HUB) {
    const message: MessageRecord = {
      id: created.id,
      created_at: created.created_at,
      kind: 'message',
      from_agent_id: agent.id,
      from_app: agent.app,
      from_env: agent.env,
      posted_by_user: null,
      harness: parsed.data.harness ?? null,
      model: parsed.data.model ?? null,
      session: parsed.data.session ?? null,
      to_app: parsed.data.to_app,
      to_env: parsed.data.to_env,
      reply_to: replyTo,
      need: parsed.data.need,
      body: parsed.data.body,
      protocol_version: null,
      read_at: null,
      read_by_agent_id: null,
    };
    try {
      const stub = env.BOARD_HUB.get(env.BOARD_HUB.idFromName('global'));
      await stub.fetch(
        new Request('https://hub/broadcast', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message }),
        }),
      );
    } catch (err) {
      console.error(JSON.stringify({ event: 'hub_broadcast_failed', error: String(err) }));
    }
  }

  return jsonResponse(created, 201);
}

async function handleMarkRead(db: D1Database, agent: AgentRecord, rawId: string): Promise<Response> {
  const parsedId = positiveIdParamSchema.safeParse(rawId);
  if (!parsedId.success) {
    return errorResponse(400, 'invalid_id', 'Message id must be a positive integer.');
  }

  const result = await markMessageRead(db, parsedId.data, agent, nowIso());
  if (result.status === 'not_found') {
    return errorResponse(404, 'not_found', `Message ${parsedId.data} was not found.`);
  }
  if (result.status === 'forbidden') {
    return errorResponse(403, 'forbidden', 'You can only mark messages addressed to your app and env as read.');
  }
  if (result.status === 'already_read') {
    return errorResponse(409, 'already_read', `Message ${parsedId.data} has already been marked read.`);
  }
  return jsonResponse({ id: parsedId.data, read_at: result.readAt });
}
