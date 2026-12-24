import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
// v2 of the integration uses a named export (v1 used a default export).
import { AstroPWAIntegration } from '@vite-pwa/astro';
// One dotfile policy for the hardened preview and `astro dev`: `.well-known`
// stays reachable for ACME, everything else hidden is refused.
import { hasHiddenSegment } from './scripts/preview.mjs';
import { shareTargetHandler } from './src/lib/android/share-target-sw.js';

const REPO_ROOT = fileURLToPath(new URL('.', import.meta.url));

/**
 * Static output cannot prerender `/read/<id>` for books that only exist in the
 * visitor's IndexedDB. Phase 1 therefore builds one shell at `/read/offline`,
 * and these serve that shell for every reader URL:
 *   - this middleware in `astro dev` (and any Vite-based preview);
 *   - scripts/preview.mjs (`npm run preview`), which Playwright runs against;
 *   - public/_redirects + public/.htaccess (and the README) for deploys.
 * Astro 7's static `astro preview` builds its own Vite server without user
 * plugins, so it applies neither the rewrite nor these headers; use
 * `npm run preview` for a production-faithful local preview.
 * The service worker's navigateFallback does the same job offline.
 */
function rewriteReaderShell(req) {
  const url = req.url ?? '';
  const queryAt = url.indexOf('?');
  const pathname = queryAt === -1 ? url : url.slice(0, queryAt);
  const search = queryAt === -1 ? '' : url.slice(queryAt);
  const isReaderPath = pathname.startsWith('/read/');
  const isShell =
    pathname === '/read/offline' || pathname.startsWith('/read/offline/');
  if (isReaderPath && !isShell) {
    req.url = `/read/offline${search}`;
  }
}

/**
 * Security headers for every response, dev and preview. Keep the production
 * policy byte-identical to public/_headers, public/.htaccess and
 * scripts/preview.mjs. The dev policy only adds the HMR websocket to
 * `connect-src`; `'unsafe-eval'` is never allowed. `base-uri 'self'` and the
 * blob: style/font sources are required by the sandboxed EPUB rendition.
 *
 * Hosted AI calls `/api/ai` on this origin, so `'self'` covers the gateway and
 * no gateway host belongs in `connect-src`. The broad `https:` source exists
 * only for BYOK direct provider calls, whose base URL the reader chooses. If
 * Plan 9 adds Supabase, append its exact project origin; never replace this
 * with a wider scheme and never add script origins to `script-src`.
 */
function contentSecurityPolicy({ dev = false } = {}) {
  const connect = [
    'connect-src',
    "'self'",
    'https:',
    'http://localhost:*',
    'http://127.0.0.1:*',
    ...(dev ? ['ws://localhost:*', 'ws://127.0.0.1:*'] : []),
  ].join(' ');
  return [
    "default-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "img-src 'self' blob: data:",
    "font-src 'self' data: blob:",
    "media-src 'self' blob: data:",
    "style-src 'self' 'unsafe-inline' blob:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob: data:",
    connect,
    "script-src 'self' 'unsafe-inline'",
    "manifest-src 'self'",
  ].join('; ');
}

