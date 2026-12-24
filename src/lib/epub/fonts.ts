/**
 * Everything injected into an EPUB rendition document.
 *
 * The rendition runs in an iframe: parent CSS does not cascade into it, and
 * fonts loaded by the shelf are invisible there unless the document links the
 * reader stylesheet by an absolute URL. `/reader-fonts.css` is owned by the
 * appearance phase; if it is missing the browser ignores the 404 and the
 * declared font stack falls back to Georgia. The reader must never depend on
 * that file existing.
 *
 * Do not put @font-face rules here. One stylesheet, one owner.
 */
import { FONTS, type Appearance } from '../contracts';
import { effectiveFontSize } from '../appearance/resolve';
import type { EpubContents } from './epub-types';

export const READER_FONTS_HREF = '/reader-fonts.css';
export const READER_VIEWPORT = 'width=device-width, initial-scale=1';

/* ------------------------------------------------------------------ */
/* Section sanitisation                                                */
/* ------------------------------------------------------------------ */

/**
 * The reader iframe is `allow-same-origin` only: book scripts cannot run.
 * Sanitisation is the second lock, because a remote `<img>`, stylesheet or
 * iframe still leaks the reader's IP and reading time even without scripts.
 *
 * Allowed URL forms are exactly the ones a local archive needs:
 *   - `#fragment` links inside the section;
 *   - `blob:` URLs minted by epub.js for archive resources;
 *   - `data:` payloads already inline in the book;
 *   - relative archive paths.
 *
 * Everything else (http, https, protocol-relative `//`, javascript:, file:,
 * mailto:) is external and is removed from the attribute. A leading `/` is
 * also refused: the rendition's `<base>` is the archive blob URL, so a
 * root-relative path escapes the archive and becomes a same-origin request to
 * this app (`/etc/passwd`, `/read/...`). `..` segments are refused for the same
 * reason the URL parser collapses them before the request is made.
 */
export function isAllowedEpubUrl(value: string): boolean {
  const raw = value.trim();
  if (!raw) return true;
  // Browsers treat backslashes in special URLs as slashes, and CSS escapes
  // use them to hide a scheme (`url(\68 ttps://…)`). Archive paths never need
  // a backslash, so reject the whole form.
  if (raw.includes('\\')) return false;

  // Scheme checks must see through control characters and whitespace tricks
  // such as `java\nscript:`.
  const normalized = raw.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  if (normalized.startsWith('#')) return true;
  if (normalized.startsWith('blob:') || normalized.startsWith('data:')) return true;
  if (normalized.startsWith('//')) return false; // protocol-relative = external
  if (normalized.startsWith('/')) return false; // app-origin escape, not archive-relative
  if (/^[a-z][a-z0-9+.-]*:/.test(normalized)) return false; // any scheme

  // The URL parser decodes percent escapes before it resolves dot segments,
  // so `%2e%2e%2f` is just `../`. Decode once and reject every parent segment.
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return false; // malformed escapes belong to no archive path
  }
  if (decoded.includes('\\')) return false;
  if (decoded.split('/').some((segment) => segment === '..')) return false;

  return true; // relative archive path
}

/** True when a value is a CSS `url()`/quoted URL carrying a scheme. */
function hasExternalScheme(value: string): boolean {
  const normalized = value.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  return /^[a-z][a-z0-9+.-]*:/.test(normalized);
}

