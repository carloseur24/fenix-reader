import { registerSW } from 'virtual:pwa-register';

// Every page loads this module from AppShell, so the i18n boot runs exactly
// once per document: resolve the locale, translate static markup, subscribe.
// The marketing landing renders its own copy per URL and sets
// `data-i18n-scope="off"`, so a stored app locale cannot rewrite the page.
import { bootI18n } from './i18n/boot';

if (
  typeof document !== 'undefined' &&
  document.documentElement.dataset.i18nScope !== 'off'
) {
  void bootI18n();
}

/**
 * Test-only window hooks. `src/lib/e2e.ts` is a separate module so Vite can
 * tree-shake it out of a production build: the condition is evaluated at build
 * time (`DEV` is false and `PUBLIC_E2E` is unset), which removes the dynamic
 * import and the `__rrReader` / `__rrIngest` strings with it. Playwright runs
 * against an artifact built with `PUBLIC_E2E=true` (see `test:e2e`).
 */
if (import.meta.env.DEV || import.meta.env.PUBLIC_E2E === 'true') {
  void import('./lib/e2e');
}

/**
 * Service worker update policy: **prompt**, not auto-activation.
 *
 * The generated worker no longer calls `skipWaiting()` / `clientsClaim()`; a
 * new build waits until the reader accepts it. That avoids swapping the app
 * shell under an open book and makes a deploy a user-visible decision. The
 * banner is created here (vanilla DOM) because AppShell is static markup and
 * the PWA module is the only script guaranteed on every page.
 *
 * `/api/*` is deliberately outside the precache and the navigation fallback:
 * `astro.config.mjs` adds NetworkOnly routes (including POST) and keeps the
 * path in `navigateFallbackDenylist`. An offline hosted request therefore
 * rejects instead of receiving a cached HTML shell, and Ask/Selection show the
 * one-sentence offline state while the reader keeps working.
 */
const UPDATE_BANNER_ID = 'pwa-update-banner';

function copy() {
  const spanish = document.documentElement.lang.toLowerCase().startsWith('es');
  return spanish
    ? { title: 'Hay una versión nueva.', update: 'Actualizar', later: 'Más tarde' }
    : { title: 'A new version is ready.', update: 'Update now', later: 'Later' };
}

function showUpdateBanner(onUpdate: () => void): void {
  if (typeof document === 'undefined' || document.getElementById(UPDATE_BANNER_ID)) return;

  const strings = copy();
  const banner = document.createElement('div');
  banner.id = UPDATE_BANNER_ID;
  banner.dataset.pwaUpdate = 'ready';
  banner.setAttribute('role', 'status');
  // Theme tokens live in `src/styles/tokens.css`: `--paper` / `--paper-sunk`
  // for surfaces, `--ink` for text and `--rule` for hairlines. Using those
  // names (instead of invented ones with light fallbacks) is what keeps the
  // banner legible in sepia, paper and night alike.
  banner.style.cssText = [
    'position:fixed',
    'inset-block-end:calc(1rem + env(safe-area-inset-bottom, 0px))',
    'inset-inline:1rem',
    'z-index:2147483000',
    'display:flex',
    'gap:.75rem',
    'align-items:center',
    'justify-content:space-between',
    'padding:.75rem 1rem',
    'border:1px solid var(--rule, #d9d1c1)',
    'border-radius:0',
    'background:var(--paper-sunk, #ede7da)',
    'color:var(--ink, #071836)',
    'box-shadow:var(--shadow-sheet, 0 6px 24px rgb(0 0 0 / 18%))',
    'font:inherit',
  ].join(';');

  const label = document.createElement('p');
  label.textContent = strings.title;
  label.style.cssText = 'margin:0;font-size:.9rem';

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:.5rem;flex-shrink:0';

  const update = document.createElement('button');
  update.type = 'button';
  update.textContent = strings.update;
  update.dataset.pwaUpdateAccept = '';
  update.style.cssText =
    'border:0;border-radius:0;padding:.4rem .7rem;font:inherit;font-weight:600;cursor:pointer;background:var(--ink, #071836);color:var(--paper, #f6f2e9)';
  update.addEventListener('click', () => {
    update.disabled = true;
    update.textContent = '…';
    onUpdate();
  });

  const later = document.createElement('button');
  later.type = 'button';
  later.textContent = strings.later;
  later.style.cssText =
    'border:0;border-radius:0;padding:.4rem .7rem;font:inherit;cursor:pointer;background:transparent;color:inherit';
  later.addEventListener('click', () => banner.remove());

  actions.append(update, later);
  banner.append(label, actions);
  document.body.append(banner);
}

/**
 * Registration is immediate so the first visit installs the shell. The returned
 * function sends SKIP_WAITING to the waiting worker; the registrar reloads once
 * it takes control.
 */
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    showUpdateBanner(() => {
      void updateSW();
    });
  },
});
