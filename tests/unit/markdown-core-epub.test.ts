/**
 * Core converter contract against a real ZIP: frozen entry order, stored
 * mimetype, fixed metadata, OPF/nav/NCX/spine agreement, XML validity,
 * determinism, the external stylesheet, the forbidden-markup gate and limits.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { convertMarkdownToEpub } from '../../src/lib/markdown/core/convert';
import { assertWellFormedXml, buildEpubDocuments } from '../../src/lib/markdown/core/epub';
import { MarkdownConvertError } from '../../src/lib/markdown/core/errors';
import {
  MAX_CHAPTERS,
  MAX_HEADINGS,
  MAX_MARKDOWN_BYTES,
} from '../../src/lib/markdown/core/limits';
import type { MarkdownConvertResult } from '../../src/lib/markdown/core/convert';

// happy-dom tries to fetch `<link rel="stylesheet">` even in an XML document,
// which logs a DOMException although parsing succeeds. The gate itself stays
// strict; only the test window's stylesheet fetch is disabled.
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

const FIXTURE = `# Field Notes

Intro paragraph with \`src/lib/epub/ingest.ts\`.

- [ ] First task
- [x] Second task

| Col | Value |
| --- | --- |
| a | 1 |

## Alpha

Alpha text.

\`\`\`ts
const x = 1;
\`\`\`

## Beta

Beta text with [link](https://example.com).
`;

interface ZipRecord {
  name: string;
  method: number;
  versionMadeBy: number;
  dosDate: number;
}

function readZipRecords(buffer: ArrayBuffer): ZipRecord[] {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let eocd = -1;
  for (let at = bytes.length - 22; at >= 0; at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new Error('EOCD not found');

  const count = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryAt = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const records: ZipRecord[] = [];

  let at = directoryAt;
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('central signature');
    const versionMadeBy = view.getUint16(at + 4, true);
    const method = view.getUint16(at + 10, true);
    const dosDate = view.getUint16(at + 14, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    records.push({ name, method, versionMadeBy, dosDate });
    at += 46 + nameLength + extraLength + commentLength;
  }
  if (at !== directoryAt + directorySize) throw new Error('directory walk mismatch');
  return records;
}

function parseXml(text: string, label: string): Document {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  expect(document.getElementsByTagName('parsererror').length, label).toBe(0);
  expect(document.documentElement, label).not.toBeNull();
  return document;
}

async function openEpub(result: MarkdownConvertResult): Promise<JSZip> {
  return JSZip.loadAsync(await result.blob.arrayBuffer());
}

async function textEntry(zip: JSZip, name: string): Promise<string> {
  const entry = zip.file(name);
  if (!entry) throw new Error(`missing ${name}`);
  return entry.async('string');
}

async function expectCode(
  promise: Promise<unknown>,
  code: MarkdownConvertError['code'],
): Promise<void> {
  const error = await promise.catch((value: unknown) => value);
  expect(error).toBeInstanceOf(MarkdownConvertError);
  expect((error as MarkdownConvertError).code).toBe(code);
}

const FORBIDDEN_ELEMENTS = [
  'script',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'style',
];

function expectNoForbiddenMarkup(markup: string): void {
  for (const element of FORBIDDEN_ELEMENTS) {
    expect(markup).not.toMatch(new RegExp(`<${element}\\b`, 'i'));
  }
  expect(markup).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
}

describe('convertMarkdownToEpub (core)', () => {
  it('packages the frozen entry order with a stored mimetype first', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const buffer = await result.blob.arrayBuffer();
    const records = readZipRecords(buffer);

    expect(records.map((record) => record.name)).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/toc.ncx',
      'OEBPS/style.css',
      'source.md',
      'OEBPS/chap-001.xhtml',
      'OEBPS/chap-002.xhtml',
    ]);
    expect(records[0].method).toBe(0);
    for (const record of records.slice(1)) expect(record.method).toBe(8);

    const view = new DataView(buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(8, true)).toBe(0);
    // Fixed DOS timestamp 1980-01-01 00:00:00.
    expect(view.getUint16(10, true)).toBe(0);
    expect(view.getUint16(12, true)).toBe(0x0021);
    // Platform 'DOS' is encoded in the high byte of version-made-by.
    for (const record of records) {
      expect(record.versionMadeBy >> 8).toBe(0);
      expect(record.dosDate).toBe(0x0021);
    }

    const zip = await openEpub(result);
    expect(await textEntry(zip, 'mimetype')).toBe('application/epub+zip');

    // The original Markdown is stored verbatim as a recoverable editing source.
    const source = await textEntry(zip, 'source.md');
    expect(source).toBe(FIXTURE);
    expect(source.length).toBeGreaterThan(0);
  });

  it('uses the core chapter model and never adds an Overview chapter', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    expect(result.title).toBe('Field Notes');
    expect(result.chapterCount).toBe(2);
    expect(result.warnings).toEqual([]);

    const zip = await openEpub(result);
    const nav = parseXml(await textEntry(zip, 'OEBPS/nav.xhtml'), 'nav');
    const labels = [...nav.getElementsByTagName('a')].map((link) => link.textContent);
    expect(labels).toEqual(['Alpha', 'Beta']);

    const first = await textEntry(zip, 'OEBPS/chap-001.xhtml');
    expect(first).toContain('<h1>Field Notes</h1>');
    expect(first).toContain('class="task-list"');
    expect(first).toContain('<table>');
    expect(first).toContain('<h2>Alpha</h2>');
    expect(await textEntry(zip, 'OEBPS/chap-002.xhtml')).toContain('<h2>Beta</h2>');
  });

  it('treats multiple H1s as chapters', async () => {
    const result = await convertMarkdownToEpub('# One\n\nA\n\n# Two\n\nB\n', {
      sourceName: 'two.md',
    });
    expect(result.title).toBe('One');
    expect(result.chapterCount).toBe(2);

    const zip = await openEpub(result);
    const nav = parseXml(await textEntry(zip, 'OEBPS/nav.xhtml'), 'nav');
    expect([...nav.getElementsByTagName('a')].map((link) => link.textContent)).toEqual([
      'One',
      'Two',
    ]);
    const first = await textEntry(zip, 'OEBPS/chap-001.xhtml');
    expect(first).toContain('<h1>One</h1>');
    expect(first).toContain('A');
  });

  it('does not split on a heading nested in a blockquote or list', async () => {
    const result = await convertMarkdownToEpub(
      '# Title\n\n> ## Nested\n> quoted\n\n- item\n\n  ## Also nested\n\n## Real\n',
      { sourceName: 'nested.md' },
    );

    expect(result.chapterCount).toBe(1);
    const zip = await openEpub(result);
    const chapter = await textEntry(zip, 'OEBPS/chap-001.xhtml');
    expect(chapter).toContain('<h2>Nested</h2>');
    expect(chapter).toContain('<h2>Also nested</h2>');
    expect(chapter).toContain('<h2>Real</h2>');
  });

  it('uses one chapter when the document has no headings', async () => {
    const result = await convertMarkdownToEpub('Just a paragraph.\n', {
      sourceName: 'plain.md',
    });
    expect(result.chapterCount).toBe(1);
    expect(result.warnings).toEqual(['no-title']);

    const zip = await openEpub(result);
    expect(await textEntry(zip, 'OEBPS/chap-001.xhtml')).toContain('Just a paragraph.');
  });

  it('parses every generated XML document', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await openEpub(result);

    const xmlEntries = Object.keys(zip.files).filter((name) =>
      /\.(xhtml|opf|ncx|xml)$/.test(name),
    );
    expect(xmlEntries.length).toBe(6);
    for (const name of xmlEntries) {
      const text = await textEntry(zip, name);
      parseXml(text, name);
      assertWellFormedXml(text, name);
    }
  });

  it('keeps manifest ids, spine ids, nav and NCX in agreement', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await openEpub(result);

    const opf = parseXml(await textEntry(zip, 'OEBPS/content.opf'), 'opf');
    const items = new Map(
      [...opf.getElementsByTagName('item')].map((item) => [
        item.getAttribute('id') ?? '',
        item.getAttribute('href') ?? '',
      ]),
    );
    const spine = [...opf.getElementsByTagName('itemref')].map(
      (itemref) => itemref.getAttribute('idref') ?? '',
    );
    const spineElement = opf.getElementsByTagName('spine')[0];

    expect(spine).toEqual(['chap-001', 'chap-002']);
    expect(spineElement.getAttribute('toc')).toBe('ncx');
    for (const id of spine) expect(items.get(id)).toBe(`${id}.xhtml`);
    expect(items.get('nav')).toBe('nav.xhtml');
    expect(items.get('ncx')).toBe('toc.ncx');
    expect(items.get('style')).toBe('style.css');
    expect(items.get('source')).toBe('../source.md');
    expect(spine).not.toContain('source');

    const nav = parseXml(await textEntry(zip, 'OEBPS/nav.xhtml'), 'nav');
    const navTargets = [...nav.getElementsByTagName('a')].map((link) =>
      link.getAttribute('href'),
    );
    expect(navTargets).toEqual(spine.map((id) => `${id}.xhtml`));

    const ncxText = await textEntry(zip, 'OEBPS/toc.ncx');
    const ncx = parseXml(ncxText, 'ncx');
    const navPoints = [...ncx.getElementsByTagName('navPoint')];
    const ncxTargets = [...ncx.getElementsByTagName('content')].map((content) =>
      content.getAttribute('src'),
    );
    expect(ncxTargets).toEqual(navTargets);
    expect(navPoints.map((point) => point.getAttribute('playOrder'))).toEqual(['1', '2']);
    expect(ncx.getElementsByTagName('docTitle')[0].textContent).toBe('Field Notes');
    expect(ncxText).toContain('xml:lang="en"');

    const identifier = /<dc:identifier id="pub-id">([^<]+)<\/dc:identifier>/.exec(
      await textEntry(zip, 'OEBPS/content.opf'),
    )?.[1];
    expect(identifier).toMatch(/^urn:fenix-reader:md:[0-9a-f]{16}$/);
    expect(ncxText).toContain(`<meta name="dtb:uid" content="${identifier}" />`);
  });

  it('writes fixed metadata and a deterministic content identifier', async () => {
    const first = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const second = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await openEpub(first);
    const opf = await textEntry(zip, 'OEBPS/content.opf');

    expect(opf).toContain('<meta property="dcterms:modified">1970-01-01T00:00:00Z</meta>');
    expect(opf).toContain('<dc:language>en</dc:language>');
    expect(opf).toMatch(/<dc:identifier id="pub-id">urn:fenix-reader:md:[0-9a-f]{16}<\/dc:identifier>/);

    const firstBytes = new Uint8Array(await first.blob.arrayBuffer());
    const secondBytes = new Uint8Array(await second.blob.arrayBuffer());
    expect(firstBytes).toEqual(secondBytes);
    expect(first.title).toBe(second.title);
  });

  it('decodes entities in front-matter title/author and chapter labels', async () => {
    const result = await convertMarkdownToEpub(
      '---\ntitle: A &amp; B &copy;\nauthor: R &amp; D\n---\n\n# Heading\n\n## One &amp; Two\n',
      { sourceName: 'meta.md' },
    );
    expect(result.title).toBe('A & B ©');
    expect(result.author).toBe('R & D');

    const zip = await openEpub(result);
    const opf = await textEntry(zip, 'OEBPS/content.opf');
    expect(opf).toContain('<dc:title>A &amp; B ©</dc:title>');
    expect(opf).toContain('<dc:creator>R &amp; D</dc:creator>');
    const nav = await textEntry(zip, 'OEBPS/nav.xhtml');
    expect(nav).toContain('One &amp; Two');
  });

  it('contains the required external CSS rules and no inline body typography', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await openEpub(result);
    const css = await textEntry(zip, 'OEBPS/style.css');

    expect(css).toMatch(
      /font-family:\s*-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;/,
    );
    expect(css).toContain('line-height: 1.55;');
    expect(css).toContain('text-align: left;');
    expect(css).toContain('hyphens: none;');
    expect(css).toMatch(/li\s*\{[^}]*margin-bottom:\s*0\.85em\s*!important/);
    expect(css).toMatch(/ul\.task-list\s*\{[^}]*list-style:\s*none\s*!important/);
    expect(css).toMatch(/li\.task-item\s*\{[^}]*display:\s*block\s*!important/);
    expect(css).toMatch(/span\.checkbox\s*\{[^}]*display:\s*inline-block\s*!important/);
    expect(css).toMatch(/code\s*\{[^}]*overflow-wrap:\s*break-word/);
    expect(css).toMatch(/code\s*\{[^}]*word-break:\s*break-word/);
    expect(css).toMatch(/pre\s*\{[^}]*white-space:\s*pre-wrap/);
    expect(css).toMatch(/pre code\s*\{[^}]*background:\s*none/);
    expect(css).toMatch(/table\s*\{[^}]*border-collapse:\s*collapse/);
    expect(css).toMatch(/blockquote\s*\{[^}]*border-left:/);
    expect(css).toMatch(/img\s*\{[^}]*max-width:\s*100%/);

    const chapter = await textEntry(zip, 'OEBPS/chap-001.xhtml');
    expect(chapter).not.toMatch(/<body\b[^>]*style=/i);
    expect(chapter).not.toMatch(/<body\b[^>]*(?:font-family|font-size|line-height)/i);
  });

  it('escapes raw HTML and contains no forbidden tag or attribute', async () => {
    const markdown = `# Safe

<script>alert(1)</script>

<iframe src="https://example.com"></iframe>

<img src="x" onerror="alert(1)">

[bad](javascript:alert(1))
`;
    const result = await convertMarkdownToEpub(markdown, { sourceName: 'safe.md' });
    const zip = await openEpub(result);

    for (const name of Object.keys(zip.files).filter((entry) => entry.endsWith('.xhtml'))) {
      const xhtml = await textEntry(zip, name);
      parseXml(xhtml, name);
      expectNoForbiddenMarkup(xhtml);
      expect(xhtml).not.toContain('href="javascript:');
    }

    const chapter = await textEntry(zip, 'OEBPS/chap-001.xhtml');
    expect(chapter).toContain('&lt;script&gt;');
    expect(chapter).toContain('&lt;iframe');
    expect(chapter).toContain('&lt;img');
  });

  it('accepts on…= text inside a quoted link title without flagging an event handler', async () => {
    // Regression: the old regex scan saw ` onmouseover=` inside the title
    // value and rejected a valid document as a package failure.
    const result = await convertMarkdownToEpub(
      '# Title\n\n[t](https://example.com "x&quot; onmouseover=&quot;alert(1)")\n',
      { sourceName: 'title.md' },
    );
    const zip = await openEpub(result);
    const chapter = await textEntry(zip, 'OEBPS/chap-001.xhtml');
    const document = parseXml(chapter, 'chapter');
    const link = document.getElementsByTagName('a')[0];

    expect(link.getAttribute('title')).toContain('onmouseover');
    expect(link.hasAttribute('onmouseover')).toBe(false);
  });

  it('still rejects a real forbidden element and a real event attribute', () => {
    const base = {
      title: 'Title',
      author: '',
      language: 'en',
      identifier: 'urn:fenix-reader:md:0000000000000000',
      source: '# Title\n',
    };

    expect(() =>
      buildEpubDocuments({
        ...base,
        chapters: [
          { id: 'chap-001', label: 'Title', html: '<p><script>alert(1)</script></p>' },
        ],
      }),
    ).toThrow(/forbidden <script>/);
    expect(() =>
      buildEpubDocuments({
        ...base,
        chapters: [{ id: 'chap-001', label: 'Title', html: '<p onclick="alert(1)">x</p>' }],
      }),
    ).toThrow(/event-handler/);
  });

  it('keeps task-list markup free of inputs in the packaged XHTML', async () => {
    const result = await convertMarkdownToEpub(
      '# Tasks\n\n- [ ] One\n- [x] Two\n\n## Next\n\n- [ ] Three\n',
      { sourceName: 'tasks.md' },
    );
    const zip = await openEpub(result);
    const first = await textEntry(zip, 'OEBPS/chap-001.xhtml');

    expect(first).toContain('class="task-item"');
    expect(first).toContain('&#9744;');
    expect(first).toContain('&#9745;');
    expect(first).not.toContain('<input');
  });

  it('rejects empty, oversized and over-cap input with declared codes', async () => {
    await expectCode(convertMarkdownToEpub('', { sourceName: 'empty.md' }), 'empty');
    await expectCode(convertMarkdownToEpub('   \n\t', { sourceName: 'blank.md' }), 'empty');
    await expectCode(
      convertMarkdownToEpub('a'.repeat(MAX_MARKDOWN_BYTES + 1), { sourceName: 'big.md' }),
      'too-large',
    );

    const tooMany = Array.from(
      { length: MAX_CHAPTERS + 1 },
      (_, index) => `## Section ${index}`,
    ).join('\n\n');
    await expectCode(convertMarkdownToEpub(tooMany, { sourceName: 'many.md' }), 'too-many-chapters');

    const tooManyHeadings = Array.from(
      { length: MAX_HEADINGS + 1 },
      (_, index) => `> ## H${index}`,
    ).join('\n');
    await expectCode(
      convertMarkdownToEpub(tooManyHeadings, { sourceName: 'headings.md' }),
      'too-many-headings',
    );
  }, 30_000);

  it('accepts exactly the chapter cap', async () => {
    const atCap = Array.from(
      { length: MAX_CHAPTERS },
      (_, index) => `## Section ${index}`,
    ).join('\n\n');
    const result = await convertMarkdownToEpub(atCap, { sourceName: 'cap.md' });
    expect(result.chapterCount).toBe(MAX_CHAPTERS);
  }, 30_000);

  it('honours an already-aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    await expectCode(
      convertMarkdownToEpub('# Title\n', { sourceName: 'x.md', signal: controller.signal }),
      'aborted',
    );
  });
});

describe('assertWellFormedXml (core)', () => {
  it('rejects malformed XML, unknown entities and skips comments/CDATA/PIs', async () => {
    expect(() => assertWellFormedXml('<a><b></a>', 'broken')).toThrow(/not well-formed/);
    expect(() => assertWellFormedXml('<a>&foo;</a>', 'unknown')).toThrow(/entity/);
    expect(() => assertWellFormedXml('<a>&nbsp;</a>', 'html')).toThrow(/entity/);
    expect(() =>
      assertWellFormedXml('<a>&amp; &lt; &gt; &quot; &apos;</a>', 'xml'),
    ).not.toThrow();
    expect(() =>
      assertWellFormedXml('<!-- a & b --><a><?pi x & y?></a>', 'sections'),
    ).not.toThrow();
    // happy-dom's XML parser does not implement CDATA sections (browsers do).
    // The entity check still ignores their contents, so any failure here is the
    // parser, never an "invalid entity" report.
    try {
      assertWellFormedXml('<a><![CDATA[& z]]></a>', 'cdata');
    } catch (error) {
      expect(String(error)).not.toMatch(/entity/);
    }

    const result = await convertMarkdownToEpub('# Ok\n', { sourceName: 'ok.md' });
    const zip = await openEpub(result);
    const chapter = await textEntry(zip, 'OEBPS/chap-001.xhtml');
    expect(() => assertWellFormedXml(chapter, 'chap-001')).not.toThrow();
  });
});
