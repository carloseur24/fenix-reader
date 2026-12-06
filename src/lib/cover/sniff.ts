/**
 * Magic-byte sniffing.
 *
 * The server's `Content-Type` is a hint, never a fact. Only bytes that match a
 * known raster signature may leave this module as an image; SVG and everything
 * unknown are refused before a decoder or an `<img>` sees them.
 */

export type RasterImageType = 'jpeg' | 'png' | 'webp' | 'gif' | 'avif';

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset + length > bytes.length) return '';
  let text = '';
  for (let i = 0; i < length; i += 1) {
    text += String.fromCharCode(bytes[offset + i]);
  }
  return text;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

/**
 * Identify a raster image from its first bytes. AVIF is an ISO-BMFF file: the
 * `ftyp` box carries either `avif`/`avis` as the major brand or as one of the
 * compatible brands.
 */
export function sniffImageType(bytes: Uint8Array): RasterImageType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61])) return 'gif'; // GIF87a
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return 'gif'; // GIF89a
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'webp';
  }

  if (bytes.length >= 16 && ascii(bytes, 4, 4) === 'ftyp') {
    const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    const major = ascii(bytes, 8, 4);
    if (major === 'avif' || major === 'avis') return 'avif';

    // A box size of 0 means "to end of file" in ISO-BMFF.
    const end = boxSize === 0 ? bytes.length : Math.min(boxSize, bytes.length);
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      const brand = ascii(bytes, offset, 4);
      if (brand === 'avif' || brand === 'avis') return 'avif';
    }
  }

  return null;
}

function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2));
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * SVG is XML, not an image format we rasterise. A leading XML declaration,
 * comment or doctype is allowed; `<svg` must appear in the first two kilobytes.
 */
export function isSvg(bytes: Uint8Array): boolean {
  const head = decodeText(bytes.subarray(0, Math.min(bytes.length, 2048)));
  return /<svg[\s>]/i.test(head);
}
