/**
 * Link sanitisation and image refusal.
 *
 * The renderer allows `http:`, `https:` and `mailto:` anchors only; every other
 * destination keeps its label and loses the anchor. Images never become an
 * `<img>`: their alt text is the only output, and a remote URL must not survive
 * anywhere in the packaged XHTML.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { convertMarkdownToEpub } from '../../src/lib/markdown/core/convert';
import { finalizeFragment } from '../../src/lib/markdown/core/finalize';
import { createMarkdownRenderer, isAllowedLink } from '../../src/lib/markdown/core/render';

// happy-dom tries to fetch `<link rel="stylesheet">` in XML mode; disable that
// fetch only, never the parser or the XML gate.
const happyWindow = globalThis as unknown as {
  happyDOM?: {
    settings: {
      disableCSSFileLoading?: boolean;
      handleDisabledFileLoadingAsSuccess?: boolean;
    };
  };
};
if (happyWindow.happyDOM) {
  happyWindow.happyDOM.settings.disableCSSFileLoading = true;
  happyWindow.happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;
}

const md = createMarkdownRenderer();

function render(source: string): string {
  return finalizeFragment(md.render(source));
}

async function chapterHtml(markdown: string): Promise<string> {
  const result = await convertMarkdownToEpub(markdown, { sourceName: 'links.md' });
  const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
  const entry = zip.file('OEBPS/chap-001.xhtml');
  if (!entry) throw new Error('missing chapter');
  return entry.async('string');
}

describe('isAllowedLink', () => {
  it('accepts exactly http, https and mailto', () => {
    for (const href of [
      'http://example.com',
      'https://example.com/a?b=c#d',
      'HTTPS://EXAMPLE.COM',
      'mailto:a@b.test',
      '  https://example.com  ',
    ]) {
      expect(isAllowedLink(href), href).toBe(true);
    }
  });

  it('rejects script, data, file, relative and malformed destinations', () => {
    for (const href of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com/x',
      '//evil.example/x',
      './local.md',
      '#anchor',
      '',
      null,
      undefined,
    ]) {
      expect(isAllowedLink(href), String(href)).toBe(false);
    }
  });
});

describe('link rendering', () => {
  it('keeps the label and drops every unsafe anchor', () => {
    const body = render(
      '[ok](https://example.com) [mail](mailto:a@b.test) ' +
        '[js](javascript:alert(1)) [data](data:text/html,x) [rel](./x.md)\n',
    );

    expect(body).toContain('<a href="https://example.com">ok</a>');
    expect(body).toContain('<a href="mailto:a@b.test">mail</a>');
    expect(body).not.toContain('href="javascript:');
    expect(body).not.toContain('href="data:');
    expect(body).not.toContain('href="./x.md"');
    expect(body).toContain('js');
    expect(body).toContain('data');
    expect(body).toContain('rel');
  });

  it('does not leak an unsafe destination through an autolink', () => {
    const body = render('<https://example.com> <javascript:alert(1)>\n');

    expect(body).toContain('href="https://example.com"');
    // An unsafe autolink stays literal text: no anchor and no href.
    expect(body).toContain('javascript:alert(1)');
    expect(body).not.toContain('href="javascript:');
    expect(body).not.toContain('<a href="javascript');
  });

  it('keeps a hostile link title as inert text', () => {
    const body = render(
      '[t](https://example.com "x&quot; onmouseover=&quot;alert(1)")\n',
    );

    expect(body).toContain('href="https://example.com"');
    expect(body).toContain('onmouseover');
    const document = new DOMParser().parseFromString(
      `<root>${body}</root>`,
      'application/xml',
    );
    const link = document.getElementsByTagName('a')[0];
    expect(link?.getAttribute('title')).toContain('onmouseover');
    expect(link?.hasAttribute('onmouseover')).toBe(false);
  });

  it('never emits an unapproved scheme into packaged XHTML', async () => {
    const chapter = await chapterHtml(
      '# Safe\n\n[t](javascript:alert(1)) [d](data:text/html,x) ![i](https://evil.test/x.png)\n',
    );

    const hrefs = [...chapter.matchAll(/href="([^"]*)"/g)]
      .map((match) => match[1] ?? '')
      .filter((href) => href !== 'style.css');
    for (const href of hrefs) {
      expect(isAllowedLink(href), href).toBe(true);
    }
    expect(chapter).not.toContain('href="javascript:');
    expect(chapter).not.toContain('href="data:');
    expect(chapter).not.toContain('evil.test');
  });
});

describe('image refusal', () => {
  it('renders alt text only, with no img or source URL', () => {
    const body = render('![A diagram](https://example.com/x.png "ignored")\n');

    expect(body).toContain('A diagram');
    expect(body).not.toContain('<img');
    expect(body).not.toContain('example.com');
    expect(body).not.toContain('x.png');
  });

  it('keeps a linked image label and drops both the image and the anchor', () => {
    const body = render(
      '[![Cover](https://evil.test/cover.png)](javascript:alert(1))\n',
    );

    expect(body).toContain('Cover');
    expect(body).not.toContain('<img');
    expect(body).not.toContain('evil.test');
    expect(body).not.toContain('<a');
  });

  it('accepts a data-URI image and still refuses to embed it', () => {
    const body = render('![Tiny](data:image/png;base64,iVBORw0KGgo=)\n');

    expect(body).toContain('Tiny');
    expect(body).not.toContain('<img');
    expect(body).not.toContain('data:image');
  });

  it('handles an image with an empty alt without emitting a tag', async () => {
    const body = render('![](https://example.com/x.png)\n');
    expect(body).not.toContain('<img');
    expect(body).not.toContain('example.com');

    const chapter = await chapterHtml('# Images\n\n![](https://example.com/y.png)\n');
    expect(chapter).not.toContain('<img');
    expect(chapter).not.toContain('example.com');
  });

  it('keeps raw HTML images escaped, not parsed', () => {
    const body = render('<img src="https://evil.test/x" onerror="alert(1)">\n');

    expect(body).toContain('&lt;img');
    expect(body).not.toContain('<img');
  });
});
