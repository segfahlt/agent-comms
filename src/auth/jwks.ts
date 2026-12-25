import { createLocalJWKSet, type JSONWebKeySet, type JWTVerifyGetKey } from 'jose';

interface CachedJwks {
  keySet: JWTVerifyGetKey;
  fetchedAt: number;
}

const JWKS_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, CachedJwks>();

/**
 * Fetch and cache a remote JWKS using the Web-standard fetch API.
 * Works identically in Cloudflare Workers and Node tests, and fails closed on non-200 or malformed responses.
 */
export async function getRemoteJwks(url: string): Promise<JWTVerifyGetKey> {
  const now = Date.now();
  const existing = cache.get(url);
  if (existing && now - existing.fetchedAt < JWKS_TTL_MS) {
    return existing.keySet;
  }

  const response = await fetch(url, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch JWKS from ${url}: HTTP ${response.status}`);
  }

  const jwks = (await response.json()) as JSONWebKeySet;
  if (!jwks || !Array.isArray(jwks.keys) || jwks.keys.length === 0) {
    throw new Error(`Invalid JWKS payload from ${url}`);
  }

  const keySet = createLocalJWKSet(jwks);
  cache.set(url, { keySet, fetchedAt: now });
  return keySet;
}

export function invalidateJwksCache(url: string): void {
  cache.delete(url);
}

export function clearJwksCache(): void {
  cache.clear();
}
