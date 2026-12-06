/**
 * Static markup translation for Astro-rendered HTML.
 *
 * Astro output is built once and cannot re-render when the locale preference
 * changes, so the later Astro pass annotates the markup with data attributes.
 * `applyStaticTranslations` walks those attributes and rewrites the DOM in
 * place. It is idempotent: run it on boot and again after `setLocale`.
 *
 * Attribute convention (value is always a `MessageKey`):
 *
 *   <h1 data-i18n="shelf.title">Library</h1>
 *       → element.textContent = t(key)
 *
 *   <button data-i18n-aria="nav.closeSettings" aria-label="Close settings">
 *       → element.setAttribute('aria-label', t(key))
 *
 *   <abbr data-i18n-title="pdf.rotate" title="Rotate page 90 degrees">
 *       → element.setAttribute('title', t(key))
 *
 *   <input data-i18n-placeholder="artifacts.searchBookmarks"
 *          placeholder="Search bookmarks" />
 *       → element.setAttribute('placeholder', t(key))
 *
 *   <meta name="description" data-i18n-content="meta.description"
 *         content="An offline-first reading room" />
 *       → element.setAttribute('content', t(key)); the fourth attribute, for
 *         elements whose user-visible text lives in `content` (meta tags).
 *
 *   <title data-i18n="meta.defaultTitle">Sala de lectura</title>
 *       → textContent is updated like any other [data-i18n] node, and
 *         document.title follows automatically; this function also syncs it.
 *
 * Do not put `data-i18n` on an element that also has child markup you want to
 * keep — textContent replaces all of it. Use a leaf element (span) instead.
 * Do not use these attributes for strings that contain runtime data; those are
 * React components and call `useT()`.
 */
import { getLocale } from './store';
import { t } from './t';
import { localeMeta, type MessageKey } from './types';

function keyOf(element: Element, attribute: string): MessageKey | null {
  const value = element.getAttribute(attribute);
  return value ? (value as MessageKey) : null;
}

export function applyStaticTranslations(root: ParentNode = document): void {
  if (typeof document === 'undefined') return;

  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = keyOf(element, 'data-i18n');
    if (key) element.textContent = t(key);
  }

  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-aria]')) {
    const key = keyOf(element, 'data-i18n-aria');
    if (key) element.setAttribute('aria-label', t(key));
  }

  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-title]')) {
    const key = keyOf(element, 'data-i18n-title');
    if (key) element.setAttribute('title', t(key));
  }

  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-placeholder]')) {
    const key = keyOf(element, 'data-i18n-placeholder');
    if (key) element.setAttribute('placeholder', t(key));
  }

  // Fourth attribute: meta tags carry their visible string in `content`, so
  // `<meta name="description">` needs its own walk (it is not a text node).
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-content]')) {
    const key = keyOf(element, 'data-i18n-content');
    if (key) element.setAttribute('content', t(key));
  }

  // <html lang> is part of the translation contract: screen readers and the
  // browser's hyphenation/dictionary heuristics both depend on it.
  const html = document.documentElement;
  if (html) html.lang = localeMeta(getLocale()).htmlLang;

  // Keep document.title in sync even when <title> was updated by a selector
  // other than the generic walk (and when only the site name is present).
  const titleElement = document.querySelector('title');
  if (titleElement?.getAttribute('data-i18n') && titleElement.textContent) {
    document.title = titleElement.textContent;
  }
}
