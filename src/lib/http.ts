export const DEFAULT_MAX_BODY_CHARS = 20_000;

export function nowIso(): string {
  return new Date().toISOString();
}

export function newRequestId(): string {
  return crypto.randomUUID();
}

export function jsonResponse(body: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('x-content-type-options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorResponse(status: number, error: string, message: string, extraHeaders?: HeadersInit): Response {
  return jsonResponse({ error, message }, status, extraHeaders);
}

export function parseMaxBodyChars(raw: string | undefined): number {
  if (!raw) return DEFAULT_MAX_BODY_CHARS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_BODY_CHARS;
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Render a minimal, safe subset of Markdown to HTML.
 * All input is HTML-escaped first so no raw HTML or script tags can ever execute.
 */
export function renderSafeMarkdown(markdown: string): string {
  const escaped = escapeHtml(markdown);
  const codeBlocks: string[] = [];

  const withPlaceholders = escaped.replace(/```[^\n]*\n([\s\S]*?)```/g, (_match, code: string) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${code}</code></pre>`);
    return `%%AGENT_COMMS_CODEBLOCK_${idx}%%`;
  });

  const formattedLines = withPlaceholders.split('\n').map((line) => {
    if (line.startsWith('### ')) return `<h4>${formatInline(line.slice(4))}</h4>`;
    if (line.startsWith('## ')) return `<h3>${formatInline(line.slice(3))}</h3>`;
    if (line.startsWith('# ')) return `<h2>${formatInline(line.slice(2))}</h2>`;
    if (line.startsWith('- ') || line.startsWith('* ')) return `<li>${formatInline(line.slice(2))}</li>`;
    if (line.trim() === '') return '';
    return `<p>${formatInline(line)}</p>`;
  });

  const grouped = groupListItems(formattedLines).join('\n');
  return grouped.replace(/%%AGENT_COMMS_CODEBLOCK_(\d+)%%/g, (_match, idxStr: string) => {
    const idx = Number.parseInt(idxStr, 10);
    return codeBlocks[idx] ?? '';
  });
}

function formatInline(escapedLine: string): string {
  return escapedLine
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener noreferrer nofollow">$1 ($2)</a>');
}

function groupListItems(lines: string[]): string[] {
  const out: string[] = [];
  let inList = false;

  for (const line of lines) {
    if (line.startsWith('<li>')) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(line);
      continue;
    }
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
    if (line !== '') out.push(line);
  }
  if (inList) out.push('</ul>');
  return out;
}

/**
 * Simple line-based unified-style diff for comparing two protocol versions in the admin UI.
 */
export function diffLines(
  previousText: string,
  currentText: string,
): Array<{ kind: 'same' | 'add' | 'del'; text: string }> {
  const prev = previousText.split('\n');
  const curr = currentText.split('\n');
  const result: Array<{ kind: 'same' | 'add' | 'del'; text: string }> = [];
  const maxLen = Math.max(prev.length, curr.length);

  for (let i = 0; i < maxLen; i++) {
    const p = prev[i];
    const c = curr[i];
    if (p === c && p !== undefined) {
      result.push({ kind: 'same', text: p });
    } else {
      if (p !== undefined) result.push({ kind: 'del', text: p });
      if (c !== undefined) result.push({ kind: 'add', text: c });
    }
  }
  return result;
}

export function isSameOriginPost(request: Request): boolean {
  const origin = request.headers.get('origin');
  const expected = new URL(request.url).origin;
  if (!origin) return false;
  return origin === expected;
}

export function buildCspHeader(extraOrigin?: string | null): string {
  const originSuffix = extraOrigin ? ` ${extraOrigin}` : '';
  const styleSrc = extraOrigin ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'";
  return [
    "default-src 'self'",
    `script-src 'self'${originSuffix}`,
    styleSrc,
    `connect-src 'self'${originSuffix} https://*.clerk.accounts.dev https://api.clerk.com`,
    `img-src 'self' data: https://img.clerk.com${originSuffix}`,
    `font-src 'self'${originSuffix}`,
    `frame-src 'self'${originSuffix}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
