/**
 * Front-matter contract.
 *
 * Only `title`, `author` and `lang` are part of the format. The parser must be
 * forgiving (unclosed blocks stay Markdown, a leading `---` that is really a
 * thematic break is not swallowed) and must never try to be a YAML engine.
 */
import { describe, expect, it } from 'vitest';
import {
  normaliseNewlines,
  parseFrontMatter,
} from '../../src/lib/markdown/core/frontmatter';

describe('parseFrontMatter', () => {
  it('reads the three contract fields and removes the block from the body', () => {
    const parsed = parseFrontMatter(
      '---\ntitle: Field Notes\nauthor: Ada Lovelace\nlang: en-GB\n---\n\n# Heading\n',
    );

    expect(parsed).toEqual({
      title: 'Field Notes',
      author: 'Ada Lovelace',
      lang: 'en-GB',
      body: '\n# Heading\n',
    });
  });

  it('ignores every other key, including nested YAML shapes', () => {
    const parsed = parseFrontMatter(
      [
        '---',
        'title: Real Title',
        'draft: true',
        'tags: [a, b]',
        'cover:',
        '  image: x.png',
        'author: Real Author',
        '---',
        'Body',
      ].join('\n'),
    );

    expect(parsed.title).toBe('Real Title');
    expect(parsed.author).toBe('Real Author');
    expect(parsed.lang).toBeUndefined();
    expect(parsed.body).toBe('Body');
  });

  it('strips a YAML comment only after whitespace, so C# survives', () => {
    const parsed = parseFrontMatter(
      '---\ntitle: "A # B" # trailing comment\nauthor: C# in Depth\n---\nBody',
    );

    expect(parsed.title).toBe('A # B');
    expect(parsed.author).toBe('C# in Depth');
  });

  it('unquotes single and double quoted values', () => {
    expect(
      parseFrontMatter("---\ntitle: 'Quoted Title'\nauthor: \"Quoted Author\"\n---\nB").title,
    ).toBe('Quoted Title');
    expect(
      parseFrontMatter("---\ntitle: 'Quoted Title'\nauthor: \"Quoted Author\"\n---\nB").author,
    ).toBe('Quoted Author');
  });

  it('treats an unclosed delimiter as ordinary Markdown', () => {
    const source = '---\ntitle: Not Front Matter\n\n# Heading\n';
    const parsed = parseFrontMatter(source);

    expect(parsed.title).toBeUndefined();
    expect(parsed.body).toBe(source);
  });

  it('does not swallow a thematic break or a rule followed by prose', () => {
    for (const source of [
      '---\n\n# Heading\n',
      '---\nJust prose, not a mapping.\n---\nMore prose.\n',
    ]) {
      const parsed = parseFrontMatter(source);
      expect(parsed.body).toBe(source);
      expect(parsed.title).toBeUndefined();
    }
  });

  it('drops a front-matter block that contains only blanks or comments', () => {
    const parsed = parseFrontMatter('---\n\n# a comment\n---\nBody');
    expect(parsed.body).toBe('Body');
    expect(parsed.title).toBeUndefined();
  });

  it('accepts `...` as the closing delimiter', () => {
    const parsed = parseFrontMatter('---\ntitle: Dots\n...\nBody');
    expect(parsed.title).toBe('Dots');
    expect(parsed.body).toBe('Body');
  });

  it('normalises BOM, CRLF and CR newlines', () => {
    expect(normaliseNewlines('\uFEFFa\r\nb\rc')).toBe('a\nb\nc');

    const parsed = parseFrontMatter('\uFEFF---\r\ntitle: CRLF\r\n---\r\nBody\r\n');
    expect(parsed.title).toBe('CRLF');
    expect(parsed.body).toBe('Body\n');
  });

  it('validates lang instead of passing arbitrary text to the OPF', () => {
    for (const value of ['en', 'es-419', 'pt_BR', 'zh-Hant-TW']) {
      expect(parseFrontMatter(`---\nlang: ${value}\n---\nB`).lang).toBe(
        value.replace('_', '-'),
      );
    }
    for (const value of ['english!', 'x', 'toolonglanguagecode', '<script>']) {
      expect(parseFrontMatter(`---\nlang: ${value}\n---\nB`).lang).toBeUndefined();
    }
  });

  it('trims control characters, collapses whitespace and caps fields at 200 chars', () => {
    const long = 't'.repeat(260);
    const parsed = parseFrontMatter(
      `---\ntitle: "  A\u0000  B  "\nauthor: ${long}\n---\nB`,
    );

    expect(parsed.title).toBe('A B');
    expect(parsed.author).toHaveLength(200);
  });

  it('is not fooled by a very long opening block (512-line cap)', () => {
    const lines = ['---', 'title: Never Reached'];
    for (let index = 0; index < 600; index += 1) lines.push(`unknown-${index}: x`);
    lines.push('---', 'Body');
    const parsed = parseFrontMatter(lines.join('\n'));

    // The closing delimiter sits beyond the scan cap, so this is Markdown.
    expect(parsed.title).toBeUndefined();
    expect(parsed.body).toContain('title: Never Reached');
  });
});
