/**
 * Core renderer contract: exact task-list markup, inline-code pill/wrap points,
 * raw-HTML escaping, link allow-list, alt-text images, tables, entities and
 * XHTML-safe voids.
 */
import { describe, expect, it } from 'vitest';
import { normalizeEntities } from '../../src/lib/markdown/core/entities';
import { assertWellFormedXml } from '../../src/lib/markdown/core/epub';
import { finalizeFragment } from '../../src/lib/markdown/core/finalize';
import { createMarkdownRenderer } from '../../src/lib/markdown/core/render';

const INLINE_CODE_STYLE =
  'font-size: 0.88em; background-color: rgba(128, 128, 128, 0.16); ' +
  'border: 1px solid rgba(128, 128, 128, 0.28); border-radius: 4px; ' +
  'padding: 0.1em 0.35em; overflow-wrap: break-word; word-break: break-word;';
const TASK_LIST_STYLE = 'list-style: none; padding-left: 0; margin-left: 0;';
const TASK_ITEM_STYLE =
  'display: block; list-style: none; margin-left: 0; padding-left: 1.5em; ' +
  'text-indent: -1.5em; margin-bottom: 0.85em;';
const CHECKBOX_STYLE = 'display: inline-block; width: 1.5em; text-indent: 0;';

const md = createMarkdownRenderer();

function render(source: string): string {
  return finalizeFragment(md.render(source));
}

function taskItem(glyph: '&#9744;' | '&#9745;', text: string): string {
  return (
    `<li class="task-item" style="${TASK_ITEM_STYLE}">` +
    `<span class="checkbox" style="${CHECKBOX_STYLE}">${glyph}</span> ${text}</li>`
  );
}

