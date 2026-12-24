/**
 * Property gate: Markdown → EPUB preserves structure.
 *
 * 100 seeded documents exercise the three chapter models (lone H1 + H2,
 * multiple H1, no heading) with inline formatting. For every document:
 *  - the headings appear in the generated spine in source order, with identical
 *    normalised text;
 *  - every source paragraph's normalised text appears in the same order.
 *
 * The generator deliberately avoids constructs whose textual shape changes by
 * design (task lists, tables, fences, blockquotes) so a mismatch is a structural
 * defect, not a formatting policy.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { convertMarkdownToEpub } from '../../src/lib/markdown/core/convert';

// happy-dom fetches `<link rel="stylesheet">` in XML documents; disable the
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

const SEED = 0x51a7_3e11;
const DOCUMENTS = 100;

const WORDS = [
  'alpha',
  'beta',
  'gamma',
  'notes',
  'reader',
  'chapter',
  'import',
  'café',
  'résumé',
  'naïve',
  '日本語',
  'Ελληνικά',
  '😀',
] as const;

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

interface Heading {
  level: 1 | 2 | 3;
  text: string;
}

interface Generated {
  markdown: string;
  headings: Heading[];
  paragraphs: string[];
}

function sentence(random: Random): string {
  const count = int(random, 3, 8);
  const words = Array.from({ length: count }, () => pick(random, WORDS));
  return `${words.join(' ')}.`;
}

function paragraph(random: Random): string {
  const text = sentence(random);
  switch (int(random, 0, 4)) {
    case 0:
      return `**${text}**`;
    case 1:
      return `\`${pick(random, WORDS)}/${pick(random, WORDS)}\` ${text}`;
    case 2:
      return `${text} [link](https://example.com/${pick(random, WORDS)})`;
    case 3:
      return `_${text}_`;
    default:
      return text;
  }
}

function heading(random: Random, level: 1 | 2 | 3, index: number): Heading {
  return {
    level,
    text: `${pick(random, WORDS)} ${pick(random, WORDS)} ${index}`,
  };
}

function generate(random: Random, documentIndex: number): Generated {
  const headings: Heading[] = [];
  const paragraphs: string[] = [];
  const blocks: string[] = [];
  const shape = int(random, 0, 4);

  const addParagraphs = (count: number): void => {
    for (let index = 0; index < count; index += 1) {
      const text = paragraph(random);
      paragraphs.push(text);
      blocks.push(text);
    }
  };

  if (shape === 0) {
    // Lone H1 title, H2 chapters.
    const title = heading(random, 1, documentIndex);
    headings.push(title);
    blocks.push(`# ${title.text}`);
    addParagraphs(int(random, 1, 2));
    for (let chapter = 0; chapter < int(random, 1, 3); chapter += 1) {
      const section = heading(random, 2, chapter);
      headings.push(section);
      blocks.push(`## ${section.text}`);
      addParagraphs(int(random, 1, 2));
    }
  } else if (shape === 1) {
    // Multiple H1 chapters, with an H3 inside one of them.
    for (let chapter = 0; chapter < int(random, 2, 3); chapter += 1) {
      const title = heading(random, 1, chapter);
      headings.push(title);
      blocks.push(`# ${title.text}`);
      if (chapter === 0 && random() < 0.5) {
        const detail = heading(random, 3, chapter);
        headings.push(detail);
        blocks.push(`### ${detail.text}`);
      }
      addParagraphs(int(random, 1, 2));
    }
  } else if (shape === 2) {
    // No H1: H2 sections; the title falls back to the file name.
    for (let section = 0; section < int(random, 1, 2); section += 1) {
      const title = heading(random, 2, section);
      headings.push(title);
      blocks.push(`## ${title.text}`);
      addParagraphs(int(random, 1, 2));
    }
  } else if (shape === 3) {
    // No headings at all: one chapter of paragraphs.
    addParagraphs(int(random, 1, 3));
  } else {
    // Lone H1 with no H2: one chapter.
    const title = heading(random, 1, documentIndex);
    headings.push(title);
    blocks.push(`# ${title.text}`);
    addParagraphs(int(random, 1, 3));
  }

  return {
    markdown: `${blocks.join('\n\n')}\n`,
    headings,
    paragraphs,
  };
}

function normalise(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

async function spineDocuments(blob: Blob): Promise<Array<{ name: string; text: string }>> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const opfEntry = zip.file('OEBPS/content.opf');
  if (!opfEntry) throw new Error('missing OPF');
  const opfText = await opfEntry.async('string');
  const opf = new DOMParser().parseFromString(opfText, 'application/xml');
  const manifest = new Map(
    [...opf.getElementsByTagName('item')].map((item) => [
      item.getAttribute('id') ?? '',
      item.getAttribute('href') ?? '',
    ]),
  );
  const spine = [...opf.getElementsByTagName('itemref')].map(
    (itemref) => itemref.getAttribute('idref') ?? '',
  );

  const documents: Array<{ name: string; text: string }> = [];
  for (const id of spine) {
    const href = manifest.get(id);
    if (!href) throw new Error(`spine id ${id} has no manifest entry`);
    const entry = zip.file(`OEBPS/${href}`);
    if (!entry) throw new Error(`missing chapter file ${href}`);
    documents.push({ name: href, text: await entry.async('string') });
  }
  return documents;
}

function parseChapter(text: string, name: string): Document {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  expect(document.getElementsByTagName('parsererror').length, name).toBe(0);
  return document;
}

describe('Markdown → EPUB structure property', () => {
  it('preserves heading order and every paragraph text over 100 documents', async () => {
    const random = mulberry32(SEED);

    for (let index = 0; index < DOCUMENTS; index += 1) {
      const generated = generate(random, index);
      const result = await convertMarkdownToEpub(generated.markdown, {
        sourceName: `property-${String(index).padStart(3, '0')}.md`,
      });
      const label = `document ${index}`;

      const documents = await spineDocuments(result.blob);
      const actualHeadings: string[] = [];
      const actualParagraphs: string[] = [];

      for (const chapter of documents) {
        const document = parseChapter(chapter.text, chapter.name);
        for (const node of [...document.querySelectorAll('h1, h2, h3')]) {
          actualHeadings.push(normalise(node.textContent));
        }
        for (const node of document.getElementsByTagName('p')) {
          actualParagraphs.push(normalise(node.textContent));
        }
      }

      // Headings are in source order; only their text is compared (level
      // preservation is the chapter model's contract, tested separately).
      expect(actualHeadings, `${label}: heading text`).toEqual(
        generated.headings.map((entry) => normalise(entry.text)),
      );

      // Markdown inline styling is flattened by textContent, so a paragraph
      // that contains **bold**, `code` or a link keeps its readable text.
      const expectedParagraphText = generated.paragraphs.map((source) => {
        const plain = source
          .replace(/\*\*([^*]+)\*\*/g, '$1')
          .replace(/_([^_]+)_/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
        return normalise(plain);
      });
      expect(actualParagraphs, `${label}: paragraph text`).toEqual(expectedParagraphText);
    }
  }, 120_000);
});
