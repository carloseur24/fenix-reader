import { readFileSync } from 'node:fs';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { BOOK, bookFrame, openReader } from './helpers';

/**
 * Phase 1 gate: origin, framing and baseline security headers.
 *
 * Defaults to the Playwright preview server on 4321 so the spec runs with the
 * rest of the e2e suite. `SECURITY_BASE_URL` can point it at a manually
 * started preview on another port (the original gate used 4415):
 *
 *   SECURITY_BASE_URL=http://127.0.0.1:4415 \
 *     npx playwright test tests/e2e/security-headers.spec.ts
 */
const BASE_URL = process.env.SECURITY_BASE_URL ?? 'http://localhost:4321';

test.use({ baseURL: BASE_URL });

const REQUIRED_CSP = [
  "default-src 'self'",
  "object-src 'none'",
  // `self`, not `none`: the EPUB rendition is a same-origin srcdoc iframe that
  // inherits this policy, and epub.js injects a same-origin <base> so relative
  // chapter assets resolve. Cross-origin bases are still blocked.
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' blob: data:",
  "font-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline' blob:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob: data:",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "script-src 'self' 'unsafe-inline'",
] as const;

function expectSecurityHeaders(headers: Record<string, string>, label: string): void {
  const csp = headers['content-security-policy'] ?? '';
  expect(csp, `${label}: missing Content-Security-Policy`).not.toBe('');

  for (const directive of REQUIRED_CSP) {
    expect(csp, `${label}: CSP is missing "${directive}"`).toContain(directive);
  }
  expect(csp, `${label}: CSP must not allow eval`).not.toContain("'unsafe-eval'");

  expect(headers['x-frame-options'], `${label}: X-Frame-Options`).toBe('DENY');
  expect(headers['x-content-type-options'], `${label}: X-Content-Type-Options`).toBe('nosniff');
  expect(headers['referrer-policy'], `${label}: Referrer-Policy`).toBe('no-referrer');
  expect(headers['permissions-policy'], `${label}: Permissions-Policy`).toBe(
    'microphone=(self), camera=(), geolocation=(), payment=(self)',
  );
  expect(headers['cross-origin-opener-policy'], `${label}: COOP`).toBe('same-origin');
  expect(headers['cross-origin-resource-policy'], `${label}: CORP`).toBe('same-origin');
}

async function expectStatus(response: APIResponse, status: number, label: string) {
  expect(response.status(), `${label}: unexpected status`).toBe(status);
}

interface CspWatch {
  consoleErrors: string[];
  violations: () => Promise<string[]>;
}

/**
 * Records both `securitypolicyviolation` events and the matching console
 * errors. The event listener is installed before navigation, so a violation
 * during the first parse is still counted.
 */
async function watchCsp(page: Page): Promise<CspWatch> {
  const consoleErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // Only actual CSP refusals: a generic "Refused to apply style" MIME error
    // is a resource bug, not a CSP violation, and must not mask the gate.
    if (/Content Security Policy|violates the following Content Security Policy/i.test(text)) {
      consoleErrors.push(text);
    }
  });

  await page.addInitScript(() => {
    const store: string[] = [];
    Object.defineProperty(window, '__phase1CspViolations', {
      value: store,
      configurable: true,
    });
    document.addEventListener('securitypolicyviolation', (event) => {
      store.push(
        [event.effectiveDirective, event.blockedURI, event.sourceFile]
          .filter(Boolean)
          .join(' '),
      );
    });
  });

  return {
    consoleErrors,
    violations: () =>
      page.evaluate(
        () =>
          (window as unknown as { __phase1CspViolations?: string[] })
            .__phase1CspViolations ?? [],
      ),
  };
}

async function expectNoCspViolations(page: Page, watch: CspWatch, label: string) {
  await page.waitForTimeout(750);
  expect(await watch.violations(), `${label}: securitypolicyviolation events`).toEqual([]);
  expect(watch.consoleErrors, `${label}: CSP console errors`).toEqual([]);
}

/**
 * Writes a BookRecord directly to IndexedDB with the fixture's original EPUB
 * bytes. The CSP gate is about the reader/rail/settings surfaces, not about
 * ingestion; seeding keeps this spec independent of the concurrent EPUB import
 * work and still opens the real rendition iframe from a real book.
 */
async function seedEpub(page: Page, bookId: string): Promise<void> {
  // The shelf (and its books store) lives at /library; `/` is the landing page.
  await page.goto('/library?e2e=1');
  await expect(page.locator('.app')).toBeVisible();

  const bytes = Array.from(readFileSync(BOOK));
  await page.evaluate(
    async ({ bytes: data, id }) => {
      const openDb = () =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('reading-room');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });

      let db: IDBDatabase | null = null;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const candidate = await openDb();
        if (candidate.objectStoreNames.contains('books')) {
          db = candidate;
          break;
        }
        candidate.close();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!db) throw new Error('the books object store never appeared');

      const file = new File([new Uint8Array(data)], 'phase1-security.epub', {
        type: 'application/epub+zip',
      });
      const tx = db.transaction('books', 'readwrite');
      tx.objectStore('books').put({
        id,
        kind: 'epub',
        title: 'Phase 1 security probe',
        author: '',
        fileBlob: file,
        size: data.length,
        addedAt: Date.now(),
        lastOpenedAt: Date.now(),
        hash: 'phase1-security-probe',
      });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { bytes, id: bookId },
  );
}

