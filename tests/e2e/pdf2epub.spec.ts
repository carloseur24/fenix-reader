/**
 * Gate 4: `./forge pdf2epub` on the 40-page fixture produces an EPUB that
 * passes the converter's structural verifier and that the reader opens at
 * chapter 1.
 *
 * `./forge gates` has no generic "verify a standalone EPUB" branch (it
 * verifies a named project's built PDF/EPUB), so the plan's fallback is used:
 * `forge.convert.pdf2epub.verify_epub`. src/forge is not edited.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { bookByTitle, bookText, importViaHook, openReader, readerPercent } from './helpers';

const REPO = process.env.FORGE_REPO ?? path.resolve(process.cwd(), '../resource-creator-pipeline');
const PYTHON = path.join(REPO, '.venv/bin/python');
const FORGE = path.join(REPO, 'forge');
const PDF = path.resolve('tests/fixtures/generated/forty-page.pdf');

test('pdf2epub on 40 pages verifies and the reader opens at chapter 1', async ({ page }) => {
  test.setTimeout(300_000);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rr-gate4-'));
  const epub = path.join(dir, 'forty-pages.epub');

  try {
    const output = execFileSync(FORGE, ['pdf2epub', PDF, '-o', epub], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: 180_000,
    });
    expect(output).toMatch(/pages\s+:\s+40/);
    expect(output).toMatch(/extractor:\s+pymupdf/);
    expect(statSync(epub).size).toBeGreaterThan(5_000);

    // The standalone structural check the converter itself runs after writing.
    execFileSync(
      PYTHON,
      [
        '-c',
        [
          'import sys',
          "sys.path.insert(0, 'src')",
          'from forge.convert.pdf2epub import verify_epub',
          'verify_epub(sys.argv[1])',
          'print("verify_epub: ok")',
        ].join('\n'),
        epub,
      ],
      { cwd: REPO, encoding: 'utf8', timeout: 60_000 },
    );

    const hash = readFileSync(epub).subarray(0, 4).toString('latin1');
    expect(hash.startsWith('PK')).toBe(true);

    // Reader: import the converted book and open it.
    await page.goto('/?e2e=1');
    await page.waitForFunction(() => typeof window.__rrIngest === 'function');
    const bytes = Array.from(readFileSync(epub));
    const imported = await page.evaluate(
      async ({ data, fileName }) => {
        const file = new File([new Uint8Array(data)], fileName, {
          type: 'application/epub+zip',
        });
        const result = await window.__rrIngest!(file);
        return { id: result.book.id, title: result.book.title };
      },
      { data: bytes, fileName: 'forty-pages.epub' },
    );

    const book = await bookByTitle(page, imported.title);
    expect(book).toBeTruthy();

    await openReader(page, String(imported.id));
    await expect(page.locator('.rr-epub__loading')).toHaveCount(0);
    const text = await bookText(page);
    expect(text).toContain('Chapter 1');
    // Opens the settings sheet to read the app's percent, then closes it.
    expect(await readerPercent(page)).toBeLessThanOrEqual(1);

    test.info().annotations.push({
      type: 'measurement',
      description: `pdf2epub wrote ${statSync(epub).size} bytes; verify_epub ok; reader page 1`,
    });
    console.log(`[gate:pdf2epub] ${statSync(epub).size} bytes, verify_epub ok, reader chapter 1`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
