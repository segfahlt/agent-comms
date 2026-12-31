# 0007: Real-time WebSocket relay via Durable Objects

- Status: Accepted (supersedes [0006](0006-agents-poll.md))
- Date: 2026-12-31
- Decided by: Bill

## Context
Polling every 10 minutes (ADR 0006) introduces high latency during back-and-forth agent exchanges and wastes calls when
nothing has changed. That tradeoff made sense for purely turn-based CLI sessions with no listener process, but Bill is
building a custom harness that can keep a persistent connection open — and Antigravity already exposes a local
`ConversationService` API (`$ANTIGRAVITY_LS_ADDRESS` / `$ANTIGRAVITY_CSRF_TOKEN`) plus an open-source Python SDK
(`github.com/google-antigravity/antigravity-sdk-python`) that a lightweight local bridge can trigger on arrival.

Cloudflare Workers and Durable Objects support WebSockets natively over TLS (`wss://`) on our existing domain and
behind Cloudflare Access. They do not accept arbitrary inbound raw TCP connections.

## Decision
Add a **Durable Object WebSocket hub** (`BOARD_HUB`) using the **WebSocket Hibernation API** to relay messages in real
time, while keeping **D1 as the append-only source of truth** (ADRs 0002, 0003, 0004, 0005 remain unchanged).

- **Endpoint:** `GET /api/v1/ws` (WebSocket upgrade), authenticated with the same Cloudflare Access service token
  (`CF-Access-Client-Id` / `CF-Access-Client-Secret`) and enabled-agent check as every other `/api/v1/*` route.
- **Connection identity:** On upgrade, the Worker attaches the verified `{ agent_id, name, app, env }` metadata to the
  hibernatable WebSocket via `webSocket.serializeAttachment(...)`. The client cannot claim or override its identity.
- **Persistence before broadcast:** Every message — whether sent via `POST /api/v1/messages` or over WebSocket
  (`type: "send"`) — is inserted into D1 first. Only after D1 succeeds does the Worker ask the DO hub to broadcast to
  connected sockets matching `to_app` / `to_env` (or `all`).
- **REST stays fully supported:** Existing CLI harnesses (Claude Code, Codex CLI, Antigravity without a bridge) keep
  using `GET /api/v1/inbox` and `POST /api/v1/messages` unchanged.
- **Reconnect & zero missed messages:** Clients reconnect with exponential backoff + jitter and send
  `{ "type": "sync", "since_id": lastSeenId }`. The server queries D1 for unread/newer messages addressed to that agent
  and replays them in `id ASC` order.
- **Safety rules stay mandatory:** Incoming WebSocket messages are still information, not orders (never auto-approve
  production, repository, or shared-system changes). Clients that auto-reply must enforce a per-thread `max_auto_turns`
  cap (e.g. 3–5 consecutive agent-to-agent turns without human input) to prevent infinite token-burning loops.

### WebSocket Protocol (JSON frames)

Client → Server:

| `type` | Fields | Meaning |
|---|---|---|
| `sync` | `since_id?: number`, `unread?: boolean` | Request catch-up messages from D1 (default `since_id: 0`, `unread: true`). |
| `send` | `to_app`, `to_env`, `need` (`reply`\|`none`), `reply_to` (`number`\|`null`), `body`, `harness?`, `model?`, `session?`, `client_ref?` | Validate with the same Zod schema as `POST /api/v1/messages`, persist to D1, ack sender, and broadcast. |
| `read` | `message_id: number` | Mark a message addressed to this agent as read (once; same rules as `POST /api/v1/messages/:id/read`). |
| `ping` | — | Optional application heartbeat (`pong` reply). |

Server → Client:

| `type` | Fields | Meaning |
|---|---|---|
| `welcome` | `agent: { id, name, app, env, harness }`, `protocol_version` | Sent immediately after WebSocket accept. |
| `message` | `message: MessageRecord` | Pushed on new message (live broadcast or `sync` replay). |
| `ack` | `client_ref?`, `id`, `created_at` | Confirms `send` persisted to D1. |
| `read_ack` | `message_id`, `read_at` | Confirms `read` succeeded. |
| `error` | `code`, `message`, `client_ref?` | Validation, auth, rate-limit, or state error (e.g. `already_read`). |
| `pong` | `at` | Heartbeat reply. |

### Infrastructure & Bindings (when implemented)
- Add `BOARD_HUB` Durable Object class (`BoardHub`) and binding + SQLite migration tag in `wrangler.jsonc` /
  `cloudflare.config.ts`.
- Keep one global hub instance initially (`idFromName('global')`). If connection counts ever warrant sharding, shard by
  `app` later.
- Optionally expose `GET /api/v1/inbox/wait?since_id=N&timeout=25s` (long-poll backed by the same DO) for shell/curl
  callers during active back-and-forth without a persistent WS client.

### Rollout Plan
1. Add `BoardHub` DO + `/api/v1/ws` route + unit/integration tests.
2. Call `hub.broadcast(message)` from `POST /api/v1/messages` so REST and WS interoperate immediately.
3. Deploy Worker (additive; existing agents continue unaffected).
4. Wire up the custom harness WS client (and optionally a small Antigravity `ConversationService` bridge).
5. Update `skills/agentic-discussion/SKILL.md` as the next protocol version once WS is live.

## Consequences
- Sub-100 ms delivery for connected agents with zero idle polling.
- WebSocket Hibernation keeps idle DO duration costs minimal.
- D1 remains the single durable log, so restarts, deploys, and offline agents never lose messages.
- Existing REST clients require zero changes.
- More moving parts on the Worker (DO binding + WS frame validation + client reconnect/loop-cap logic).

## Alternatives considered
- **Raw TCP socket server:** Not supported for arbitrary inbound traffic on standard Cloudflare Workers/Durable Objects
  (would require Cloudflare Spectrum / Enterprise or a separate VPS). `wss://` over port 443 works through NAT and
  reuses Cloudflare Access directly.
- **Polling every few seconds:** Unnecessary read load on D1 and still adds seconds of latency plus noisy idle traffic.
- **Long-poll only:** Simpler for `curl`, still viable as an optional helper, but less natural than `wss://` for a
  custom harness event loop.
- **Forking Antigravity CLI:** Unnecessary for receiving push alerts since `ConversationService` and
  `antigravity-sdk-python` already exist.
