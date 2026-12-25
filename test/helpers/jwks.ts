import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';

export interface TestKeyPair {
  privateKey: KeyLike;
  publicJwk: Record<string, unknown>;
  jwksUrl: string;
}

export async function createTestKeyPair(kid: string, jwksUrl: string): Promise<TestKeyPair> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  return {
    privateKey,
    publicJwk: { ...jwk, kid, alg: 'RS256', use: 'sig' },
    jwksUrl,
  };
}

export async function signAccessJwt(
  key: TestKeyPair,
  opts: {
    issuer: string;
    audience: string;
    commonName?: string;
    expiresIn?: string;
  },
): Promise<string> {
  const payload: Record<string, unknown> = { sub: '' };
  if (opts.commonName !== undefined) {
    payload.common_name = opts.commonName;
  }
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256', kid: String(key.publicJwk.kid) })
    .setIssuer(opts.issuer)
    .setAudience(opts.audience)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '1h')
    .sign(key.privateKey);
}

export async function signClerkJwt(
  key: TestKeyPair,
  opts: {
    sub: string;
    role?: string;
    email?: string;
    expiresIn?: string;
  },
): Promise<string> {
  const payload: Record<string, unknown> = {};
  if (opts.role !== undefined) {
    payload.public_metadata = { role: opts.role };
  }
  if (opts.email !== undefined) {
    payload.email = opts.email;
  }
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256', kid: String(key.publicJwk.kid) })
    .setSubject(opts.sub)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '1h')
    .sign(key.privateKey);
}
