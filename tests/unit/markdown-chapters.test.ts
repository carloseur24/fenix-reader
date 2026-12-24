/**
 * Chapter-splitting contract.
 *
 * One H1 is the book title and H2s are chapters; multiple H1s are chapters
 * themselves; no heading means one chapter. Nested headings are content, never
 * boundaries, and content before the first boundary belongs to chapter one
 * rather than becoming a separate "Overview".
 */
import { describe, expect, it } from 'vitest';
import { splitMarkdownChapters } from '../../src/lib/markdown/core/chapters';

describe('splitMarkdownChapters', () => {
  it('uses a lone H1 as the title and splits on H2', () => {
    const split = splitMarkdownChapters(
      '# Field Notes\n\nOverview text.\n\n## Alpha\n\nA\n\n## Beta\n\nB\n',
    );

    expect(split.title).toBe('Field Notes');
    expect(split.chapters.map((chapter) => chapter.label)).toEqual(['Alpha', 'Beta']);
    expect(split.chapters).toHaveLength(2);
    // Pre-H2 content stays in the first chapter; there is no Overview chapter.
    expect(split.chapters[0]?.html).toContain('<h1>Field Notes</h1>');
    expect(split.chapters[0]?.html).toContain('Overview text.');
    expect(split.chapters[0]?.html).toContain('<h2>Alpha</h2>');
    expect(split.chapters[1]?.html).toContain('<h2>Beta</h2>');
  });

  it('uses each H1 as a chapter when there is more than one', () => {
    const split = splitMarkdownChapters('# One\n\nA\n\n# Two\n\nB\n\n# Three\n\nC\n');

    expect(split.title).toBe('One');
    expect(split.chapters.map((chapter) => chapter.label)).toEqual(['One', 'Two', 'Three']);
    expect(split.chapters).toHaveLength(3);
    expect(split.chapters[1]?.html).toContain('<h1>Two</h1>');
  });

  it('keeps an H2 following multiple H1s inside its H1 chapter', () => {
    const split = splitMarkdownChapters('# One\n\n## Sub\n\nA\n\n# Two\n\nB\n');

    expect(split.chapters.map((chapter) => chapter.label)).toEqual(['One', 'Two']);
    expect(split.chapters[0]?.html).toContain('<h2>Sub</h2>');
  });

  it('folds content before the first H1 into the first H1 chapter', () => {
    const split = splitMarkdownChapters('Preface text.\n\n# One\n\nA\n\n# Two\n\nB\n');

    expect(split.chapters).toHaveLength(2);
    expect(split.chapters[0]?.html).toContain('Preface text.');
    expect(split.chapters[0]?.html).toContain('<h1>One</h1>');
    expect(split.chapters[0]?.label).toBe('One');
  });

  it('returns one chapter for a document without headings', () => {
    const split = splitMarkdownChapters('Just a paragraph.\n\nAnd another.\n');

    expect(split.title).toBeNull();
    expect(split.chapters).toHaveLength(1);
    expect(split.chapters[0]?.label).toBeNull();
    expect(split.chapters[0]?.html).toContain('Just a paragraph.');
  });

  it('returns one chapter for a lone H1 with no H2, labelled by that H1', () => {
    const split = splitMarkdownChapters('# Only Chapter\n\nBody.\n');

    expect(split.chapters).toHaveLength(1);
    expect(split.chapters[0]?.label).toBe('Only Chapter');
    expect(split.chapters[0]?.html).toContain('<h1>Only Chapter</h1>');
  });

  it('does not split on headings nested in a blockquote or a list', () => {
    const split = splitMarkdownChapters(
      '# Title\n\n> ## Quoted\n> text\n\n- item\n\n  ## In list\n\n## Real\n\nBody.\n',
    );

    expect(split.chapters).toHaveLength(1);
    expect(split.chapters[0]?.html).toContain('<h2>Quoted</h2>');
    expect(split.chapters[0]?.html).toContain('<h2>In list</h2>');
    expect(split.chapters[0]?.html).toContain('<h2>Real</h2>');
    // The heading count still includes nested headings for the limit check.
    expect(split.headingCount).toBe(4);
  });

  it('does not split on H3 under an H2 boundary', () => {
    const split = splitMarkdownChapters(
      '# Title\n\n## One\n\n### Detail\n\nA\n\n## Two\n\nB\n',
    );

    expect(split.chapters.map((chapter) => chapter.label)).toEqual(['One', 'Two']);
    expect(split.chapters[0]?.html).toContain('<h3>Detail</h3>');
  });

  it('derives labels from readable inline text, not Markdown punctuation', () => {
    const split = splitMarkdownChapters(
      '# **Bold** title with `code` and [a link](https://example.com)\n\n## **Deep** `work`\n\nBody\n',
    );

    expect(split.title).toBe('Bold title with code and a link');
    expect(split.chapters[0]?.label).toBe('Deep work');
  });

  it('cleans control characters and caps a heading at 200 characters', () => {
    const split = splitMarkdownChapters(
      `# Head\u0000ing\u0007\n\n## ${'x'.repeat(260)}\n\nBody\n`,
    );

    // markdown-it has already replaced some C0 controls with U+FFFD; the
    // contract is "no control character survives", not one exact glyph.
    expect(split.title).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(split.title?.replace(/\uFFFD/g, ' ').replace(/\s+/g, ' ').trim()).toBe(
      'Head ing',
    );
    expect(split.chapters[0]?.label).toHaveLength(200);
  });

  it('counts every heading, including ones that do not split', () => {
    const split = splitMarkdownChapters(
      '# A\n\n### Three\n\n> ## Quoted\n\n## Boundary\n\nBody\n',
    );

    expect(split.headingCount).toBe(4);
    expect(split.chapters).toHaveLength(1);
  });
});
