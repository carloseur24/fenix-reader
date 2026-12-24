/**
 * Convert a detached DOM into the only shape the reader will ever store:
 * structured text blocks, links, inline code and image references.
 *
 * This is the second security boundary after extraction. Nothing here copies
 * an element, an attribute bag or an HTML string. Only `href`, `src`, `alt`,
 * `title` and a code-language class are copied; `width`/`height` are read only
 * to drop tracking pixels. Everything else is discarded by construction.
 * Images and links are resolved against the page URL and are accepted only when
 * the final protocol is safe.
 */
import type {
  BlockNode,
  ExtractedImage,
  HeadingLevel,
  InlineNode,
  SanitizedContent,
  WebWarningCode,
} from './types';
import { MAX_URL_LENGTH } from './url';

/** Hard caps shared by extraction and the journal UI. */
export const MAX_BLOCKS = 300;
export const MAX_WORDS = 40_000;
export const MAX_IMAGES = 50;
export const MAX_CODE_CHARS = 20_000;
export const MAX_ALT_LENGTH = 300;
export const MAX_LINK_TEXT = 2_000;
/** Below this, the page is probably a paywall, a login wall or an index. */
export const MIN_ARTICLE_WORDS = 80;

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const CONTROL_CHARACTERS_GLOBAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const SKIP_TAGS = new Set([
  'applet',
  'area',
  'aside',
  'audio',
  'base',
  'button',
  'canvas',
  'datalist',
  'dialog',
  'embed',
  'footer',
  'form',
  'frame',
  'frameset',
  'head',
  'iframe',
  'input',
  'label',
  'link',
  'map',
  'menu',
  'meta',
  'meter',
  'nav',
  'noscript',
  'object',
  'optgroup',
  'option',
  'output',
  'progress',
  'script',
  'select',
  'source',
  'style',
  'svg',
  'template',
  'textarea',
  'title',
  'track',
  'video',
]);

const SKIP_ROLES = new Set([
  'alertdialog',
  'banner',
  'complementary',
  'contentinfo',
  'dialog',
  'menu',
  'menubar',
  'navigation',
  'search',
]);

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'caption',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'img',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);

const INLINE_CODE_TAGS = new Set(['code', 'kbd', 'samp', 'tt']);
const INLINE_EMPHASIS_TAGS = new Set([
  'abbr',
  'b',
  'big',
  'cite',
  'del',
  'dfn',
  'em',
  'i',
  'ins',
  'mark',
  'q',
  's',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
]);

