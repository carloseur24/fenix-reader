/**
 * The one loader for epub.js.
 *
 * The engine is a lazily fetched chunk, so it can fail for reasons that have
 * nothing to do with the book: a deploy replaced the hashed asset while the
 * tab stayed open, a service worker cleaned the old precache entry, or the
 * network dropped between the shelf painting and the reader starting. The
 * chunk is built with a **stable** filename (`_astro/epub-engine.js`, see
 * astro.config.mjs), so retrying asks for a URL that still exists instead of
 * the orphaned hash the old document was compiled against.
 *
 * The loaded factory is cached for the session: the shelf, the reader and the
 * chunker share one module instance, and a second `import()` never re-fetches.
 * A failure clears the cache so the next attempt (upload or reader boot) can
 * recover without a reload.
 */
import type { EpubFactory } from './epub-types';

let pending: Promise<EpubFactory> | null = null;
let resolved: EpubFactory | null = null;

export function loadEpubEngine(): Promise<EpubFactory> {
  if (resolved) return Promise.resolve(resolved);

  if (!pending) {
    pending = importEngine()
      .then((factory) => {
        resolved = factory;
        return factory;
      })
      .catch((error: unknown) => {
        // Keep the original failure in the console: the UI sentence is a
        // translation key and says nothing about the cause (404, MIME type,
        // offline). Without this line the deploy is impossible to diagnose.
        console.warn('[epub] engine import failed', error);
        pending = null;
        throw error;
      });
  }

  return pending;
}

async function importEngine(): Promise<EpubFactory> {
  try {
    return factoryOf(await import('epubjs'));
  } catch {
    // `astro dev` rewrites this call to a URL that embeds the dependency
    // optimizer's hash (`/node_modules/.vite/deps/epubjs.js?v=…`). After the
    // optimizer re-runs (install, lockfile or cache change) that URL is a 504
    // "Outdated Optimize Dep", and optimized deps are served immutable, so
    // re-importing the same specifier can never recover: the old code needed a
    // full dev-server restart. The id endpoint re-resolves the package on the
    // server, ignoring the stale hash, so the reader recovers in place.
    // Production builds replace this branch with `false` and never ship it.
    if (import.meta.env.DEV) {
      try {
        // A variable, not a literal: Vite must not try to resolve this id at
        // build time (it only exists on the dev server) or bundle it.
        const idEndpoint = '/@id/epubjs';
        return factoryOf(await import(/* @vite-ignore */ idEndpoint));
      } catch {
        // Not the stale-dev-dep case; fall through to the bounded retry.
      }
    }
    // A module whose fetch failed is cached as failed in some browsers. One
    // retry after a short pause lets an in-flight service-worker update finish
    // and request the stable chunk again.
    await delay(250);
    return factoryOf(await import('epubjs'));
  }
}

/**
 * epub.js ships as CommonJS (`{ default: factory }`) and as ESM whose default
 * is sometimes wrapped one level deeper. Accept both shapes; anything else is
 * a broken build, not a broken book.
 */
function factoryOf(module: unknown): EpubFactory {
  const first = (module as { default?: unknown } | undefined)?.default ?? module;
  const candidate =
    typeof first === 'function'
      ? first
      : ((first as { default?: unknown } | null | undefined)?.default ?? first);
  if (typeof candidate !== 'function') {
    throw new Error('epub engine module has no default factory');
  }
  return candidate as EpubFactory;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}
