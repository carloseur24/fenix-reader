import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type APIResponse } from '@playwright/test';

/**
 * Phase 6 gate: platform, PWA, preview and build hygiene.
 *
 * The suite targets the static preview (the Playwright `webServer` starts it on
 * 4321). `SECURITY_BASE_URL` can point it at a manually started preview on an
 * isolated build. The bundle assertions read the `dist/` that the webServer
 * just built, so run this spec without `PUBLIC_E2E=true` to gate production:
 *
 *   npx playwright test tests/e2e/security-platform.spec.ts
 */
const BASE_URL = process.env.SECURITY_BASE_URL ?? 'http://localhost:4321';

test.use({ baseURL: BASE_URL });

const isE2eArtifact = process.env.PUBLIC_E2E === 'true';

function walk(root: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(root)) {
    const absolute = path.join(root, name);
    if (statSync(absolute).isDirectory()) found.push(...walk(absolute));
    else found.push(absolute);
  }
  return found;
}

async function expectStatus(response: APIResponse, status: number, label: string) {
  expect(response.status(), `${label}: unexpected status`).toBe(status);
}

test('preview rejects malformed escapes, non-GET methods and long URLs', async ({ request }) => {
  const malformed = await request.get('/%E0%A4%A');
  await expectStatus(malformed, 400, 'malformed percent-encoding');

  // `/read/<id>` is rewritten to the shell (the island owns a bad id), but a
  // path inside the built shell is an ordinary asset and must not be decoded.
  const malformedShellAsset = await request.get('/read/offline/%E0%A4%A');
  await expectStatus(malformedShellAsset, 400, 'malformed escape inside the shell');

  const post = await request.post('/');
  await expectStatus(post, 405, 'POST /');
  expect(post.headers()['allow']).toBe('GET, HEAD');
  expect(post.headers()['cache-control']).toBe('no-store');

  const tooLong = await request.get(`/${'a'.repeat(5000)}`);
  await expectStatus(tooLong, 414, 'overlong URL');
});

test('preview never serves dotfiles or traverses out of dist', async ({ request }) => {
  for (const probe of ['/.htaccess', '/.env', '/.env.local', '/.git/config', '/read/.htaccess']) {
    const response = await request.get(probe);
    await expectStatus(response, 404, probe);
    expect(response.headers()['cache-control'], `${probe}: no-store`).toBe('no-store');
    const body = await response.text();
    expect(body, `${probe}: must not leak the host config`).not.toContain('RewriteEngine');
    expect(body, `${probe}: must not leak an env file`).not.toMatch(/^[A-Z_]+=/m);
  }

  for (const probe of [
    '/%2e%2e/%2e%2e/package.json',
    '/%2e%2e%2fpackage-lock.json',
    '/..%2f..%2fetc/passwd',
  ]) {
    const response = await request.get(probe);
    await expectStatus(response, 404, probe);
    const body = await response.text();
    expect(body, `${probe}: must not return package metadata`).not.toContain('"name": "reading-room"');
    expect(body, `${probe}: must not return /etc/passwd`).not.toContain('root:');
  }

  const missing = await request.get('/__phase6_missing__');
  await expectStatus(missing, 404, 'missing asset');
  expect(missing.headers()['x-content-type-options']).toBe('nosniff');
  expect(missing.headers()['cache-control']).toBe('no-store');
});

test('preview allows .well-known for ACME while still denying hidden paths', async ({
  request,
}) => {
  const dist = path.resolve('dist');
  test.skip(!existsSync(dist), 'requires the built dist/ that the preview server serves');

  const wellKnown = path.join(dist, '.well-known');
  const dir = path.join(wellKnown, 'phase8c-acme');
  const token = path.join(dir, 'token.txt');
  const createdWellKnown = !existsSync(wellKnown);
  mkdirSync(dir, { recursive: true });
  writeFileSync(token, 'phase8c-ok\n');
  try {
    const response = await request.get('/.well-known/phase8c-acme/token.txt');
    await expectStatus(response, 200, 'ACME challenge');
    expect(await response.text()).toBe('phase8c-ok\n');

    // The exception is only the root .well-known tree: a nested dotfile stays
    // hidden even inside it.
    const nested = await request.get('/.well-known/.env');
    await expectStatus(nested, 404, 'nested dotfile under .well-known');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (createdWellKnown) rmSync(wellKnown, { recursive: true, force: true });
  }
});

test('preview treats /read/offlineX as a book id', async ({ request }) => {
  for (const probe of ['/read/offlineX', '/read/offlineX/chapter']) {
    const response = await request.get(probe);
    await expectStatus(response, 200, probe);
    expect(response.headers()['x-content-type-options'], probe).toBe('nosniff');
    expect(await response.text(), probe).toContain('id="main"');
  }
});

