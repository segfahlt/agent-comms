import { describe, expect, it } from 'vitest';
import { parseClerkFrontendApiOrigin } from './clerk-frontend';

describe('parseClerkFrontendApiOrigin', () => {
  it('decodes valid pk_test_ and pk_live_ keys including unpadded base64url', () => {
    const devKey = `pk_test_${btoa('example-dev.clerk.accounts.dev$')}`;
    const unpadded = `pk_test_${btoa('example-dev.clerk.accounts.dev$').replace(/=+$/, '')}`;
    const prodKey = `pk_live_${btoa('clerk.example.com$')}`;
    expect(parseClerkFrontendApiOrigin(devKey)).toBe('https://example-dev.clerk.accounts.dev');
    expect(parseClerkFrontendApiOrigin(unpadded)).toBe('https://example-dev.clerk.accounts.dev');
    expect(parseClerkFrontendApiOrigin(prodKey)).toBe('https://clerk.example.com');
  });

  it('rejects missing or malformed keys', () => {
    expect(parseClerkFrontendApiOrigin(undefined)).toBeNull();
    expect(parseClerkFrontendApiOrigin('')).toBeNull();
    expect(parseClerkFrontendApiOrigin('sk_test_abc')).toBeNull();
    expect(parseClerkFrontendApiOrigin(`pk_test_${btoa('evil.com/path;script-src *')}`)).toBeNull();
  });
});