describe('finalizeFragment task lists', () => {
  it('renders both task glyphs with the exact marker-free markup', () => {
    const body = render('- [ ] Todo\n- [x] Done\n');

    expect(body).toContain(
      `<ul class="task-list" style="${TASK_LIST_STYLE}">`,
    );
    expect(body).toContain(taskItem('&#9744;', 'Todo'));
    expect(body).toContain(taskItem('&#9745;', 'Done'));
    expect(body).not.toContain('[ ]');
    expect(body).not.toContain('[x]');
    expect(body).not.toContain('<input');
  });

  it('capital X is checked and draws exactly one glyph for loose items', () => {
    const body = render('- [ ] Loose one\n\n- [x] Loose two\n\n- [X] Loose three\n');

    expect(body.match(/class="checkbox"/g)).toHaveLength(3);
    expect(body).toContain('&#9744;</span> Loose one');
    expect(body).toContain('&#9745;</span> Loose two');
    expect(body).toContain('&#9745;</span> Loose three');
    expect(body).not.toContain('<input');
  });

  it('never emits two glyphs for a loose item with a nested paragraph wrapper', () => {
    const body = render('- [ ] One\n\n  Second paragraph of the same item.\n');
    expect(body.match(/class="checkbox"/g)).toHaveLength(1);
    expect(body.match(/&#9744;/g)).toHaveLength(1);
    expect(body).toContain('Second paragraph of the same item.');
  });

  it('tags a mixed list but keeps non-task content', () => {
    const body = render('- regular item\n- [ ] task item\n');

    expect(body).toContain(`<ul class="task-list" style="${TASK_LIST_STYLE}">`);
    expect(body).toContain('regular item');
    expect(body).toContain(taskItem('&#9744;', 'task item'));
    expect(body.match(/class="checkbox"/g)).toHaveLength(1);
  });

  it('processes nested task lists independently', () => {
    const body = render('- [ ] parent\n  - [ ] child\n  - plain child\n');

    expect(body.match(/class="task-list"/g)).toHaveLength(2);
    expect(body.match(/class="checkbox"/g)).toHaveLength(2);
    expect(body).toContain('parent');
    expect(body).toContain('child');
    expect(body).toContain('plain child');
  });

  it('does not treat a marker later in the text as a task item', () => {
    const body = render('- Use the [ ] checkbox syntax\n');
    expect(body).not.toContain('class="task-item"');
    expect(body).toContain('[ ] checkbox syntax');
  });
});

describe('finalizeFragment inline code', () => {
  it('adds the pill style, wrap points and a word joiner before punctuation', () => {
    const body = render('Use `src/lib/epub/ingest.ts`.\n');

    expect(body).toContain(
      `<code style="${INLINE_CODE_STYLE}">` +
        'src/<wbr />lib/<wbr />epub/<wbr />ingest.ts</code>&#8288;.',
    );
  });

  it('adds wrap points after :: and an escaped arrow', () => {
    const body = render('Call `a::b->c/d` now.\n');
    expect(body).toContain('a::<wbr />b-&gt;<wbr />c/<wbr />d');
  });

  it('binds every listed punctuation mark to the inline-code pill', () => {
    const body = render('`a`. `b`, `c`; `d`: `e`! `f`?\n');
    for (const punctuation of ['.', ',', ';', ':', '!', '?']) {
      expect(body).toContain(`</code>&#8288;${punctuation}`);
    }
  });

  it('leaves fenced code untouched, with no pill, wrap points or word joiner', () => {
    const body = render('```ts\npath = src/lib/file.ts.\n```\n');
    const pre = /<pre>[\s\S]*?<\/pre>/.exec(body)?.[0] ?? '';

    expect(pre).toContain('<pre><code class="language-ts">');
    expect(pre).toContain('src/lib/file.ts.');
    expect(pre).not.toContain('<wbr');
    expect(pre).not.toContain('&#8288;');
    expect(pre).not.toContain('style=');
  });
});

describe('finalizeFragment content', () => {
  it('escapes raw HTML instead of parsing it', () => {
    const body = render(
      '# Heading\n\n<script>alert("x")</script>\n\n<img src="x" onerror="alert(1)">\n',
    );

    // Quotes are legal in XML text, so the DOM serializer never has to encode
    // them; the angle brackets and the raw tag names are what matter.
    expect(body).toContain('&lt;script&gt;alert("x")&lt;/script&gt;');
    expect(body).toContain('&lt;img src="x" onerror="alert(1)"&gt;');
    expect(() => assertWellFormedXml(`<root>${body}</root>`, 'raw')).not.toThrow();
    expect(body).not.toContain('<script');
    expect(body).not.toContain('<img');
  });

  it('keeps safe link schemes and renders unsafe links as text', () => {
    const body = render(
      '[ok](https://example.com "Title") [bad](javascript:alert(1)) ' +
        '[mail](mailto:a@b.test) [relative](./local.md) [data](data:text/html,x)\n',
    );

    expect(body).toContain('<a href="https://example.com" title="Title">ok</a>');
    expect(body).toContain('<a href="mailto:a@b.test">mail</a>');
    expect(body).not.toContain('href="javascript:');
    expect(body).not.toContain('href="./local.md"');
    expect(body).not.toContain('href="data:');
    expect(body).toContain('bad');
    expect(body).toContain('relative');
  });

  it('renders images as their alt text only', () => {
    const body = render('![A diagram](https://example.com/x.png "ignored")\n');
    expect(body).toContain('A diagram');
    expect(body).not.toContain('<img');
    expect(body).not.toContain('example.com/x.png');
  });

  it('renders tables', () => {
    const body = render('| Name | Value |\n| --- | --- |\n| alpha | 1 |\n');
    expect(body).toContain('<table>');
    expect(body).toContain('<th>Name</th>');
    expect(body).toContain('<td>alpha</td>');
    expect(body).toContain('</table>');
  });

  it('keeps entities XML-safe without double-escaping valid references', () => {
    const body = render('A&nbsp;B &mdash; C &copy; &unknown; &amp; &#169;\n');

    // happy-dom serializes the non-breaking space as a numeric reference; the
    // em dash and copyright sign stay literal characters, which is XML-safe.
    expect(body).toContain('A&#160;B \u2014 C ©');
    expect(body).toContain('&amp;unknown;');
    expect(body).toContain('&amp;');
    expect(body).not.toContain('&amp;amp;');
    expect(normalizeEntities('A&nbsp;B &mdash; C &copy; &amp; &#169;')).toBe(
      'A&#160;B &#8212; C &#169; &amp; &#169;',
    );
    expect(normalizeEntities('&#99999999;')).toBe('&#65533;');
    expect(normalizeEntities('&#xD800;')).toBe('&#65533;');
  });

  it('self-closes br, hr, img and wbr for XML', () => {
    const body = render('one  \ntwo\n\n---\n\n`a/b`\n');

    expect(body).toContain('<br />');
    expect(body).toContain('<hr />');
    expect(body).toContain('<wbr />');
    expect(body).not.toMatch(/<br>/);
    expect(body).not.toMatch(/<hr>/);
    expect(body).not.toMatch(/<wbr>/);
  });

  it('produces a well-formed XML fragment', () => {
    const body = render(
      '# Title\n\n- [ ] Task\n- [x] Done\n\n`src/lib/x.ts`.\n\n' +
        '| a | b |\n| - | - |\n| 1 | 2 |\n\nText &amp; more &copy;\n',
    );

    expect(() => assertWellFormedXml(`<root>${body}</root>`, 'fragment')).not.toThrow();
  });
});
