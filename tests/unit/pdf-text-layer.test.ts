/**
 * PDF text-layer geometry guards: a zero-width page box yields no highlight
 * rects, and the local pdf.js stylesheet must define the `--scale-round-*`
 * variables its v6 `setLayerDimensions()` needs to size the text sheet.
 */
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normalizeRects } from '../../src/lib/pdf/highlights';

const PDF_READER_CSS = fileURLToPath(
  new URL('../../src/components/pdf/pdf-reader.css', import.meta.url),
);

const pageBox = { left: 0, top: 0, width: 553.3, height: 783 };
const clientRects = [{ left: 0, top: 0, width: 100, height: 20 }];

describe('normalizeRects', () => {
  it('drops every rect when the page box has no width', () => {
    expect(normalizeRects({ ...pageBox, width: 0 }, clientRects)).toEqual([]);
  });

  it('keeps one rect for a sheet as wide as the page', () => {
    expect(normalizeRects(pageBox, clientRects)).toHaveLength(1);
  });
});

describe('pdf-reader.css text layer', () => {
  it('defines the scale-round variables pdf.js v6 needs to size the sheet', () => {
    const css = readFileSync(PDF_READER_CSS, 'utf8');
    expect(css).toContain('--scale-round-x');
    expect(css).toContain('--scale-round-y');
  });
});
