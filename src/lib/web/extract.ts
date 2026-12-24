/**
 * Article extraction without ever attaching the page to the live document.
 *
 * `DOMParser` creates a detached document. Readability runs on a clone of that
 * document; its HTML output is parsed into a second detached document and
 * immediately reduced to `sanitize.ts` blocks. The reader therefore receives
 * text, links, code and image references — never markup, scripts or styles.
 */
import { Readability } from '@mozilla/readability';
import { cleanText, MIN_ARTICLE_WORDS, sanitizeDocument, sanitizeImageSrc } from './sanitize';
import type { ExtractedArticle, WebWarningCode } from './types';

/** Mirrors the 10 MiB HTTP cap; a UTF-8 page cannot exceed its byte count. */
export const MAX_HTML_CHARS = 10 * 1024 * 1024;

const MAX_TITLE_LENGTH = 300;
const MAX_BYLINE_LENGTH = 200;
const MAX_SITE_LENGTH = 120;
const MAX_LANG_LENGTH = 35;
const MAX_ELEMENTS_TO_PARSE = 100_000;
const READABILITY_CHAR_THRESHOLD = 250;
/** Below this, a Readability result is treated as a failed extraction. */
const MIN_READABILITY_WORDS = 20;

export type ExtractErrorCode =
  | 'html-too-large'
  | 'parser-unavailable'
  | 'invalid-url'
  | 'parse-failed';

const MESSAGES: Record<ExtractErrorCode, string> = {
  'html-too-large': 'That page is too large to extract.',
  'parser-unavailable': 'This browser cannot parse the page.',
  'invalid-url': 'The page URL is not valid.',
  'parse-failed': 'The page could not be parsed.',
};

export class ExtractError extends Error {
  readonly code: ExtractErrorCode;

  constructor(code: ExtractErrorCode) {
    super(MESSAGES[code]);
    this.name = 'ExtractError';
    this.code = code;
  }
}

interface PageMetadata {
  baseUrl: URL;
  title: string;
  byline: string | null;
  siteName: string | null;
  lang: string | null;
  coverImage: string | null;
}

function cap(value: string | null | undefined, limit: number): string {
  return cleanText(value).slice(0, limit);
}

function normalizeLang(value: string | null | undefined): string | null {
  const lang = cleanText(value).replace(/_/g, '-').slice(0, MAX_LANG_LENGTH);
  if (!lang) return null;
  return /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(lang) ? lang.toLowerCase() : null;
}

function resolveBaseUrl(document: Document, pageUrl: URL): URL {
  const href = document.querySelector('base[href]')?.getAttribute('href');
  if (!href) return pageUrl;
  try {
    const candidate = new URL(href, pageUrl);
    if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') return pageUrl;
    if (candidate.username || candidate.password) return pageUrl;
    return candidate;
  } catch {
    return pageUrl;
  }
}

function readMetaMap(document: Document): Map<string, string> {
  const map = new Map<string, string>();
  for (const meta of Array.from(document.querySelectorAll('meta'))) {
    const key = (
      meta.getAttribute('property') ??
      meta.getAttribute('name') ??
      meta.getAttribute('itemprop') ??
      ''
    )
      .trim()
      .toLowerCase();
    const content = meta.getAttribute('content')?.trim();
    if (!key || !content || map.has(key)) continue;
    map.set(key, content);
  }
  return map;
}

function readMetadata(document: Document, pageUrl: URL): PageMetadata {
  const meta = readMetaMap(document);
  const baseUrl = resolveBaseUrl(document, pageUrl);

  const title =
    cap(meta.get('og:title'), MAX_TITLE_LENGTH) ||
    cap(document.title, MAX_TITLE_LENGTH) ||
    cap(meta.get('twitter:title'), MAX_TITLE_LENGTH);

  const articleAuthor = meta.get('article:author');
  const byline =
    cap(meta.get('author'), MAX_BYLINE_LENGTH) ||
    (articleAuthor && !/^https?:/i.test(articleAuthor)
      ? cap(articleAuthor, MAX_BYLINE_LENGTH)
      : '');

  const siteName =
    cap(meta.get('og:site_name'), MAX_SITE_LENGTH) ||
    cap(meta.get('application-name'), MAX_SITE_LENGTH);

  const coverCandidates = [
    meta.get('og:image:secure_url'),
    meta.get('og:image'),
    meta.get('twitter:image'),
    meta.get('twitter:image:src'),
  ];
  let coverImage: string | null = null;
  for (const candidate of coverCandidates) {
    if (!candidate) continue;
    coverImage = sanitizeImageSrc(candidate, baseUrl);
    if (coverImage) break;
  }

  return {
    baseUrl,
    title: title || cap(pageUrl.hostname, MAX_TITLE_LENGTH),
    byline: byline || null,
    siteName: siteName || null,
    lang:
      normalizeLang(document.documentElement.getAttribute('lang')) ??
      normalizeLang(meta.get('og:locale')),
    coverImage,
  };
}

