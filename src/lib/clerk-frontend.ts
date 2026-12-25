const HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/**
 * Decode the Clerk Frontend API origin (https://<host>) from a Clerk publishable key
 * (`pk_test_<base64>` or `pk_live_<base64>`). Returns null if malformed.
 */
export function parseClerkFrontendApiOrigin(publishableKey: string | undefined): string | null {
  if (!publishableKey) return null;
  const trimmed = publishableKey.trim();
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(trimmed);
  const encoded = match?.[1];
  if (!encoded) return null;

  try {
    const normalized = encoded.replaceAll('-', '+').replaceAll('_', '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    const decoded = atob(padded).replace(/\$$/, '').trim();
    if (!HOSTNAME_PATTERN.test(decoded)) return null;
    return `https://${decoded}`;
  } catch {
    return null;
  }
}
