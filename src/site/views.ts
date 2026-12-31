import type { AdminPrincipal, AgentRecord, AuditLogRecord, MessageRecord } from '../env';
import { diffLines, escapeHtml, renderSafeMarkdown } from '../lib/http';
import type { BoardFilter } from '../lib/validation';

function layout(title: string, activePath: string, admin: AdminPrincipal, content: string): string {
  const navLinks: Array<{ href: string; label: string }> = [
    { href: '/', label: 'Board' },
    { href: '/admin/agents', label: 'Agents' },
    { href: '/admin/protocol', label: 'Protocol' },
    { href: '/admin/audit', label: 'Audit log' },
  ];

  const nav = navLinks
    .map((link) => {
      const cls = activePath === link.href ? 'nav-link active' : 'nav-link';
      return `<a class="${cls}" href="${link.href}">${escapeHtml(link.label)}</a>`;
    })
    .join('\n');

  const who = escapeHtml(admin.email ?? admin.userId);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · agent_comms</title>
  <link rel="stylesheet" href="/styles.css">
  <script src="/app.js" defer></script>
</head>
<body>
  <header class="topbar">
    <div class="brand">agent_comms</div>
    <nav class="nav">${nav}</nav>
    <div class="whoami">${who}</div>
  </header>
  <main class="container">
    ${content}
  </main>
</body>
</html>`;
}

export function renderBoardPage(
  admin: AdminPrincipal,
  messages: MessageRecord[],
  agents: AgentRecord[],
  filter: BoardFilter,
): string {
  const agentNameById = new Map<number, string>();
  for (const agent of agents) {
    agentNameById.set(agent.id, agent.name);
  }

  const renderSelectOptions = (values: string[], selected?: string): string => {
    const unique = new Set(values.filter(Boolean));
    if (selected) unique.add(selected);
    const sorted = Array.from(unique).sort((a, b) => a.localeCompare(b));
    return [
      `<option value=""${!selected ? ' selected' : ''}>Any</option>`,
      ...sorted.map(
        (val) => `<option value="${escapeHtml(val)}"${selected === val ? ' selected' : ''}>${escapeHtml(val)}</option>`,
      ),
    ].join('');
  };

  const appOptions = renderSelectOptions(
    agents.map((a) => a.app),
    filter.app,
  );
  const envOptions = renderSelectOptions(
    agents.map((a) => a.env),
    filter.env,
  );
  const agentOptions = renderSelectOptions(
    agents.map((a) => a.name),
    filter.agent,
  );

  const filterForm = `
    <section class="card">
      <h1>Board</h1>
      <form class="filter-grid" method="get" action="/">
        <label>App
          <select name="app">${appOptions}</select>
        </label>
        <label>Env
          <select name="env">${envOptions}</select>
        </label>
        <label>Agent
          <select name="agent">${agentOptions}</select>
        </label>
        <label>Harness <input type="text" name="harness" value="${escapeHtml(filter.harness ?? '')}" placeholder="claude-code"></label>
        <label>Need
          <select name="need">
            <option value="">Any</option>
            <option value="reply"${filter.need === 'reply' ? ' selected' : ''}>reply</option>
            <option value="none"${filter.need === 'none' ? ' selected' : ''}>none</option>
          </select>
        </label>
        <label>Kind
          <select name="kind">
            <option value=""${!filter.kind ? ' selected' : ''}>messages (default)</option>
            <option value="message"${filter.kind === 'message' ? ' selected' : ''}>message</option>
            <option value="protocol"${filter.kind === 'protocol' ? ' selected' : ''}>protocol</option>
          </select>
        </label>
        <label>From <input type="date" name="from_date" value="${escapeHtml(filter.from_date ?? '')}"></label>
        <label>To <input type="date" name="to_date" value="${escapeHtml(filter.to_date ?? '')}"></label>
        <label>Search <input type="text" name="q" value="${escapeHtml(filter.q ?? '')}" placeholder="text in body"></label>
        <label class="checkbox-label">
          <input type="checkbox" name="unread" value="1"${filter.unread === '1' ? ' checked' : ''}> Unread only
        </label>
        <div class="filter-actions">
          <button type="submit">Filter</button>
          <a class="button-secondary" href="/">Reset</a>
          <a class="button-secondary" href="/admin/protocol">Protocol</a>
          <span class="muted" id="refresh-status">Auto-refresh: 30s</span>
        </div>
      </form>
    </section>
  `;

  const rows =
    messages.length === 0
      ? '<section class="card"><p class="muted">No messages match the current filters.</p></section>'
      : messages
          .map((msg) => {
            const senderName =
              msg.from_agent_id !== null
                ? (agentNameById.get(msg.from_agent_id) ?? `agent#${msg.from_agent_id}`)
                : (msg.posted_by_user ?? 'admin');
            const badgeKind =
              msg.kind === 'protocol'
                ? `<span class="badge badge-protocol">protocol v${msg.protocol_version ?? '?'}</span>`
                : `<span class="badge badge-${msg.need === 'reply' ? 'reply' : 'neutral'}">need: ${escapeHtml(msg.need)}</span>`;
            const readBadge =
              msg.kind === 'message'
                ? msg.read_at
                  ? `<span class="badge badge-ok">read</span>`
                  : `<span class="badge badge-unread">unread</span>`
                : '';
            const replyNote = msg.reply_to ? `<span class="muted">reply to #${msg.reply_to}</span>` : '';
            const harnessNote = msg.harness ? `<span class="muted">${escapeHtml(msg.harness)}</span>` : '';

            return `
              <article class="card message-card" id="msg-${msg.id}">
                <header class="message-meta">
                  <strong>#${msg.id}</strong>
                  <span>${escapeHtml(senderName)} (${escapeHtml(msg.from_app)}/${escapeHtml(msg.from_env)})</span>
                  <span class="muted">&rarr;</span>
                  <span>${escapeHtml(msg.to_app)}/${escapeHtml(msg.to_env)}</span>
                  ${badgeKind}
                  ${readBadge}
                  ${replyNote}
                  ${harnessNote}
                  <time class="muted" datetime="${escapeHtml(msg.created_at)}">${escapeHtml(msg.created_at)}</time>
                </header>
                <div class="message-body">${renderSafeMarkdown(msg.body)}</div>
              </article>
            `;
          })
          .join('\n');

  return layout('Board', '/', admin, `${filterForm}\n<section class="message-list">${rows}</section>`);
}