const DEV_BASE_URL = process.env.SECURITY_DEV_URL;

test('dev server answers a malformed escape without a bare 500', async ({ request }) => {
  test.skip(!DEV_BASE_URL, 'set SECURITY_DEV_URL to a running astro dev server');

  // Dotfiles from public/ must not be readable through the dev static handler.
  for (const probe of ['/.htaccess', '/.env', '/.env.local', '/.git/config']) {
    const response = await request.get(`${DEV_BASE_URL}${probe}`);
    expect(response.status(), `${probe}: dotfile must be 404`).toBe(404);
    const body = await response.text();
    expect(body, `${probe}: must not leak host config`).not.toContain('RewriteEngine');
    expect(body, `${probe}: must not leak an env file`).not.toMatch(/^[A-Z_]+=/m);
  }

  // `/read/<id>` belongs to the shell; the island catches the URIError.
  const shell = await request.get(`${DEV_BASE_URL}/read/%E0%A4%A`);
  expect(shell.status(), 'malformed book id').toBe(200);
  expect(shell.headers()['x-content-type-options']).toBe('nosniff');

  // Any other malformed path is a 400 with the security headers.
  const other = await request.get(`${DEV_BASE_URL}/%E0%A4%A`);
  expect(other.status(), 'malformed non-reader path').toBe(400);
  expect(other.headers()['x-content-type-options']).toBe('nosniff');
  expect(other.headers()['cache-control']).toBe('no-store');
});

test('the reader shell survives a malformed book id', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const response = await page.goto('/read/%E0%A4%A');
  expect(response?.status(), 'the shell is served before decoding the id').toBe(200);

  // The island must catch the URIError from decodeURIComponent and render its
  // "no book" state instead of throwing and leaving an empty stage.
  await expect(page.locator('.pane__head')).toBeVisible();
  await expect(page.locator('.rr-reader-state__title').first()).toContainText(
    /No book selected|Ningún libro seleccionado/i,
  );
  expect(
    pageErrors.filter((message) => /URIError|decodeURIComponent/i.test(message)),
    `page errors: ${pageErrors.join(' | ')}`,
  ).toEqual([]);
});

test('production bundle has no e2e hooks', async () => {
  test.skip(
    isE2eArtifact,
    'PUBLIC_E2E=true is the Playwright artifact; run without it to gate production',
  );

  const dist = path.resolve('dist');
  const files = walk(dist);
  const code = files
    .filter((file) => /\.(?:js|mjs|html)$/.test(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');

  expect(code, 'production must not carry the ingest hook').not.toMatch(/\b__rrIngest\b/);
  expect(code, 'production must not carry the reader hook').not.toMatch(/\b__rrReader\b/);
  expect(
    files.filter((file) => /[\\/]_astro[\\/]e2e[.-]/.test(file)),
    'the e2e module must not be emitted as a chunk',
  ).toEqual([]);
});

test('runtime exposes no e2e or reader-registry globals without a handle', async ({ page }) => {
  for (const pathname of ['/', '/read/offline']) {
    await page.goto(pathname);
    await expect(page.locator('.pane__head')).toBeVisible();
    const globals = await page.evaluate(() => {
      const host = window as unknown as Record<string, unknown>;
      return {
        reader: typeof host.__rrReader,
        ingest: typeof host.__rrIngest,
        registry: typeof host.__rrReaderHandleRegistry,
      };
    });
    expect(globals, `${pathname}: window hooks`).toEqual({
      reader: 'undefined',
      ingest: 'undefined',
      registry: 'undefined',
    });
  }
});

test('sw.js revalidates and does not auto-activate', async ({ request }) => {
  const response = await request.get('/sw.js');
  await expectStatus(response, 200, '/sw.js');
  expect(response.headers()['cache-control'], '/sw.js must not be cached').toBe('no-cache');
  expect(response.headers()['x-content-type-options']).toBe('nosniff');

  const body = await response.text();
  // A prompt worker still answers a SKIP_WAITING message; the regression is an
  // unconditional `self.skipWaiting(), clientsClaim(), ...` at startup.
  expect(body, 'prompt activation must not auto-skip at startup').not.toMatch(
    /self\.skipWaiting\s*\(\s*\)\s*,/,
  );
  expect(body, 'the update message handler must remain').toContain('SKIP_WAITING');
  // The fallback stays available for reader URLs but never for dynamic paths.
  // (clientsClaim is minified into the generated boot sequence; the absence of
  // a startup skipWaiting above is what makes an update a user decision.)
  expect(body).toContain('/read/offline');
  expect(body).toMatch(/denylist/);
  expect(body).toMatch(/api/);
});