function securityHeaders({ dev = false } = {}) {
  return {
    'Content-Security-Policy': contentSecurityPolicy({ dev }),
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=(self)',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}

function applySecurityHeaders(req, res, { dev }) {
  for (const [name, value] of Object.entries(securityHeaders({ dev }))) {
    res.setHeader(name, value);
  }
  const pathname = (req.url ?? '').split('?')[0];
  if (pathname === '/sw.js') res.setHeader('Cache-Control', 'no-cache');
}

function hasMalformedEscape(pathname) {
  if (!pathname.includes('%')) return false;
  try {
    decodeURIComponent(pathname);
    return false;
  } catch {
    return true;
  }
}

/**
 * Astro's dev server decodes the URL while matching routes and answers a
 * malformed percent-escape with a bare 500 before the app loads. Production
 * rewrites every `/read/<id>` to the shell before decoding, so the same request
 * is a 200 there. Mirror that in dev only: a malformed book id is rewritten to
 * the shell (the island reads `window.location` and renders its "no book"
 * state), and any other malformed path is a 400 that still carries the
 * security headers. The browser URL is untouched.
 */
function handleMalformedEscape(req, res) {
  const raw = req.url ?? '/';
  const queryAt = raw.indexOf('?');
  const pathname = queryAt === -1 ? raw : raw.slice(0, queryAt);
  if (!hasMalformedEscape(pathname)) return false;

  const isShell =
    pathname === '/read/offline' || pathname.startsWith('/read/offline/');
  if (pathname.startsWith('/read/') && !isShell) {
    req.url = `/read/offline${queryAt === -1 ? '' : raw.slice(queryAt)}`;
    return false;
  }

  res.statusCode = 400;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end('Bad request\n');
  return true;
}

/**
 * Never serve a dotfile from `astro dev` / `astro preview`. Vite's static
 * handler would otherwise return `/.htaccess` (and `.env*`, `.git*`) verbatim.
 * Answer 404 like the hardened preview and the deploy, with the same
 * `.well-known` exception for ACME. Decode first so `/%2ehtaccess` is caught.
 */
function denyHiddenPath(req, res, dev) {
  const raw = req.url ?? '/';
  const pathname = raw.split('?')[0];
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false; // handled as a 400 by handleMalformedEscape
  }
  // Vite's dependency cache lives under a dot-directory. The dev server must
  // serve it or every React island fails to hydrate with a 404; production
  // never exposes node_modules, so the exception stays dev-only and is limited
  // to the two optimizer output directories.
  if (dev && /^\/node_modules\/\.vite\/(deps|chunks)\/[^/]+$/.test(decoded)) {
    return false;
  }
  if (!hasHiddenSegment(decoded)) return false;

  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end('Not found\n');
  return true;
}

/**
 * Install the malformed-escape guard at the front of Connect's stack.
 *
 * Astro's dev server decodes the URL in a middleware that is registered before
 * a plugin's `server.middlewares.use()` handler, so an appended handler never
 * sees `/read/%E0%A4%A` (it has already become a 500). Prepending is the only
 * hook that runs before route matching. Non-matching requests fall straight
 * through; the normal header/rewrite middleware below still runs.
 */
function prependMalformedGuard(server, dev) {
  server.middlewares.stack.unshift({
    route: '',
    handle(req, res, next) {
      // The 400 path ends the response immediately, so headers must be in
      // place first. Setting them for every request is harmless: the normal
      // middleware below writes the same values.
      applySecurityHeaders(req, res, { dev });
      if (handleMalformedEscape(req, res)) return;
      next();
    },
  });
}

function readerShellMiddleware() {
  return {
    name: 'reading-room:reader-shell',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        applySecurityHeaders(req, res, { dev: true });
        if (handleMalformedEscape(req, res)) return;
        if (denyHiddenPath(req, res, true)) return;
        rewriteReaderShell(req);
        next();
      });
      // Astro's own `configureServer` post-hook unshifts its base/trailing-slash
      // middleware to the front, and the trailing-slash decoder is what throws
      // on `%E0%A4%A`. Returning a post-hook of our own (registered after the
      // core plugin) puts the guard ahead of it.
      return () => prependMalformedGuard(server, true);
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        applySecurityHeaders(req, res, { dev: false });
        if (handleMalformedEscape(req, res)) return;
        if (denyHiddenPath(req, res, false)) return;
        rewriteReaderShell(req);
        next();
      });
      return () => prependMalformedGuard(server, false);
    },
  };
}

/** Recursively collect files under `root` (extension filter optional). */
function walk(root, predicate = () => true) {
  const found = [];
  for (const name of readdirSync(root)) {
    const absolute = path.join(root, name);
    const stat = statSync(absolute);
    if (stat.isDirectory()) found.push(...walk(absolute, predicate));
    else if (predicate(absolute)) found.push(absolute);
  }
  return found;
}

/**
 * Build hygiene (SEC-23, SEC-32):
 *   - Astro's static build also emits unreachable page-SSR chunks into
 *     `_astro/` (`AppShell.<hash>.js`, `astro.<hash>.js`, `astro/server.*`).
 *     They are not referenced by any HTML page; keeping them leaks local source
 *     paths and the SSR runtime into the deploy. Delete them after the PWA has
 *     generated `sw.js` (globIgnores keeps them out of the precache).
 *   - pdf.js ships a `//# sourceMappingURL=pdf.worker.mjs.map` comment while no
 *     map is emitted. Strip the dangling reference.
 *   - A fixture copied from `public/` and any debug script must not ship.
 *   - Fail the production build if an e2e global, a source map, a dotenv file
 *     or the repository's absolute path survives into `dist/`.
 *   - Read the configured server-only `AI_API_KEY` (a sentinel when Phase 5
 *     builds an assertion fixture) and fail if its exact value appears in any
 *     shipped file. The scan covers the whole `dist/` tree, not only the
 *     JavaScript that the e2e-hook check reads. A key shorter than 8 bytes is
 *     skipped because it would produce meaningless substring matches; real
 *     provider keys are much longer. The value is never logged.
 */