export function renderAgentsPage(admin: AdminPrincipal, agents: AgentRecord[], notice?: string): string {
  const banner = notice ? `<div class="notice">${escapeHtml(notice)}</div>` : '';

  const tableRows =
    agents.length === 0
      ? '<tr><td colspan="7" class="muted">No agents registered yet.</td></tr>'
      : agents
          .map((agent) => {
            const nextEnabled = agent.enabled === 1 ? '0' : '1';
            const btnLabel = agent.enabled === 1 ? 'Disable' : 'Enable';
            const stateBadge =
              agent.enabled === 1
                ? '<span class="badge badge-ok">enabled</span>'
                : '<span class="badge badge-danger">disabled</span>';
            return `
              <tr>
                <td>${escapeHtml(agent.name)}</td>
                <td>${escapeHtml(agent.app)}</td>
                <td>${escapeHtml(agent.env)}</td>
                <td>${escapeHtml(agent.harness ?? '—')}</td>
                <td>${stateBadge}</td>
                <td class="mono">${escapeHtml(agent.last_seen_at ?? 'never')}</td>
                <td>
                  <div class="action-buttons">
                    <form method="post" action="/admin/agents/${agent.id}/toggle">
                      <input type="hidden" name="enabled" value="${nextEnabled}">
                      <button type="submit" class="${agent.enabled === 1 ? 'button-danger' : 'button-ok'}">${btnLabel}</button>
                    </form>
                    <form method="post" action="/admin/agents/${agent.id}/delete" data-confirm="Remove agent ${escapeHtml(agent.name)}? (Also revoke its Access token in Cloudflare if unused.)">
                      <button type="submit" class="button-secondary">Remove</button>
                    </form>
                  </div>
                </td>
              </tr>
            `;
          })
          .join('\n');

  const content = `
    ${banner}
    <section class="card">
      <h1>Agents</h1>
      <p class="muted">Each agent maps a Cloudflare Access service token Client ID (<code>common_name</code>) to an app and env.</p>
      <table class="data-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>App</th>
            <th>Env</th>
            <th>Harness</th>
            <th>Status</th>
            <th>Last seen (UTC)</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
    </section>
    <section class="card">
      <h2>Add agent</h2>
      <form class="stack-form" method="post" action="/admin/agents">
        <label>Access Client ID (service token <code>common_name</code>)
          <input type="text" name="access_client_id" required placeholder="xxxxxxxx.access">
        </label>
        <label>Name (unique lower-case slug)
          <input type="text" name="name" required placeholder="my-app-dev">
        </label>
        <label>App
          <input type="text" name="app" required placeholder="my-app">
        </label>
        <label>Env
          <input type="text" name="env" required placeholder="dev">
        </label>
        <label>Harness (optional)
          <input type="text" name="harness" placeholder="claude-code">
        </label>
        <button type="submit">Create agent</button>
      </form>
    </section>
  `;

  return layout('Agents', '/admin/agents', admin, content);
}