test('baseline headers are present on pages, an asset and a 404', async ({ request }) => {
  for (const path of ['/', '/read/offline', '/read/abc']) {
    const response = await request.get(path);
    await expectStatus(response, 200, path);
    expectSecurityHeaders(response.headers(), path);
  }

  const home = await request.get('/');
  const html = await home.text();
  const asset = html.match(/(?:src|href)="(\/_astro\/[^"]+\.(?:js|css))"/)?.[1];
  expect(asset, 'home HTML must reference a built /_astro asset').toBeTruthy();
  const assetResponse = await request.get(asset!);
  await expectStatus(assetResponse, 200, asset!);
  expectSecurityHeaders(assetResponse.headers(), asset!);

  const missing = await request.get('/__phase1_missing__');
  await expectStatus(missing, 404, '404 page');
  expectSecurityHeaders(missing.headers(), '404 page');

  const sw = await request.get('/sw.js');
  await expectStatus(sw, 200, '/sw.js');
  expectSecurityHeaders(sw.headers(), '/sw.js');
  expect(sw.headers()['cache-control'], '/sw.js: must revalidate').toBe('no-cache');
});

test('no CSP violation on the shelf', async ({ page }) => {
  const watch = await watchCsp(page);
  await page.goto('/');
  await expect(page.locator('.app')).toBeVisible();
  await expectNoCspViolations(page, watch, 'shelf');
});

test('no CSP violation on the reader shell', async ({ page }) => {
  const watch = await watchCsp(page);
  await page.goto('/read/offline');
  await expect(page.locator('.pane__head')).toBeVisible();
  await expectNoCspViolations(page, watch, 'reader shell');
});

test('no CSP violation in the reader, chat and settings', async ({ page }) => {
  const watch = await watchCsp(page);
  await seedEpub(page, 'phase1-security-book');
  await openReader(page, 'phase1-security-book');

  // The settings sheet discovers models on mount. Mock that read so this CSP
  // gate never makes a real provider request.
  await page.route(
    /https:\/\/api\.(openai|deepseek)\.com\/(v1\/)?models/,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ object: 'list', data: [{ id: 'deepseek-chat' }] }),
      });
    },
  );

  await expect(page.locator('.rr-epub')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.rr-epub__loading')).toHaveCount(0, { timeout: 30_000 });
  // The seeded EPUB proves the rendition iframe renders under this CSP.
  await expect(bookFrame(page).locator('body')).toContainText('The Quiet Room', {
    timeout: 15_000,
  });

  // Chat: the reader bar's Study button opens the rail directly on a phone.
  await page.locator('.reader-bar__study').click();
  await expect(page.locator('[data-rail]')).toHaveClass(/is-open/);
  await expect(page.getByRole('tab', { name: 'Ask' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#study-panel-ask')).toBeVisible();

  // Ask's settings sheet is the BYOK surface now; it must stay CSP-clean too.
  const askSettings = page.getByRole('button', { name: 'Ask settings' });
  await expect(askSettings).toBeEnabled();
  await askSettings.click();
  await expect(page.locator('.chat-settings')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.chat-settings')).toBeHidden();

  // Close the study sheet before reaching the reader settings button; the
  // open rail is a modal dialog and correctly intercepts pointer events.
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-rail]')).not.toHaveClass(/is-open/);

  // Reading settings sheet.
  await page.locator('[data-reader-settings]').click();
  await expect(page.locator('[data-reader-sheet]')).toHaveAttribute('aria-hidden', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-reader-sheet]')).toHaveAttribute('aria-hidden', 'true');

  await expectNoCspViolations(page, watch, 'reader + chat + settings');
});

test('a cross-origin page cannot frame the app', async ({ page }) => {
  const appUrl = `${BASE_URL}/read/offline`;
  const attackerHtml = `<!doctype html><html><head><title>attacker</title></head><body>
    <p id="attacker">attacker page</p>
    <iframe id="victim" src="${appUrl}" width="800" height="600"></iframe>
  </body></html>`;
  const attackerUrl = `data:text/html;charset=utf-8,${encodeURIComponent(attackerHtml)}`;

  const consoleMessages: string[] = [];
  page.on('console', (message) => consoleMessages.push(message.text()));

  await page.goto(attackerUrl);
  await page.waitForTimeout(2_000);

  // Chromium swaps a refused frame for its error document. That replacement,
  // not a console string, is the reliable cross-origin proof: CSP violations
  // are reported on the browser console, which Playwright does not forward.
  const frames = page.frames();
  const appFrames = frames.filter((frame) => frame.url().startsWith(BASE_URL));
  const errorFrame = frames.find((frame) => frame.url().startsWith('chrome-error://'));

  expect(
    appFrames,
    `the app document must not load in the attacker frame; console: ${consoleMessages.join(' | ')}`,
  ).toHaveLength(0);
  expect(errorFrame, 'Chromium must replace the framed app with its error page').toBeTruthy();

  // The attacker page is still the top document, and the refused frame has no
  // child document at all (a rendered app would expose a same-origin child).
  expect(page.url()).toContain('data:text/html');
  expect(await page.title()).toBe('attacker');
  const childFrames = await page.evaluate(
    () => document.querySelector('iframe')?.contentWindow?.length ?? -1,
  );
  expect(childFrames, 'the refused iframe must not contain a document').toBe(0);
});