function buildHygiene({ dir, logger }) {
  const root = fileURLToPath(dir);
  const assets = path.join(root, '_astro');
  const isE2e = process.env.PUBLIC_E2E === 'true';

  let removed = 0;
  const remove = (absolute) => {
    rmSync(absolute, { recursive: true, force: true });
    removed += 1;
  };

  if (!existsSync(assets)) return;

  // The known SSR-only chunks. The 8-character hash is Vite's default; the
  // regexes intentionally do not match the live `AppShell.astro_astro_type_*`
  // client scripts.
  const orphanPattern = /^(astro|AppShell)\.[A-Za-z0-9_-]{8}\.js$/;
  const htmlFiles = walk(root, (file) => file.endsWith('.html'));
  const html = htmlFiles.map((file) => readFileSync(file, 'utf8')).join('\n');

  for (const name of readdirSync(assets)) {
    if (!orphanPattern.test(name)) continue;
    if (html.includes(name)) continue; // never delete a referenced chunk
    remove(path.join(assets, name));
  }
  rmSync(path.join(assets, 'astro'), { recursive: true, force: true });

  // Strip the dangling worker source-map comment.
  for (const file of readdirSync(assets)) {
    if (!/^pdf\.worker\..*\.mjs$/.test(file)) continue;
    const absolute = path.join(assets, file);
    const source = readFileSync(absolute, 'utf8');
    const cleaned = source.replace(/\n?\/\/# sourceMappingURL=pdf\.worker\.mjs\.map\s*$/, '\n');
    if (cleaned !== source) writeFileSync(absolute, cleaned);
  }

  // Fixtures and scratch scripts that were copied from public/.
  for (const name of readdirSync(root)) {
    if (/\.(epub|pdf)$/i.test(name) || /\.tmp\.mjs$/i.test(name) || /^\.env(\.|$)/.test(name)) {
      remove(path.join(root, name));
    }
  }

  // A configured key is a server secret. Phase 5 may pass a sentinel here to
  // assert the gate; both paths compare the exact value, never a pattern.
  const configuredKey = (process.env.AI_API_KEY ?? '').trim();
  const secret = configuredKey.length >= 8 ? Buffer.from(configuredKey, 'utf8') : null;

  const shipped = walk(root);
  const problems = [];
  for (const file of shipped) {
    const relative = path.relative(root, file);
    if (file.endsWith('.map')) problems.push(`source map: ${relative}`);
    if (/^\.env(\.|$)/.test(path.basename(file))) problems.push(`dotenv: ${relative}`);

    const bytes = readFileSync(file);
    if (secret && bytes.includes(secret)) {
      problems.push(`AI_API_KEY value in shipped file: ${relative}`);
    }

    if (!/\.(?:js|mjs|html)$/.test(file)) continue;
    const source = bytes.toString('utf8');
    // The PUBLIC_E2E=true artifact is the only build allowed to contain the
    // Playwright hooks; production must not even carry the strings.
    if (!isE2e) {
      if (/\b__rrIngest\b/.test(source)) problems.push(`__rrIngest: ${relative}`);
      if (/\b__rrReader\b/.test(source)) problems.push(`__rrReader: ${relative}`);
    }
    if (source.includes(REPO_ROOT)) {
      problems.push(`absolute build path: ${relative}`);
    }
  }

  if (problems.length > 0) {
    throw new Error(`build hygiene failed:\n  - ${problems.join('\n  - ')}`);
  }
  if (secret) {
    logger.info('build hygiene: AI_API_KEY value is not present in dist/');
  }
  logger.info(
    `build hygiene: removed ${removed} orphan artifact(s); production bundle is clean`,
  );
}

/** `astro:build:done` runs on integrations, not on the top-level config. */
function buildHygieneIntegration() {
  return {
    name: 'reading-room:build-hygiene',
    hooks: {
      'astro:build:done': buildHygiene,
    },
  };
}

// https://astro.build/config
export default defineConfig({
  // Everything is a browser: no adapter, no server routes in the default build.
  output: 'static',
  vite: {
    server: {
      // Source, plans, docs, tests and proxy must never be fetchable through
      // Vite's `/@fs/` handler, even on a LAN bind (SEC-26).
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem}',
          '**/.git/**',
          '**/package.json',
          '**/package-lock.json',
          '**/plans/**',
          '**/docs/**',
          '**/tests/**',
          '**/proxy/**',
        ],
      },
    },
    plugins: [tailwindcss(), readerShellMiddleware()],
    build: {
      // The EPUB engine is one big, lazily imported dependency. Keep it in its
      // own chunk, and give that chunk a stable name instead of the default
      // content hash. A hashed name is only safe while the document that
      // references it is alive: a deploy (or a service worker that drops old
      // precache entries) turns a later `import('epubjs')` from an open shelf
      // into a 404, which is exactly the "EPUB engine did not load" dead end.
      // Bump the filename if a future epub.js upgrade is not backward
      // compatible.
      //
      // Astro 7 builds the client through Vite's environment API and overwrites
      // the top-level output naming with its own hashed `chunkFileNames`, so the
      // override has to live on `environments.client` to take effect. The
      // environment output is merged last, after Astro's default.
      // Function form, not `{ 'epub-engine': ['epubjs'] }`: Astro wraps an
      // object manualChunks with an exact `id in manualChunks` lookup, so the
      // package name would never match a real module path.
      rolldownOptions: {
        output: {
          manualChunks(id) {
            return id.includes('/node_modules/epubjs/') ? 'epub-engine' : undefined;
          },
        },
      },
    },
    environments: {
      client: {
        build: {
          rolldownOptions: {
            output: {
              chunkFileNames(chunk) {
                if (chunk.name === 'epub-engine') return '_astro/epub-engine.js';
                return '_astro/[name].[hash].js';
              },
            },
          },
        },
      },
    },
  },
  integrations: [
    react(),
    AstroPWAIntegration({
      // Prompt, not autoUpdate: a new build waits behind an explicit
      // "Update now" banner in src/pwa.ts. Auto-activating a worker swaps the
      // shell under an open book and is a silent supply-chain step (SEC-24).
      registerType: 'prompt',
      // The manifest is a hand-written public file (public/manifest.webmanifest)
      // and is linked from AppShell.astro, so the plugin must not emit another.
      manifest: false,
      // v2 moved this out of `generateSW` to the top level. The pdf.js worker
      // (_astro/pdf.worker-*.mjs) is ~2.1 MB, over Workbox's 2 MiB default;
      // without this the build throws instead of silently skipping it.
      maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      // Registration is explicit: Astro does not inject PWA scripts.
      injectRegister: false,
      generateSW: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,woff,woff2,webmanifest}'],
        // 404 is not a valid precache entry on hosts that serve it with a 404
        // status (Workbox refuses status >= 400 and the install fails). The
        // page-SSR chunks are unreachable and are deleted after this build.
        globIgnores: [
          '404.html',
          '_astro/astro/**',
          '_astro/astro.????????.js',
          '_astro/AppShell.????????.js',
        ],
        // Must be a precached page: src/pages/read/[id].astro generates it.
        // The PWA manifest transform stores it as `read/offline` (the
        // directory URL), so the fallback must use that exact key. This is
        // also why the experimental CACHE_URLS directory handler is not
        // needed: the plugin already rewrites the HTML entry.
        navigateFallback: '/read/offline',
        // Only reader URLs may be answered with the reader shell. Without an
        // allowlist the NavigationRoute also catches `/` and `/library`
        // (including the share redirect's GET), replacing the shelf with the
        // wrong page. Those pages are in the precache and are served by the
        // precache route instead.
        navigateFallbackAllowlist: [/^\/read\//],
        // Keep dynamic endpoints out of the SPA fallback. Add future
        // `/api/*`-shaped routes here before they ship.
        navigateFallbackDenylist: [/^\/api\//],
        // `/api/*` is functional traffic, never a cacheable shell. A GET
        // navigation there must not be answered with the cached app, and the
        // explicit NetworkOnly routes (including POST /api/ai) keep fetch/XHR
        // responses out of every Workbox cache. Offline, the request therefore
        // rejects and the Ask/Selection UI shows one sentence; the precached
        // reader shell and IndexedDB books stay usable.
        runtimeCaching: [
          {
            urlPattern: /\/api\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /\/api\//,
            handler: 'NetworkOnly',
            method: 'POST',
          },
          {
            // Android TWA Web Share Target. Chrome posts the shared files
            // here; the handler stores them in Cache Storage and answers with
            // a 303 to /library, where an explicit import prompt waits. A
            // function handler is serialized into the generated worker by
            // @vite-pwa/workbox-build, so `share-target-sw.js` must stay
            // self-contained.
            urlPattern: /\/share-target$/,
            handler: shareTargetHandler,
            method: 'POST',
          },
        ],
        cleanupOutdatedCaches: true,
        // The share redirect lands on `/library?shared=…`; the page reads the
        // query from the address bar, not from the cached response. Ignoring
        // the hand-off parameters lets the precached shelf answer that
        // navigation offline instead of missing the exact URL. `app` is the
        // TWA policy marker on every launcher start; `upgrade` is the inert
        // intent the TWA guard turns into a billing notice. None of them may
        // defeat the offline shelf.
        ignoreURLParametersMatching: [
          /^utm_/,
          /^fbclid$/,
          /^app$/,
          /^shared$/,
          /^share_error$/,
          /^share_skipped$/,
          /^upgrade$/,
        ],
        // No skipWaiting: an update waits for the "Update now" banner. Claiming
        // clients is separate from activation: it lets the *already active*
        // worker (first install, or an update the reader accepted) control the
        // page without a manual reload. It cannot activate a waiting update.
        clientsClaim: true,
      },
      devOptions: {
        enabled: false,
      },
    }),
    // Last: the PWA has generated sw.js and every page has been written.
    buildHygieneIntegration(),
  ],
});
