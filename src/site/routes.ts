import type { Env } from '../env';
import { authenticateAdmin } from '../auth/clerk';
import { createAgentWithAudit, deleteAgentWithAudit, listAgents, setAgentEnabledWithAudit } from '../db/agents';
import { listAuditEvents } from '../db/audit';
import { listBoardMessages, listProtocolVersions, publishProtocolWithAudit } from '../db/messages';
import { parseClerkFrontendApiOrigin } from '../lib/clerk-frontend';
import { buildCspHeader, errorResponse, isSameOriginPost, nowIso } from '../lib/http';
import {
  boardFilterSchema,
  createAgentSchema,
  positiveIdParamSchema,
  publishProtocolSchema,
  toggleAgentSchema,
} from '../lib/validation';
import {
  renderAgentsPage,
  renderAuditPage,
  renderBoardPage,
  renderForbiddenPage,
  renderProtocolPage,
  renderSignInPage,
} from './views';

function wantsHtml(request: Request): boolean {
  const accept = request.headers.get('accept') ?? '';
  return accept.includes('text/html');
}

function htmlResponse(html: string, status = 200, extraOrigin?: string | null): Response {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': buildCspHeader(extraOrigin),
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'same-origin',
    },
  });
}

function redirectResponse(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      location,
      'x-content-type-options': 'nosniff',
    },
  });
}

