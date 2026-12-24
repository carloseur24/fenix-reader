#!/usr/bin/env node
/**
 * Static preview server for the production build.
 *
 * `astro preview` serves `dist/` as-is, but the app is a static shell: every
 * `/read/<id>` must be answered by the one page built at `/read/offline`
 * (production does this with public/_redirects and .htaccess). Playwright runs
 * against this server, so the test environment and the deploy agree.
 *
 *   npm run preview -- --port 4321
 *
 * Security posture (Phase 6, SEC-20):
 *   - loopback by default; a LAN bind must be requested explicitly;
 *   - GET/HEAD only, bounded URL length, 400 on malformed percent-encoding;
 *   - dotfiles and dot-directories are never served (`.htaccess`, `.env`,
 *     `.git`, `..`), except the root `/.well-known/` tree that ACME clients
 *     need; `public/_redirects` and `public/_headers` are the only other
 *     underscore files a host needs and are not requested by the app;
 *   - symlinks inside dist are refused, and every resolved path must stay
 *     inside the real dist root;
 *   - `X-Content-Type-Options: nosniff` on every response and
 *     `Cache-Control: no-store` on errors.
 *
 * No SPA fallback for unknown paths: a missing asset should 404, not return
 * HTML with a 200.
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DIST_REAL = existsSync(DIST) ? realpathSync(DIST) : null;

/** Long enough for any real asset path, short enough to refuse a flooding GET. */
const MAX_URL_LENGTH = 4096;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

/**
 * Production security headers. Keep byte-identical to public/_headers,
 * public/.htaccess and astro.config.mjs: the preview server is what the e2e
 * suite sees, so a drift here hides a deploy-time regression.
 *
 * `script-src` keeps `'unsafe-inline'`: Astro's theme/rail boot scripts are
 * inline. Never add `'unsafe-eval'`. `base-uri 'self'` and the blob: style/font
 * sources are required by the sandboxed EPUB rendition (epub.js injects a
 * same-origin `<base>` and serves book styles from blob URLs).
 */