/** Split a CSS function body on top-level commas only. */
function splitCssCandidates(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    else if (char === ',' && depth === 0) {
      parts.push(body.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}

/**
 * Neutralise the URLs inside CSS image functions that do not use `url()`:
 * `image-set("https://…" 1x)`, `-webkit-image-set(…)` and `image("https://…")`.
 * Local candidates (archive-relative, blob:, data:) are kept. A nested
 * `image()`/`image-set()` is rewritten first, so wrapping a remote URL in
 * another image function does not bypass the check.
 */
function sanitizeImageFunction(name: string, body: string): string {
  const lower = name.toLowerCase();
  const nested = sanitizeCssImageFunctions(body);

  if (lower === 'image') {
    const trimmed = nested.trim();
    const quoted = /^(['"])([\s\S]*)\1$/.exec(trimmed)?.[2];
    if (quoted !== undefined) {
      return isAllowedEpubUrl(quoted) ? `${name}(${nested})` : 'none';
    }
    if (hasExternalScheme(trimmed)) return 'none';
    return `${name}(${nested})`;
  }

  const candidates = splitCssCandidates(nested)
    .map((candidate) => candidate.trim())
    .filter(Boolean)
    .filter((candidate) => {
      const quoted = /^(['"])([\s\S]*?)\1/.exec(candidate)?.[2];
      if (quoted !== undefined) return isAllowedEpubUrl(quoted);
      if (hasExternalScheme(candidate)) return false;
      return true;
    });
  return candidates.length > 0 ? `${name}(${candidates.join(', ')})` : 'none';
}

/** Find the `)` that closes the `(` at `open`, respecting quotes and nesting. */
function findClosingParen(css: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let index = open; index < css.length; index += 1) {
    const char = css[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * Walk the stylesheet and rewrite `image-set()` / `image()` bodies. These
 * functions can carry a bare quoted URL, which the `url()` pass never sees.
 * The scan is parenthesis-aware so `image-set(url(…), "…")` is handled and an
 * unterminated function is neutralised instead of leaking the rest of the
 * declaration.
 */
function sanitizeCssImageFunctions(css: string): string {
  const pattern = /(^|[^-\w])(-webkit-image-set|image-set|image)\s*\(/gi;
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(css))) {
    const start = match.index + match[1].length;
    const open = match.index + match[0].length - 1;
    const close = findClosingParen(css, open);
    if (close < 0) {
      out += css.slice(last, start) + 'none';
      return out;
    }
    out +=
      css.slice(last, start) +
      sanitizeImageFunction(match[2], css.slice(open + 1, close));
    last = close + 1;
    pattern.lastIndex = last;
  }
  return out + css.slice(last);
}

/** Remove `@import`, external `url()` and image-function URLs from CSS. */
export function sanitizeEpubCss(css: string): string {
  if (!css) return '';
  let out = css.replace(/@import[\s\S]*?(?:;|$)/gi, '');
  out = out.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, _quote: string, url: string) =>
    isAllowedEpubUrl(url) ? match : 'none',
  );
  out = sanitizeCssImageFunctions(out);
  // Legacy script vectors that can survive in CSS in old engines.
  out = out.replace(/expression\s*\(/gi, 'invalid(');
  out = out.replace(/-moz-binding\s*:[^;]*/gi, '');
  out = out.replace(/behavior\s*:[^;]*/gi, '');
  return out;
}

/**
 * Sanitise a value that may be an SVG paint server (`fill="url(http://…)"`)
 * or a plain URL used as a CSS value (`cursor="https://…"`).
 */
function sanitizePaintValue(value: string): string {
  const cleaned = sanitizeEpubCss(value);
  if (!cleaned.trim()) return '';
  if (cleaned.trim().toLowerCase() === 'none') return '';
  // A bare external URL is not a valid paint, but old engines accept it in
  // some presentation attributes. Only keep a scheme the archive may use.
  if (!/url\s*\(/i.test(cleaned) && hasExternalScheme(cleaned) && !isAllowedEpubUrl(cleaned)) {
    return '';
  }
  return cleaned;
}

/** Build the safe value for an SVG animation attribute (`to`, `values`, …). */
function sanitizeAnimationValue(value: string): string | null {
  const parts = value
    .split(';')
    .map((part) => part.trim())
    .map((part) => sanitizePaintValue(part))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(';') : null;
}

// `<base>` is kept: epub.js sets it to the section's blob URL so relative
// images/css resolve to the archive. Its href still goes through the URL
// filter, so an external base is stripped.
const BLOCKED_ELEMENTS = 'script, iframe, frame, frameset, object, embed, applet, portal, form';
const URL_ATTRIBUTES = new Set([
  'src',
  'href',
  'xlink:href',
  'poster',
  'data',
  'action',
  'formaction',
  'background',
  'longdesc',
  'ping',
]);
const NON_FETCHING_LINK_RELS = new Set([
  'import',
  'preload',
  'prefetch',
  'dns-prefetch',
  'preconnect',
  'modulepreload',
]);
/** SVG presentation attributes that accept a `url(...)` paint server. */
const SVG_PAINT_ATTRIBUTES = new Set([
  'fill',
  'stroke',
  'filter',
  'mask',
  'clip-path',
  'marker',
  'marker-start',
  'marker-mid',
  'marker-end',
  'cursor',
]);
/** Animation elements can rewrite an attribute after the first sanitise pass. */
const SVG_ANIMATION_ELEMENTS = new Set([
  'set',
  'animate',
  'animatemotion',
  'animatetransform',
  'animatecolor',
  'discard',
]);
const SVG_ANIMATION_VALUE_ATTRIBUTES = new Set(['to', 'from', 'by', 'values']);

function isDataUrl(value: string): boolean {
  return value.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase().startsWith('data:');
}

function isBlobUrl(value: string): boolean {
  return value.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase().startsWith('blob:');
}

function sanitizeSrcset(element: Element, value: string): void {
  const kept = value
    .split(',')
    .map((candidate) => candidate.trim())
    .filter(Boolean)
    .filter((candidate) => {
      const url = candidate.split(/\s+/)[0] ?? '';
      return isAllowedEpubUrl(url);
    });
  if (kept.length > 0) element.setAttribute('srcset', kept.join(', '));
  else element.removeAttribute('srcset');
}

/**
 * Sanitise a live section document in place. Runs before serialisation and
 * again on the rendered document, so every path into the iframe is covered.
 */
export function sanitizeEpubDocument(doc: Document): void {
  doc.querySelectorAll(BLOCKED_ELEMENTS).forEach((element) => element.remove());

  for (const meta of Array.from(doc.querySelectorAll('meta'))) {
    const equiv = (meta.getAttribute('http-equiv') ?? '').trim().toLowerCase();
    if (equiv === 'refresh' || equiv === 'set-cookie') meta.remove();
  }

  for (const link of Array.from(doc.querySelectorAll('link'))) {
    const rels = (link.getAttribute('rel') ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (rels.some((rel) => NON_FETCHING_LINK_RELS.has(rel))) {
      link.remove();
      continue;
    }
    // A `data:text/css` stylesheet bypasses the url()/@import filter because
    // the bytes never pass through `sanitizeEpubCss`. An inline payload is
    // never allowed.
    if (rels.includes('stylesheet') && isDataUrl(link.getAttribute('href') ?? '')) {
      link.remove();
      continue;
    }
    // epub.js resolves an archive stylesheet to a `blob:` URL by string
    // substitution; its bytes never pass through `sanitizeEpubCss`, so an
    // external `@import`/`url()` inside the archive CSS would be fetched. The
    // blob cannot be inspected synchronously here, so drop the link entirely:
    // book-provided typography is lost, but the reader shell/typography CSS
    // still applies and the CSP remains the network backstop. Rewriting the
    // blob into sanitised `<style>` would need an async prefetch before the
    // section is serialised; that is a larger change than this guard.
    if (rels.includes('stylesheet') && isBlobUrl(link.getAttribute('href') ?? '')) {
      link.remove();
    }
  }

  for (const element of Array.from(doc.querySelectorAll('*'))) {
    const localName = element.localName?.toLowerCase() ?? '';
    const isAnimation = SVG_ANIMATION_ELEMENTS.has(localName);
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on')) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (name === 'srcset') {
        sanitizeSrcset(element, attribute.value);
        continue;
      }
      if (name === 'ping') {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (SVG_PAINT_ATTRIBUTES.has(name)) {
        const paint = sanitizePaintValue(attribute.value);
        if (paint) element.setAttribute(attribute.name, paint);
        else element.removeAttribute(attribute.name);
        continue;
      }
      if (isAnimation && SVG_ANIMATION_VALUE_ATTRIBUTES.has(name)) {
        const values = sanitizeAnimationValue(attribute.value);
        if (values !== null) element.setAttribute(attribute.name, values);
        else element.removeAttribute(attribute.name);
        continue;
      }
      if (URL_ATTRIBUTES.has(name) && !isAllowedEpubUrl(attribute.value)) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (name === 'style') {
        const css = sanitizeEpubCss(attribute.value);
        if (css.trim()) element.setAttribute('style', css);
        else element.removeAttribute('style');
      }
    }
  }

  for (const style of Array.from(doc.querySelectorAll('style'))) {
    style.textContent = sanitizeEpubCss(style.textContent ?? '');
  }
}

/**
 * Sanitise the serialised section string epub.js is about to hand to the
 * iframe. `spine.hooks.serialize` runs after the section is parsed and
 * serialised but before the iframe is written, which is the only moment that
 * guarantees no remote resource is requested on first paint.
 */
export function sanitizeEpubSectionHtml(html: string): string {
  // No DOM means no way to prove the section is clean. The reader only calls
  // this in a browser; failing closed is safer than returning unparsed XHTML.
  if (typeof DOMParser === 'undefined') return '';
  const parser = new DOMParser();
  let doc: Document | null = null;
  try {
    doc = parser.parseFromString(html, 'application/xhtml+xml');
    if (!doc || doc.querySelector('parsererror')) doc = null;
  } catch {
    doc = null;
  }
  if (!doc) {
    // A fragment that is valid HTML but not namespaced XHTML.
    try {
      doc = parser.parseFromString(`<html><body>${html}</body></html>`, 'text/html');
    } catch {
      return '';
    }
  }
  try {
    sanitizeEpubDocument(doc);
    if (typeof XMLSerializer !== 'undefined') {
      return new XMLSerializer().serializeToString(doc);
    }
    return doc.documentElement?.outerHTML ?? '';
  } catch {
    return '';
  }
}

/**
 * A web font is not allowed to gate the first paint. 700 ms is long enough for
 * a same-origin face on a phone and short enough that a font which never
 * arrives costs the reader less than a second.
 */
export const FIRST_PAINT_FONT_TIMEOUT_MS = 700;
/** Post-paint settle: catches the face that lands just after the first page. */
export const FONT_SETTLE_TIMEOUT_MS = 2000;

export interface ReaderPalette {
  paper: string;
  ink: string;
  inkSoft: string;
  rule: string;
  accent: string;
  /** Accent hue for text (gold `--accent` is ~2:1 on paper). */
  accentText: string;
  /** Ink that clears AA on an accent-coloured surface (the karaoke word). */
  accentInk: string;
  /** Drives the highlight blend mode inside the iframe. */
  scheme: 'light' | 'dark';
}

const FALLBACK_PALETTE: ReaderPalette = {
  paper: '#FAF6EC',
  ink: '#2A2620',
  inkSoft: '#6B6457',
  rule: 'rgba(42, 38, 32, 0.16)',
  accent: '#D9B15F',
  accentText: '#7A5C16',
  accentInk: '#071836',
  scheme: 'light',
};

/** Read the active theme tokens from the app root. */
export function readReaderPalette(): ReaderPalette {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return FALLBACK_PALETTE;
  }
  try {
    const styles = getComputedStyle(document.documentElement);
    const read = (variable: string, fallback: string): string =>
      styles.getPropertyValue(variable).trim() || fallback;
    return {
      paper: read('--paper', FALLBACK_PALETTE.paper),
      ink: read('--ink', FALLBACK_PALETTE.ink),
      inkSoft: read('--ink-soft', FALLBACK_PALETTE.inkSoft),
      rule: read('--rule', FALLBACK_PALETTE.rule),
      accent: read('--accent', FALLBACK_PALETTE.accent),
      accentText: read('--accent-text', FALLBACK_PALETTE.accentText),
      accentInk: read('--accent-ink', FALLBACK_PALETTE.accentInk),
      scheme: document.documentElement.dataset.theme === 'night' ? 'dark' : 'light',
    };
  } catch {
    return FALLBACK_PALETTE;
  }
}

function ensureStyle(doc: Document, id: string): HTMLStyleElement {
  const existing = doc.getElementById(id);
  if (existing && existing.tagName.toLowerCase() === 'style') {
    return existing as HTMLStyleElement;
  }
  const style = doc.createElement('style');
  style.id = id;
  // `type` is required by strict XHTML parsers, harmless otherwise.
  style.setAttribute('type', 'text/css');
  (doc.head ?? doc.documentElement).appendChild(style);
  return style;
}

/**
 * Runs for every section document, before it is shown. Idempotent: epub.js
 * reuses iframe documents on resize and on back/forward within the book.
 */
export function installReaderShell(contents: EpubContents): void {
  const doc = contents.document;
  if (!doc) return;

  // epub.js creates `sandbox="allow-same-origin"`. Enforce the exact value
  // here as well. NEVER add `allow-scripts`: script execution combined with
  // `allow-same-origin` would let book content act as this origin.
  const frame = doc.defaultView?.frameElement as HTMLIFrameElement | null;
  if (frame) {
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-same-origin');
  }

  const head = doc.head ?? doc.documentElement;
  if (!head) return;

  let viewport = doc.querySelector('meta[name="viewport"]');
  if (!viewport) {
    viewport = doc.createElement('meta');
    viewport.setAttribute('name', 'viewport');
    head.appendChild(viewport);
  }
  viewport.setAttribute('content', READER_VIEWPORT);

  if (!doc.querySelector('link[data-rr-reader-fonts]')) {
    const link = doc.createElement('link');
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', READER_FONTS_HREF);
    link.setAttribute('data-rr-reader-fonts', '');
    head.appendChild(link);
  }

  if (!doc.getElementById('rr-reader-base')) {
    const base = ensureStyle(doc, 'rr-reader-base');
    base.textContent = `
      html { background-color: transparent !important; }
      body {
        margin: 0 !important;
        padding: 0 !important;
        -webkit-text-size-adjust: 100%;
        touch-action: pan-y;
      }
      img, video { max-width: 100% !important; height: auto !important; }
      table { max-width: 100% !important; }
    `;
  }

  applyReaderPalette(contents, readReaderPalette());
}

/** Repaint an already-rendered document when the app theme changes. */
export function applyReaderPalette(contents: EpubContents, palette: ReaderPalette): void {
  const doc = contents.document;
  if (!doc?.head && !doc?.documentElement) return;

  const style = ensureStyle(doc, 'rr-reader-palette');
  style.textContent = `
    html { background-color: ${palette.paper} !important; }
    body { background-color: ${palette.paper} !important; color: ${palette.ink} !important; }
    a, a:visited { color: ${palette.accentText} !important; }
    hr { border-color: ${palette.rule} !important; }
    blockquote { border-color: ${palette.rule} !important; color: ${palette.inkSoft} !important; }
    ::selection { background: ${palette.accent} !important; color: ${palette.paper} !important; }
    /* epub.js highlights live inside this document. Multiply tints dark ink
       on paper; screen keeps light ink readable on night paper. The parent
       reader.css carries the same rule for any non-iframe use. */
    .rr-hl { mix-blend-mode: ${palette.scheme === 'dark' ? 'screen' : 'multiply'}; }
    /* Transient karaoke word from the Listen caption. Gold + accent-ink keeps
       the word readable on every theme; the mark sits on the band's inverse
       surface, not on the page. */
    .rr-tts-word {
      background-color: ${palette.accent} !important;
      color: ${palette.accentInk} !important;
      border-radius: 2px;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
      transition: background-color 120ms ease-out;
    }
    @media (prefers-reduced-motion: reduce) {
      .rr-tts-word { transition: none !important; }
    }
  `;
}

/* ------------------------------------------------------------------ */
/* Transient speech highlight (Listen caption)                         */
/* ------------------------------------------------------------------ */

/**
 * The caption's word/sentence range, structurally. It intentionally mirrors
 * `SpeechBoundary` instead of importing the TTS module: this file only needs
 * four fields and must stay usable from the reader alone.
 */
export interface SpeechHighlightRange {
  sentence: string;
  charIndex: number;
  charLength: number;
  word: string;
}

const TTS_HIGHLIGHT_SELECTOR = '[data-rr-tts-word]';
const TTS_HIGHLIGHT_CLASS = 'rr-tts-word';
const TTS_SKIP_SELECTOR = 'script, style, noscript';
/** Same block vocabulary `elementText` separates in `getChapterText`. */
const TTS_BLOCK_SELECTOR =
  'p, div, li, blockquote, h1, h2, h3, h4, h5, h6, tr, td, th, section, article, ' +
  'header, footer, figcaption, dd, dt, pre';

interface HighlightPoint {
  node: Text;
  offset: number;
}

function isIgnoredChar(char: string): boolean {
  return char === '\u00ad' || /[\u200b-\u200d\u2060\ufeff]/.test(char);
}

function blockOf(element: Element | null, fallback: Element): Element {
  if (!element) return fallback;
  try {
    return element.closest(TTS_BLOCK_SELECTOR) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Flatten the rendered section into the same reading order `getChapterText`
 * uses: whitespace collapsed, block boundaries separated by one space, soft
 * hyphens and zero-width marks dropped. Every output character remembers the
 * text node and offset it came from, so a match can be painted.
 */
function buildHighlightIndex(
  doc: Document,
): { text: string; points: HighlightPoint[] } | null {
  const body = doc.body;
  if (!body || typeof doc.createTreeWalker !== 'function') return null;

  const walker = doc.createTreeWalker(body, 4); // NodeFilter.SHOW_TEXT
  const points: HighlightPoint[] = [];
  let text = '';
  let lastBlock: Element = body;

  const append = (char: string, node: Text, offset: number): void => {
    text += char;
    points.push({ node, offset });
  };

  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    const parent = node.parentElement;
    const value = node.data;
    current = walker.nextNode();

    if (!parent || !value) continue;
    try {
      if (parent.closest(TTS_SKIP_SELECTOR)) continue;
    } catch {
      continue;
    }

    const block = blockOf(parent, body);
    if (text.length > 0 && block !== lastBlock && !text.endsWith(' ')) {
      // `elementText` inserts a space after every block element; reproduce it
      // so `<p>one</p><p>two</p>` matches "one two", not "onetwo".
      append(' ', node, 0);
    }
    lastBlock = block;

    const previous = node.previousSibling;
    if (
      !text.endsWith(' ') &&
      previous &&
      previous.nodeType === 1 &&
      (previous as Element).localName === 'br'
    ) {
      append(' ', node, 0);
    }

    for (let offset = 0; offset < value.length; offset += 1) {
      const char = value[offset];
      if (isIgnoredChar(char)) continue;
      if (/\s/.test(char)) {
        if (text.length > 0 && !text.endsWith(' ')) append(' ', node, offset);
        continue;
      }
      append(char, node, offset);
    }
  }

  while (text.endsWith(' ')) {
    text = text.slice(0, -1);
    points.pop();
  }

  return text && points.length === text.length ? { text, points } : null;
}

/** Split one text node and wrap the selected slice in the transient span. */
function wrapHighlightSlice(doc: Document, node: Text, from: number, to: number): boolean {
  const parent = node.parentNode;
  const data = node.data;
  if (!parent || from < 0 || to > data.length || to <= from) return false;

  const picked = data.slice(from, to);
  if (!picked.trim()) return false;

  const span = doc.createElement('span');
  span.className = TTS_HIGHLIGHT_CLASS;
  span.setAttribute('data-rr-tts-word', '');
  span.textContent = picked;

  const tail = data.slice(to);
  node.data = data.slice(0, from);
  parent.insertBefore(span, node.nextSibling);
  if (tail) parent.insertBefore(doc.createTextNode(tail), span.nextSibling);
  return true;
}

/** Remove the transient mark, restoring the original text nodes. */
export function clearSpeechHighlight(doc: Document | null | undefined): void {
  if (!doc) return;
  try {
    for (const span of Array.from(doc.querySelectorAll(TTS_HIGHLIGHT_SELECTOR))) {
      const parent = span.parentNode;
      if (!parent) continue;
      parent.replaceChild(doc.createTextNode(span.textContent ?? ''), span);
      parent.normalize();
    }
  } catch {
    // A detached iframe or a document being replaced has nothing to clean.
  }
}

/**
 * Best-effort in-text karaoke mark for the current section.
 *
 * The sentence is searched first, then the word inside it, then the whole
 * sentence. The mark is only painted when the matched range lives in a single
 * text node: a word broken by inline markup (`<em>`, a link) is a silent
 * fallback to the caption band, exactly like a missing section or a detached
 * window. Never throws, never persists and never touches the note bridge.
 *
 * Returns true when a mark was painted.
 */
export function paintSpeechHighlight(
  doc: Document | null | undefined,
  boundary: SpeechHighlightRange | null | undefined,
): boolean {
  if (!doc || !boundary) return false;

  try {
    // Do not fight a live selection: the reader may be selecting while the
    // voice keeps reading. Keep any existing mark as-is (removing the span
    // could collapse the selection) and let the band carry the sentence.
    const selection = doc.getSelection?.() ?? null;
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) return false;

    clearSpeechHighlight(doc);

    const sentence = typeof boundary.sentence === 'string' ? boundary.sentence.trim() : '';
    const word = typeof boundary.word === 'string' ? boundary.word.trim() : '';
    if (!sentence && !word) return false;

    const index = buildHighlightIndex(doc);
    if (!index) return false;

    const sentenceAt = sentence ? index.text.indexOf(sentence) : -1;
    let start = -1;
    let length = 0;

    if (sentenceAt >= 0 && word) {
      const charIndex = Number.isFinite(boundary.charIndex)
        ? Math.max(0, Math.floor(boundary.charIndex))
        : -1;
      const charLength = Number.isFinite(boundary.charLength)
        ? Math.max(0, Math.floor(boundary.charLength))
        : 0;
      if (charIndex >= 0 && charLength > 0 && charIndex + charLength <= sentence.length) {
        start = sentenceAt + charIndex;
        length = charLength;
      } else {
        const within = sentence.indexOf(word);
        if (within >= 0) {
          start = sentenceAt + within;
          length = word.length;
        }
      }
    }

    if (start < 0 && word) {
      const wordAt = index.text.indexOf(word);
      if (wordAt >= 0) {
        start = wordAt;
        length = word.length;
      }
    }

    if (start < 0 && sentenceAt >= 0) {
      start = sentenceAt;
      length = sentence.length;
    }

    if (start < 0 || length <= 0 || start + length > index.text.length) return false;

    const first = index.points[start];
    const last = index.points[start + length - 1];
    if (!first || !last || first.node !== last.node) return false;

    const from = Math.min(first.offset, last.offset);
    const to = Math.max(first.offset, last.offset) + 1;
    return wrapHighlightSlice(doc, first.node, from, to);
  } catch {
    return false;
  }
}

/**
 * Typography rules for the current `Appearance`.
 *
 * Written as a stylesheet string, not via `rendition.themes.default`, because
 * themes append an `insertRule` per change: dragging a size slider would grow
 * the stylesheet without bound. A single replaced style element is enough and
 * is exactly what the appearance phase wants to drive through the handle.
 *
 * Horizontal margins are not set here on purpose. epub.js owns the body
 * padding that makes its columns line up (and reasserts it as inline
 * `!important` on every layout), so the reader frames the rendition itself and
 * gives the iframe a slightly narrower box for narrow/medium/wide.
 */
export function appearanceCss(appearance: Appearance): string {
  const font = FONTS.find((candidate) => candidate.id === appearance.font) ?? FONTS[0];
  // Zoom is a multiplier on the base size: EPUB has no bitmap to scale, so the
  // percentage reaches the page as a different font size. The cap keeps a
  // 400 % page from turning into a few giant letters; the zoom ladder is shared
  // with PDF, so the two readers show the same percentages.
  const size = Math.min(120, Math.max(6, effectiveFontSize(appearance)));
  const lineHeight = Math.min(2.5, Math.max(1, Number(appearance.lineHeight) || 1.6));
  const align = appearance.justify ? 'justify' : 'left';

  return `
    body {
      font-family: ${font.stack} !important;
      font-size: ${size}px !important;
      line-height: ${lineHeight} !important;
      text-align: left !important;
      margin: 0 !important;
      overflow-wrap: break-word;
    }
    p, li, dd, dt, blockquote, td, th {
      font-family: inherit !important;
      line-height: inherit !important;
      text-align: ${align} !important;
    }
    img, video { max-width: 100% !important; height: auto !important; }
    a { color: inherit; overflow-wrap: anywhere; }

    /* Markdown vocabulary. The generated Markdown EPUB carries its own
       OEBPS/style.css and inline-styles the inline-code pill and task items,
       but the reader drops book stylesheets before paint (see
       sanitizeEpubDocument), so fenced code, tables and quotes need reader
       rules. Everything below is relative to the appearance font size and uses
       neutral alpha tints, which keeps paper/sepia/night contrast intact and
       leaves the appearance panel in charge of type size, family and line
       height. */
    pre, code, kbd, samp {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas,
        "Liberation Mono", monospace !important;
      font-variant-ligatures: none;
    }
    /* The pill itself is inline-styled by the Markdown core; the size stays
       relative so the appearance panel still scales it. */
    code, kbd, samp {
      font-size: 0.88em !important;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    pre {
      box-sizing: border-box;
      max-width: 100% !important;
      margin: 1em 0 !important;
      padding: 0.75em 0.85em !important;
      border: 1px solid rgba(128, 128, 128, 0.32);
      border-radius: 4px;
      background: rgba(128, 128, 128, 0.12);
      font-size: 0.9em !important;
      line-height: 1.45 !important;
      text-align: left !important;
      /* Scroll a long code line inside the block instead of widening the
         page. The pre is the scroll container, so horizontal touch panning
         starts here even though the reader shell gives body pan-y. */
      white-space: pre !important;
      overflow-x: auto !important;
      overflow-wrap: normal !important;
      word-break: normal !important;
      touch-action: pan-x pan-y;
      -webkit-overflow-scrolling: touch;
    }
    pre code, pre kbd, pre samp {
      display: inline;
      padding: 0 !important;
      border: 0 !important;
      background: none !important;
      font-size: 1em !important;
      white-space: inherit !important;
      overflow-wrap: normal !important;
      word-break: normal !important;
    }
    table {
      box-sizing: border-box;
      width: 100% !important;
      max-width: 100% !important;
      margin: 1em 0 !important;
      border-collapse: collapse;
      font-size: 0.94em !important;
    }
    th, td {
      padding: 0.35em 0.5em !important;
      border: 1px solid rgba(128, 128, 128, 0.4) !important;
      vertical-align: top;
      overflow-wrap: anywhere;
    }
    th { font-weight: 600 !important; }
    blockquote {
      margin: 1em 0 !important;
      padding-left: 0.9em !important;
      /* Width/style only: applyReaderPalette owns the rule colour so the
         three themes stay in control of the quote's contrast. */
      border-left: 3px solid;
    }
  `;
}

/** Apply (or refresh) typography in one rendition document. */
export function applyReaderAppearance(contents: EpubContents, css: string): void {
  const doc = contents.document;
  if (!doc?.head && !doc?.documentElement) return;
  const style = ensureStyle(doc, 'rr-reader-appearance');
  if (style.textContent !== css) style.textContent = css;
}

/**
 * Wait until the selected reading face is ready in the parent document.
 *
 * The iframe links `/reader-fonts.css`, but that stylesheet is fetched when the
 * section mounts. Without this wait the first display paginates with Georgia,
 * the real face lands a moment later, and the page boundaries shift — which is
 * exactly how a saved CFI comes back on a different page after a reload.
 * Bounded: a font that never loads must not keep a book closed. The first paint
 * passes `FIRST_PAINT_FONT_TIMEOUT_MS`; the settle pass after the page is
 * visible uses `FONT_SETTLE_TIMEOUT_MS`.
 */
export async function waitForReaderFont(
  appearance: Appearance,
  timeoutMs = 5000,
): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const font = FONTS.find((candidate) => candidate.id === appearance.font) ?? FONTS[0];
  if (!font) return;
  const size = effectiveFontSize(appearance);

  try {
    const loading = document.fonts.load(`${size}px "${font.family}"`, 'Aa');
    await Promise.race([
      loading.catch(() => undefined),
      new Promise<void>((resolve) => {
        setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    // A browser without FontFaceSet keeps its fallback stack; the reader is
    // still readable and the next resize repaginates.
  }
}
