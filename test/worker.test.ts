import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';
import { clearAccessJwksCache } from '../src/auth/access';
import { clearClerkJwksCache } from '../src/auth/clerk';
import { createAgentWithAudit, setAgentEnabledWithAudit } from '../src/db/agents';
import { listAuditEvents } from '../src/db/audit';
import { createTestD1 } from './helpers/d1-sqlite';
import { createTestKeyPair, signAccessJwt, signClerkJwt, type TestKeyPair } from './helpers/jwks';

const TEAM_DOMAIN = 'test-team.cloudflareaccess.com';
const ACCESS_ISSUER = `https://${TEAM_DOMAIN}`;
const ACCESS_AUD = 'test-access-aud';
const ACCESS_JWKS_URL = `${ACCESS_ISSUER}/cdn-cgi/access/certs`;
const CLERK_JWKS_URL = 'https://clerk.example/.well-known/jwks.json';
const BASE_URL = 'https://board.example';

describe('agent_comms Worker end-to-end', () => {
  let accessKey: TestKeyPair;
  let wrongKey: TestKeyPair;
  let clerkKey: TestKeyPair;
  let d1: ReturnType<typeof createTestD1>;
  let env: Env;
  let rateAllowed: boolean;

  beforeEach(async () => {
    clearAccessJwksCache();
    clearClerkJwksCache();

    accessKey = await createTestKeyPair('access-1', ACCESS_JWKS_URL);
    wrongKey = await createTestKeyPair('wrong-1', ACCESS_JWKS_URL);
    clerkKey = await createTestKeyPair('clerk-1', CLERK_JWKS_URL);
    d1 = createTestD1();
    rateAllowed = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === ACCESS_JWKS_URL) {
          return new Response(JSON.stringify({ keys: [accessKey.publicJwk] }), {
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === CLERK_JWKS_URL) {
          return new Response(JSON.stringify({ keys: [clerkKey.publicJwk] }), {
            headers: { 'content-type': 'application/json' },
          });
        }
        throw new Error(`Unexpected fetch in test: ${url}`);
      }),
    );

    env = {
      DB: d1.db,
      RATE_LIMITER: {
        async limit() {
          return { success: rateAllowed };
        },
      },
      ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      ACCESS_AUD,
      ACCESS_JWKS_URL,
      CLERK_JWKS_URL,
      CLERK_ADMIN_ROLE: 'admin',
      MAX_MESSAGE_BODY_CHARS: '20000',
    };

    await createAgentWithAudit(env.DB, {
      accessClientId: 'dev-token.access',
      name: 'my-app-dev',
      app: 'my-app',
      env: 'dev',
      harness: 'claude-code',
      now: '2026-12-25T10:00:00.000Z',
      actorUserId: 'seed',
    });

    await createAgentWithAudit(env.DB, {
      accessClientId: 'prod-token.access',
      name: 'my-app-prod',
      app: 'my-app',
      env: 'prod',
      harness: 'codex-cli',
      now: '2026-12-25T10:00:00.000Z',
      actorUserId: 'seed',
    });
  });

  afterEach(() => {
    d1.raw.close();
    vi.unstubAllGlobals();
  });

  it('refuses unauthenticated requests on every route family', async () => {
    const apiRes = await worker.fetch(new Request(`${BASE_URL}/api/v1/whoami`), env);
    expect(apiRes.status).toBe(401);

    const boardRes = await worker.fetch(new Request(`${BASE_URL}/`), env);
    expect(boardRes.status).toBe(401);

    const adminRes = await worker.fetch(new Request(`${BASE_URL}/admin/agents`), env);
    expect(adminRes.status).toBe(401);

    const pk = `pk_test_${btoa('test-app.clerk.accounts.dev$')}`;
    const htmlRes = await worker.fetch(new Request(`${BASE_URL}/`, { headers: { accept: 'text/html' } }), {
      ...env,
      CLERK_PUBLISHABLE_KEY: pk,
    });
    expect(htmlRes.status).toBe(401);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(htmlRes.headers.get('content-security-policy')).toContain('https://test-app.clerk.accounts.dev');
    const html = await htmlRes.text();
    expect(html).toContain('id="clerk-sign-in"');
    expect(html).toContain('/sign-in.js');
  });

  it('refuses agent token on admin routes and Clerk session on agent routes', async () => {
    const agentJwt = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'dev-token.access',
    });
    const adminJwt = await signClerkJwt(clerkKey, { sub: 'user_1', role: 'admin' });

    const agentOnAdmin = await worker.fetch(
      new Request(`${BASE_URL}/admin/agents`, { headers: { 'cf-access-jwt-assertion': agentJwt } }),
      env,
    );
    expect(agentOnAdmin.status).toBe(401);

    const clerkOnApi = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/whoami`, { headers: { authorization: `Bearer ${adminJwt}` } }),
      env,
    );
    expect(clerkOnApi.status).toBe(401);
  });

  it('refuses bad, expired, wrong-aud, wrong-sig, non-service-token, and unknown Access JWTs', async () => {
    const expired = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'dev-token.access',
      expiresIn: '-1m',
    });
    const wrongAud = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: 'other-aud',
      commonName: 'dev-token.access',
    });
    const wrongSig = await signAccessJwt(wrongKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'dev-token.access',
    });
    const noCommonName = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
    });
    const unknownAgent = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'ghost.access',
    });

    expect(
      (
        await worker.fetch(
          new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': 'garbage' } }),
          env,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': expired } }),
          env,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': wrongAud } }),
          env,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': wrongSig } }),
          env,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': noCommonName } }),
          env,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await worker.fetch(
          new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': unknownAgent } }),
          env,
        )
      ).status,
    ).toBe(403);
  });

  it('refuses disabled agents with 403', async () => {
    await setAgentEnabledWithAudit(env.DB, {
      agentId: 1,
      enabled: 0,
      now: '2026-12-25T10:05:00.000Z',
      actorUserId: 'admin_1',
    });

    const jwt = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'dev-token.access',
    });
    const res = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': jwt } }),
      env,
    );
    expect(res.status).toBe(403);
  });

  it('enforces rate limiting with 429', async () => {
    rateAllowed = false;
    const jwt = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'dev-token.access',
    });
    const res = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': jwt } }),
      env,
    );
    expect(res.status).toBe(429);

    // Rate-limited request must not write last_seen_at to D1.
    const row = d1.raw.prepare('SELECT last_seen_at FROM agents WHERE id = 1').get() as { last_seen_at: string | null };
    expect(row.last_seen_at).toBeNull();
  });

  it('returns 400 on malformed admin form POST instead of 500', async () => {
    const adminJwt = await signClerkJwt(clerkKey, { sub: 'user_admin', role: 'admin' });
    const res = await worker.fetch(
      new Request(`${BASE_URL}/admin/agents`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminJwt}`,
          origin: BASE_URL,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'bad' }),
      }),
      env,
    );
    expect(res.status).toBe(400);
  });

  it('supports full agent flow: whoami, protocol, post, inbox, thread, mark read once', async () => {
    const devJwt = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'dev-token.access',
    });
    const prodJwt = await signAccessJwt(accessKey, {
      issuer: ACCESS_ISSUER,
      audience: ACCESS_AUD,
      commonName: 'prod-token.access',
    });

    const whoRes = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/whoami`, { headers: { 'cf-access-jwt-assertion': devJwt } }),
      env,
    );
    expect(whoRes.status).toBe(200);
    const who = (await whoRes.json()) as { name: string; app: string; env: string; enabled: boolean };
    expect(who).toMatchObject({ name: 'my-app-dev', app: 'my-app', env: 'dev', enabled: true });

    const protoRes = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/protocol`, { headers: { 'cf-access-jwt-assertion': devJwt } }),
      env,
    );
    expect(protoRes.status).toBe(200);
    const proto = (await protoRes.json()) as { protocol_version: number; body: string };
    expect(proto.protocol_version).toBe(4);

    // Reject oversized message body with 413.
    const tooBig = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/messages`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': devJwt, 'content-type': 'application/json' },
        body: JSON.stringify({ to_app: 'my-app', to_env: 'prod', need: 'none', body: 'x'.repeat(20_001) }),
      }),
      env,
    );
    expect(tooBig.status).toBe(413);

    // Reject caller attempting to spoof sender fields (strict schema).
    const spoof = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/messages`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': devJwt, 'content-type': 'application/json' },
        body: JSON.stringify({ to_app: 'my-app', to_env: 'prod', need: 'none', body: 'hi', from_app: 'other' }),
      }),
      env,
    );
    expect(spoof.status).toBe(400);

    // Post message from dev -> prod.
    const postRes = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/messages`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': devJwt, 'content-type': 'application/json' },
        body: JSON.stringify({
          to_app: 'my-app',
          to_env: 'prod',
          need: 'reply',
          body: 'Deploy complete, please verify.',
          harness: 'claude-code',
          model: 'test-model',
          session: 's-1',
        }),
      }),
      env,
    );
    expect(postRes.status).toBe(201);
    const posted = (await postRes.json()) as { id: number; created_at: string };
    expect(posted.id).toBe(5);

    // Sender cannot mark recipient's message read.
    const wrongReader = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/messages/${posted.id}/read`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': devJwt },
      }),
      env,
    );
    expect(wrongReader.status).toBe(403);

    // Recipient reads inbox.
    const inboxRes = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/inbox?unread=1`, { headers: { 'cf-access-jwt-assertion': prodJwt } }),
      env,
    );
    expect(inboxRes.status).toBe(200);
    const inbox = (await inboxRes.json()) as { messages: Array<{ id: number; from_app: string; from_env: string }> };
    expect(inbox.messages).toHaveLength(1);
    expect(inbox.messages[0]).toMatchObject({ id: 5, from_app: 'my-app', from_env: 'dev' });

    // Recipient marks message read; second attempt returns 409.
    const readOnce = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/messages/${posted.id}/read`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': prodJwt },
      }),
      env,
    );
    expect(readOnce.status).toBe(200);

    const readTwice = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/messages/${posted.id}/read`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': prodJwt },
      }),
      env,
    );
    expect(readTwice.status).toBe(409);

    // Unread inbox is now empty.
    const emptyInbox = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/inbox?unread=1`, { headers: { 'cf-access-jwt-assertion': prodJwt } }),
      env,
    );
    const emptyJson = (await emptyInbox.json()) as { messages: unknown[] };
    expect(emptyJson.messages).toHaveLength(0);

    // Prod replies in thread.
    const replyRes = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/messages`, {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': prodJwt, 'content-type': 'application/json' },
        body: JSON.stringify({
          to_app: 'my-app',
          to_env: 'dev',
          reply_to: posted.id,
          need: 'none',
          body: 'Verified.',
        }),
      }),
      env,
    );
    expect(replyRes.status).toBe(201);

    const threadRes = await worker.fetch(
      new Request(`${BASE_URL}/api/v1/threads/${posted.id}`, { headers: { 'cf-access-jwt-assertion': devJwt } }),
      env,
    );
    expect(threadRes.status).toBe(200);
    const thread = (await threadRes.json()) as { messages: Array<{ id: number }> };
    expect(thread.messages.map((m) => m.id)).toEqual([5, 6]);
  });

  it('refuses non-admin Clerk users and allows admins with CSRF protection', async () => {
    const memberJwt = await signClerkJwt(clerkKey, { sub: 'user_member', role: 'member' });
    const adminJwt = await signClerkJwt(clerkKey, { sub: 'user_admin', role: 'admin', email: 'admin@example.com' });

    const memberBoard = await worker.fetch(
      new Request(`${BASE_URL}/`, { headers: { authorization: `Bearer ${memberJwt}` } }),
      env,
    );
    expect(memberBoard.status).toBe(403);

    const adminBoard = await worker.fetch(
      new Request(`${BASE_URL}/`, { headers: { cookie: `__session=${adminJwt}` } }),
      env,
    );
    expect(adminBoard.status).toBe(200);
    expect(adminBoard.headers.get('content-security-policy')).toContain("script-src 'self'");
    const boardHtml = await adminBoard.text();
    expect(boardHtml).toContain('Protocol');
    expect(boardHtml).toContain('<select name="app">');
    expect(boardHtml).toContain('<select name="env">');
    expect(boardHtml).toContain('<select name="agent">');
    expect(boardHtml).toContain('<option value="my-app">my-app</option>');
    expect(boardHtml).toContain('<option value="dev">dev</option>');
    expect(boardHtml).toContain('<option value="my-app-dev">my-app-dev</option>');
    expect(boardHtml).not.toContain('protocol v4');
    expect(boardHtml).toContain('No messages match the current filters.');

    const adminProtocolFilter = await worker.fetch(
      new Request(`${BASE_URL}/?kind=protocol`, { headers: { authorization: `Bearer ${adminJwt}` } }),
      env,
    );
    expect(adminProtocolFilter.status).toBe(200);
    expect(await adminProtocolFilter.text()).toContain('protocol v4');

    const adminProtocolPage = await worker.fetch(
      new Request(`${BASE_URL}/admin/protocol`, { headers: { authorization: `Bearer ${adminJwt}` } }),
      env,
    );
    expect(adminProtocolPage.status).toBe(200);
    const protocolHtml = await adminProtocolPage.text();
    expect(protocolHtml).toContain('Protocol v4');
    expect(protocolHtml).toContain('Previous protocol versions (3)');

    // Cross-origin POST rejected (CSRF).
    const form = new URLSearchParams({
      access_client_id: 'new-token.access',
      name: 'other-local',
      app: 'other',
      env: 'local',
      harness: 'gemini-cli',
    });
    const csrfRes = await worker.fetch(
      new Request(`${BASE_URL}/admin/agents`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminJwt}`,
          origin: 'https://evil.example',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }),
      env,
    );
    expect(csrfRes.status).toBe(403);

    // Same-origin POST succeeds and writes audit log.
    const createRes = await worker.fetch(
      new Request(`${BASE_URL}/admin/agents`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminJwt}`,
          origin: BASE_URL,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }),
      env,
    );
    expect(createRes.status).toBe(303);

    const publishForm = new URLSearchParams({ body: '# Protocol v5\nUpdated rules.' });
    const pubRes = await worker.fetch(
      new Request(`${BASE_URL}/admin/protocol`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminJwt}`,
          origin: BASE_URL,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: publishForm.toString(),
      }),
      env,
    );
    expect(pubRes.status).toBe(303);

    // Removing an agent with no messages deletes it and records agent.delete.
    const createdAgentRow = await env.DB.prepare("SELECT id FROM agents WHERE name = 'other-local'").first<{
      id: number;
    }>();
    expect(createdAgentRow).not.toBeNull();
    const deleteRes = await worker.fetch(
      new Request(`${BASE_URL}/admin/agents/${createdAgentRow?.id}/delete`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminJwt}`,
          origin: BASE_URL,
        },
      }),
      env,
    );
    expect(deleteRes.status).toBe(303);
    expect(deleteRes.headers.get('location')).toContain('Removed%20agent%20other-local');
    const deletedCheck = await env.DB.prepare("SELECT id FROM agents WHERE name = 'other-local'").first();
    expect(deletedCheck).toBeNull();

    // Removing an agent referenced by a message is refused (history preserved).
    const devAgentRow = await env.DB.prepare("SELECT id FROM agents WHERE name = 'my-app-dev'").first<{
      id: number;
    }>();
    expect(devAgentRow).not.toBeNull();
    await env.DB.prepare(
      `INSERT INTO messages (created_at, kind, from_agent_id, from_app, from_env, to_app, to_env, need, body)
       VALUES ('2026-12-31T00:00:00.000Z', 'message', ?, 'my-app', 'dev', 'my-app', 'prod', 'none', 'hello')`,
    )
      .bind(devAgentRow?.id)
      .run();
    const deleteBlocked = await worker.fetch(
      new Request(`${BASE_URL}/admin/agents/${devAgentRow?.id}/delete`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminJwt}`,
          origin: BASE_URL,
        },
      }),
      env,
    );
    expect(deleteBlocked.status).toBe(303);
    expect(deleteBlocked.headers.get('location')).toContain('Cannot%20remove%20my-app-dev');
    const stillExists = await env.DB.prepare("SELECT id FROM agents WHERE name = 'my-app-dev'").first();
    expect(stillExists).not.toBeNull();

    const events = await listAuditEvents(env.DB, 50);
    expect(events.some((e) => e.action === 'agent.create' && e.target === 'other-local')).toBe(true);
    expect(events.some((e) => e.action === 'agent.delete' && e.target === 'other-local')).toBe(true);
    expect(events.some((e) => e.action === 'protocol.publish' && e.target === '5')).toBe(true);
    expect(events.some((e) => e.action === 'auth.refused')).toBe(true);
  });
});
