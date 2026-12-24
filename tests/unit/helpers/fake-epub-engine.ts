/**
 * A deterministic stand-in for epub.js in unit tests.
 *
 * `ingestFile` runs the generated Markdown EPUB through the ordinary EPUB
 * parser. Loading the real engine in happy-dom builds a full object graph for a
 * document no test renders, so the ingest tests use this factory instead: it
 * reads the OPF out of the real archive and exposes exactly the surface
 * `parseEpub` consumes (packaging spine/manifest, metadata, navigation, cover
 * lookup, word sampling and teardown).
 *
 * The archive itself is still the real one produced by the converter, so the
 * title/author/language/chapter count in these tests come from the packaged
 * OPF rather than from a hand-written fixture.
 */
import JSZip from 'jszip';

interface FakeMetadata {
  title: string;
  creator: string;
  language: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXml(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,
    (match, body: string) => {
      if (body.startsWith('#')) {
        const hex = body[1] === 'x' || body[1] === 'X';
        const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
        return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
      }
      return NAMED_ENTITIES[body] ?? match;
    },
  );
}

function tagValue(opf: string, tag: string): string {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(opf);
  return match ? decodeXml(match[1].trim()) : '';
}

/**
 * The factory-shaped export `loadEpubEngine()` normally returns.
 *
 * A fresh fake book is created per call, mirroring `ePub({ replacements: 'none' })`.
 */
export function createFakeEpubFactory(): (options?: unknown) => unknown {
  return function fakeEpub(_options?: unknown) {
    const metadata: FakeMetadata = { title: '', creator: '', language: '' };
    const book = {
      packaging: {
        spine: [] as unknown[],
        manifest: {} as Record<string, unknown>,
      },
      loaded: {} as {
        metadata?: Promise<FakeMetadata>;
        navigation?: Promise<{ toc: unknown[] }>;
      },
      spine: {
        length: 0,
        get: (_index: number): undefined => undefined,
      },
      archive: undefined as unknown,
      async open(buffer: ArrayBuffer): Promise<void> {
        const zip = await JSZip.loadAsync(buffer);
        const opfEntry = zip.file('OEBPS/content.opf');
        if (!opfEntry) throw new Error('fake engine: generated EPUB has no OPF');
        const opf = await opfEntry.async('string');

        const spineLength = [...opf.matchAll(/<itemref\b/g)].length;
        book.packaging.spine = Array.from({ length: spineLength }, () => ({}));
        book.spine.length = spineLength;

        metadata.title = tagValue(opf, 'dc:title');
        metadata.creator = tagValue(opf, 'dc:creator');
        metadata.language = tagValue(opf, 'dc:language');

        book.loaded.metadata = Promise.resolve({ ...metadata });
        book.loaded.navigation = Promise.resolve({ toc: [] });
      },
      resolve: (href: string): string => href,
      async coverUrl(): Promise<null> {
        return null;
      },
      destroy(): void {
        // Nothing to release in the fake.
      },
    };

    return book;
  };
}
