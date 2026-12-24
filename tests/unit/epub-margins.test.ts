/**
 * EPUB margin preset contract.
 *
 * The physical layout is a browser concern (the final E2E plan owns it), but
 * the three `clamp()` rules are a unit-level contract: each preset must keep the
 * phone floor, scale by the measured stage width, and stay strictly ordered at
 * 390 px, 768 px and the 684 px desktop reading column measured at 1440 px with
 * the rail open.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(
  path.resolve(HERE, '../../src/components/epub/reader.css'),
  'utf8',
);

type Preset = 'narrow' | 'medium' | 'wide';

interface Clamp {
  min: number;
  percent: number;
  max: number;
}

const MARGIN_RULE = /\.rr-epub\[data-margin='(narrow|medium|wide)'\]\s+\.rr-epub__viewer\s*\{([\s\S]*?)\}/g;
const CLAMP = /clamp\(\s*(\d+)px\s*,\s*([\d.]+)%\s*,\s*(\d+)px\s*\)/;

function readPresets(): Record<Preset, { left: Clamp; right: Clamp }> {
  const presets = {} as Record<Preset, { left: Clamp; right: Clamp }>;

  for (const match of CSS.matchAll(MARGIN_RULE)) {
    const preset = match[1] as Preset;
    const block = match[2] ?? '';
    const left = /(?:^|\n)\s*left:\s*([^;]+);/.exec(block)?.[1];
    const right = /(?:^|\n)\s*right:\s*([^;]+);/.exec(block)?.[1];
    if (!left) throw new Error(`${preset} has no left clamp`);
    if (!right) throw new Error(`${preset} has no right clamp`);

    const parse = (declaration: string): Clamp => {
      const clamp = CLAMP.exec(declaration);
      if (!clamp) throw new Error(`${preset}: ${declaration.trim()} is not a clamp`);
      return {
        min: Number(clamp[1]),
        percent: Number(clamp[2]),
        max: Number(clamp[3]),
      };
    };

    presets[preset] = { left: parse(left), right: parse(right) };
  }

  return presets;
}

function gutter(clamp: Clamp, stageWidth: number): number {
  return Math.min(Math.max(clamp.min, (clamp.percent / 100) * stageWidth), clamp.max);
}

const PRESETS = readPresets();

describe('EPUB margin presets', () => {
  it('defines all three presets with symmetric clamps', () => {
    expect(Object.keys(PRESETS).sort()).toEqual(['medium', 'narrow', 'wide']);
    for (const preset of ['narrow', 'medium', 'wide'] as const) {
      expect(PRESETS[preset].left).toEqual(PRESETS[preset].right);
    }

    expect(PRESETS.narrow.left).toEqual({ min: 16, percent: 2.5, max: 32 });
    expect(PRESETS.medium.left).toEqual({ min: 32, percent: 5, max: 56 });
    expect(PRESETS.wide.left).toEqual({ min: 56, percent: 9, max: 96 });
  });

  it('keeps the measured phone floor at 390 px', () => {
    const stage = 390;
    expect(gutter(PRESETS.narrow.left, stage)).toBe(16);
    expect(gutter(PRESETS.medium.left, stage)).toBe(32);
    expect(gutter(PRESETS.wide.left, stage)).toBe(56);
  });

  it('scales the tablet gutter at 768 px', () => {
    const stage = 768;
    expect(gutter(PRESETS.narrow.left, stage)).toBeCloseTo(19.2, 4);
    expect(gutter(PRESETS.medium.left, stage)).toBeCloseTo(38.4, 4);
    expect(gutter(PRESETS.wide.left, stage)).toBeCloseTo(69.12, 4);
  });

  it('uses the 684 px measured desktop column at 1440 px (rail open)', () => {
    const stage = 684;
    expect(gutter(PRESETS.narrow.left, stage)).toBeCloseTo(17.1, 2);
    expect(gutter(PRESETS.medium.left, stage)).toBeCloseTo(34.2, 2);
    expect(gutter(PRESETS.wide.left, stage)).toBeCloseTo(61.56, 2);
  });

  it('keeps narrow < medium < wide and leaves a readable column at every width', () => {
    for (const stage of [320, 390, 684, 768, 1024, 1440]) {
      const narrow = gutter(PRESETS.narrow.left, stage);
      const medium = gutter(PRESETS.medium.left, stage);
      const wide = gutter(PRESETS.wide.left, stage);

      expect(narrow, `${stage}px narrow < medium`).toBeLessThan(medium);
      expect(medium, `${stage}px medium < wide`).toBeLessThan(wide);
      // The frame is inset on both sides; the column must stay positive.
      expect(wide * 2, `${stage}px no horizontal overflow`).toBeLessThan(stage);
    }
  });

  it('caps the gutter on an unusually wide stage without collapsing the column', () => {
    const stage = 2_400;
    expect(gutter(PRESETS.narrow.left, stage)).toBe(32);
    expect(gutter(PRESETS.medium.left, stage)).toBe(56);
    expect(gutter(PRESETS.wide.left, stage)).toBe(96);
    expect(gutter(PRESETS.wide.left, stage) * 2).toBeLessThan(stage);
  });
});
