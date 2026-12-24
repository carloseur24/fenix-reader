/**
 * Generated-EPUB structure.
 *
 * A Markdown import is only useful if the archive is a real EPUB: `mimetype`
 * first and stored, a container that names the OPF, every manifest href
 * resolvable, and nav/NCX/spine targets that exist. `source.md` is carried for
 * the later editor, in the manifest but deliberately outside the spine.
 */
import JSZip from 'jszip';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  convertMarkdownToEpub,
  type MarkdownConvertResult,
} from '../../src/lib/markdown/core/convert';
import {
  MAX_CHAPTERS,
  MAX_EPUB_BYTES,
  MAX_HEADINGS,
  MAX_MARKDOWN_BYTES,
} from '../../src/lib/markdown/core/limits';
import {
  MARKDOWN_SOURCE_ENTRY,
  readMarkdownSource,
} from '../../src/lib/markdown/core/epub';
import { MarkdownConvertError } from '../../src/lib/markdown/core/errors';

// happy-dom fetches `<link rel="stylesheet">` even in XML mode; the parser
// still succeeds. Disable only that fetch, never the XML gate itself.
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

Intro with \`src/lib/epub/ingest.ts\`.

## Alpha

Alpha body.

## Beta

Beta body.
`;

interface ZipRecord {
  name: string;
  method: number;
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
    const method = view.getUint16(at + 10, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    records.push({ name, method });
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

async function open(result: MarkdownConvertResult): Promise<JSZip> {
  return JSZip.loadAsync(await result.blob.arrayBuffer());
}

async function entry(zip: JSZip, name: string): Promise<string> {
  const file = zip.file(name);
  if (!file) throw new Error(`missing ${name}`);
  return file.async('string');
}

/** Resolve a manifest href against the OPF's `OEBPS/` directory. */
function resolveHref(href: string): string {
  return posix.normalize(posix.join('OEBPS', href));
}

describe('generated EPUB structure', () => {
  it('keeps mimetype first and stored while every other entry is deflated', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const buffer = await result.blob.arrayBuffer();
    const records = readZipRecords(buffer);

    expect(records[0]).toEqual({ name: 'mimetype', method: 0 });
    expect(records.slice(1).every((record) => record.method === 8)).toBe(true);

    const header = new DataView(buffer);
    expect(header.getUint32(0, true)).toBe(0x04034b50);
    expect(header.getUint16(8, true)).toBe(0);

    const zip = await open(result);
    expect(await entry(zip, 'mimetype')).toBe('application/epub+zip');
  });

  it('points the container at the OPF that exists in the archive', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await open(result);
    const container = parseXml(await entry(zip, 'META-INF/container.xml'), 'container');
    const rootfile = container.getElementsByTagName('rootfile')[0];

    expect(rootfile?.getAttribute('full-path')).toBe('OEBPS/content.opf');
    expect(rootfile?.getAttribute('media-type')).toBe('application/oebps-package+xml');
    expect(zip.file('OEBPS/content.opf')).not.toBeNull();
  });

  it('resolves every manifest href to an archive entry', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await open(result);
    const opf = parseXml(await entry(zip, 'OEBPS/content.opf'), 'opf');
    const items = [...opf.getElementsByTagName('item')];

    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const href = item.getAttribute('href') ?? '';
      const resolved = resolveHref(href);
      expect(zip.file(resolved), `${item.getAttribute('id')}: ${resolved}`).not.toBeNull();
    }
  });

  it('keeps spine, nav and NCX targets on real chapter files', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await open(result);
    const opf = parseXml(await entry(zip, 'OEBPS/content.opf'), 'opf');

    const manifest = new Map(
      [...opf.getElementsByTagName('item')].map((item) => [
        item.getAttribute('id') ?? '',
        item.getAttribute('href') ?? '',
      ]),
    );
    const spine = [...opf.getElementsByTagName('itemref')].map(
      (itemref) => itemref.getAttribute('idref') ?? '',
    );

    expect(spine).toEqual(['chap-001', 'chap-002']);
    for (const id of spine) {
      expect(manifest.has(id), `manifest has ${id}`).toBe(true);
      expect(zip.file(`OEBPS/${id}.xhtml`), `chapter file ${id}`).not.toBeNull();
    }

    const nav = parseXml(await entry(zip, 'OEBPS/nav.xhtml'), 'nav');
    const navTargets = [...nav.getElementsByTagName('a')].map((link) =>
      link.getAttribute('href'),
    );
    expect(navTargets).toEqual(spine.map((id) => `${id}.xhtml`));
    for (const target of navTargets) {
      expect(zip.file(`OEBPS/${target}`), `nav target ${target}`).not.toBeNull();
    }

    const ncx = parseXml(await entry(zip, 'OEBPS/toc.ncx'), 'ncx');
    const ncxTargets = [...ncx.getElementsByTagName('content')].map((content) =>
      content.getAttribute('src'),
    );
    expect(ncxTargets).toEqual(navTargets);
  });

  it('carries source.md at the root, in the manifest and not in the spine', async () => {
    const result = await convertMarkdownToEpub(FIXTURE, { sourceName: 'notes.md' });
    const zip = await open(result);
    const opf = parseXml(await entry(zip, 'OEBPS/content.opf'), 'opf');
    const sourceItem = [...opf.getElementsByTagName('item')].find(
      (item) => item.getAttribute('id') === 'source',
    );

    expect(MARKDOWN_SOURCE_ENTRY).toBe('source.md');
    expect(zip.file('source.md')).not.toBeNull();
    expect(zip.file('OEBPS/source.md')).toBeNull();
    expect(sourceItem?.getAttribute('href')).toBe('../source.md');
    expect(sourceItem?.getAttribute('media-type')).toBe('text/markdown');

    const spine = [...opf.getElementsByTagName('itemref')].map(
      (itemref) => itemref.getAttribute('idref'),
    );
    expect(spine).not.toContain('source');

    expect(await entry(zip, 'source.md')).toBe(FIXTURE);
    expect(await readMarkdownSource(result.blob)).toBe(FIXTURE);
  });

  it('stores sourceBytes verbatim, including a BOM and invalid UTF-8', async () => {
    const bytes = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      0x23,
      0x20,
      0x54,
      0x0a,
      0xff,
      0xfe,
      0x80,
      0x00,
      0x0a,
    ]);
    // The decoded string is what the converter parses; the original bytes are
    // what `source.md` must preserve for a byte-exact later edit.
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const result = await convertMarkdownToEpub(decoded, {
      sourceName: 'bytes.md',
      sourceBytes: bytes,
    });
    const zip = await open(result);
    const stored = zip.file('source.md');
    const storedBytes = await stored?.async('uint8array');

    expect(storedBytes).toEqual(bytes);
  });

  it('numbers chapter files deterministically with at least three digits', async () => {
    const markdown = ['# Title', '']
      .concat(
        Array.from({ length: 12 }, (_, index) => `## Section ${index + 1}\n\nBody ${index + 1}\n`),
      )
      .join('\n');
    const result = await convertMarkdownToEpub(markdown, { sourceName: 'many.md' });
    const zip = await open(result);
    const chapters = Object.keys(zip.files)
      .filter((name) => /^OEBPS\/chap-\d+\.xhtml$/.test(name))
      .sort();

    expect(chapters).toHaveLength(12);
    expect(chapters[0]).toBe('OEBPS/chap-001.xhtml');
    expect(chapters[11]).toBe('OEBPS/chap-012.xhtml');
  });
});

