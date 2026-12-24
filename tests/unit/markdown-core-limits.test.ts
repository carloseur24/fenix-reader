/**
 * Expansion limits for the Markdown → EPUB core.
 *
 * The converter expands inline code and task lists in the DOM; these caps stop
 * a small source from allocating hundreds of MB before the archive exists. The
 * chapter byte caps are the second layer, measured after finalization.
 */
import { describe, expect, it } from 'vitest';
import { convertMarkdownToEpub } from '../../src/lib/markdown/core/convert';
import { MarkdownConvertError } from '../../src/lib/markdown/core/errors';
import {
  MAX_CHAPTER_XHTML_BYTES,
  MAX_INLINE_CODE_SPANS,
  MAX_TASK_ITEMS,
  MAX_TOTAL_XHTML_BYTES,
} from '../../src/lib/markdown/core/limits';

async function expectEpubTooLarge(markdown: string): Promise<string> {
  const error = await convertMarkdownToEpub(markdown, {
    sourceName: 'limits.md',
  }).catch((value: unknown) => value);

  expect(error).toBeInstanceOf(MarkdownConvertError);
  expect((error as MarkdownConvertError).code).toBe('epub-too-large');
  return (error as Error).message;
}

describe('Markdown expansion limits', () => {
  it('declares the caps that match the zip guard', () => {
    expect(MAX_INLINE_CODE_SPANS).toBe(10_000);
    expect(MAX_TASK_ITEMS).toBe(20_000);
    expect(MAX_CHAPTER_XHTML_BYTES).toBe(32 * 1024 * 1024);
    expect(MAX_TOTAL_XHTML_BYTES).toBe(64 * 1024 * 1024);
  });

  it('rejects 10,001 inline code spans before finalize expansion', async () => {
    const spans = Array.from(
      { length: MAX_INLINE_CODE_SPANS + 1 },
      (_, index) => `\`x${index}\``,
    );
    const message = await expectEpubTooLarge(`# Limits\n\n${spans.join(' ')}\n`);

    // The finalize pre-check, not the later chapter byte check, named the cap.
    expect(message).toMatch(/inline code spans/);
  }, 30_000);

  it('rejects 20,001 task items before finalize expansion', async () => {
    const items = Array.from(
      { length: MAX_TASK_ITEMS + 1 },
      (_, index) => `- [ ] t${index}`,
    );
    const message = await expectEpubTooLarge(`# Limits\n\n${items.join('\n')}\n`);

    expect(message).toMatch(/list items/);
  }, 30_000);

  it('still converts a normal document with a handful of code spans and task items', async () => {
    const result = await convertMarkdownToEpub(
      '# Limits\n\n' +
        '- [ ] One\n' +
        '- [x] Two\n\n' +
        'Use `a/b`, `c::d` and `e->f` in prose.\n',
      { sourceName: 'normal.md' },
    );

    expect(result.title).toBe('Limits');
    expect(result.chapterCount).toBe(1);
    expect(result.blob.size).toBeGreaterThan(0);
  });
});
