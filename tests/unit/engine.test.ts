/**
 * The shared EPUB engine loader.
 *
 * The shelf, the reader and the chunker all call `loadEpubEngine()`. Two
 * things must hold no matter which one asks first: the factory is unwrapped
 * from the shapes epub.js ships (CJS default vs. a default nested one level
 * deeper), and a successful load is reused for the rest of the session instead
 * of re-importing the chunk.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const factory = vi.fn(() => ({}) as never);

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('epubjs');
});

describe('loadEpubEngine', () => {
  it('returns the default factory and caches it across callers', async () => {
    vi.doMock('epubjs', () => ({ default: factory }));
    const { loadEpubEngine } = await import('../../src/lib/epub/engine');

    const first = await loadEpubEngine();
    const second = await loadEpubEngine();

    expect(first).toBe(factory);
    expect(second).toBe(factory);
  });

  it('unwraps a default export nested one level deeper', async () => {
    vi.doMock('epubjs', () => ({ default: { default: factory } }));
    const { loadEpubEngine } = await import('../../src/lib/epub/engine');

    expect(await loadEpubEngine()).toBe(factory);
  });

  it('rejects a module without a factory instead of returning undefined', async () => {
    vi.doMock('epubjs', () => ({ default: {} }));
    const { loadEpubEngine } = await import('../../src/lib/epub/engine');

    await expect(loadEpubEngine()).rejects.toThrow(/no default factory/);
  });
});
