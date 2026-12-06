/**
 * Locale persistence and the in-memory cache every subscriber reads.
 *
 * The choice lives in the existing `settings` store under `ui:locale`, next to
 * appearance and dictation preferences. IndexedDB is async, so a synchronous
 * mirror (`getLocale`) lets the first render paint without waiting; `loadLocale`
 * reconciles it with the stored row once on boot.
 *
 * Resolution on first run: stored row → `navigator.language` starting with
 * `es` → `'en'`. English stays the default so existing English-first flows and
 * the Playwright suite (en-US) never change language on their own.
 *
 * No browser API runs at module scope beyond a guarded `typeof navigator`
 * check, so Astro can import this during the static build.
 */
import { get, put } from '../lib/db';
import { isLocale, type Locale } from './types';

/**
 * Translate the static Astro markup already in the DOM. Imported lazily so
 * `store → static-strings → t → store` never becomes a module-init cycle.
 */
async function syncStaticMarkup(): Promise<void> {
  if (typeof document === 'undefined') return;
  const { applyStaticTranslations } = await import('./static-strings');
  applyStaticTranslations();
}

export const UI_LOCALE_KEY = 'ui:locale';

const listeners = new Set<() => void>();

function detectLocale(): Locale {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
      if (navigator.language.toLowerCase().startsWith('es')) return 'es';
    }
  } catch {
    // navigator can be a proxy in exotic embeds; English is always valid.
  }
  return 'en';
}

let current: Locale = detectLocale();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // One broken subscriber must not stop the rest from repainting.
    }
  }
}

function apply(next: Locale): void {
  if (current === next) return;
  current = next;
  emit();
}

/**
 * Read the persisted choice once and cache it. Never throws: a missing or
 * unreadable row falls back to the navigator/default decision.
 */
export async function loadLocale(): Promise<Locale> {
  try {
    const row = await get('settings', UI_LOCALE_KEY);
    if (row && isLocale(row.value)) {
      apply(row.value);
    } else {
      apply(detectLocale());
    }
  } catch {
    apply(detectLocale());
  }

  // Boot also translates the static Astro markup that is already in the DOM.
  await syncStaticMarkup();
  return current;
}

/** Synchronous cached locale. Safe during SSR: returns the detected default. */
export function getLocale(): Locale {
  return current;
}

/**
 * Persist and broadcast a new locale. The UI switches immediately; a failed
 * write is logged, not thrown, because a full private-mode quota should not
 * make the picker look broken.
 */
export async function setLocale(locale: Locale): Promise<void> {
  apply(locale);

  try {
    await put('settings', {
      key: UI_LOCALE_KEY,
      value: locale,
      updatedAt: Date.now(),
    });
  } catch (error) {
    console.warn(`[reading-room] Could not persist settings['${UI_LOCALE_KEY}'].`, error);
  }

  await syncStaticMarkup();
}

/** Subscribe to language changes. Returns an unsubscribe function. */
export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
