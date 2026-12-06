import { describe, expect, it } from 'vitest';
import { progressPercent, clampPercent } from '../../src/lib/epub/location';
import type { EpubLocations } from '../../src/lib/epub/epub-types';

function fakeLocations(values: Record<string, number>): EpubLocations {
  return {
    length: () => Object.keys(values).length,
    percentageFromCfi: (cfi: string) => values[cfi] ?? Number.NaN,
    generate: async () => undefined,
    save: () => '[]',
    load: () => undefined,
  } as unknown as EpubLocations;
}

describe('percentageFromCfi wrapper', () => {
  it('is monotonic across ordered locations', () => {
    const locations = fakeLocations({ a: 0.05, b: 0.4, c: 0.91 });
    const values = ['a', 'b', 'c'].map((cfi) => progressPercent(locations, cfi, 0));
    expect(values).toEqual([0.05, 0.4, 0.91]);
    expect(values[0]!).toBeLessThan(values[1]!);
    expect(values[1]!).toBeLessThan(values[2]!);
  });

  it('falls back to the location percentage when locations are empty', () => {
    const empty = { ...fakeLocations({}), length: () => 0 } as unknown as EpubLocations;
    expect(progressPercent(empty, 'epubcfi(/6/2!/4/2)', 0.37)).toBe(0.37);
  });

  it('clamps NaN, negative and over-one values', () => {
    expect(clampPercent(Number.NaN)).toBe(0);
    expect(clampPercent(-0.2)).toBe(0);
    expect(clampPercent(1.4)).toBe(1);
    const broken = {
      ...fakeLocations({}),
      percentageFromCfi: () => Number.NaN,
    } as unknown as EpubLocations;
    expect(progressPercent(broken, 'x', 0.25)).toBe(0.25);
  });

  it('never throws when the locations implementation throws', () => {
    const broken = {
      ...fakeLocations({}),
      length: () => 2,
      percentageFromCfi: () => {
        throw new Error('bad CFI');
      },
    } as unknown as EpubLocations;
    expect(progressPercent(broken, 'nope', 0.5)).toBe(0.5);
  });
});
