/**
 * A real PNG built without dependencies.
 *
 * Playwright's `setInputFiles` needs an actual raster file, and the cover
 * pipeline sniffs magic bytes before it decodes. A solid colour would pass the
 * sniff but make the "adjustments changed the preview" assertions meaningless,
 * so this encoder paints a multi-colour gradient with block bands: brightness
 * and contrast move the sampled centre pixel by a wide margin.
 *
 * Format: 8-bit RGB (colour type 2), filter 0 on every row, one IDAT chunk
 * deflated with Node's zlib. That is the smallest valid encoding Chrome's
 * decoder accepts.
 */
import { deflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([length, typeBytes, data, crc]);
}

/**
 * Three channels that all vary across the image. The bands (8 × 12 blocks)
 * keep the deflated size modest while making neighbouring pixels distinct, so
 * a 1 px sample is a real observation rather than a constant.
 */
function pixelAt(x: number, y: number, width: number, height: number): [number, number, number] {
  const u = width > 1 ? x / (width - 1) : 0;
  const v = height > 1 ? y / (height - 1) : 0;
  const band = Math.floor(u * 8) + Math.floor(v * 12);
  const stripe = band % 2 === 0 ? 1 : 0;
  const wave = (Math.sin((u + v) * Math.PI * 2) + 1) / 2;

  const red = 24 + 200 * u + 18 * stripe;
  const green = 30 + 150 * (1 - v) + 30 * wave;
  const blue = 60 + 120 * wave + 20 * stripe;

  return [
    Math.min(255, Math.round(red)),
    Math.min(255, Math.round(green)),
    Math.min(255, Math.round(blue)),
  ];
}

function encodePng(width: number, height: number): Buffer {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error('coverPng: width and height must be positive integers');
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter method: adaptive
  ihdr[12] = 0; // interlace: none

  const rowBytes = width * 3 + 1; // leading filter byte per scanline
  const raw = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowBytes;
    raw[rowStart] = 0; // filter type 0: None
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue] = pixelAt(x, y, width, height);
      const offset = rowStart + 1 + x * 3;
      raw[offset] = red;
      raw[offset + 1] = green;
      raw[offset + 2] = blue;
    }
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export interface CoverPngFile {
  name: string;
  mimeType: 'image/png';
  buffer: Buffer;
}

/** 800 × 1200 = the 2:3 source the upload flow is specified against. */
export function coverPng(width = 800, height = 1200): CoverPngFile {
  return {
    name: `cover-${width}x${height}.png`,
    mimeType: 'image/png',
    buffer: encodePng(width, height),
  };
}