async function readFormData(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

export async function handleSiteRequest(request: Request, env: Env, url: URL): Promise<Response> {
  const auth = await authenticateAdmin(request, env);
  if (!auth.ok) {
    if (request.method.toUpperCase() === 'GET' && wantsHtml(request)) {
      if (auth.status === 401) {
        const publishableKey = env.CLERK_PUBLISHABLE_KEY?.trim() || null;
        const frontendApiOrigin = parseClerkFrontendApiOrigin(publishableKey ?? undefined);
        return htmlResponse(renderSignInPage(publishableKey, frontendApiOrigin, auth.message), 401, frontendApiOrigin);
      }
      return htmlResponse(renderForbiddenPage(auth.message), 403);
    }
    return errorResponse(auth.status, auth.error, auth.message);
  }

  const method = request.method.toUpperCase();
  const path = url.pathname;

  if (method === 'POST' && !isSameOriginPost(request)) {
    return errorResponse(403, 'csrf_rejected', 'Cross-origin POST requests are not allowed.');
  }

  if (method === 'GET' && path === '/') {
    const parsed = boardFilterSchema.safeParse({
      app: url.searchParams.get('app') ?? undefined,
      env: url.searchParams.get('env') ?? undefined,
      agent: url.searchParams.get('agent') ?? undefined,
      harness: url.searchParams.get('harness') ?? undefined,
      need: url.searchParams.get('need') ?? undefined,
      unread: url.searchParams.get('unread') ?? undefined,
      kind: url.searchParams.get('kind') ?? undefined,
      from_date: url.searchParams.get('from_date') ?? undefined,
      to_date: url.searchParams.get('to_date') ?? undefined,
      q: url.searchParams.get('q') ?? undefined,
    });
    if (!parsed.success) {
      return errorResponse(400, 'invalid_filter', parsed.error.issues[0]?.message ?? 'Invalid filter parameters.');
    }

    const [messages, agents] = await Promise.all([listBoardMessages(env.DB, parsed.data), listAgents(env.DB)]);
    return htmlResponse(renderBoardPage(auth.admin, messages, agents, parsed.data));
  }

  if (method === 'GET' && path === '/admin/agents') {
    const agents = await listAgents(env.DB);
    const notice = url.searchParams.get('notice') ?? undefined;
    return htmlResponse(renderAgentsPage(auth.admin, agents, notice));
  }

  if (method === 'POST' && path === '/admin/agents') {
    const form = await readFormData(request);
    if (!form) {
      return errorResponse(400, 'invalid_form', 'Expected form-encoded request body.');
    }
    const parsed = createAgentSchema.safeParse({
      access_client_id: form.get('access_client_id'),
      name: form.get('name'),
      app: form.get('app'),
      env: form.get('env'),
      harness: form.get('harness') ?? undefined,
    });
    if (!parsed.success) {
      return errorResponse(400, 'invalid_agent', parsed.error.issues[0]?.message ?? 'Invalid agent fields.');
    }

    try {
      await createAgentWithAudit(env.DB, {
        accessClientId: parsed.data.access_client_id,
        name: parsed.data.name,
        app: parsed.data.app,
        env: parsed.data.env,
        harness: parsed.data.harness,
        now: nowIso(),
        actorUserId: auth.admin.userId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('UNIQUE')) {
        return errorResponse(409, 'agent_exists', 'An agent with that name or Access Client ID already exists.');
      }
      throw err;
    }

    return redirectResponse('/admin/agents?notice=Agent+created');
  }

  const toggleMatch = /^\/admin\/agents\/([^/]+)\/toggle$/.exec(path);
  if (method === 'POST' && toggleMatch?.[1]) {
    const parsedId = positiveIdParamSchema.safeParse(toggleMatch[1]);
    if (!parsedId.success) {
      return errorResponse(400, 'invalid_id', 'Agent id must be a positive integer.');
    }
    const form = await readFormData(request);
    if (!form) {
      return errorResponse(400, 'invalid_form', 'Expected form-encoded request body.');
    }
    const parsedBody = toggleAgentSchema.safeParse({ enabled: form.get('enabled') });
    if (!parsedBody.success) {
      return errorResponse(400, 'invalid_enabled', 'enabled must be 0 or 1.');
    }

    const updated = await setAgentEnabledWithAudit(env.DB, {
      agentId: parsedId.data,
      enabled: parsedBody.data.enabled,
      now: nowIso(),
      actorUserId: auth.admin.userId,
    });
    if (!updated) {
      return errorResponse(404, 'not_found', `Agent ${parsedId.data} was not found.`);
    }

    const label = parsedBody.data.enabled === 1 ? 'Agent+enabled' : 'Agent+disabled';
    return redirectResponse(`/admin/agents?notice=${label}`);
  }

  const deleteMatch = /^\/admin\/agents\/([^/]+)\/delete$/.exec(path);
  if (method === 'POST' && deleteMatch?.[1]) {
    const parsedId = positiveIdParamSchema.safeParse(deleteMatch[1]);
    if (!parsedId.success) {
      return errorResponse(400, 'invalid_id', 'Agent id must be a positive integer.');
    }

    const result = await deleteAgentWithAudit(env.DB, {
      agentId: parsedId.data,
      now: nowIso(),
      actorUserId: auth.admin.userId,
    });
    if (result.status === 'not_found') {
      return errorResponse(404, 'not_found', `Agent ${parsedId.data} was not found.`);
    }
    if (result.status === 'has_messages') {
      const msg = encodeURIComponent(
        `Cannot remove ${result.name}: referenced by ${result.count} message(s). Disable it instead.`,
      );
      return redirectResponse(`/admin/agents?notice=${msg}`);
    }

    const msg = encodeURIComponent(`Removed agent ${result.name}. Revoke its Access token in Cloudflare if unused.`);
    return redirectResponse(`/admin/agents?notice=${msg}`);
  }

  if (method === 'GET' && path === '/admin/protocol') {
    const versions = await listProtocolVersions(env.DB);
    const notice = url.searchParams.get('notice') ?? undefined;
    return htmlResponse(renderProtocolPage(auth.admin, versions, notice));
  }

  if (method === 'POST' && path === '/admin/protocol') {
    const form = await readFormData(request);
    if (!form) {
      return errorResponse(400, 'invalid_form', 'Expected form-encoded request body.');
    }
    const parsed = publishProtocolSchema.safeParse({ body: form.get('body') });
    if (!parsed.success) {
      return errorResponse(400, 'invalid_protocol', parsed.error.issues[0]?.message ?? 'Invalid protocol body.');
    }

    const created = await publishProtocolWithAudit(env.DB, parsed.data.body, auth.admin.userId, nowIso());
    return redirectResponse(`/admin/protocol?notice=Published+protocol+v${created.protocol_version}`);
  }

  if (method === 'GET' && path === '/admin/audit') {
    const events = await listAuditEvents(env.DB, 200);
    return htmlResponse(renderAuditPage(auth.admin, events));
  }

  return errorResponse(404, 'not_found', `No site route matches ${method} ${path}.`);
}
