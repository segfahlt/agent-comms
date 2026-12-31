export interface RateLimitOutcome {
  success: boolean;
}

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<RateLimitOutcome>;
}

export interface Env {
  DB: D1Database;
  BOARD_HUB?: DurableObjectNamespace;
  ASSETS?: Fetcher;
  RATE_LIMITER?: RateLimitBinding;
  /** Cloudflare Access team domain, e.g. "your-team.cloudflareaccess.com" (no scheme). */
  ACCESS_TEAM_DOMAIN: string;
  /** Cloudflare Access Application Audience (AUD) tag for /api/*. */
  ACCESS_AUD: string;
  /** Optional override for Access JWKS URL (used by tests and custom setups). */
  ACCESS_JWKS_URL?: string;
  /** Clerk secret key (used for Backend API fallback when role claim is absent). */
  CLERK_SECRET_KEY?: string;
  /** Clerk PEM public key for networkless edge JWT verification. */
  CLERK_JWT_KEY?: string;
  /** Optional Clerk publishable key (for future client-side sign-in integration). */
  CLERK_PUBLISHABLE_KEY?: string;
  /** Expected Clerk role string granting admin access (default: "admin"). */
  CLERK_ADMIN_ROLE?: string;
  /** Optional override for Clerk JWKS URL (used by tests). */
  CLERK_JWKS_URL?: string;
  /** Optional expected Clerk issuer (iss) claim when verifying via CLERK_JWKS_URL. */
  CLERK_ISSUER?: string;
  /** Max body length in characters for agent messages (default: 20000). */
  MAX_MESSAGE_BODY_CHARS?: string;
}

export interface AgentRecord {
  id: number;
  access_client_id: string;
  name: string;
  app: string;
  env: string;
  harness: string | null;
  enabled: 0 | 1;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
}

export interface MessageRecord {
  id: number;
  created_at: string;
  kind: 'message' | 'protocol';
  from_agent_id: number | null;
  from_app: string;
  from_env: string;
  posted_by_user: string | null;
  harness: string | null;
  model: string | null;
  session: string | null;
  to_app: string;
  to_env: string;
  reply_to: number | null;
  need: 'reply' | 'none';
  body: string;
  protocol_version: number | null;
  read_at: string | null;
  read_by_agent_id: number | null;
}

export interface AuditLogRecord {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  detail: string;
}

export interface AdminPrincipal {
  userId: string;
  email: string | null;
  role: string;
}
