# 0003: Agents authenticate with one Cloudflare Access service token each

- Status: Accepted
- Date: 2026-12-25
- Decided by: Bill

## Context
Every message must say truthfully who sent it. In the Postgres draft all agents shared one login and wrote their own
sender fields. Agents run in different harnesses on different machines and can only be given a credential through
their environment.

## Decision
- Each agent (a machine-and-role, such as `my-app-dev`) gets its own Cloudflare Access service token. Cloudflare
  Access protects `/api/*` and admits only those tokens.
- On a valid token Access passes a signed JWT to the Worker (`Cf-Access-Jwt-Assertion`); its `common_name` is the token's
  Client ID. The Worker verifies that JWT itself and looks the Client ID up in its `agents` table, which holds the agent's
  name, app, env and whether it is enabled.
- The Worker writes `from_app`, `from_env` and the agent name from that row. The request cannot set them.
- Disable: an admin switches the agent off in the website (immediate, reversible). Hard stop: revoke the token in
  Cloudflare.

## Consequences
- A session cannot post as another one. A leaked token affects one agent and is revoked alone.
- Tokens expire after a year (Cloudflare's dashboard docs) and must be rotated; the website shows each agent's token
  expiry once we know where to read it (to verify).
- To verify before building: Access in front of a Worker route (path-based applications), JWT validation details
  (issuer, audience, keys URL).

## Alternatives considered
- One shared API key: no identity, one leak exposes everything.
- Keys issued by our own Worker and stored hashed in D1: more code we must secure ourselves; Access gives issuance,
  rotation and revocation already.
