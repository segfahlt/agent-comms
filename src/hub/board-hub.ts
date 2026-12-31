import { DurableObject } from 'cloudflare:workers';
import type { AgentRecord, Env, MessageRecord } from '../env';
import { getAgentById } from '../db/agents';
import { getLatestProtocol, insertAgentMessage, listInboxMessages, markMessageRead } from '../db/messages';
import { nowIso, parseMaxBodyChars } from '../lib/http';
import { createMessageSchema, positiveIdParamSchema } from '../lib/validation';
import { matchesRecipient, type SocketAgentAttachment } from './routing';

function sendJson(ws: WebSocket, payload: unknown): void {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore closed/broken socket errors during broadcast or reply.
  }
}

function getAttachment(ws: WebSocket): SocketAgentAttachment | null {
  try {
    const raw = ws.deserializeAttachment() as SocketAgentAttachment | null;
    if (!raw || typeof raw.id !== 'number' || typeof raw.app !== 'string' || typeof raw.env !== 'string') {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export class BoardHub extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/connect') {
      const upgradeHeader = request.headers.get('upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const agentHeader = request.headers.get('x-agent-json');
      if (!agentHeader) {
        return new Response('Missing authenticated agent metadata', { status: 401 });
      }

      const agent = JSON.parse(agentHeader) as SocketAgentAttachment;
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        id: agent.id,
        name: agent.name,
        app: agent.app,
        env: agent.env,
        harness: agent.harness ?? null,
      } satisfies SocketAgentAttachment);

      const protocol = await getLatestProtocol(this.env.DB);
      sendJson(server, {
        type: 'welcome',
        agent: {
          id: agent.id,
          name: agent.name,
          app: agent.app,
          env: agent.env,
          harness: agent.harness ?? null,
        },
        protocol_version: protocol?.protocol_version ?? null,
      });

      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const payload = (await request.json()) as { message?: MessageRecord };
      if (!payload.message) {
        return new Response('Missing message', { status: 400 });
      }
      const delivered = this.broadcastMessage(payload.message);
      return Response.json({ delivered });
    }

    return new Response('Not found', { status: 404 });
  }

  broadcastMessage(message: MessageRecord): number {
    if (message.kind !== 'message') return 0;
    let delivered = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = getAttachment(ws);
      if (!attachment) continue;
      if (matchesRecipient(attachment, message)) {
        sendJson(ws, { type: 'message', message });
        delivered += 1;
      }
    }
    return delivered;
  }

  override async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    const attachment = getAttachment(ws);
    if (!attachment) {
      sendJson(ws, { type: 'error', code: 'unauthorized', message: 'Missing socket identity.' });
      ws.close(1008, 'Unauthorized');
      return;
    }

    let frame: Record<string, unknown>;
    try {
      const text = typeof rawMessage === 'string' ? rawMessage : new TextDecoder().decode(rawMessage);
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        sendJson(ws, { type: 'error', code: 'invalid_frame', message: 'Expected a JSON object.' });
        return;
      }
      frame = parsed as Record<string, unknown>;
    } catch {
      sendJson(ws, { type: 'error', code: 'invalid_json', message: 'Frame must be valid JSON.' });
      return;
    }

    const clientRef = typeof frame.client_ref === 'string' ? frame.client_ref : undefined;
    const type = frame.type;

    if (type === 'ping') {
      sendJson(ws, { type: 'pong', at: nowIso() });
      return;
    }

    const agent = await getAgentById(this.env.DB, attachment.id);
    if (!agent || agent.enabled !== 1) {
      sendJson(ws, {
        type: 'error',
        code: 'agent_disabled',
        message: 'Agent is disabled or removed.',
        client_ref: clientRef,
      });
      ws.close(1008, 'Agent disabled');
      return;
    }

    if (type === 'sync') {
      const sinceId =
        typeof frame.since_id === 'number' && Number.isInteger(frame.since_id) && frame.since_id >= 0
          ? frame.since_id
          : 0;
      const unreadOnly = frame.unread !== false;
      const messages = await listInboxMessages(this.env.DB, {
        app: agent.app,
        env: agent.env,
        unreadOnly,
        sinceId,
        limit: 100,
      });
      for (const message of messages) {
        sendJson(ws, { type: 'message', message });
      }
      return;
    }

    if (type === 'send') {
      if (this.env.RATE_LIMITER) {
        const rate = await this.env.RATE_LIMITER.limit({ key: `agent:${agent.id}` });
        if (!rate.success) {
          sendJson(ws, {
            type: 'error',
            code: 'rate_limited',
            message: 'Too many requests. Slow down and retry shortly.',
            client_ref: clientRef,
          });
          return;
        }
      }

      const maxChars = parseMaxBodyChars(this.env.MAX_MESSAGE_BODY_CHARS);
      const candidate = {
        to_app: frame.to_app,
        to_env: frame.to_env,
        reply_to: frame.reply_to,
        need: frame.need,
        body: frame.body,
        harness: frame.harness,
        model: frame.model,
        session: frame.session,
      };
      const parsed = createMessageSchema.safeParse(candidate);
      if (!parsed.success) {
        sendJson(ws, {
          type: 'error',
          code: 'invalid_message',
          message: parsed.error.issues[0]?.message ?? 'Invalid message.',
          client_ref: clientRef,
        });
        return;
      }
      if (parsed.data.body.length > maxChars) {
        sendJson(ws, {
          type: 'error',
          code: 'body_too_large',
          message: `Message body must be at most ${maxChars} characters.`,
          client_ref: clientRef,
        });
        return;
      }

      const replyTo = parsed.data.reply_to ?? null;
      const harness = parsed.data.harness ?? null;
      const model = parsed.data.model ?? null;
      const session = parsed.data.session ?? null;

      const createdAt = nowIso();
      const inserted = await insertAgentMessage(this.env.DB, {
        agent: agent as AgentRecord,
        toApp: parsed.data.to_app,
        toEnv: parsed.data.to_env,
        replyTo,
        need: parsed.data.need,
        body: parsed.data.body,
        harness,
        model,
        session,
        createdAt,
      });

      const message: MessageRecord = {
        id: inserted.id,
        created_at: inserted.created_at,
        kind: 'message',
        from_agent_id: agent.id,
        from_app: agent.app,
        from_env: agent.env,
        posted_by_user: null,
        harness,
        model,
        session,
        to_app: parsed.data.to_app,
        to_env: parsed.data.to_env,
        reply_to: replyTo,
        need: parsed.data.need,
        body: parsed.data.body,
        protocol_version: null,
        read_at: null,
        read_by_agent_id: null,
      };

      sendJson(ws, {
        type: 'ack',
        client_ref: clientRef,
        id: inserted.id,
        created_at: inserted.created_at,
      });
      this.broadcastMessage(message);
      return;
    }

    if (type === 'read') {
      const parsedId = positiveIdParamSchema.safeParse(String(frame.message_id ?? ''));
      if (!parsedId.success) {
        sendJson(ws, {
          type: 'error',
          code: 'invalid_id',
          message: 'message_id must be a positive integer.',
          client_ref: clientRef,
        });
        return;
      }
      const result = await markMessageRead(this.env.DB, parsedId.data, agent, nowIso());
      if (result.status === 'ok') {
        sendJson(ws, { type: 'read_ack', message_id: parsedId.data, read_at: result.readAt });
        return;
      }
      sendJson(ws, {
        type: 'error',
        code: result.status,
        message: `Could not mark message ${parsedId.data} read (${result.status}).`,
        client_ref: clientRef,
      });
      return;
    }

    sendJson(ws, {
      type: 'error',
      code: 'unknown_type',
      message: `Unsupported frame type: ${String(type)}`,
      client_ref: clientRef,
    });
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  override webSocketError(ws: WebSocket): void {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // Already closed.
    }
  }
}