function fallbackRoot(document: Document): Element | null {
  return (
    document.querySelector('article') ??
    document.querySelector('main') ??
    document.querySelector('[role="main"]') ??
    document.body
  );
}

function sanitizeHtmlFragment(html: string, baseUrl: URL, options: ExtractOptions) {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const root = document.body ?? document.documentElement;
  return root ? sanitizeDocument(root, baseUrl, options) : null;
}

export interface ExtractOptions {
  /** Override the caps for tests or a future preview mode. */
  maxBlocks?: number;
  maxWords?: number;
  maxImages?: number;
}

/**
 * Extract one public page. A near-empty Readability result falls back to the
 * semantic containers (`article`, `main`, `[role=main]`, `body`) so a short
 * article is still importable; the caps are enforced by `sanitizeDocument`.
 */
export function extractArticle(
  html: string,
  sourceUrl: string | URL,
  options: ExtractOptions = {},
): ExtractedArticle {
  if (typeof html !== 'string') throw new ExtractError('parse-failed');
  if (html.length > MAX_HTML_CHARS) throw new ExtractError('html-too-large');
  if (typeof DOMParser === 'undefined') throw new ExtractError('parser-unavailable');

  let pageUrl: URL;
  try {
    pageUrl = sourceUrl instanceof URL ? sourceUrl : new URL(sourceUrl);
  } catch {
    throw new ExtractError('invalid-url');
  }

  let document: Document;
  try {
    document = new DOMParser().parseFromString(html, 'text/html');
  } catch {
    throw new ExtractError('parse-failed');
  }
  if (!document.body) throw new ExtractError('parse-failed');

  const metadata = readMetadata(document, pageUrl);
  const warnings = new Set<WebWarningCode>();

  // Readability mutates its input; the original document must stay intact for
  // the fallback and for the metadata already read above.
  let article: ReturnType<Readability['parse']> = null;
  try {
    article = new Readability(document.cloneNode(true) as Document, {
      charThreshold: READABILITY_CHAR_THRESHOLD,
      keepClasses: false,
      maxElemsToParse: MAX_ELEMENTS_TO_PARSE,
      nbTopCandidates: 5,
    }).parse();
  } catch {
    article = null;
  }

  const readableContent = article?.content;
  let content = readableContent
    ? sanitizeHtmlFragment(readableContent, metadata.baseUrl, options)
    : null;

  if (!content || content.wordCount < MIN_READABILITY_WORDS) {
    const root = fallbackRoot(document);
    if (root) {
      const fallback = sanitizeDocument(root, metadata.baseUrl, {
        maxBlocks: options.maxBlocks,
        maxWords: options.maxWords,
        maxImages: options.maxImages,
      });
      if (!content || fallback.wordCount > content.wordCount) {
        content = fallback;
        warnings.add('readability-fallback');
      }
    }
  }

  if (content) {
    for (const warning of content.warnings) warnings.add(warning);
    if (content.wordCount < MIN_ARTICLE_WORDS) warnings.add('empty-content');
  } else {
    warnings.add('empty-content');
  }

  const title =
    cap(article?.title, MAX_TITLE_LENGTH) ||
    metadata.title ||
    cap(pageUrl.hostname, MAX_TITLE_LENGTH);
  const byline = cap(article?.byline, MAX_BYLINE_LENGTH) || metadata.byline;
  const siteName = cap(article?.siteName, MAX_SITE_LENGTH) || metadata.siteName;
  const lang = normalizeLang(article?.lang) ?? metadata.lang;

  return {
    title,
    byline: byline || null,
    siteName: siteName || null,
    lang,
    coverImage: metadata.coverImage,
    sourceUrl: pageUrl.href,
    blocks: content?.blocks ?? [],
    images: content?.images ?? [],
    wordCount: content?.wordCount ?? 0,
    warnings: Array.from(warnings),
  };
}