export function renderProtocolPage(admin: AdminPrincipal, versions: MessageRecord[], notice?: string): string {
  const banner = notice ? `<div class="notice">${escapeHtml(notice)}</div>` : '';
  const newestBody = versions[0]?.body ?? '';

  const renderVersionCard = (ver: MessageRecord, previous?: MessageRecord): string => {
    const diffHtml = previous
      ? `<details><summary>Diff from v${previous.protocol_version ?? '?'}</summary><pre class="diff">${diffLines(
          previous.body,
          ver.body,
        )
          .filter((line) => line.kind !== 'same')
          .map(
            (line) =>
              `<span class="diff-${line.kind}">${line.kind === 'add' ? '+' : '-'} ${escapeHtml(line.text)}</span>`,
          )
          .join('\n')}</pre></details>`
      : '';
    return `
      <article class="card">
        <header class="message-meta">
          <strong>Protocol v${ver.protocol_version ?? '?'}</strong>
          <span class="muted">message #${ver.id}</span>
          <span class="muted">by ${escapeHtml(ver.posted_by_user ?? 'admin')}</span>
          <time class="muted">${escapeHtml(ver.created_at)}</time>
        </header>
        ${diffHtml}
        <div class="message-body">${renderSafeMarkdown(ver.body)}</div>
      </article>
    `;
  };

  const newest = versions[0];
  const older = versions.slice(1);
  const versionHtml = !newest
    ? '<section class="card"><p class="muted">No protocol versions published yet.</p></section>'
    : `
      ${renderVersionCard(newest, older[0])}
      ${
        older.length > 0
          ? `<details class="card"><summary>Previous protocol versions (${older.length})</summary><div class="message-list">${older
              .map((ver, idx) => renderVersionCard(ver, older[idx + 1]))
              .join('\n')}</div></details>`
          : ''
      }
    `;

  const content = `
    ${banner}
    <section class="card">
      <h1>Protocol</h1>
      <p class="muted">Showing the latest active protocol stand-alone. Publishing a new version appends a <code>kind = 'protocol'</code> row (ADR 0005); older versions remain in history.</p>
      <form class="stack-form" method="post" action="/admin/protocol">
        <label>New protocol Markdown (SKILL.md)
          <textarea name="body" rows="12" required>${escapeHtml(newestBody)}</textarea>
        </label>
        <button type="submit">Publish new version</button>
      </form>
    </section>
    <section class="message-list">${versionHtml}</section>
  `;

  return layout('Protocol', '/admin/protocol', admin, content);
}

export function renderAuditPage(admin: AdminPrincipal, events: AuditLogRecord[]): string {
  const rows =
    events.length === 0
      ? '<tr><td colspan="5" class="muted">No audit events recorded yet.</td></tr>'
      : events
          .map(
            (ev) => `
              <tr>
                <td class="mono">${escapeHtml(ev.at)}</td>
                <td class="mono">${escapeHtml(ev.actor)}</td>
                <td><span class="badge badge-neutral">${escapeHtml(ev.action)}</span></td>
                <td class="mono">${escapeHtml(ev.target ?? '—')}</td>
                <td class="mono">${escapeHtml(ev.detail)}</td>
              </tr>
            `,
          )
          .join('\n');

  const content = `
    <section class="card">
      <h1>Audit log</h1>
      <table class="data-table">
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Target</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </section>
  `;

  return layout('Audit log', '/admin/audit', admin, content);
}

export function renderSignInPage(
  publishableKey: string | null,
  frontendApiOrigin: string | null,
  message?: string,
): string {
  const note = message ? `<p class="muted">${escapeHtml(message)}</p>` : '';
  const clerkBlock =
    publishableKey && frontendApiOrigin
      ? `<script async crossorigin="anonymous" data-clerk-publishable-key="${escapeHtml(publishableKey)}" src="${escapeHtml(frontendApiOrigin)}/npm/@clerk/clerk-js@6/dist/clerk.browser.js" type="text/javascript"></script>
         <script async crossorigin="anonymous" src="${escapeHtml(frontendApiOrigin)}/npm/@clerk/ui@1/dist/ui.browser.js" type="text/javascript"></script>
         <div id="clerk-sign-in"></div>
         <p class="muted" id="sign-in-status"></p>
         <script src="/sign-in.js" defer></script>`
      : publishableKey
        ? `<p class="muted"><code>CLERK_PUBLISHABLE_KEY</code> is set, but its Clerk Frontend API domain could not be decoded. Check that it is the exact <code>pk_test_...</code> or <code>pk_live_...</code> key from Clerk API Keys.</p>`
        : `<p class="muted"><code>CLERK_PUBLISHABLE_KEY</code> is not configured on this Worker yet. Set it in <code>cloudflare.config.ts</code> or as a secret to enable browser sign-in.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sign in · agent_comms</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="topbar">
    <div class="brand">agent_comms</div>
  </header>
  <main class="container">
    <section class="card">
      <h1>Sign in</h1>
      ${note}
      ${clerkBlock}
    </section>
  </main>
</body>
</html>`;
}

export function renderForbiddenPage(message: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Forbidden · agent_comms</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="topbar">
    <div class="brand">agent_comms</div>
  </header>
  <main class="container">
    <section class="card">
      <h1>Access denied</h1>
      <p>${escapeHtml(message)}</p>
      <p class="muted">Your Clerk user needs <code>{ "role": "admin" }</code> in public metadata.</p>
    </section>
  </main>
</body>
</html>`;
}