describe('size and byte caps', () => {
  it('declares the documented caps', () => {
    expect(MAX_MARKDOWN_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_CHAPTERS).toBe(500);
    expect(MAX_HEADINGS).toBe(5_000);
    expect(MAX_EPUB_BYTES).toBe(64 * 1024 * 1024);
  });

  it('treats the caller-supplied byte length as authoritative', async () => {
    const error = await convertMarkdownToEpub('# Title\n\nShort.\n', {
      sourceName: 'declared.md',
      byteLength: MAX_MARKDOWN_BYTES + 1,
    }).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(MarkdownConvertError);
    expect((error as MarkdownConvertError).code).toBe('too-large');
  });

  it('accepts a source exactly at the byte cap and rejects one byte more', async () => {
    // `byteLength` is the authoritative cap, so the boundary can be exercised
    // without allocating an 8 MiB string in the test process.
    const accepted = await convertMarkdownToEpub('# T\n\nShort.\n', {
      sourceName: 'cap.md',
      byteLength: MAX_MARKDOWN_BYTES,
    });
    expect(accepted.chapterCount).toBe(1);

    const over = await convertMarkdownToEpub('# T\n\nShort.\n', {
      sourceName: 'over.md',
      byteLength: MAX_MARKDOWN_BYTES + 1,
    }).catch((value: unknown) => value);
    expect(over).toBeInstanceOf(MarkdownConvertError);
    expect((over as MarkdownConvertError).code).toBe('too-large');
  });
});
