import { createClerkClient, verifyToken } from '@clerk/backend';
import { errors, jwtVerify } from 'jose';
import type { AdminPrincipal, Env } from '../env';
import { recordAuditEvent } from '../db/audit';
import { nowIso } from '../lib/http';
import { clearJwksCache, getRemoteJwks, invalidateJwksCache } from './jwks';

export type AdminAuthResult =
  { ok: true; admin: AdminPrincipal } | { ok: false; status: 401 | 403; error: string; message: string };

function extractClerkToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    return token.length > 0 ? token : null;
  }

  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return null;

  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === '__session') {
      const value = part.slice(eqIdx + 1).trim();
      return value.length > 0 ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

function extractRoleFromClaims(claims: Record<string, unknown>): string | null {
  const publicMetadata = claims.public_metadata;
  if (publicMetadata && typeof publicMetadata === 'object' && 'role' in publicMetadata) {
    const role = (publicMetadata as Record<string, unknown>).role;
    if (typeof role === 'string' && role.trim().length > 0) return role.trim().toLowerCase();
  }

  const metadata = claims.metadata;
  if (metadata && typeof metadata === 'object' && 'role' in metadata) {
    const role = (metadata as Record<string, unknown>).role;
    if (typeof role === 'string' && role.trim().length > 0) return role.trim().toLowerCase();
  }

  if (typeof claims.org_role === 'string' && claims.org_role.trim().length > 0) {
    const normalized = claims.org_role.trim().toLowerCase();
    return normalized.startsWith('org:') ? normalized.slice(4) : normalized;
  }

  if (typeof claims.role === 'string' && claims.role.trim().length > 0) {
    return claims.role.trim().toLowerCase();
  }

  return null;
}

function extractEmailFromClaims(claims: Record<string, unknown>): string | null {
  return typeof claims.email === 'string' && claims.email.trim().length > 0 ? claims.email.trim() : null;
}

/**
 * Verify Clerk session token and require the configured admin role.
 * ADR 0004: no local admin table; being signed in alone is not sufficient.
 */
export async function authenticateAdmin(request: Request, env: Env): Promise<AdminAuthResult> {
  const token = extractClerkToken(request);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'missing_session',
      message: 'Authentication required. Sign in with an admin Clerk account.',
    };
  }

  const expectedRole = (env.CLERK_ADMIN_ROLE?.trim() || 'admin').toLowerCase();
  let claims: Record<string, unknown>;

  try {
    if (env.CLERK_JWKS_URL?.trim()) {
      const jwksUrl = env.CLERK_JWKS_URL.trim();
      const verifyOpts = env.CLERK_ISSUER?.trim() ? { issuer: env.CLERK_ISSUER.trim() } : undefined;
      try {
        const jwks = await getRemoteJwks(jwksUrl);
        const { payload } = await jwtVerify(token, jwks, verifyOpts);
        claims = payload as Record<string, unknown>;
      } catch (err) {
        if (err instanceof errors.JWKSNoMatchingKey) {
          invalidateJwksCache(jwksUrl);
          const refreshed = await getRemoteJwks(jwksUrl);
          const { payload } = await jwtVerify(token, refreshed, verifyOpts);
          claims = payload as Record<string, unknown>;
        } else {
          throw err;
        }
      }
    } else if (env.CLERK_JWT_KEY?.trim() || env.CLERK_SECRET_KEY?.trim()) {
      const verified = await verifyToken(token, {
        jwtKey: env.CLERK_JWT_KEY?.trim(),
        secretKey: env.CLERK_SECRET_KEY?.trim(),
      });
      claims = verified as unknown as Record<string, unknown>;
    } else {
      return {
        ok: false,
        status: 401,
        error: 'clerk_not_configured',
        message: 'Clerk verification is not configured on this server.',
      };
    }
  } catch {
    return {
      ok: false,
      status: 401,
      error: 'invalid_session',
      message: 'Invalid or expired Clerk session token.',
    };
  }

  const userId = typeof claims.sub === 'string' && claims.sub.trim().length > 0 ? claims.sub.trim() : null;
  if (!userId) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_session',
      message: 'Clerk session token is missing subject (sub).',
    };
  }

  let role = extractRoleFromClaims(claims);
  let email = extractEmailFromClaims(claims);

  // If the session token template does not include public_metadata, fall back to Clerk Backend API.
  if (!role && env.CLERK_SECRET_KEY?.trim() && !env.CLERK_JWKS_URL?.trim()) {
    try {
      const clerk = createClerkClient({ secretKey: env.CLERK_SECRET_KEY.trim() });
      const user = await clerk.users.getUser(userId);
      const publicRole = user.publicMetadata?.role;
      if (typeof publicRole === 'string' && publicRole.trim().length > 0) {
        role = publicRole.trim().toLowerCase();
      }
      if (!email) {
        email = user.primaryEmailAddress?.emailAddress ?? null;
      }
    } catch {
      return {
        ok: false,
        status: 403,
        error: 'role_check_failed',
        message: 'Could not verify admin role with Clerk.',
      };
    }
  }

  if (role !== expectedRole) {
    await safeAuditRefusal(env.DB, userId, 'not_admin', request.url);
    return {
      ok: false,
      status: 403,
      error: 'forbidden',
      message: 'Admin role is required to access this page.',
    };
  }

  return { ok: true, admin: { userId, email, role } };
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

export function clearClerkJwksCache(): void {
  clearJwksCache();
}