const SECURITY_HEADERS = {
  // base-uri 'self', not 'none': the epub.js rendition inherits this page CSP
  // and sets a same-origin <base> for relative chapter assets.
  'Content-Security-Policy':
    "default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; img-src 'self' blob: data:; font-src 'self' data: blob:; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:; frame-src 'self' blob: data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; script-src 'self' 'unsafe-inline'; manifest-src 'self'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const port = Number(arg('--port', process.env.PORT ?? 4321));
// Loopback by default. `dev:phone`/a tunnel can pass `--host 0.0.0.0` when the
// operator really wants a LAN bind.
const host = arg('--host', process.env.HOST ?? '127.0.0.1');

/**
 * True when any path segment looks like a dotfile or a traversal attempt.
 * `.well-known` at the root is the one exception: ACME and other standard
 * host-verification files must stay reachable. A nested dotfile under
 * `.well-known` (or a `..` segment) is still refused.
 */
function hasHiddenSegment(pathname) {
  return pathname
    .split(/[/\\]/)
    .filter((segment) => segment.length > 0)
    .some((segment, index) => {
      if (!segment.startsWith('.')) return false;
      return !(index === 0 && segment === '.well-known');
    });
}

function isInsideDist(absolute) {
  return (
    absolute === DIST ||
    absolute.startsWith(`${DIST}${path.sep}`) ||
    (DIST_REAL !== null &&
      (absolute === DIST_REAL || absolute.startsWith(`${DIST_REAL}${path.sep}`)))
  );
}

/**
 * Refuse a path if any component between dist/ and the file is a symlink.
 * `realpath` alone would accept a symlink that points back inside dist; the
 * policy here is simpler: dist is a build output, it never needs symlinks.
 */
function hasSymlink(absolute) {
  const relative = path.relative(DIST, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  let cursor = DIST;
  for (const segment of relative.split(path.sep)) {
    cursor = path.join(cursor, segment);
    try {
      if (lstatSync(cursor).isSymbolicLink()) return true;
    } catch {
      // A missing component is not a symlink; the final stat will 404.
      return false;
    }
  }
  return false;
}

/** Resolve a candidate to a real, non-symlinked file inside dist. */
function safeFile(candidate) {
  const resolved = path.resolve(candidate);
  if (!isInsideDist(resolved)) return null;
  if (hasSymlink(resolved)) return null;

  let stat;
  try {
    stat = statSync(resolved);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;

  let real;
  try {
    real = realpathSync(resolved);
  } catch {
    return null;
  }
  if (DIST_REAL !== null && !real.startsWith(`${DIST_REAL}${path.sep}`) && real !== DIST_REAL) {
    return null;
  }
  return resolved;
}

/**
 * `/read/offline` and its assets are real built files. Every other
 * `/read/<id>` is a book id answered by the shell. Keep this exact — not
 * `startsWith('/read/offline')` — so `/read/offlineX` is treated like any
 * other id, matching the `.htaccess` negative lookahead.
 */
function isShellPath(pathname) {
  return pathname === '/read/offline' || pathname.startsWith('/read/offline/');
}

function fileFor(decodedPathname) {
  // The reader shell rewrite. Keep `/read/offline` itself and its assets exact.
  if (decodedPathname.startsWith('/read/') && !isShellPath(decodedPathname)) {
    return safeFile(path.join(DIST, 'read/offline/index.html'));
  }

  const clean = path.posix.normalize(decodedPathname);
  const candidate = path.join(DIST, clean);

  const exact = safeFile(candidate);
  if (exact) return exact;

  if (!path.extname(candidate)) {
    const index = safeFile(path.join(candidate, 'index.html'));
    if (index) return index;
    return safeFile(`${candidate}.html`);
  }

  return null;
}

function sendText(response, status, body, extraHeaders = {}) {
  const payload = `${body}\n`;
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  response.end(payload);
}

function notFound(request, response) {
  const page = path.join(DIST, '404.html');
  const headers = {
    ...SECURITY_HEADERS,
    'content-type': MIME['.html'],
    'cache-control': 'no-store',
  };
  response.writeHead(404, headers);
  if (request.method === 'HEAD' || !existsSync(page)) {
    if (!existsSync(page) && request.method !== 'HEAD') response.end('Not found\n');
    else response.end();
    return;
  }
  createReadStream(page)
    .on('error', () => response.destroy())
    .pipe(response);
}

function serveFile(request, response, file) {
  const extension = path.extname(file).toLowerCase();
  const headers = {
    ...SECURITY_HEADERS,
    'content-type': MIME[extension] ?? 'application/octet-stream',
    'cache-control':
      path.basename(file) === 'sw.js' || extension === '.html'
        ? 'no-cache'
        : 'public, max-age=60',
  };

  response.writeHead(200, headers);
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(file)
    .on('error', () => response.destroy())
    .pipe(response);
}

function createPreviewServer() {
  return createServer((request, response) => {
    const rawUrl = request.url ?? '/';

    if (rawUrl.length > MAX_URL_LENGTH) {
      sendText(response, 414, 'URI too long');
      return;
    }

    const method = request.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      sendText(response, 405, 'Method not allowed', { allow: 'GET, HEAD' });
      return;
    }

    let url;
    try {
      url = new URL(rawUrl, 'http://localhost');
    } catch {
      sendText(response, 400, 'Bad request');
      return;
    }

    const pathname = url.pathname;
    if (hasHiddenSegment(pathname)) {
      notFound(request, response);
      return;
    }

    // The reader shell rewrite happens before decoding so a malformed escape in
    // `/read/<id>` still reaches the island, which owns the fallback UI. A path
    // *inside* the built shell (`/read/offline/...`) is an ordinary asset path,
    // so a malformed escape there is a 400 like any other static path.
    if (pathname.startsWith('/read/')) {
      if (isShellPath(pathname)) {
        try {
          decodeURIComponent(pathname);
        } catch {
          sendText(response, 400, 'Bad request');
          return;
        }
      }
      const file = fileFor(pathname);
      if (file) {
        serveFile(request, response, file);
        return;
      }
      notFound(request, response);
      return;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      sendText(response, 400, 'Bad request');
      return;
    }

    if (hasHiddenSegment(decoded)) {
      notFound(request, response);
      return;
    }

    const file = fileFor(decoded);
    if (!file) {
      notFound(request, response);
      return;
    }
    serveFile(request, response, file);
  });
}

/**
 * Start only when this file is the entry point. The pure helpers above can
 * then be imported by the security suite without binding a port.
 */
function start() {
  const server = createPreviewServer();
  server.listen(port, host, () => {
    const shown = host === '0.0.0.0' || host === '::' ? 'all interfaces' : host;
    console.log(`reading-room preview: http://127.0.0.1:${port} (bound: ${shown}; dist: ${DIST})`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}

const isEntryPoint =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) start();

export { hasHiddenSegment, isShellPath, start };
