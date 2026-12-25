import { describe, expect, it } from 'vitest';
import { diffLines, escapeHtml, isSameOriginPost, parseMaxBodyChars, renderSafeMarkdown } from './http';

describe('http helpers', () => {
  it('escapes HTML entities', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  });

  it('renders safe markdown without allowing raw HTML or javascript: links', () => {
    const rendered = renderSafeMarkdown(
      '# Hello\n<script>bad()</script>\n[bad](javascript:alert(1))\n[ok](https://example.com)',
    );
    expect(rendered).toContain('<h2>Hello</h2>');
    expect(rendered).not.toContain('<script>');
    expect(rendered).toContain('&lt;script&gt;bad()&lt;/script&gt;');
    expect(rendered).not.toContain('href="javascript:');
    expect(rendered).toContain(
      '<a href="https://example.com" rel="noopener noreferrer nofollow">ok (https://example.com)</a>',
    );
  });

  it('renders fenced code blocks safely', () => {
    const rendered = renderSafeMarkdown('```bash\necho "<hi>"\n```');
    expect(rendered).toContain('<pre><code>echo &quot;&lt;hi&gt;&quot;\n</code></pre>');
  });

  it('parses max body chars with fallback', () => {
    expect(parseMaxBodyChars(undefined)).toBe(20_000);
    expect(parseMaxBodyChars('500')).toBe(500);
    expect(parseMaxBodyChars('-1')).toBe(20_000);
    expect(parseMaxBodyChars('abc')).toBe(20_000);
  });

  it('computes line diffs between protocol versions', () => {
    const diff = diffLines('a\nb', 'a\nc');
    expect(diff).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'c' },
    ]);
  });

  it('checks same-origin POST requests', () => {
    const good = new Request('https://board.example/admin/agents', {
      method: 'POST',
      headers: { origin: 'https://board.example' },
    });
    const bad = new Request('https://board.example/admin/agents', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    const missing = new Request('https://board.example/admin/agents', { method: 'POST' });

    expect(isSameOriginPost(good)).toBe(true);
    expect(isSameOriginPost(bad)).toBe(false);
    expect(isSameOriginPost(missing)).toBe(false);
  });
});
