/**
 * One boot path for the static (Astro) half of the UI.
 *
 * Astro output is built once, so language changes cannot re-render it. This
 * module runs on every page, resolves the stored/navigator locale first, then
 * rewrites `[data-i18n]` markup and keeps doing so on every locale change.
 *
 * Imported once from `src/pwa.ts`, which `AppShell.astro` already loads on
 * every route — so all pages share exactly one instance and one subscription.
 * `started` makes the entry point idempotent: a second call is a no-op.
 *
 * SSR: the guard below means importing this during the static build is safe.
 */
import { applyStaticTranslations } from './static-strings';
import { loadLocale, subscribeLocale } from './store';

let started = false;

export async function bootI18n(): Promise<void> {
  if (typeof document === 'undefined' || started) return;
  started = true;

  // Resolve the stored row / navigator.language *before* the first apply, so
  // the first translated frame is already in the right language.
  await loadLocale();

  // `applyStaticTranslations` is idempotent: it sets `<html lang>`, rewrites
  // the annotated nodes and syncs `document.title` from an annotated <title>.
  applyStaticTranslations();

  // The picker calls `setLocale`, which also applies; this subscription is the
  // guarantee for every other writer (settings, future code, another tab).
  subscribeLocale(() => {
    applyStaticTranslations();
  });
}
