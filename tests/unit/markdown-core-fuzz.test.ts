/**
 * Seeded property/fuzz gate for the Markdown → EPUB core.
 *
 * 200 deterministic documents (mulberry32) mix headings, nested and task
 * lists, GFM tables, fences, inline code, entities, raw HTML, XML-illegal
 * controls, emoji and long tokens. Every accepted document must produce a
 * well-formed EPUB: stored `mimetype` first, every XML entry parseable, no
 * forbidden markup, manifest/spine/nav/NCX ids in agreement and byte-identical
 * output on a second conversion.
 *
 * The generator stays under every declared limit, so a conversion failure is a
 * converter defect rather than an accepted input rejection.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { convertMarkdownToEpub } from '../../src/lib/markdown/core/convert';
import { assertWellFormedXml } from '../../src/lib/markdown/core/epub';
import { MarkdownConvertError } from '../../src/lib/markdown/core/errors';
import type { MarkdownConvertResult } from '../../src/lib/markdown/core/convert';
import type { MarkdownConvertErrorCode } from '../../src/lib/markdown/core/errors';

// happy-dom tries to fetch `<link rel="stylesheet">` even in an XML document,
// which logs a DOMException although parsing succeeds. The gate stays strict;
// only the test window's stylesheet fetch is disabled (same as the core suite).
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

const SEED = 0x5eed_0f07;
const DOCUMENT_COUNT = 200;

const DECLARED_CODES = new Set<MarkdownConvertErrorCode>([
  'empty',
  'too-large',
  'too-many-chapters',
  'too-many-headings',
  'epub-too-large',
  'parse-failed',
  'package-failed',
  'aborted',
]);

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

/** Small deterministic PRNG; no dependency and stable in CI. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Random = () => number;

function int(random: Random, minimum: number, maximum: number): number {
  return minimum + Math.floor(random() * (maximum - minimum + 1));
}

function pick<T>(random: Random, values: readonly T[]): T {
  return values[Math.min(values.length - 1, Math.floor(random() * values.length))] as T;
}

function chance(random: Random, probability: number): boolean {
  return random() < probability;
}

const WORDS = [
  'alpha',
  'beta',
  'gamma',
  'notes',
  'reader',
  'chapter',
  'import',
  'source',
  'offline',
  'café',
  'résumé',
  'naïve',
  '日本語',
  'Ελληνικά',
  '😀',
  '🧪',
] as const;

const HEADINGS = [
  'Field Notes',
  'Reading flow',
  'A &amp; B',
  'One &unknown; Two',
  'Café ☕',
  'Ελληνικά &amp; 日本語',
  '`code` heading',
  'Deep dive 😀',
  'Notes',
] as const;

const INLINE_CODE = [
  'src/lib/epub/ingest.ts',
  'a::b->c/d',
  'path/to/file.ts:42',
  'some::weird::path->with/arrows/and.punctuation',
  '<script>alert(1)</script>',
  'a & b < c > d',
  'const x = 1;',
  '--flag=value',
  'C:\\Users\\test\\file.txt',
  `${'nested/'.repeat(40)}file.ts`,
  `${'x'.repeat(120)}/${'y'.repeat(120)}`,
] as const;

const INLINE_LINKS = [
  '[link](https://example.com/a-b)',
  '[mail](mailto:a@b.test)',
  '<https://example.com/auto>',
  '[bad](javascript:alert(1))',
  '[data](data:text/html,x)',
  '<javascript:alert(1)>',
  '<data:text/html,x>',
  '[t](https://example.com "x&quot; onmouseover=&quot;alert(1)")',
  '[u](https://example.com/" onmouseover="alert(1))',
  '![A diagram](https://example.com/x.png "ignored")',
  '![x" onerror="alert(1)](https://example.com/y.png)',
] as const;

const ENTITIES = [
  '&nbsp;',
  '&mdash;',
  '&copy;',
  '&#169;',
  '&unknown;',
  '&amp;',
  '&#x1F600;',
  '&#0;',
  '&#xD800;',
  '&lt;script&gt;',
  '&hellip;',
] as const;

const TASK_TEXTS = [
  'Keep exact resume',
  'Add task lists',
  'Review `src/lib/markdown/core/epub.ts`',
  'Ship &amp; celebrate',
  'Read notes 😀',
] as const;

const RAW_HTML = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<iframe src="https://example.com"></iframe>',
  '<object data="x"></object>',
  '<embed src="x">',
  '<form action="x"><input name="a"><button>go</button></form>',
  '<textarea>text</textarea>',
  '<select><option>a</option></select>',
  '<style>body{display:none}</style>',
] as const;

const CELLS = [
  'alpha',
  'beta',
  '&copy;',
  'a/b',
  'one-two',
  '😀',
  '`src/lib/x.ts`',
  '&unknown;',
] as const;

const UNICODE = 'Unicode: 😀 café 日本語 — 👍🏽 Ελληνικά' as const;
const CONTROLS = 'Controls: \u0000\u0001\u0008\u000b\u000c\u000e\u001f\u007f\ufffe\uffff.' as const;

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

async function textEntry(zip: JSZip, name: string): Promise<string> {
  const entry = zip.file(name);
  if (!entry) throw new Error(`missing ${name}`);
  return entry.async('string');
}

function parseXml(text: string, label: string): Document {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  expect(document.getElementsByTagName('parsererror').length, label).toBe(0);
  expect(document.documentElement, label).not.toBeNull();
  return document;
}

function expectNoForbiddenMarkup(document: Document, label: string): void {
  for (const element of Array.from(document.getElementsByTagName('*'))) {
    const name = (element.localName ?? element.nodeName).toLowerCase();
    expect(FORBIDDEN_ELEMENTS, `${label}: <${name}>`).not.toContain(name);
    for (const attribute of Array.from(element.attributes)) {
      const attributeName = (attribute.localName ?? attribute.name).toLowerCase();
      expect(attributeName, `${label}: event-handler attribute`).not.toMatch(/^on[a-z]+$/);
    }
  }
}

function frontMatter(random: Random): string {
  const lines = ['---', `title: ${pick(random, HEADINGS)}`];
  if (chance(random, 0.7)) lines.push(`author: ${pick(random, WORDS)} &amp; ${pick(random, WORDS)}`);
  if (chance(random, 0.5)) lines.push(`lang: ${pick(random, ['en', 'es', 'fr', 'pt-BR', 'ja'] as const)}`);
  lines.push('---');
  return lines.join('\n');
}

function inlineParagraph(random: Random): string {
  const parts: string[] = [];
  const count = int(random, 1, 4);
  for (let index = 0; index < count; index += 1) {
    switch (int(random, 0, 6)) {
      case 0:
        parts.push(pick(random, WORDS));
        break;
      case 1:
        parts.push(`\`${pick(random, INLINE_CODE)}\``);
        break;
      case 2:
        parts.push(pick(random, INLINE_LINKS));
        break;
      case 3:
        parts.push(`**${pick(random, WORDS)}**`);
        break;
      case 4:
        parts.push(pick(random, ENTITIES));
        break;
      case 5:
        parts.push(pick(random, WORDS));
        break;
      default:
        parts.push('<script>alert(1)</script>');
        break;
    }
  }
  const paragraph = parts.join(' ');
  return chance(random, 0.2) ? `${paragraph}  \n${pick(random, WORDS)}` : paragraph;
}

function taskList(random: Random): string {
  const loose = chance(random, 0.4);
  const items = Array.from({ length: int(random, 1, 4) }, () => {
    const marker = pick(random, ['[ ]', '[x]', '[X]'] as const);
    return `- ${marker} ${pick(random, TASK_TEXTS)}`;
  });
  if (loose) {
    // One loose item carries a second paragraph, so the marker lives inside a
    // `<p>` wrapper and the finalize pass must unwrap it exactly once.
    items.push('- [ ] Loose item\n\n  Second paragraph with `code/path`.');
  }
  return items.join(loose ? '\n\n' : '\n');
}

function nestedList(random: Random): string {
  return [
    `- parent ${pick(random, WORDS)}`,
    `  - child ${pick(random, WORDS)}`,
    `    - \`${pick(random, INLINE_CODE)}\``,
    '  - [ ] nested task',
    `- [x] second parent ${pick(random, WORDS)}`,
  ].join('\n');
}

function orderedList(random: Random): string {
  return [
    `1. ${pick(random, WORDS)}`,
    '2. [x] Ordered task',
    `3. \`${pick(random, INLINE_CODE)}\``,
  ].join('\n');
}

function table(random: Random): string {
  const rows = Array.from(
    { length: int(random, 1, 3) },
    () => `| ${pick(random, CELLS)} | ${pick(random, CELLS)} |`,
  );
  return ['| Key | Value |', '| :--- | ---: |', ...rows].join('\n');
}

function fencedCode(random: Random): string {
  const fence = chance(random, 0.7) ? '```' : '~~~';
  const language = pick(random, ['ts', 'python', '', ''] as const);
  const body = [
    `const path = "src/lib/markdown/core/epub.ts";`,
    'const html = "<script>alert(1)</script>";',
    `const arrow = a::b->c/d;`,
    chance(random, 0.5) ? 'x'.repeat(1_800) : 'y'.repeat(200),
  ].join('\n');
  return `${fence}${language}\n${body}\n${fence}`;
}

function rawHtml(random: Random): string {
  const snippets = Array.from(
    { length: int(random, 1, 3) },
    () => pick(random, RAW_HTML),
  );
  return snippets.join('\n\n');
}

function entities(random: Random): string {
  return Array.from({ length: int(random, 2, 6) }, () => pick(random, ENTITIES)).join(' ');
}

function unusualText(random: Random): string {
  return chance(random, 0.5) ? UNICODE : CONTROLS;
}

function longToken(random: Random): string {
  return chance(random, 0.5)
    ? `Long token: ${'a'.repeat(int(random, 500, 2_000))}`
    : `Long code: \`${pick(random, INLINE_CODE)}\``;
}

function blockquote(random: Random): string {
  if (chance(random, 0.4)) {
    return `> ## ${pick(random, HEADINGS)}\n> quoted body with \`${pick(random, INLINE_CODE)}\``;
  }
  return [
    `> Quoted ${pick(random, WORDS)} with \`${pick(random, INLINE_CODE)}\`.`,
    '>',
    '> - [ ] quoted task',
  ].join('\n');
}

function randomBlock(random: Random): string {
  switch (int(random, 0, 10)) {
    case 0:
      return inlineParagraph(random);
    case 1:
      return taskList(random);
    case 2:
      return nestedList(random);
    case 3:
      return orderedList(random);
    case 4:
      return table(random);
    case 5:
      return fencedCode(random);
    case 6:
      return rawHtml(random);
    case 7:
      return entities(random);
    case 8:
      return unusualText(random);
    case 9:
      return longToken(random);
    default:
      return blockquote(random);
  }
}

function generateDocument(random: Random): string {
  const blocks: string[] = [];
  const shape = int(random, 0, 9);

  if (chance(random, 0.3)) blocks.push(frontMatter(random));

  if (shape < 6) {
    // Single H1 title, H2 chapters, optional H3 inside a chapter. Content
    // before the first H2 folds into chapter 1; there is no Overview.
    blocks.push(`# ${pick(random, HEADINGS)}`);
    for (let index = 0; index < int(random, 1, 3); index += 1) {
      blocks.push(randomBlock(random));
    }
    for (let chapter = 0; chapter < int(random, 1, 3); chapter += 1) {
      blocks.push(`## ${pick(random, HEADINGS)}`);
      for (let index = 0; index < int(random, 1, 3); index += 1) {
        if (chance(random, 0.4)) blocks.push(`### ${pick(random, HEADINGS)}`);
        blocks.push(randomBlock(random));
      }
    }
  } else if (shape < 8) {
    // Two or three H1s are chapter boundaries themselves.
    for (let chapter = 0; chapter < int(random, 2, 3); chapter += 1) {
      blocks.push(`# ${pick(random, HEADINGS)}`);
      for (let index = 0; index < int(random, 1, 3); index += 1) {
        if (chance(random, 0.5)) blocks.push(`### ${pick(random, HEADINGS)}`);
        blocks.push(randomBlock(random));
      }
    }
  } else {
    // No H1: zero to two H2 sections, or a plain document with no headings.
    const sections = int(random, 0, 2);
    if (sections === 0) {
      blocks.push(randomBlock(random));
      blocks.push(randomBlock(random));
    } else {
      for (let section = 0; section < sections; section += 1) {
        blocks.push(`## ${pick(random, HEADINGS)}`);
        blocks.push(randomBlock(random));
      }
    }
  }

  const document = `${blocks.join('\n\n')}\n`;
  const lineEndingDocument = chance(random, 0.15)
    ? document.replace(/\n/g, '\r\n')
    : document;
  return chance(random, 0.1) ? `\ufeff${lineEndingDocument}` : lineEndingDocument;
}

describe('Markdown → EPUB core property gate', () => {
  it('converts 200 seeded documents into valid, deterministic EPUBs', async () => {
    const random = mulberry32(SEED);
    const rejected: string[] = [];

    for (let index = 0; index < DOCUMENT_COUNT; index += 1) {
      const markdown = generateDocument(random);
      const sourceName = `fuzz-${String(index).padStart(3, '0')}.md`;
      const reason = `generated document ${index}`;

      let result: MarkdownConvertResult;
      try {
        result = await convertMarkdownToEpub(markdown, { sourceName });
      } catch (error) {
        // The generator stays below every limit and is never empty, so a
        // typed rejection is recorded and reported at the end. An untyped
        // failure is a converter defect and fails immediately.
        expect(error, `${reason}: conversion error type`).toBeInstanceOf(MarkdownConvertError);
        const typed = error as MarkdownConvertError;
        expect(DECLARED_CODES.has(typed.code), `${reason}: declared code ${typed.code}`).toBe(
          true,
        );
        rejected.push(`${reason}: ${typed.code} (${typed.message})`);
        continue;
      }

      const label = `${reason} (${markdown.length} chars, ${result.chapterCount} chapters)`;
      expect(result.title.trim().length, `${label}: title`).toBeGreaterThan(0);
      expect(result.chapterCount, `${label}: chapter count`).toBeGreaterThanOrEqual(1);
      expect(result.chapterCount, `${label}: chapter count`).toBeLessThanOrEqual(500);
      expect(result.blob.type, `${label}: blob type`).toBe('application/epub+zip');

      const buffer = await result.blob.arrayBuffer();
      const records = readZipRecords(buffer);
      expect(records[0]?.name, `${label}: first zip entry`).toBe('mimetype');
      expect(records[0]?.method, `${label}: mimetype method`).toBe(0);
      const header = new DataView(buffer);
      expect(header.getUint32(0, true), `${label}: local header`).toBe(0x04034b50);
      expect(header.getUint16(8, true), `${label}: local method`).toBe(0);
      for (const record of records.slice(1)) {
        expect(record.method, `${label}: ${record.name} deflated`).toBe(8);
      }

      const zip = await JSZip.loadAsync(buffer);
      expect(await textEntry(zip, 'mimetype'), `${label}: mimetype content`).toBe(
        'application/epub+zip',
      );
      expect((await textEntry(zip, 'source.md')).length, `${label}: source.md`).toBeGreaterThan(
        0,
      );
      expect(zip.file('OEBPS/source.md'), `${label}: source.md at archive root`).toBeNull();

      const xmlEntries = Object.keys(zip.files).filter((name) =>
        /\.(xhtml|opf|ncx|xml)$/.test(name),
      );
      expect(xmlEntries.length, `${label}: XML entry count`).toBe(4 + result.chapterCount);
      for (const name of xmlEntries) {
        const text = await textEntry(zip, name);
        expect(() => assertWellFormedXml(text, name), `${label}: ${name}`).not.toThrow();
        if (name.endsWith('.xhtml')) {
          expectNoForbiddenMarkup(parseXml(text, `${label}: ${name}`), `${label}: ${name}`);
        }
      }

      const opf = parseXml(
        await textEntry(zip, 'OEBPS/content.opf'),
        `${label}: content.opf`,
      );
      const items = new Map<string, string>();
      for (const item of Array.from(opf.getElementsByTagName('item'))) {
        const id = item.getAttribute('id') ?? '';
        const href = item.getAttribute('href') ?? '';
        expect(id, `${label}: manifest item id`).not.toBe('');
        expect(href, `${label}: manifest item href`).not.toBe('');
        expect(items.has(id), `${label}: duplicate manifest id ${id}`).toBe(false);
        items.set(id, href);
      }

      const spine = Array.from(opf.getElementsByTagName('itemref')).map(
        (itemref) => itemref.getAttribute('idref') ?? '',
      );
      expect(spine.length, `${label}: spine length`).toBe(result.chapterCount);
      expect(new Set(spine).size, `${label}: unique spine ids`).toBe(spine.length);
      expect(items.get('nav'), `${label}: nav manifest item`).toBe('nav.xhtml');
      expect(items.get('ncx'), `${label}: ncx manifest item`).toBe('toc.ncx');
      expect(items.get('style'), `${label}: style manifest item`).toBe('style.css');
      expect(items.get('source'), `${label}: source manifest item`).toBe('../source.md');
      expect(spine, `${label}: source is not in the spine`).not.toContain('source');

      const auxiliary = new Set(['nav', 'ncx', 'style', 'source']);
      expect(
        [...items.keys()].filter((id) => !auxiliary.has(id)),
        `${label}: manifest chapter order matches spine`,
      ).toEqual(spine);
      for (const id of spine) {
        expect(items.get(id), `${label}: manifest href for ${id}`).toBe(`${id}.xhtml`);
        expect(zip.file(`OEBPS/${id}.xhtml`), `${label}: chapter file ${id}`).not.toBeNull();
      }

      const nav = parseXml(await textEntry(zip, 'OEBPS/nav.xhtml'), `${label}: nav.xhtml`);
      const navTargets = Array.from(nav.getElementsByTagName('a')).map((link) =>
        link.getAttribute('href'),
      );
      expect(navTargets, `${label}: nav targets match spine`).toEqual(
        spine.map((id) => `${id}.xhtml`),
      );

      const ncx = parseXml(await textEntry(zip, 'OEBPS/toc.ncx'), `${label}: toc.ncx`);
      const navPoints = Array.from(ncx.getElementsByTagName('navPoint'));
      expect(navPoints.length, `${label}: navPoint count`).toBe(result.chapterCount);
      expect(
        navPoints.map((point) => point.getAttribute('playOrder')),
        `${label}: playOrder`,
      ).toEqual(spine.map((_, position) => String(position + 1)));
      expect(
        Array.from(ncx.getElementsByTagName('content')).map((content) =>
          content.getAttribute('src'),
        ),
        `${label}: NCX targets match nav`,
      ).toEqual(navTargets);

      // Full determinism: every one of the 200 documents is converted twice.
      const repeated = await convertMarkdownToEpub(markdown, { sourceName });
      const firstBytes = new Uint8Array(buffer);
      const secondBytes = new Uint8Array(await repeated.blob.arrayBuffer());
      expect(secondBytes.length, `${label}: deterministic size`).toBe(firstBytes.length);
      expect(secondBytes, `${label}: deterministic bytes`).toEqual(firstBytes);
    }

    expect(rejected.join('\n'), 'generated inputs must not be rejected').toBe('');
  }, 120_000);
});
