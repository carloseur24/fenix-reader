/**
 * Phase 4 — EPUB/PDF resource governance.
 *
 * These tests drive the exact guard the worker runs, against the generated
 * hostile fixtures. They are deliberately outside `tests/unit` because the
 * fixture set is produced by `make_fixtures.py`; run with the security vitest
 * config (or include this directory in the main config when Phase 6 owns it).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';

import {
  MAX_FILE_BYTES,
  MAX_WORD_SAMPLE_CHARS,
  assertEpubPackageLimits,
  assertNoZipBomb,
  countWords,
  ingestFile,
  sanitizeCoverBlob,
} from '../../src/lib/epub/ingest';
import {
  sanitizeEpubCss,
  sanitizeEpubSectionHtml,
  isAllowedEpubUrl,
} from '../../src/lib/epub/fonts';
import {
  isRenderableCoverBlob,
  useObjectUrl,
} from '../../src/components/library/CoverImage';
import { all, clear } from '../../src/lib/db';
import { en } from '../../src/i18n/en';
import { es } from '../../src/i18n/es';
import {
  ZIP_LIMITS,
  ZipGuardError,
  guardZipBuffer,
  inspectZipDirectory,
} from '../../src/lib/epub/zip-guard.worker';
import { renderPdfPage } from '../../src/lib/pdf/document';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.resolve(HERE, '../fixtures/generated');
const hasFixtures = existsSync(path.join(FIXTURES, 'count-lie.epub'));
const fixture = (name: string): ArrayBuffer => {
  const bytes = readFileSync(path.join(FIXTURES, name));
  return new Uint8Array(bytes).buffer;
};

const fixtureTest = hasFixtures ? it : it.skip;

afterEach(() => {
  vi.doUnmock('epubjs');
  vi.resetModules();
});

async function timed<T>(promise: Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  const value = await promise;
  return { value, ms: performance.now() - started };
}

async function rejection(promise: Promise<unknown>): Promise<{ error: unknown; ms: number }> {
  const started = performance.now();
  try {
    await promise;
  } catch (error) {
    return { error, ms: performance.now() - started };
  }
  throw new Error('expected the promise to reject');
}

function expectGuard(error: unknown, codes: Array<'zip-bomb' | 'invalid-zip'>): void {
  expect(error).toBeInstanceOf(ZipGuardError);
  expect(codes).toContain((error as ZipGuardError).code);
}

describe('limits', () => {
  it('caps files at 64 MiB and entries/total at the Phase 4 values', () => {
    expect(MAX_FILE_BYTES).toBe(64 * 1024 * 1024);
    expect(ZIP_LIMITS.maxEntryBytes).toBe(32 * 1024 * 1024);
    expect(ZIP_LIMITS.maxTotalBytes).toBe(256 * 1024 * 1024);
    expect(ZIP_LIMITS.maxRatio).toBe(200);
    expect(ZIP_LIMITS.ratioFloorBytes).toBe(8 * 1024 * 1024);
    expect(ZIP_LIMITS.maxEntries).toBe(10_000);
  });

  it('rejects a 96 MiB PDF before arrayBuffer() is touched', async () => {
    const read = vi.fn(() => {
      throw new Error('arrayBuffer must not run');
    });
    const fake = {
      name: 'fat-96mb.pdf',
      size: 96 * 1024 * 1024,
      type: 'application/pdf',
      arrayBuffer: read,
    } as unknown as File;

    await expect(ingestFile(fake)).rejects.toMatchObject({
      name: 'IngestError',
      message: 'errors.ingestTooLarge',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('times out a pathological PDF page render and cancels the task', async () => {
    const cancel = vi.fn();
    const task = {
      cancel,
      promise: new Promise<void>(() => {
        // Never settles: the timeout is the only way out.
      }),
    } as unknown as Parameters<typeof renderPdfPage>[0];

    await expect(renderPdfPage(task, 25)).rejects.toMatchObject({
      name: 'PdfRenderTimeout',
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('rejects a 65 MiB EPUB before arrayBuffer() is touched', async () => {
    const read = vi.fn(() => {
      throw new Error('arrayBuffer must not run');
    });
    const fake = {
      name: 'fat.epub',
      size: MAX_FILE_BYTES + 1,
      type: 'application/epub+zip',
      arrayBuffer: read,
    } as unknown as File;

    await expect(ingestFile(fake)).rejects.toMatchObject({
      message: 'errors.ingestTooLarge',
    });
    expect(read).not.toHaveBeenCalled();
  });
});

describe('central directory lies', () => {
  fixtureTest('count-lie.epub is rejected by walking the records, not trusting the EOCD', async () => {
    const bytes = fixture('count-lie.epub');
    expect(() => assertNoZipBomb(bytes)).toThrowError(/errors\.ingest(OpenFailed|ZipBomb)/);

    const { error, ms } = await rejection(guardZipBuffer(bytes));
    expectGuard(error, ['invalid-zip', 'zip-bomb']);
    expect(ms).toBeLessThan(5_000);
  });

  fixtureTest('central-lie-64.epub is rejected on actual inflated bytes', async () => {
    const { error, ms } = await rejection(guardZipBuffer(fixture('central-lie-64.epub')));
    expectGuard(error, ['zip-bomb']);
    // The declared size is 64 bytes; the rejection must come from inflation.
    expect((error as Error).message).toMatch(/expands past|expands to/);
    expect(ms).toBeLessThan(5_000);
  });

  fixtureTest('many-medium.epub is rejected on the total-expansion cap', async () => {
    const { error, ms } = await rejection(guardZipBuffer(fixture('many-medium.epub')));
    expectGuard(error, ['zip-bomb']);
    expect(ms).toBeLessThan(5_000);
  });

  fixtureTest('a malformed directory throws; it never returns "allow"', () => {
    const bytes = fixture('count-lie.epub');
    expect(() => inspectZipDirectory(bytes)).toThrow(ZipGuardError);
    expect(() => assertNoZipBomb(bytes)).toThrow();
  });
});

describe('package preflight', () => {
  fixtureTest('manifest-100k.epub is rejected before epub.js parses the OPF', async () => {
    const { value, ms } = await timed(guardZipBuffer(fixture('manifest-100k.epub')));
    // The archive itself is small and its declared sizes are honest; the
    // resource abuse is the 100,000-entry package graph.
    expect(value.entries).toBeLessThan(ZIP_LIMITS.maxEntries);
    expect(() => assertEpubPackageLimits(value.package)).toThrowError(
      /errors\.ingestOpenFailed/,
    );
    expect(ms).toBeLessThan(5_000);
  });

  fixtureTest('manifest-100k is rejected before the epub.js factory is called', async () => {
    const factory = vi.fn(() => {
      throw new Error('epub.js must not open a 100k-item package');
    });
    vi.resetModules();
    vi.doMock('epubjs', () => ({ default: factory }));
    const { ingestFile: freshIngest } = await import('../../src/lib/epub/ingest');
    const bytes = readFileSync(path.join(FIXTURES, 'manifest-100k.epub'));
    const file = new File([bytes], 'manifest-100k.epub', {
      type: 'application/epub+zip',
    });

    await expect(freshIngest(file)).rejects.toMatchObject({
      name: 'IngestError',
      message: 'errors.ingestOpenFailed',
    });
    expect(factory).not.toHaveBeenCalled();
  });

  fixtureTest('a normal generated EPUB passes the guard and the package caps', async () => {
    const value = await guardZipBuffer(fixture('three-chapter.epub'));
    expect(value.entries).toBeGreaterThan(0);
    expect(() => assertEpubPackageLimits(value.package)).not.toThrow();
    expect(value.digest.hash).toMatch(/^(s:|f:)/);
    expect(value.actualBytes).toBe(value.declaredBytes);
  });
});

describe('remote chapter sanitisation', () => {
  it('removes scripts, frames, forms and every external URL before the iframe', () => {
    const html = `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head>
        <meta http-equiv="refresh" content="0;url=https://evil.example/refresh"/>
        <link rel="stylesheet" href="https://evil.example/style.css"/>
        <style>@import url("https://evil.example/import.css"); body { background: url(https://evil.example/bg.png); }</style>
      </head><body>
        <script>fetch("https://evil.example/script")</script>
        <iframe src="https://evil.example/frame"></iframe>
        <object data="https://evil.example/object"></object>
        <embed src="https://evil.example/embed"/>
        <form action="https://evil.example/form"><input name="q"/></form>
        <img src="https://evil.example/img.png" srcset="https://evil.example/2x.png 2x, data:image/png;base64,AAAA 1x"/>
        <img id="safe" src="data:image/png;base64,iVBORw0KGgo="/>
        <video poster="https://evil.example/poster.jpg"><source src="https://evil.example/v.mp4"/></video>
        <a id="link" href="https://evil.example/link">external</a>
        <p style="background:url(https://evil.example/style.png)">LOCAL</p>
      </body></html>`;

    const clean = sanitizeEpubSectionHtml(html);
    const doc = new DOMParser().parseFromString(clean, 'application/xhtml+xml');

    expect(clean).not.toContain('evil.example');
    expect(clean).not.toContain('@import');
    expect(doc.querySelectorAll('script, iframe, object, embed, form').length).toBe(0);
    const metas = Array.from(doc.querySelectorAll('meta')).map((meta) =>
      (meta.getAttribute('http-equiv') ?? '').toLowerCase(),
    );
    expect(metas).not.toContain('refresh');
    expect(doc.querySelector('#safe')?.getAttribute('src')).toMatch(/^data:image\//);
    expect(doc.querySelector('#link')?.hasAttribute('href')).toBe(false);
  });

  it('allows only fragments, blob/data and archive-relative URLs', () => {
    for (const url of [
      '#note',
      'blob:http://localhost/abc',
      'data:image/png;base64,AA',
      'chapter.xhtml',
      './chapter.xhtml',
      'OEBPS/chapter.xhtml',
      'images/a.png',
    ]) {
      expect(isAllowedEpubUrl(url), url).toBe(true);
    }
    for (const url of [
      'https://evil.example/x',
      'http://evil.example/x',
      '//evil.example/x',
      '\\\\evil.example/x',
      '\\/evil.example/x',
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'java\nscript:alert(1)',
      'file:///etc/passwd',
      'mailto:a@b',
      'url(\\68 ttps://evil.example/x)',
    ]) {
      expect(isAllowedEpubUrl(url), url).toBe(false);
    }
  });

  it('rejects parent traversal and app-root paths (no same-origin /etc/passwd)', () => {
    for (const url of [
      '/etc/passwd',
      '/OEBPS/chapter.xhtml',
      '../etc/passwd',
      '../../etc/passwd',
      'OEBPS/../../etc/passwd',
      '%2e%2e/etc/passwd',
      '%2E%2E%2Fetc%2Fpasswd',
      'images/..%2f..%2fetc%2fpasswd',
    ]) {
      expect(isAllowedEpubUrl(url), url).toBe(false);
    }
    expect(isAllowedEpubUrl('OEBPS/chapter.xhtml')).toBe(true);

    const clean = sanitizeEpubSectionHtml(`<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><body>
        <img src="/etc/passwd"/>
        <img src="../etc/passwd"/>
        <p style="background:url(/etc/passwd)">x</p>
        <p style="background-image:image-set('/etc/passwd' 1x)">y</p>
      </body></html>`);
    expect(clean).not.toContain('etc/passwd');
  });

  it('strips @import, external url() and image-set()/image() URLs from CSS', () => {
    const css = sanitizeEpubCss(`
      @import url("https://evil.example/a.css");
      body { background: url(https://evil.example/b.png) }
      .ok { background: url(data:image/png;base64,AA) }
      .set { background-image: image-set("https://evil.example/set.png" 1x, "images/local.png" 2x) }
      .webkit { background-image: -webkit-image-set(url(https://evil.example/webkit.png) 1x) }
      .fn { cursor: image("https://evil.example/cursor.cur"), auto }
      .nested { background-image: image-set(image("https://evil.example/nested.png") 1x) }
    `);
    expect(css).not.toContain('@import');
    expect(css).not.toContain('evil.example');
    expect(css).toContain('data:image/png');
    expect(css).toContain('images/local.png');
  });
});

describe('SVG paint and animation URLs', () => {
  it('neutralises paint servers, animation values and data: stylesheets', () => {
    const html = `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head>
        <link id="data-css" rel="stylesheet" href="data:text/css,body%7Bbackground:red%7D"/>
        <link id="blob-css" rel="stylesheet" href="blob:http://localhost/archive.css"/>
      </head><body>
        <svg xmlns="http://www.w3.org/2000/svg">
          <rect id="fill" fill="url(https://evil.example/paint.svg#g)"/>
          <rect id="filter" filter="url(https://evil.example/filter.svg#f)"/>
          <rect id="mask" mask="url(https://evil.example/mask.svg#m)"/>
          <rect id="clip" clip-path="url(https://evil.example/clip.svg#c)"/>
          <rect id="marker" marker-start="url(https://evil.example/marker.svg#m)"/>
          <rect id="cursor" cursor="https://evil.example/cursor.cur"/>
          <set id="set" attributeName="fill" to="url(https://evil.example/set.svg#g)"/>
          <animate id="anim" attributeName="href" values="https://evil.example/a;https://evil.example/b"/>
          <rect id="local" fill="url(#localGrad)"/>
        </svg>
        <p id="styled" style="background-image:image-set('https://evil.example/css.png' 1x)">x</p>
      </body></html>`;

    const clean = sanitizeEpubSectionHtml(html);
    const doc = new DOMParser().parseFromString(clean, 'application/xhtml+xml');

    expect(clean).not.toContain('evil.example');
    expect(clean).not.toContain('data:text/css');
    expect(doc.querySelector('#fill')?.hasAttribute('fill')).toBe(false);
    expect(doc.querySelector('#filter')?.hasAttribute('filter')).toBe(false);
    expect(doc.querySelector('#set')?.hasAttribute('to')).toBe(false);
    expect(doc.querySelector('#anim')?.hasAttribute('values')).toBe(false);
    expect(doc.querySelector('#local')?.getAttribute('fill')).toBe('url(#localGrad)');
    expect(doc.querySelector('#data-css')).toBeNull();
    expect(doc.querySelector('#blob-css')).toBeNull();
    expect(clean).not.toContain('blob:http://localhost/archive.css');
  });
});

describe('S-08 archive CSS behind an epub.js blob', () => {
  fixtureTest('drops the blob stylesheet while inline local CSS still applies', async () => {
    const zip = await JSZip.loadAsync(readFileSync(path.join(FIXTURES, 'blob-css.epub')));
    const archiveCss = await zip.file('OEBPS/style.css')?.async('string');
    const section = await zip.file('OEBPS/chapter.xhtml')?.async('string');
    expect(archiveCss).toBeTruthy();
    expect(section).toBeTruthy();

    // The archive CSS itself is sanitised when it is read as text: external
    // @import/url() go, local rules stay.
    const safeCss = sanitizeEpubCss(archiveCss ?? '');
    expect(archiveCss).toContain('evil.example');
    expect(safeCss).not.toContain('evil.example');
    expect(safeCss).toContain('rgb(1, 2, 3)');

    // epub.js does not pass that text through the sanitiser: it substitutes
    // the archive href with a blob URL in the serialised section. The blob
    // cannot be inspected synchronously, so the link must be dropped before
    // the iframe is written.
    const blobbed = (section ?? '').replace(
      'href="style.css"',
      'href="blob:https://reader.example/archive-css"',
    );
    expect(blobbed).toContain('blob:https://reader.example/archive-css');

    const clean = sanitizeEpubSectionHtml(blobbed);
    expect(clean).not.toContain('blob:https://reader.example');
    expect(clean).not.toContain('evil.example');
    // The section's own <style> is local CSS and survives.
    expect(clean).toContain('rgb(4, 5, 6)');
    const doc = new DOMParser().parseFromString(clean, 'application/xhtml+xml');
    expect(doc.querySelector('link[rel="stylesheet"]')).toBeNull();
    expect(doc.querySelector('#local')).toBeTruthy();
  });
});

describe('covers', () => {
  const png = (): Blob =>
    new Blob(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])],
      { type: 'image/png' },
    );

  it('rejects a script-bearing SVG cover before it can be stored', async () => {
    const svg = new Blob(
      [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>globalThis.__coverScriptRan = true;</script><rect width="1" height="1"/></svg>',
      ],
      { type: 'image/svg+xml' },
    );
    expect(await sanitizeCoverBlob(svg)).toBeUndefined();
    expect(await sanitizeCoverBlob(new Blob([await svg.text()]))).toBeUndefined();
    expect(await isRenderableCoverBlob(svg)).toBe(false);
    expect((globalThis as { __coverScriptRan?: boolean }).__coverScriptRan).toBeUndefined();
  });

  it('keeps a raster cover', async () => {
    const blob = png();
    expect(await sanitizeCoverBlob(blob)).toBe(blob);
    expect(await isRenderableCoverBlob(blob)).toBe(true);
  });

  it('drops an SVG archive cover before the books row is written', async () => {
    await clear('books');
    await clear('settings');
    const svg = new Blob(
      ['<svg xmlns="http://www.w3.org/2000/svg"><script>globalThis.__coverScriptRan = true;</script></svg>'],
      { type: 'image/svg+xml' },
    );
    const fakeBook = {
      open: async () => undefined,
      packaging: {
        spine: [{ href: 'c0.xhtml' }],
        manifest: {
          c0: { href: 'c0.xhtml', type: 'application/xhtml+xml' },
          cover: { href: 'cover.svg', type: 'image/svg+xml' },
        },
        coverPath: 'cover.svg',
      },
      archive: { getBlob: async () => svg },
      loaded: {
        metadata: Promise.resolve({ title: 'SVG Cover', creator: 'Test', language: 'en' }),
        navigation: Promise.resolve({ toc: [] }),
      },
      spine: { get: () => undefined },
      coverUrl: async () => undefined,
      resolve: (href: string) => `/OEBPS/${href}`,
      destroy: () => undefined,
    };
    vi.resetModules();
    vi.doMock('epubjs', () => ({ default: () => fakeBook }));

    const { ingestFile: freshIngest } = await import('../../src/lib/epub/ingest');
    const file = new File([readFileSync(path.join(FIXTURES, 'renamed-opf-valid.epub'))], 'svg-cover.epub', {
      type: 'application/epub+zip',
    });

    const result = await freshIngest(file);
    expect(result.book.coverBlob).toBeUndefined();

    const rows = await all('books');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.coverBlob).toBeUndefined();
    expect((globalThis as { __coverScriptRan?: boolean }).__coverScriptRan).toBeUndefined();
  });

  it('never creates an object URL for an SVG blob', async () => {
    const svg = new Blob(
      ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
      { type: 'image/svg+xml' },
    );
    const created: string[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:test/${created.length}`;
      created.push(url);
      return url;
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    function Probe({ blob }: { blob: Blob }) {
      const url = useObjectUrl(blob);
      return createElement('span', { 'data-cover-url': url ?? '' });
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(createElement(Probe, { blob: svg }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(created).toHaveLength(0);
      expect(host.querySelector('span')?.getAttribute('data-cover-url')).toBe('');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      create.mockRestore();
      revoke.mockRestore();
    }
  });
});

describe('word-count bomb', () => {
  it('counts a 31 MB chapter in one bounded pass without split()', () => {
    const chunk = 'word '.repeat(1024 * 1024); // ~5 MB
    const bomb = chunk.repeat(7); // ~35 MB
    const split = vi.spyOn(String.prototype, 'split');
    const before = process.memoryUsage().heapUsed;

    const started = performance.now();
    const count = countWords(bomb);
    const elapsed = performance.now() - started;
    const delta = process.memoryUsage().heapUsed - before;

    expect(count).toBe(Math.ceil(MAX_WORD_SAMPLE_CHARS / 5));
    expect(split).not.toHaveBeenCalled();
    expect(elapsed).toBeLessThan(2_000);
    // The old split(' ') built ~675 MB of word strings. A bounded pass may
    // allocate a few hundred KB, never a hundred MB.
    expect(delta).toBeLessThan(128 * 1024 * 1024);
  });
});

describe('duplicate imports across tabs', () => {
  it('writes one row when two tabs import the same bytes in parallel', async () => {
    await clear('books');
    await clear('settings');

    const tails = new Map<string, Promise<unknown>>();
    const requests: string[] = [];
    // Hold the first callback until both imports have requested the lock. The
    // pre-lock `findByDigest` is only an optimisation: letting the first save
    // finish early lets the second take that fast path and never exercise the
    // lock, which made this test pass or fail depending on IndexedDB timing.
    let release!: () => void;
    const bothRequested = new Promise<void>((resolve) => {
      release = resolve;
    });
    const locks = {
      request<T>(name: string, callback: () => Promise<T>): Promise<T> {
        requests.push(name);
        if (requests.length === 2) release();
        return bothRequested.then(() => {
          const previous = tails.get(name) ?? Promise.resolve();
          const run = previous.then(callback, callback);
          tails.set(
            name,
            run.catch(() => undefined),
          );
          return run;
        });
      },
    };
    const original = Object.getOwnPropertyDescriptor(navigator, 'locks');
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });

    try {
      const bytes = new TextEncoder().encode(
        '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
      );
      const firstFile = new File([bytes], 'same.pdf', { type: 'application/pdf' });
      const secondFile = new File([bytes], 'same.pdf', { type: 'application/pdf' });

      const [first, second] = await Promise.all([ingestFile(firstFile), ingestFile(secondFile)]);
      const rows = await all('books');

      expect(rows).toHaveLength(1);
      expect(first.book.id).toBe(second.book.id);
      expect([first.duplicate, second.duplicate].filter(Boolean)).toHaveLength(1);
      // Both tabs must reach the serialised find+put; if the fast path alone
      // decided this test, it would not cover the lock at all.
      expect(requests).toHaveLength(2);
      expect(new Set(requests).size).toBe(1);
    } finally {
      if (original) Object.defineProperty(navigator, 'locks', original);
      else delete (navigator as { locks?: unknown }).locks;
    }
  });
});

describe('role-based package preflight', () => {
  fixtureTest('an OPF named content.dat is captured and its 100k package rejected', async () => {
    const value = await guardZipBuffer(fixture('renamed-opf-100k.epub'));
    expect(value.package.opfs.some((file) => /package\.dat$/i.test(file.name))).toBe(true);
    expect(() => assertEpubPackageLimits(value.package)).toThrowError(
      /errors\.ingestOpenFailed/,
    );
  });

  fixtureTest('a valid package behind content.dat still passes', async () => {
    const value = await guardZipBuffer(fixture('renamed-opf-valid.epub'));
    expect(() => assertEpubPackageLimits(value.package)).not.toThrow();
  });

  fixtureTest('a nav named contents.xhtml is captured via properties="nav"', async () => {
    const value = await guardZipBuffer(fixture('renamed-nav-100k.epub'));
    expect(value.package.navs.some((file) => /contents\.xhtml$/i.test(file.name))).toBe(true);
    expect(() => assertEpubPackageLimits(value.package)).toThrowError(
      /errors\.ingestOpenFailed/,
    );
  });

  fixtureTest('a post-load 2,001-row nav is rejected even if preflight missed it', async () => {
    const toc = Array.from({ length: 2_001 }, (_, index) => ({
      label: `Chapter ${index}`,
      href: `c${index}.xhtml`,
      subitems: [],
    }));
    const fakeBook = {
      open: async () => undefined,
      packaging: {
        spine: [{ href: 'c0.xhtml', idref: 'c0' }],
        manifest: { c0: { href: 'c0.xhtml', type: 'application/xhtml+xml' } },
      },
      loaded: {
        metadata: Promise.resolve({ title: 'Post-load Nav', creator: 'Test', language: 'en' }),
        navigation: Promise.resolve({ toc }),
      },
      spine: { get: () => undefined },
      archive: undefined,
      coverUrl: async () => undefined,
      resolve: (href: string) => href,
      destroy: () => undefined,
    };
    vi.resetModules();
    vi.doMock('epubjs', () => ({ default: () => fakeBook }));

    const { ingestFile: freshIngest } = await import('../../src/lib/epub/ingest');
    const file = new File([readFileSync(path.join(FIXTURES, 'renamed-opf-valid.epub'))], 'nav.epub', {
      type: 'application/epub+zip',
    });

    await expect(freshIngest(file)).rejects.toMatchObject({
      name: 'IngestError',
      message: 'errors.ingestOpenFailed',
    });
  });
});

describe('S-03 XML attribute quote bypass', () => {
  fixtureTest('a literal > before full-path does not hide the .dat OPF', async () => {
    const { value, ms } = await timed(guardZipBuffer(fixture('xml-gt-opf.epub')));
    expect(value.package.opfs.some((file) => /package\.dat$/i.test(file.name))).toBe(true);
    expect(() => assertEpubPackageLimits(value.package)).toThrowError(
      /errors\.ingestOpenFailed/,
    );
    expect(ms).toBeLessThan(5_000);
  });

  fixtureTest('a literal > before properties="nav" does not hide the nav', async () => {
    const { value, ms } = await timed(guardZipBuffer(fixture('xml-gt-nav.epub')));
    expect(value.package.navs.some((file) => /contents\.xhtml$/i.test(file.name))).toBe(true);
    expect(() => assertEpubPackageLimits(value.package)).toThrowError(
      /errors\.ingestOpenFailed/,
    );
    expect(ms).toBeLessThan(5_000);
  });

  for (const name of ['xml-gt-opf.epub', 'xml-gt-nav.epub']) {
    fixtureTest(`${name} is rejected before epub.js and writes no row`, async () => {
      await clear('books');
      await clear('settings');
      const factory = vi.fn(() => {
        throw new Error('epub.js must not open an XML-quote-bypassed package');
      });
      vi.resetModules();
      vi.doMock('epubjs', () => ({ default: factory }));
      const { ingestFile: freshIngest } = await import('../../src/lib/epub/ingest');
      const file = new File([readFileSync(path.join(FIXTURES, name))], name, {
        type: 'application/epub+zip',
      });

      await expect(freshIngest(file)).rejects.toMatchObject({
        name: 'IngestError',
        message: 'errors.ingestOpenFailed',
      });
      expect(factory).not.toHaveBeenCalled();
      expect(await all('books')).toHaveLength(0);
    });
  }
});

describe('ingestTooLarge copy', () => {
  it('states the real 64 MiB cap in both locales', () => {
    expect(en['errors.ingestTooLarge']).toContain('64 MiB');
    expect(es['errors.ingestTooLarge']).toContain('64 MiB');
    expect(en['errors.ingestTooLarge']).not.toMatch(/\b1 GB\b/);
    expect(es['errors.ingestTooLarge']).not.toMatch(/\b1 GB\b/);
  });
});

/*
 * Deferred residuals (Phase 8c, documented not fixed):
 *
 * S-09 — A valid EPUB whose container names `OEBPS/package.dat` passes the
 *        role-based preflight (the worker captures it by container path). The
 *        plan reports that epub.js then returns the `.dat` resource as text
 *        and the import fails; that is a functional limitation, not a security
 *        gap. No unvalidated package reaches a rendition and no row is
 *        written. `renamed-opf-valid.epub` exercises the preflight pass.
 *
 * S-10 — The digest-named Web Lock makes find+put atomic across tabs. When
 *        `navigator.locks` is unavailable, the fallback still imports and the
 *        old duplicate race remains: two concurrent imports of the same bytes
 *        can both miss the pre-parse lookup and write two rows. This is a
 *        data-quality residual, not a memory/security issue; the digest index
 *        is non-unique by design so a historical duplicate is tolerated on
 *        read.
 */
