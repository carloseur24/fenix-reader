/**
 * Magic-byte sniffing is the first line of defence: a server may lie about
 * `Content-Type`, but it cannot change the first bytes of the payload.
 */
import { describe, expect, it } from 'vitest';
import { isSvg, sniffImageType } from '../../src/lib/cover/sniff';

function bytes(...chunks: Array<string | number[]>): Uint8Array {
  const out: number[] = [];
  for (const chunk of chunks) {
    if (typeof chunk === 'string') {
      for (let i = 0; i < chunk.length; i += 1) out.push(chunk.charCodeAt(i));
    } else {
      out.push(...chunk);
    }
  }
  return new Uint8Array(out);
}

const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF');
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13]);
const WEBP = bytes('RIFF', [0x24, 0, 0, 0], 'WEBP', 'VP8 ');
const GIF87 = bytes('GIF87a', [0x01, 0x00]);
const GIF89 = bytes('GIF89a', [0x01, 0x00]);
const AVIF_MAJOR = bytes([0, 0, 0, 32], 'ftyp', 'avif', [0, 0, 0, 0], 'avif', 'mif1');
const AVIF_COMPATIBLE = bytes([0, 0, 0, 24], 'ftyp', 'mif1', [0, 0, 0, 0], 'avif');

describe('sniffImageType', () => {
  it('recognises every accepted raster signature', () => {
    expect(sniffImageType(JPEG)).toBe('jpeg');
    expect(sniffImageType(PNG)).toBe('png');
    expect(sniffImageType(WEBP)).toBe('webp');
    expect(sniffImageType(GIF87)).toBe('gif');
    expect(sniffImageType(GIF89)).toBe('gif');
    expect(sniffImageType(AVIF_MAJOR)).toBe('avif');
    expect(sniffImageType(AVIF_COMPATIBLE)).toBe('avif');
  });

  it('rejects truncated, unknown and non-image bytes', () => {
    expect(sniffImageType(bytes([0xff, 0xd8]))).toBeNull();
    expect(sniffImageType(bytes([0x89, 0x50]))).toBeNull();
    expect(sniffImageType(bytes([0x00, 0x01, 0x02, 0x03]))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
    expect(sniffImageType(bytes('<html><body>nope</body></html>'))).toBeNull();
  });

  it('does not mistake a RIFF container without WEBP for an image', () => {
    expect(sniffImageType(bytes('RIFF', [0, 0, 0, 0], 'WAVE'))).toBeNull();
  });
});

describe('isSvg', () => {
  it('detects an SVG document, including XML prolog, comments and BOM', () => {
    expect(isSvg(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(true);
    expect(
      isSvg(bytes('<?xml version="1.0"?>\n<!-- exported -->\n<svg viewBox="0 0 1 1"></svg>')),
    ).toBe(true);
    expect(isSvg(bytes([0xef, 0xbb, 0xbf], '  <svg></svg>'))).toBe(true);
    expect(isSvg(bytes('<SVG VIEWBOX="0 0 1 1"></SVG>'))).toBe(true);
  });

  it('returns false for HTML, rasters and garbage', () => {
    expect(isSvg(bytes('<html><body>hello</body></html>'))).toBe(false);
    expect(isSvg(JPEG)).toBe(false);
    expect(isSvg(PNG)).toBe(false);
    expect(isSvg(bytes([0x00, 0x01, 0x02]))).toBe(false);
    expect(isSvg(new Uint8Array())).toBe(false);
  });
});
