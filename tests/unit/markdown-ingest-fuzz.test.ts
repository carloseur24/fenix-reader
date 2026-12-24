/**
 * Ingest fuzz gate: the Markdown importer never throws an uncaught exception.
 *
 * 200 malformed or oversized inputs go through the real `ingestFile` path
 * (validation → decode → convert → generated EPUB → parser → DB). Every case
 * must either produce a valid stored book or fail with `IngestError`; any other
 * error type is a defect. The EPUB engine is faked so the corpus exercises
 * ingest, not epub.js.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/epub/engine', async () => {
  const { createFakeEpubFactory } = await import('./helpers/fake-epub-engine');
  return { loadEpubEngine: async () => createFakeEpubFactory() };
});

import { closeDb } from '../../src/lib/db';
import { IngestError, ingestFile } from '../../src/lib/epub/ingest';
import { MAX_MARKDOWN_BYTES } from '../../src/lib/markdown/core/limits';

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

const CASES = 200;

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

const encoder = new TextEncoder();

interface FuzzCase {
  name: string;
  bytes: Uint8Array;
}

function markdownCase(index: number, markdown: string): FuzzCase {
  return {
    name: `fuzz-${String(index).padStart(3, '0')}.md`,
    bytes: encoder.encode(markdown),
  };
}

function uniqueTitle(index: number, suffix = ''): string {
  return `Fuzz ${String(index).padStart(3, '0')}${suffix}`;
}

function buildCorpus(): FuzzCase[] {
  const random = mulberry32(0xf0_0d_1e);
  const cases: FuzzCase[] = [];

  // 40: invalid UTF-8 after a valid heading. The decoder substitutes U+FFFD and
  // the import must still produce a book.
  for (let index = 0; index < 40; index += 1) {
    const prefix = encoder.encode(`# ${uniqueTitle(index)}\n\n`);
    const noise = new Uint8Array(64 + index);
    for (let at = 0; at < noise.length; at += 1) {
      // 0x80–0xFF without a lead byte is never valid UTF-8.
      noise[at] = 0x80 + Math.floor(random() * 0x80);
    }
    const bytes = new Uint8Array(prefix.length + noise.length);
    bytes.set(prefix, 0);
    bytes.set(noise, prefix.length);
    cases.push({ name: `invalid-utf8-${index}.md`, bytes });
  }

  // 30: NUL, other C0 controls and non-XML code points.
  const controls = ['\u0000', '\u0001', '\u0008', '\u000b', '\u000c', '\u000e', '\u001f', '\u007f', '\ufffe', '\uffff'];
  for (let index = 0; index < 30; index += 1) {
    const body = Array.from(
      { length: 40 },
      (_, at) => controls[(index + at) % controls.length],
    ).join('');
    cases.push(
      markdownCase(
        40 + index,
        `# ${uniqueTitle(40 + index)}\n\nBefore ${body} after.\n\n- item ${body}\n\n\`code ${body}\`\n`,
      ),
    );
  }

  // 20: unterminated fences in every position.
  for (let index = 0; index < 20; index += 1) {
    const fence = index % 2 === 0 ? '```' : '~~~';
    const language = index % 3 === 0 ? 'ts' : '';
    cases.push(
      markdownCase(
        70 + index,
        `# ${uniqueTitle(70 + index)}\n\nBefore.\n\n${fence}${language}\nconst x = 1;\n${'fence body\n'.repeat(
          index * 3,
        )}`,
      ),
    );
  }

  // 20: adversarial markup, entities and link/image destinations.
  const adversarial = [
    '<script>alert(1)</script>',
    '<iframe src="https://evil.test"></iframe>',
    '<img src=x onerror=alert(1)>',
    '<svg><script>alert(1)</script></svg>',
    '[x](javascript:alert(1))',
    '![x](data:image/svg+xml,<svg onload=alert(1)>)',
    '&#99999999999; &#xFFFFFFFF; &#0; &#xD800;',
    '&unknown; &amp; &lt; &gt; &quot; &apos;',
    '<!-- comment with & and <script> -->',
    '<?xml version="1.0"?><root>',
    '<form action="x"><input name="a"><button>go</button></form>',
    '<style>body{display:none}</style>',
    '<a href="javascript:alert(1)">link</a>',
    '<table><tr><td onclick="x">cell</td></tr></table>',
    '<math><mtext><script>alert(1)</script></mtext></math>',
    '<textarea>raw</textarea>',
    '<select><option>a</option></select>',
    '<object data="x"></object><embed src="x">',
    '&#x1F600; &#x10FFFF; &#x110000;',
    '[t](https://example.com "x&quot; onmouseover=&quot;alert(1)")',
  ];
  for (let index = 0; index < 20; index += 1) {
    cases.push(
      markdownCase(
        90 + index,
        `# ${uniqueTitle(90 + index)}\n\n${adversarial.join('\n\n')}\n\n## Section\n\n${adversarial[index]}\n`,
      ),
    );
  }

  // 20: long tokens and deep-but-bounded nesting.
  for (let index = 0; index < 20; index += 1) {
    const longToken = 'a'.repeat(5_000 + index * 500);
    const nested = `${'  '.repeat(index % 40)}- level ${index}\n`;
    cases.push(
      markdownCase(
        110 + index,
        `# ${uniqueTitle(110 + index)}\n\n${longToken}\n\n\`${'x/'.repeat(index + 1)}end\`\n\n${nested.repeat(
          3,
        )}\n\n> ${'> '.repeat(index % 30)}quoted\n`,
      ),
    );
  }

  // 20: well-formed generated documents with unique titles.
  for (let index = 0; index < 20; index += 1) {
    const title = uniqueTitle(130 + index, ' well-formed');
    const chapters = Array.from(
      { length: 1 + (index % 4) },
      (_, chapter) =>
        `## Chapter ${chapter + 1}\n\nParagraph ${chapter + 1} with café, 日本語 and 😀.\n`,
    ).join('\n');
    cases.push(
      markdownCase(
        130 + index,
        `---\ntitle: ${title}\nauthor: Fuzz Author\nlang: en\n---\n\n# ${title}\n\nOverview.\n\n${chapters}`,
      ),
    );
  }

  // 20: hostile but structured metadata and headings.
  for (let index = 0; index < 20; index += 1) {
    const title = uniqueTitle(150 + index);
    cases.push(
      markdownCase(
        150 + index,
        `---\ntitle: "${title} \u0000 & <tag> ${'t'.repeat(index * 10)}"\nauthor: "${'a'.repeat(index * 20)}"\nlang: ${index % 2 === 0 ? 'en' : 'not a language!'}\nunknown: ${'x'.repeat(index * 30)}\n---\n\n# ${title}\n\n${'word '.repeat(index * 100)}\n`,
      ),
    );
  }

  // 30 special cases: caps, empty input and parser edge cases.
  const specials: FuzzCase[] = [];
  specials.push({ name: 'empty.md', bytes: new Uint8Array(0) });
  specials.push(markdownCase(170, ' \n\t\n  \n'));
  specials.push({
    name: 'over-cap-byte.md',
    bytes: new Uint8Array(MAX_MARKDOWN_BYTES + 1),
  });
  specials.push({
    name: 'twenty-mib.md',
    bytes: new Uint8Array(20 * 1024 * 1024),
  });
  specials.push({
    name: 'twenty-mib-brackets.md',
    bytes: encoder.encode('['.repeat(20 * 1024 * 1024)),
  });
  specials.push(
    markdownCase(
      171,
      `# ${uniqueTitle(171)}\n\n${Array.from({ length: 10_000 }, (_, at) => `## H${at}`).join('\n')}\n`,
    ),
  );
  specials.push(
    markdownCase(
      172,
      `# ${uniqueTitle(172)}\n\n${Array.from({ length: 5_001 }, (_, at) => `> ## H${at}`).join('\n')}\n`,
    ),
  );
  specials.push(
    markdownCase(
      173,
      `# ${uniqueTitle(173)}\n\n${Array.from({ length: 501 }, (_, at) => `## S${at}`).join('\n\n')}\n`,
    ),
  );
  specials.push(
    markdownCase(
      174,
      `# ${uniqueTitle(174)}\n\n${Array.from({ length: 500 }, (_, at) => `## S${at}\n\nBody ${at}`).join('\n\n')}\n`,
    ),
  );
  specials.push(
    markdownCase(
      175,
      `# ${uniqueTitle(175)}\n\n${Array.from({ length: 5_000 }, (_, at) => `> ## H${at}`).join('\n')}\n`,
    ),
  );
  specials.push(markdownCase(176, `# Big line\n\n${'x'.repeat(1_000_000)}\n`));
  specials.push(markdownCase(177, `# Big code\n\n\`${'y'.repeat(1_000_000)}\`\n`));
  specials.push(markdownCase(178, `# Brackets\n\n${'['.repeat(20_000)}\n`));
  specials.push(markdownCase(179, `# Quotes\n\n${'> '.repeat(20_000)}quoted\n`));
  specials.push(markdownCase(180, `# Emphasis\n\n${'*'.repeat(20_000)}\n`));
  specials.push(
    markdownCase(
      181,
      `---\ntitle: ${'T'.repeat(1_000_000)}\nauthor: ${'A'.repeat(1_000_000)}\n---\n\n# Heading\n\nBody.\n`,
    ),
  );
  specials.push(
    markdownCase(
      182,
      `---\n${Array.from({ length: 600 }, (_, at) => `field-${at}: value`).join('\n')}\n---\n\n# Heading\n\nBody.\n`,
    ),
  );
  specials.push(markdownCase(183, `---\ntitle: Unclosed\n\n# Heading\n\nBody.\n`));
  specials.push(markdownCase(184, `---\ntitle: Only front matter\n---\n`));
  specials.push({ name: 'only-nul.md', bytes: new Uint8Array(1024) });
  specials.push({
    name: 'bom-crlf.md',
    bytes: encoder.encode(`\uFEFF# BOM\r\n\r\nCRLF body.\r\n`),
  });
  specials.push(markdownCase(185, `# Lone surrogate\n\n${'\uD800'.repeat(100)}\n`));
  specials.push(markdownCase(186, `# Invalid pair\n\n${'\uDC00\uD800'.repeat(100)}\n`));
  specials.push(
    markdownCase(
      187,
      `# XML entity\n\n&#999999999999; &#x110000; &#x0; &#x1F; &#xD800;\n`,
    ),
  );
  specials.push(markdownCase(188, `<!-- ${'comment '.repeat(10_000)} -->\n\n# Comment\n`));
  specials.push(markdownCase(189, `<?xml version="1.0"?>\n\n# PI\n\nBody.\n`));
  specials.push(
    markdownCase(
      190,
      `# Two chapters\n\n${Array.from({ length: 1_000 }, (_, at) => `Paragraph ${at}.`).join('\n\n')}\n\n## Second\n\nEnd.\n`,
    ),
  );
  specials.push(
    markdownCase(
      191,
      `# ${uniqueTitle(191)}\n\n${Array.from({ length: 5_001 }, (_, at) => `# H${at}`).join('\n\n')}\n`,
    ),
  );
  specials.push(
    markdownCase(
      192,
      `# ${uniqueTitle(192)}\n\n${Array.from({ length: 30 }, (_, at) => `- [${at % 2 ? 'x' : ' '}] task ${at}`).join('\n')}\n`,
    ),
  );
  specials.push(markdownCase(193, `# ${uniqueTitle(193)}\n`));

  cases.push(...specials);
  return cases;
}

beforeAll(() => {
  vi.stubGlobal('Worker', undefined);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeDb();
});

describe('Markdown ingest fuzz gate', () => {
  it(`survives ${CASES} malformed and oversized inputs`, async () => {
    const corpus = buildCorpus();
    expect(corpus).toHaveLength(CASES);
    expect(new Set(corpus.map((entry) => entry.name)).size).toBe(CASES);

    let accepted = 0;
    let rejected = 0;
    const unexpected: string[] = [];

    for (const entry of corpus) {
      const file = new File([entry.bytes as unknown as BlobPart], entry.name, {
        type: 'text/markdown',
        lastModified: 1_700_000_000_000,
      });

      try {
        const result = await ingestFile(file, {
          // Every accepted case after the first would conflict by title; the
          // decision must not matter to this gate.
          onConflict: async () => 'rename',
        });

        expect(result.book.kind, entry.name).toBe('epub');
        expect(result.book.sourceFormat, entry.name).toBe('md');
        expect(result.book.size, entry.name).toBeGreaterThan(0);
        expect(result.book.fileBlob.size, entry.name).toBe(result.book.size);
        accepted += 1;
      } catch (error) {
        if (!(error instanceof IngestError)) {
          unexpected.push(
            `${entry.name}: ${(error as Error)?.name ?? typeof error}: ${
              (error as Error)?.message ?? String(error)
            }`,
          );
          continue;
        }
        expect(error.message, entry.name).toMatch(/^(errors\.(md|ingest))/);
        rejected += 1;
      }
    }

    expect(unexpected, 'non-IngestError failures').toEqual([]);
    expect(accepted + rejected).toBe(CASES);
    // The corpus must exercise both outcomes: a gate where everything is
    // rejected would not prove the converter survives malformed input.
    expect(accepted).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
  }, 240_000);
});
