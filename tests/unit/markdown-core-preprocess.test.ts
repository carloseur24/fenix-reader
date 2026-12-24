/**
 * Core preprocessor contract: BOM/line endings, bold metadata separation,
 * list-after-prose separation, fenced-code passthrough and XML-safe output.
 */
import { describe, expect, it } from 'vitest';
import { sanitizeXmlChars } from '../../src/lib/markdown/core/entities';
import { preprocessMarkdown } from '../../src/lib/markdown/core/preprocess';

describe('preprocessMarkdown (core)', () => {
  it('strips a leading BOM and normalises CRLF/CR to LF', () => {
    const source = '\ufeff# Title\r\n\r\nParagraph\rSecond line\r\n';
    expect(preprocessMarkdown(source)).toBe('# Title\n\nParagraph\nSecond line\n');
  });

  it('inserts a blank line between consecutive bold metadata lines', () => {
    const source = '**Depends on:** plan\n**Files:** a.ts\n**Tests:** b.test.ts\n';
    expect(preprocessMarkdown(source)).toBe(
      '**Depends on:** plan\n\n**Files:** a.ts\n\n**Tests:** b.test.ts\n',
    );
  });

  it('does not separate ordinary consecutive bold prose lines', () => {
    const source = '**One** thing\n**Two** thing\n';
    expect(preprocessMarkdown(source)).toBe(source);
  });

  it('inserts a blank line before a list that follows prose', () => {
    const source = 'Intro paragraph\n- one\n- two\n';
    expect(preprocessMarkdown(source)).toBe('Intro paragraph\n\n- one\n- two\n');
  });

  it('handles a list indented up to three spaces after prose', () => {
    const source = 'Intro paragraph\n  - one\n';
    expect(preprocessMarkdown(source)).toBe('Intro paragraph\n\n  - one\n');
  });

  it('leaves an existing blank line and an existing list alone', () => {
    const source = 'Intro\n\n- one\n- two\n';
    expect(preprocessMarkdown(source)).toBe('Intro\n\n- one\n- two\n');
  });

  it('leaves nested list markers attached to their continuation line', () => {
    const source = '- one\n  continuation\n  - nested\n';
    expect(preprocessMarkdown(source)).toBe(source);
  });

  it('leaves indented code blocks alone', () => {
    const source = '    **A:** x\n    **B:** y\n';
    expect(preprocessMarkdown(source)).toBe(source);
  });

  it('never rewrites fenced code, including metadata-looking lines', () => {
    const source = [
      'Intro',
      '```ts',
      '**Depends on:** untouched',
      '**Files:** untouched',
      '- not a list outside the fence',
      '```',
      '',
      '~~~text',
      '**One:** x',
      '**Two:** y',
      '~~~',
      '',
    ].join('\n');
    expect(preprocessMarkdown(source)).toBe(source);
  });

  it('normalises CRLF inside a fence but changes nothing else there', () => {
    const source = '```\r\n**A:** x\r\n**B:** y\r\n```\r\n';
    expect(preprocessMarkdown(source)).toBe('```\n**A:** x\n**B:** y\n```\n');
  });

  it('replaces code points XML cannot represent', () => {
    expect(sanitizeXmlChars('a\u0000b\u000bc')).toBe('a\ufffdb\ufffdc');
    expect(sanitizeXmlChars('emoji 😀 keeps its pair')).toBe('emoji 😀 keeps its pair');
    expect(preprocessMarkdown('a\u0000b\r\n')).toBe('a\ufffdb\n');
  });
});
