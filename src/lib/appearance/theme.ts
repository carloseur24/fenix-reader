/**
 * Theme application, persistence and the bridge the EPUB rendition needs.
 *
 * A theme is chrome-wide, not per book, so it lives in localStorage under
 * THEME_STORAGE_KEY — the same key the no-flash inline script in
 * AppShell.astro reads before the first paint. `settings['appearance']` only
 * stores typography (the frozen Appearance type has no theme field).
 *
 * The iframe does not share the parent's CSS variables. Phase 3's EpubReader
 * repaints its palette when `data-theme` changes (MutationObserver); for any
 * renderer that needs a direct hook, `applyThemeToDocument` and `onThemeChange`
 * are exported here as well.
 */
import {
  DEFAULT_THEME,
  THEMES,
  THEME_STORAGE_KEY,
  type ThemeDef,
  type ThemeId,
} from '../contracts';

export const THEME_EVENT = 'rr:themechange';

const THEME_IDS = new Set<string>(THEMES.map((theme) => theme.id));

export interface ThemeChangeDetail {
  theme: ThemeId;
}

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && THEME_IDS.has(value);
}

export function themeById(id: ThemeId): ThemeDef {
  const found = THEMES.find((theme) => theme.id === id);
  if (found) return found;

  const fallback = THEMES.find((theme) => theme.id === DEFAULT_THEME) ?? THEMES[0];
  if (!fallback) throw new Error('THEMES is empty; the frozen contracts are broken.');
  return fallback;
}

/**
 * The theme currently on screen. The `data-theme` attribute wins because that
 * is what is actually painted; localStorage is the durable choice it was
 * derived from (and the fallback if the attribute is missing). On a first run
 * the inline script has already chosen sepia, or night for a dark OS.
 */
export function readTheme(): ThemeId {
  if (typeof document === 'undefined') return DEFAULT_THEME;

  const attribute = document.documentElement.dataset.theme;
  if (isThemeId(attribute)) return attribute;

  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemeId(stored)) return stored;
  } catch {
    // Storage disabled; the attribute was the fallback and is also missing.
  }

  return DEFAULT_THEME;
}

/**
 * Apply a theme to the app: `html[data-theme]` drives tokens.css, the meta
 * theme-color keeps mobile chrome in step, and the event lets the EPUB
 * rendition repaint its own document.
 *
 * Returns the theme actually applied (invalid input falls back to the default).
 */
export function applyTheme(theme: ThemeId, options: { persist?: boolean } = {}): ThemeId {
  const resolved = isThemeId(theme) ? theme : DEFAULT_THEME;
  if (typeof document === 'undefined') return resolved;

  const definition = themeById(resolved);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.setProperty('color-scheme', definition.scheme);

  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
  }
  meta.content = definition.themeColor;

  if (options.persist !== false) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch {
      // Private mode: the theme still applies for this session.
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<ThemeChangeDetail>(THEME_EVENT, { detail: { theme: resolved } }),
    );
  }

  return resolved;
}

/** Subscribe to theme changes; returns the unsubscribe function. */
export function onThemeChange(listener: (theme: ThemeId) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handler = (event: Event) => {
    const detail = (event as CustomEvent<ThemeChangeDetail>).detail;
    if (detail && isThemeId(detail.theme)) listener(detail.theme);
  };

  window.addEventListener(THEME_EVENT, handler);
  return () => window.removeEventListener(THEME_EVENT, handler);
}

/** A tiny stylesheet for the rendition's own document. */
export function themeCss(theme: ThemeId): string {
  const definition = themeById(theme);
  return [
    `html { color-scheme: ${definition.scheme}; }`,
    `html, body { background-color: ${definition.paper}; color: ${definition.ink}; }`,
    `a { color: ${definition.accent}; }`,
    `::selection { background-color: ${definition.accent}; color: ${definition.accentInk}; }`,
    `hr, blockquote { border-color: ${definition.rule}; }`,
  ].join('\n');
}

/**
 * Paint an EPUB iframe document (or any Document) with the same palette. The
 * style element is reused, so calling this on every render is cheap.
 */
export function applyThemeToDocument(doc: Document, theme: ThemeId): ThemeId {
  const resolved = isThemeId(theme) ? theme : DEFAULT_THEME;
  if (!doc || !doc.documentElement) return resolved;

  doc.documentElement.dataset.theme = resolved;

  let style = doc.getElementById('rr-theme-colors') as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.id = 'rr-theme-colors';
    (doc.head ?? doc.documentElement).append(style);
  }
  style.textContent = themeCss(resolved);

  return resolved;
}
