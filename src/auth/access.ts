import { errors, jwtVerify } from 'jose';
import type { AgentRecord, Env } from '../env';
import { getAgentByAccessClientId } from '../db/agents';
import { recordAuditEvent } from '../db/audit';
import { nowIso } from '../lib/http';
import { clearJwksCache, getRemoteJwks, invalidateJwksCache } from './jwks';

export type AgentAuthResult =
  { ok: true; agent: AgentRecord } | { ok: false; status: 401 | 403; error: string; message: string };

/**
 * Verify Cloudflare Access service token JWT and load the corresponding enabled agent row.
 * ADR 0003: sender identity comes exclusively from the verified token + agents table.
 */
export async function authenticateAgent(request: Request, env: Env): Promise<AgentAuthResult> {
  const token = request.headers.get('cf-access-jwt-assertion')?.trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'missing_access_jwt',
      message: 'Missing Cf-Access-Jwt-Assertion header. Send requests through Cloudflare Access with a service token.',
    };
  }

  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  const audience = env.ACCESS_AUD?.trim();
  if (!teamDomain || !audience) {
    return {
      ok: false,
      status: 401,
      error: 'access_not_configured',
      message: 'Cloudflare Access verification is not configured on this server.',
    };
  }

  const issuer = `https://${teamDomain}`;
  const jwksUrl = env.ACCESS_JWKS_URL?.trim() || `${issuer}/cdn-cgi/access/certs`;

  let commonName: string;
  try {
    let payload: Record<string, unknown>;
    try {
      const jwks = await getRemoteJwks(jwksUrl);
      ({ payload } = await jwtVerify(token, jwks, { issuer, audience }));
    } catch (err) {
      if (err instanceof errors.JWKSNoMatchingKey) {
        invalidateJwksCache(jwksUrl);
        const refreshed = await getRemoteJwks(jwksUrl);
        ({ payload } = await jwtVerify(token, refreshed, { issuer, audience }));
      } else {
        throw err;
      }
    }
    const rawCommonName = payload.common_name;
    if (typeof rawCommonName !== 'string' || rawCommonName.trim().length === 0) {
      await safeAuditRefusal(env.DB, 'anonymous', 'missing_common_name', request.url);
      return {
        ok: false,
        status: 403,
        error: 'not_service_token',
        message: 'Access JWT does not represent a service token (missing common_name).',
      };
    }
    commonName = rawCommonName.trim();
  } catch {
    return {
      ok: false,
      status: 401,
      error: 'invalid_access_jwt',
      message: 'Invalid or expired Cloudflare Access JWT.',
    };
  }

  const agent = await getAgentByAccessClientId(env.DB, commonName);
  if (!agent) {
    await safeAuditRefusal(env.DB, commonName, 'unknown_agent', request.url);
    return {
      ok: false,
      status: 403,
      error: 'unknown_agent',
      message: 'Service token is not registered in the agents table.',
    };
  }

  if (agent.enabled !== 1) {
    await safeAuditRefusal(env.DB, String(agent.id), 'agent_disabled', request.url);
    return {
      ok: false,
      status: 403,
      error: 'agent_disabled',
      message: 'This agent account is disabled.',
    };
  }

  return { ok: true, agent };
}

async function safeAuditRefusal(db: D1Database, actor: string, reason: string, url: string): Promise<void> {
  try {
    await recordAuditEvent(db, {
      at: nowIso(),
      actor,
      action: 'auth.refused',
      target: new URL(url).pathname,
      detail: { reason },
    });
  } catch {
    // Logging a refusal must never break the refusal response itself.
  }
}

export function clearAccessJwksCache(): void {
  clearJwksCache();
}