interface Context {
  baseUrl: URL;
  blocks: BlockNode[];
  images: ExtractedImage[];
  imageBySrc: Map<string, ExtractedImage>;
  emittedImages: Set<string>;
  warnings: Set<WebWarningCode>;
  words: number;
  maxBlocks: number;
  maxWords: number;
  maxImages: number;
  stopped: boolean;
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function tagName(element: Element): string {
  return element.tagName.toLowerCase();
}

function shouldSkip(element: Element): boolean {
  const tag = tagName(element);
  if (SKIP_TAGS.has(tag)) return true;
  if (element.hasAttribute('hidden')) return true;
  if (element.getAttribute('aria-hidden')?.toLowerCase() === 'true') return true;
  const role = element.getAttribute('role')?.toLowerCase();
  if (role && SKIP_ROLES.has(role)) return true;
  return false;
}

function isBlockElement(node: Node): node is Element {
  if (!isElement(node)) return false;
  const tag = tagName(node);
  if (BLOCK_TAGS.has(tag)) return true;
  // A linked cover image (`<a><img></a>`) is visual content, not a paragraph.
  if (tag === 'a' && node.querySelector('img') && !(node.textContent ?? '').trim()) {
    return true;
  }
  return false;
}

function normalizeInlineText(value: string): string {
  return value.replace(CONTROL_CHARACTERS_GLOBAL, '').replace(/\s+/g, ' ');
}

export function cleanText(value: string | null | undefined): string {
  return normalizeInlineText(value ?? '').trim();
}

function cleanAttribute(value: string | null | undefined, limit: number): string {
  return cleanText(value).slice(0, limit);
}

function inlineText(nodes: InlineNode[]): string {
  let text = '';
  for (const node of nodes) {
    if (node.type === 'text' || node.type === 'code') text += node.text;
    else if (node.type === 'link') text += inlineText(node.children);
    else text += ' ';
  }
  return text;
}

function hasVisibleInline(nodes: InlineNode[]): boolean {
  return /[^\s]/.test(inlineText(nodes));
}

function finalizeInline(nodes: InlineNode[]): InlineNode[] {
  const merged: InlineNode[] = [];

  for (const node of nodes) {
    if (node.type === 'text') {
      if (!node.text) continue;
      const previous = merged[merged.length - 1];
      if (previous?.type === 'text') {
        previous.text += node.text;
      } else {
        merged.push({ type: 'text', text: node.text });
      }
    } else if (node.type === 'link') {
      const children = finalizeInline(node.children);
      if (hasVisibleInline(children)) merged.push({ type: 'link', href: node.href, children });
    } else if (node.type === 'code') {
      if (node.text) merged.push(node);
    } else {
      merged.push(node);
    }
  }

  const first = merged[0];
  if (first?.type === 'text') first.text = first.text.replace(/^\s+/, '');
  const last = merged[merged.length - 1];
  if (last?.type === 'text') last.text = last.text.replace(/\s+$/, '');

  const cleaned: InlineNode[] = [];
  for (const node of merged) {
    if (node.type === 'text' && !node.text) continue;
    if (node.type === 'break') {
      if (cleaned.length === 0) continue;
      if (cleaned[cleaned.length - 1]?.type === 'break') continue;
    }
    cleaned.push(node);
  }
  while (cleaned[cleaned.length - 1]?.type === 'break') cleaned.pop();

  return cleaned;
}

/** Links may be absolute `http`/`https`/`mailto`; credentials are refused. */
export function sanitizeLinkHref(
  raw: string | null | undefined,
  baseUrl: URL,
): string | null {
  const value = (raw ?? '').trim();
  if (!value || value.length > MAX_URL_LENGTH) return null;
  if (CONTROL_CHARACTERS.test(value)) return null;

  if (/^mailto:/i.test(value)) {
    // Header injection in a mail client: a percent-encoded CR/LF.
    if (/%0[ad]/i.test(value)) return null;
    const href = value.replace(/\s+/g, '');
    if (!/^mailto:[^\s<>"']+$/i.test(href)) return null;
    return href;
  }

  let url: URL;
  try {
    url = new URL(value, baseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url.href;
}

/** Image references must end up absolute `http`/`https`, with no credentials. */
export function sanitizeImageSrc(
  raw: string | null | undefined,
  baseUrl: URL,
): string | null {
  const value = (raw ?? '').trim();
  if (!value || value.length > MAX_URL_LENGTH) return null;
  if (CONTROL_CHARACTERS.test(value)) return null;

  let url: URL;
  try {
    url = new URL(value, baseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url.href;
}

function sanitizeInlineNode(
  node: Node,
  context: Context,
  allowLink: boolean,
): InlineNode[] {
  if (node.nodeType === 3) {
    const text = normalizeInlineText(node.nodeValue ?? '');
    return text ? [{ type: 'text', text }] : [];
  }
  if (!isElement(node)) return [];
  if (shouldSkip(node)) return [];

  const tag = tagName(node);

  if (tag === 'br') return [{ type: 'break' }];
  if (INLINE_CODE_TAGS.has(tag)) {
    const text = cleanText(node.textContent).slice(0, MAX_LINK_TEXT);
    return text ? [{ type: 'code', text }] : [];
  }
  if (tag === 'a') {
    const children = finalizeInline(sanitizeInlineChildren(node, context, false));
    if (!allowLink) return children;
    const href = sanitizeLinkHref(node.getAttribute('href'), context.baseUrl);
    if (!href) {
      if (node.hasAttribute('href')) context.warnings.add('unsafe-link');
      return children;
    }
    if (!hasVisibleInline(children)) return children;
    return [{ type: 'link', href, children }];
  }
  if (tag === 'img') {
    // Block images are handled by `walkBlockElement`; an image smuggled into
    // an inline run is dropped rather than turned into HTML or data.
    return [];
  }

  const children = sanitizeInlineChildren(node, context, allowLink);
  if (BLOCK_TAGS.has(tag)) return [{ type: 'break' }, ...children, { type: 'break' }];
  if (INLINE_EMPHASIS_TAGS.has(tag)) return children;
  return children;
}

function sanitizeInlineChildren(
  parent: Node,
  context: Context,
  allowLink = true,
): InlineNode[] {
  const nodes: InlineNode[] = [];
  for (const child of Array.from(parent.childNodes)) {
    nodes.push(...sanitizeInlineNode(child, context, allowLink));
  }
  return nodes;
}

function imageCandidates(element: Element): string[] {
  const candidates: string[] = [];

  // Lazy-loaded pages commonly put a placeholder in `src` and the real URL in
  // a data attribute. Try the real ones first, then `src`.
  for (const attribute of ['data-src', 'data-original', 'src']) {
    const value = element.getAttribute(attribute)?.trim();
    if (value && !/^data:/i.test(value)) candidates.push(value);
  }

  const srcset = element.getAttribute('srcset');
  if (srcset) {
    const entries = srcset
      .split(',')
      .map((candidate) => candidate.trim().split(/\s+/)[0] ?? '')
      .filter(Boolean);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const candidate = entries[index] ?? '';
      if (!/^data:/i.test(candidate)) candidates.push(candidate);
    }
  }

  return candidates;
}

function parseDimension(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 20_000 ? parsed : null;
}

function registerImage(element: Element, context: Context): ExtractedImage | null {
  const candidates = imageCandidates(element);
  if (candidates.length === 0) return null;

  let src: string | null = null;
  for (const candidate of candidates) {
    src = sanitizeImageSrc(candidate, context.baseUrl);
    if (src) break;
  }
  if (!src) {
    context.warnings.add('unsafe-image');
    return null;
  }

  const existing = context.imageBySrc.get(src);
  if (existing) return existing;

  // Width/height are read only to drop tracking pixels; they are never copied
  // into the output contract.
  const width = parseDimension(element.getAttribute('width'));
  const height = parseDimension(element.getAttribute('height'));
  if (width !== null && height !== null && width <= 2 && height <= 2) return null;

  if (context.images.length >= context.maxImages) {
    context.warnings.add('image-limit');
    return null;
  }

  const image: ExtractedImage = {
    ref: `img-${context.images.length + 1}`,
    src,
    alt: cleanAttribute(element.getAttribute('alt'), MAX_ALT_LENGTH),
    title: cleanAttribute(element.getAttribute('title'), MAX_ALT_LENGTH) || null,
  };
  context.images.push(image);
  context.imageBySrc.set(src, image);
  return image;
}

function blockText(block: BlockNode): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
    case 'quote':
      return inlineText(block.children);
    case 'code':
      return block.text;
    case 'list':
      return block.items.map((item) => inlineText(item)).join(' ');
    case 'image':
      return '';
  }
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function blockWords(block: BlockNode): number {
  return countWords(blockText(block));
}

function truncatedInline(children: InlineNode[], remainingWords: number): InlineNode[] {
  const text = inlineText(children).replace(/\s+/g, ' ').trim();
  if (!text || remainingWords <= 0) return [];
  const words = text.split(' ');
  const sliced = words.slice(0, remainingWords).join(' ');
  return sliced ? [{ type: 'text', text: sliced }] : [];
}

function truncateBlock(block: BlockNode, remainingWords: number): BlockNode | null {
  if (block.type === 'image') return block;
  if (remainingWords <= 0) return null;

  if (block.type === 'code') {
    const text = block.text.trim().split(/\s+/).slice(0, remainingWords).join(' ');
    return text ? { type: 'code', text, language: block.language } : null;
  }
  if (block.type === 'list') {
    const text = block.items
      .map((item) => inlineText(item).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' ')
      .split(' ')
      .slice(0, remainingWords)
      .join(' ');
    return text ? { type: 'paragraph', children: [{ type: 'text', text }] } : null;
  }

  const children = truncatedInline(block.children, remainingWords);
  if (!children.length) return null;
  if (block.type === 'heading') return { type: 'heading', level: block.level, children };
  if (block.type === 'quote') return { type: 'quote', children };
  return { type: 'paragraph', children };
}

function pushBlock(context: Context, block: BlockNode): void {
  if (context.stopped) return;

  if (context.blocks.length >= context.maxBlocks) {
    context.warnings.add('truncated-blocks');
    context.stopped = true;
    return;
  }

  let candidate: BlockNode | null = block;
  const words = blockWords(block);
  if (words > 0 && context.words + words > context.maxWords) {
    candidate = truncateBlock(block, context.maxWords - context.words);
    context.warnings.add('truncated-words');
    context.stopped = true;
  }
  if (!candidate) return;

  context.blocks.push(candidate);
  context.words += blockWords(candidate);
}

function cleanCodeText(value: string, context: Context): string {
  let text = value
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARACTERS_GLOBAL, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();

  if (text.length > MAX_CODE_CHARS) {
    text = text.slice(0, MAX_CODE_CHARS);
    context.warnings.add('truncated-code');
  }
  return text;
}

function codeLanguage(element: Element, code: Element | null): string | null {
  for (const candidate of [code, element]) {
    if (!candidate) continue;
    const match = /(?:^|\s)(?:language|lang)-([a-z0-9+#._-]{1,24})(?:\s|$)/i.exec(
      candidate.getAttribute('class') ?? '',
    );
    if (match?.[1]) return match[1].toLowerCase();
  }
  return null;
}

function emitCode(element: Element, context: Context): void {
  const code = element.querySelector('code');
  const text = cleanCodeText((code ?? element).textContent ?? '', context);
  if (!text) return;
  pushBlock(context, { type: 'code', text, language: codeLanguage(element, code) });
}

function emitList(element: Element, context: Context): void {
  const ordered = tagName(element) === 'ol';
  const items: InlineNode[][] = [];

  for (const child of Array.from(element.children)) {
    if (tagName(child) !== 'li') continue;
    const item = finalizeInline(sanitizeInlineChildren(child, context));
    if (hasVisibleInline(item)) items.push(item);
  }

  if (items.length) pushBlock(context, { type: 'list', ordered, items });
  emitInlineImages(element, context);
}

function emitTable(element: Element, context: Context): void {
  const rows = element.querySelectorAll('tr');
  if (rows.length === 0) {
    walkChildren(element, context);
    return;
  }

  for (const row of Array.from(rows)) {
    const cells: string[] = [];
    for (const cell of Array.from(row.children)) {
      if (tagName(cell) !== 'td' && tagName(cell) !== 'th') continue;
      const text = cleanText(cell.textContent).slice(0, 2_000);
      if (text) cells.push(text);
    }
    if (cells.length) {
      pushBlock(context, {
        type: 'paragraph',
        children: [{ type: 'text', text: cells.join(' · ') }],
      });
    }
  }
  emitInlineImages(element, context);
}

function emitImage(element: Element, context: Context): void {
  if (context.stopped) return;
  const image = registerImage(element, context);
  if (!image) return;
  if (context.emittedImages.has(image.ref)) return;
  context.emittedImages.add(image.ref);
  pushBlock(context, { type: 'image', ref: image.ref });
}

/** Contexts built from inline runs (lists, quotes, tables) still surface images. */
function emitInlineImages(element: Element, context: Context): void {
  for (const image of Array.from(element.querySelectorAll('img'))) {
    emitImage(image, context);
  }
}

function walkChildren(parent: Node, context: Context): void {
  let buffer: InlineNode[] = [];

  const flush = (): void => {
    if (!buffer.length) return;
    const children = finalizeInline(buffer);
    buffer = [];
    if (hasVisibleInline(children)) pushBlock(context, { type: 'paragraph', children });
  };

  for (const child of Array.from(parent.childNodes)) {
    if (context.stopped) break;
    if (isBlockElement(child)) {
      flush();
      walkBlockElement(child, context);
    } else {
      buffer.push(...sanitizeInlineNode(child, context, true));
      // An inline link can wrap an image with its caption. The link text stays
      // in the paragraph; the image is surfaced as its own block.
      if (isElement(child) && tagName(child) === 'a' && child.querySelector('img')) {
        flush();
        emitInlineImages(child, context);
      }
    }
  }
  flush();
}

function walkBlockElement(element: Element, context: Context): void {
  if (context.stopped) return;
  if (shouldSkip(element)) return;

  const tag = tagName(element);

  if (/^h[1-6]$/.test(tag)) {
    const children = finalizeInline(sanitizeInlineChildren(element, context));
    if (hasVisibleInline(children)) {
      pushBlock(context, {
        type: 'heading',
        level: Number(tag.charAt(1)) as HeadingLevel,
        children,
      });
    }
    return;
  }

  switch (tag) {
    case 'blockquote': {
      const children = finalizeInline(sanitizeInlineChildren(element, context));
      if (hasVisibleInline(children)) pushBlock(context, { type: 'quote', children });
      emitInlineImages(element, context);
      return;
    }
    case 'pre':
      emitCode(element, context);
      return;
    case 'ul':
    case 'ol':
      emitList(element, context);
      return;
    case 'table':
      emitTable(element, context);
      return;
    case 'img':
      emitImage(element, context);
      return;
    case 'hr':
      return;
    default:
      walkChildren(element, context);
  }
}

export interface SanitizeOptions {
  maxBlocks?: number;
  maxWords?: number;
  maxImages?: number;
}

/**
 * Sanitize a detached document or element. The returned arrays are plain
 * objects with a closed set of fields; no source node or attribute survives.
 */
export function sanitizeDocument(
  root: Document | Element,
  baseUrl: URL,
  options: SanitizeOptions = {},
): SanitizedContent {
  const context: Context = {
    baseUrl,
    blocks: [],
    images: [],
    imageBySrc: new Map(),
    emittedImages: new Set(),
    warnings: new Set(),
    words: 0,
    maxBlocks: options.maxBlocks ?? MAX_BLOCKS,
    maxWords: options.maxWords ?? MAX_WORDS,
    maxImages: options.maxImages ?? MAX_IMAGES,
    stopped: false,
  };

  let start: Node | null = root;
  if (root.nodeType === 9) {
    const document = root as Document;
    start = document.body ?? document.documentElement;
  }

  if (start) {
    if (root.nodeType === 1 && start === root) {
      walkBlockElement(root as Element, context);
    } else {
      walkChildren(start, context);
    }
  }

  return {
    blocks: context.blocks,
    images: context.images,
    wordCount: context.words,
    warnings: Array.from(context.warnings),
  };
}
