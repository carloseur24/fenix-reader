/**
 * Deterministic offline cover art.
 *
 * The same title, author and seed always produce the same palette and layout,
 * so a generated cover is stable across reloads and devices. Six curated
 * palettes keep the shelf coherent without shipping any image assets.
 */
import { CoverError } from '../errors';
import {
  COVER_HEIGHT,
  COVER_MIME,
  COVER_QUALITY,
  COVER_WIDTH,
  type GeneratedCoverOptions,
} from '../types';

export const GENERATED_COVER_PALETTE_COUNT = 6;

interface GeneratedPalette {
  background: string;
  ink: string;
  author: string;
  accent: string;
  wash: string;
}

const PALETTES: readonly GeneratedPalette[] = [
  {
    background: '#0B132B',
    ink: '#F7F1E3',
    author: '#C9C0AC',
    accent: '#D9B15F',
    wash: 'rgba(217, 177, 95, 0.14)',
  },
  {
    background: '#F4EFE6',
    ink: '#12233F',
    author: '#5A6472',
    accent: '#B07B3A',
    wash: 'rgba(18, 35, 63, 0.06)',
  },
  {
    background: '#4A1420',
    ink: '#F7E8D0',
    author: '#E2C9A5',
    accent: '#D8A24A',
    wash: 'rgba(255, 255, 255, 0.08)',
  },
  {
    background: '#123328',
    ink: '#F1EBDD',
    author: '#B9CDBF',
    accent: '#C9A15A',
    wash: 'rgba(201, 161, 90, 0.12)',
  },
  {
    background: '#25303B',
    ink: '#F2F4F6',
    author: '#B9C4CE',
    accent: '#D98E66',
    wash: 'rgba(217, 142, 102, 0.14)',
  },
  {
    background: '#2E1A3A',
    ink: '#F6ECF7',
    author: '#CDB8D6',
    accent: '#E0A96D',
    wash: 'rgba(224, 169, 109, 0.14)',
  },
];

const TITLE_MAX_LINES = 5;
const TITLE_MAX_WIDTH = 460;
const TITLE_FONT = '600 46px "Literata", "Source Serif 4", Georgia, serif';
const TITLE_LINE_HEIGHT = 56;
const AUTHOR_FONT = '500 20px "Inter", system-ui, sans-serif';
const FOOTER_FONT = '600 11px "Inter", system-ui, sans-serif';

/**
 * FNV-1a over the identifying fields. Returns a stable unsigned 32-bit seed;
 * the caller never has to care about collisions, only determinism.
 */
export function generatedCoverSeed(title: string, author: string, seed = 0): number {
  const input = `${title}\u0000${author}\u0000${Number.isFinite(seed) ? Math.trunc(seed) : 0}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function ellipsize(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text;

  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = `${text.slice(0, middle).trimEnd()}…`;
    if (context.measureText(candidate).width <= maxWidth) low = middle;
    else high = middle - 1;
  }
  return `${text.slice(0, low).trimEnd()}…`;
}

function wrapTitle(
  context: CanvasRenderingContext2D,
  title: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = title.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return ['Untitled'];

  const lines: string[] = [];
  let current = '';
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) lines.push(current);
    current = word;

    if (lines.length === maxLines - 1) {
      lines.push(ellipsize(context, [current, ...words.slice(i + 1)].join(' '), maxWidth));
      return lines;
    }
  }

  if (current) lines.push(current);
  return lines
    .slice(0, maxLines)
    .map((line) => ellipsize(context, line, maxWidth));
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new CoverError('canvas-unavailable'));
        },
        COVER_MIME,
        COVER_QUALITY,
      );
    } catch {
      reject(new CoverError('canvas-unavailable'));
    }
  });
}

export async function renderGeneratedCover(options: GeneratedCoverOptions): Promise<Blob> {
  if (typeof document === 'undefined') throw new CoverError('canvas-unavailable');

  // Best effort: measuring text before the bundled fonts settle would shift
  // every wrap. A failure is not fatal — the system serif still renders.
  try {
    await document.fonts.ready;
  } catch {
    // Font loading is an enhancement, not a prerequisite.
  }

  const canvas = document.createElement('canvas');
  canvas.width = COVER_WIDTH;
  canvas.height = COVER_HEIGHT;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new CoverError('canvas-unavailable');

  const seed = generatedCoverSeed(options.title, options.author, options.seed ?? 0);
  const palette = PALETTES[seed % PALETTES.length];
  const layout = Math.floor(seed / PALETTES.length) % 3;

  context.fillStyle = palette.background;
  context.fillRect(0, 0, COVER_WIDTH, COVER_HEIGHT);

  // One oversized wash circle per layout; the crop makes it read as a print
  // registration mark rather than a plain gradient.
  const wash =
    layout === 0
      ? { x: -110, y: -80, radius: 390 }
      : layout === 1
        ? { x: COVER_WIDTH + 120, y: 170, radius: 430 }
        : { x: COVER_WIDTH / 2, y: COVER_HEIGHT + 150, radius: 500 };
  context.fillStyle = palette.wash;
  context.beginPath();
  context.arc(wash.x, wash.y, wash.radius, 0, Math.PI * 2);
  context.fill();

  context.globalAlpha = 0.18;
  context.strokeStyle = palette.ink;
  context.lineWidth = 1;
  context.strokeRect(40.5, 40.5, COVER_WIDTH - 81, COVER_HEIGHT - 81);
  context.globalAlpha = 1;

  context.textAlign = 'center';
  context.fillStyle = palette.ink;
  context.font = TITLE_FONT;
  const lines = wrapTitle(context, options.title, TITLE_MAX_WIDTH, TITLE_MAX_LINES);
  const titleHeight = lines.length * TITLE_LINE_HEIGHT;
  const blockCenter = 380;
  const firstBaseline = blockCenter - titleHeight / 2 + TITLE_LINE_HEIGHT * 0.76;
  for (let i = 0; i < lines.length; i += 1) {
    context.fillText(lines[i], COVER_WIDTH / 2, firstBaseline + i * TITLE_LINE_HEIGHT);
  }

  const ruleY = blockCenter + titleHeight / 2 + 34;
  context.fillStyle = palette.accent;
  context.fillRect(COVER_WIDTH / 2 - 36, ruleY, 72, 3);

  const author = options.author.trim();
  if (author) {
    context.fillStyle = palette.author;
    context.font = AUTHOR_FONT;
    context.fillText(ellipsize(context, author, TITLE_MAX_WIDTH), COVER_WIDTH / 2, ruleY + 46);
  }

  context.globalAlpha = 0.25;
  context.fillStyle = palette.author;
  context.fillRect(COVER_WIDTH / 2 - 60, 796, 120, 1);
  context.globalAlpha = 0.65;
  context.fillStyle = palette.author;
  context.font = FOOTER_FONT;
  context.fillText('READING ROOM', COVER_WIDTH / 2, 830);
  context.globalAlpha = 1;

  return canvasToBlob(canvas);
}
