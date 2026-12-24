/**
 * One strict-JSON AI cleanup call for the web import.
 *
 * The input is the extracted block text, never HTML. The output is the same
 * `WebDocument` shape `build.ts` consumes: title, optional author, sections of
 * plain paragraphs and image metadata. The model never gets to decide whether
 * an import happens: a config, transport, parse or validation failure falls
 * back to the deterministic heuristic document, and the reader pays nothing.
 *
 * Cost is deliberately bounded before the call:
 *
 *  - the reply transport ceiling is 2,048 tokens, so only the first
 *    `WEB_CLEAN_MAX_WORDS` words go to the model; the rest stays as heuristic
 *    text (nothing is dropped);
 *  - the estimate is exported for the dialog's preview and refuses a call over
 *    the documented hard cap;
 *  - the call goes through the Plan 7 transport (`streamChat`), so `hosted`
 *    builds spend the gateway's monthly budget and never hold a key here.
 *
 * The page is untrusted data. The prompt says so; the validator is the actual
 * boundary. Only known image refs survive, every string is capped, and no HTML
 * is ever produced because the builder escapes plain text.
 *
 * No browser API at module scope.
 */

import { getAiConfig } from '../ai/config';
import { MAX_TOKENS, type StreamSummary } from '../ai/stream';
import { configError, isByokError } from '../byok/errors';
import { requireProviderKey } from '../byok/keys';
import { baseUrlFor, loadPrefs, modelFor } from '../byok/prefs';
import { requireProvider } from '../byok/providers';
import { proxyEnabled, streamChat, type StreamChatArgs } from '../byok/stream';
import type {
  WebBuildMode,
  WebDocument,
  WebDocumentImage,
  WebParagraph,
  WebSection,
} from './build';
import {
  buildCleanPrompt,
  WEB_CLEAN_MAX_DOCUMENT_IMAGES,
  WEB_CLEAN_MAX_PARAGRAPHS,
  WEB_CLEAN_MAX_PROMPT_CHARS,
  WEB_CLEAN_MAX_SECTIONS,
  type CleanPromptImage,
} from './prompts';
import {
  cleanText,
  countWords,
  MAX_ALT_LENGTH,
} from './sanitize';
import type { BlockNode, ExtractedArticle, ExtractedImage, InlineNode } from './types';

/* ------------------------------------------------------------------ */
/* Limits and cost                                                     */
/* ------------------------------------------------------------------ */

/** The transport's reply ceiling; prompt and word caps are sized to fit it. */
export const WEB_CLEAN_MAX_TOKENS = MAX_TOKENS;

/** Source words sent to the model. The rest of a long article stays heuristic. */
export const WEB_CLEAN_MAX_WORDS = 1_200;

/** Head-splitting backstop for code-heavy pages. */
export const WEB_CLEAN_MAX_HEAD_CHARS = WEB_CLEAN_MAX_PROMPT_CHARS;

export const WEB_CLEAN_TEMPERATURE = 0.2;

/** Approximate input tokens per source word, including the prompt envelope. */
export const WEB_CLEAN_INPUT_TOKENS_PER_WORD = 1.4;

/** Output tokens per cleaned word: JSON keys, quotes and headings add overhead. */
export const WEB_CLEAN_OUTPUT_TOKENS_PER_WORD = 1.6;

/** Fixed instructions/metadata tokens outside the article text. */
export const WEB_CLEAN_PROMPT_TOKENS = 700;

/** A documented placeholder, not a price quote. Plan 7's ops doc owns the real one. */
export const WEB_CLEAN_DEFAULT_PRICE = Object.freeze({
  inputUsdPerMillion: 0.27,
  outputUsdPerMillion: 1.1,
});

/** The hard cap for one cleanup call. Above it the dialog refuses to spend. */
export const WEB_CLEAN_DEFAULT_MAX_COST_USD = 0.05;

/** Mirrors `images.ts`; kept local so this module never pulls the cover decoder. */
export const WEB_CLEAN_MAX_IMAGE_COUNT = 20;
export const WEB_CLEAN_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** A re-encoded 1,600 px WebP is usually far smaller; this is a planning number. */
export const WEB_CLEAN_ESTIMATED_IMAGE_BYTES = 320 * 1024;

export interface WebCleanPrice {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

export interface WebImportCostInput {
  words: number;
  images?: number;
  mode?: WebBuildMode;
  price?: Partial<WebCleanPrice>;
  maxCostUsd?: number;
}

export interface WebImportCostEstimate {
  /** Total article words reported by extraction. */
  words: number;
  /** Words the AI call would actually send (`min(words, cap)`). */
  aiWords: number;
  inputTokens: number;
  outputTokens: number;
  aiUsd: number;
  /** Images Rich mode would attempt. */
  imageCount: number;
  /** Worst-case source bandwidth at the 2 MiB per-image fetch cap. */
  imageDownloadBytes: number;
  /** Planning estimate for the re-encoded bytes added to the library. */
  imageStoredBytes: number;
  maxCostUsd: number;
  /** True when the AI estimate is strictly above the hard cap. */
  overCap: boolean;
}

function nonNegative(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

function nonNegativeNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

/**
 * Estimate the AI tokens and image bytes before Import. The number is used to
 * show a cost and to refuse a runaway call — never as a billing record.
 */
export function estimateWebImportCost(input: WebImportCostInput): WebImportCostEstimate {
  const words = Math.floor(nonNegative(input?.words));
  const aiWords = Math.min(words, WEB_CLEAN_MAX_WORDS);
  const inputTokens =
    aiWords > 0
      ? Math.ceil(aiWords * WEB_CLEAN_INPUT_TOKENS_PER_WORD) + WEB_CLEAN_PROMPT_TOKENS
      : 0;
  const outputTokens =
    aiWords > 0
      ? Math.min(
          Math.ceil(aiWords * WEB_CLEAN_OUTPUT_TOKENS_PER_WORD) + 80,
          WEB_CLEAN_MAX_TOKENS,
        )
      : 0;

  const priceIn = nonNegativeNumber(
    input?.price?.inputUsdPerMillion,
    WEB_CLEAN_DEFAULT_PRICE.inputUsdPerMillion,
  );
  const priceOut = nonNegativeNumber(
    input?.price?.outputUsdPerMillion,
    WEB_CLEAN_DEFAULT_PRICE.outputUsdPerMillion,
  );
  const maxCostUsd = nonNegativeNumber(
    input?.maxCostUsd,
    WEB_CLEAN_DEFAULT_MAX_COST_USD,
  );

  const aiUsd = (inputTokens * priceIn + outputTokens * priceOut) / 1_000_000;

  const imageCount =
    input?.mode === 'rich'
      ? Math.min(
          Math.floor(nonNegative(input?.images)),
          WEB_CLEAN_MAX_IMAGE_COUNT,
        )
      : 0;

  return {
    words,
    aiWords,
    inputTokens,
    outputTokens,
    aiUsd,
    imageCount,
    imageDownloadBytes: imageCount * WEB_CLEAN_MAX_IMAGE_BYTES,
    imageStoredBytes: imageCount * WEB_CLEAN_ESTIMATED_IMAGE_BYTES,
    maxCostUsd,
    overCap: aiUsd > maxCostUsd,
  };
}

/** A compact USD string: cents for normal amounts, four decimals under a cent. */
export function formatUsd(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '$0.00';
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

/* ------------------------------------------------------------------ */
/* Public cleanup contract                                             */
/* ------------------------------------------------------------------ */

export type CleanFallbackReason = 'unavailable' | 'failed' | 'invalid' | 'empty';

export interface CleanArticleResult {
  document: WebDocument;
  usedAi: boolean;
  /** The reply parsed but needed coercion, a dropped ref or a cap. */
  repaired: boolean;
  /** Non-null whenever the heuristic document was used instead of the model. */
  fallbackReason: CleanFallbackReason | null;
}

export type CleanStream = (
  args: StreamChatArgs,
) => AsyncGenerator<string, StreamSummary, void>;

export interface CleanArticleOptions {
  signal?: AbortSignal;
  /** Test seam. The default resolves the Plan 7 connection and streams. */
  stream?: CleanStream;
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The web import was aborted.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

/* ------------------------------------------------------------------ */
/* Connection                                                          */
/* ------------------------------------------------------------------ */

/**
 * The default transport. Hosted builds post to `/api/ai`; BYOK resolves the
 * reader's provider/model/key exactly as the agent and quick actions do.
 */
async function* defaultCleanStream(
  args: StreamChatArgs,
): AsyncGenerator<string, StreamSummary, void> {
  if (getAiConfig().mode === 'hosted') {
    return yield* streamChat(args);
  }

  const prefs = await loadPrefs();
  const provider = requireProvider(prefs.provider);
  const model = modelFor(prefs, provider.id).trim();
  if (!model) {
    throw configError(`Choose a ${provider.label} model in Chat settings first.`);
  }

  const baseUrl = baseUrlFor(prefs, provider.id).trim();
  const useProxy = provider.id === 'custom' && proxyEnabled();
  let apiKey: string | null = null;

  try {
    apiKey = await requireProviderKey(provider);
    return yield* streamChat({
      ...args,
      provider: provider.id,
      model,
      apiKey,
      ...(baseUrl ? { baseUrl } : {}),
      ...(useProxy ? { useProxy: true } : {}),
    });
  } finally {
    apiKey = null;
  }
}

/**
 * Whether the AI cleanup can run at all. Hosted builds always can (the gateway
 * owns the key); BYOK needs a provider, a model and a readable key. It does not
 * spend a call. The dialog uses this to offer Import without AI honestly.
 */
export async function webAiAvailable(): Promise<boolean> {
  if (getAiConfig().mode === 'hosted') return true;

  try {
    const prefs = await loadPrefs();
    const provider = requireProvider(prefs.provider);
    if (!modelFor(prefs, provider.id).trim()) return false;
    await requireProviderKey(provider);
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Block text and splitting                                            */
/* ------------------------------------------------------------------ */

function inlineText(nodes: readonly InlineNode[]): string {
  let text = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
      case 'code':
        text += node.text;
        break;
      case 'link':
        text += inlineText(node.children);
        break;
      case 'break':
        text += ' ';
        break;
    }
  }
  return cleanText(text);
}

function blockText(block: BlockNode): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
    case 'quote':
      return inlineText(block.children);
    case 'code':
      return cleanText(block.text);
    case 'list':
      return block.items.map((item) => inlineText(item)).filter(Boolean).join(' ');
    case 'image':
      return '';
  }
}

function blockWordCount(block: BlockNode): number {
  return countWords(blockText(block));
}

function blockCharCount(block: BlockNode): number {
  return blockText(block).length;
}

function paragraphBlock(text: string): BlockNode {
  return { type: 'paragraph', children: [{ type: 'text', text }] };
}

export interface SplitArticle {
  headBlocks: BlockNode[];
  tailBlocks: BlockNode[];
  headWords: number;
  tailWords: number;
}

/**
 * Split at the last block that fits the model budget. A single oversized first
 * block is cut by words so the model still gets a valid prefix and the rest is
 * carried by the heuristic tail.
 */
export function splitArticle(
  blocks: readonly BlockNode[],
  maxWords = WEB_CLEAN_MAX_WORDS,
  maxChars = WEB_CLEAN_MAX_HEAD_CHARS,
): SplitArticle {
  const head: BlockNode[] = [];
  const tail: BlockNode[] = [];
  let headWords = 0;
  let headChars = 0;
  let index = 0;

  for (; index < blocks.length; index += 1) {
    const block = blocks[index];
    const words = blockWordCount(block);
    const chars = blockCharCount(block);

    // An image block costs no tokens; keep it with the text around it.
    if (words === 0) {
      head.push(block);
      continue;
    }
    if (headWords + words > maxWords || headChars + chars > maxChars) break;

    head.push(block);
    headWords += words;
    headChars += chars;
  }

  if (index < blocks.length) {
    const overflow = blocks[index];
    const overflowWords = blockWordCount(overflow);

    if (headWords === 0 && overflowWords > maxWords) {
      const words = blockText(overflow).split(/\s+/).filter(Boolean);
      const charLimit = Math.max(1, Math.floor(maxChars / 6));
      const limit = Math.min(maxWords, charLimit);
      const headText = words.slice(0, limit).join(' ');
      const tailText = words.slice(limit).join(' ');

      if (headText) {
        head.push(paragraphBlock(headText));
        headWords = countWords(headText);
      }
      if (tailText) tail.push(paragraphBlock(tailText));
      index += 1;
    }

    for (; index < blocks.length; index += 1) {
      tail.push(blocks[index]);
    }
  }

  let tailWords = 0;
  for (const block of tail) tailWords += blockWordCount(block);

  return { headBlocks: head, tailBlocks: tail, headWords, tailWords };
}

function imageRefsIn(blocks: readonly BlockNode[]): Set<string> {
  const refs = new Set<string>();
  for (const block of blocks) {
    if (block.type === 'image' && block.ref) refs.add(block.ref);
  }
  return refs;
}

function imagesForBlocks(
  images: readonly ExtractedImage[],
  blocks: readonly BlockNode[],
): ExtractedImage[] {
  const refs = imageRefsIn(blocks);
  return images.filter((image) => refs.has(image.ref));
}

function referencedRefs(sections: readonly WebSection[]): Set<string> {
  const refs = new Set<string>();
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      if (paragraph.imageRef) refs.add(paragraph.imageRef);
    }
  }
  return refs;
}

/* ------------------------------------------------------------------ */
/* Prompt serialization                                                */
/* ------------------------------------------------------------------ */

function serializeBlocks(
  blocks: readonly BlockNode[],
  images: readonly ExtractedImage[],
): string {
  const byRef = new Map(images.map((image) => [image.ref, image] as const));
  const lines: string[] = [];
  // Slightly above the split budget: headings, fences and blank lines are
  // formatting, not source text, and must not silently drop the last block.
  const limit = WEB_CLEAN_MAX_PROMPT_CHARS + 8_000;
  let used = 0;

  const push = (line: string): boolean => {
    if (!line) return true;
    if (used + line.length + 1 > limit) return false;
    lines.push(line);
    used += line.length + 1;
    return true;
  };

  for (const block of blocks) {
    if (block.type === 'image') {
      const image = byRef.get(block.ref);
      const alt = image?.alt ? ` alt=${JSON.stringify(image.alt)}` : '';
      if (!push(`[image ref=${JSON.stringify(block.ref)}${alt}]`)) break;
      continue;
    }

    if (block.type === 'list') {
      block.items.forEach((item, index) => {
        const text = inlineText(item);
        if (text) push(`${block.ordered ? `${index + 1}.` : '-'} ${text}`);
      });
      push('');
      continue;
    }

    if (block.type === 'code') {
      const text = cleanText(block.text);
      if (text) {
        if (!push('[code]')) return lines.join('\n').trim();
        if (!push(text)) return lines.join('\n').trim();
        if (!push('[/code]')) return lines.join('\n').trim();
      }
      continue;
    }

    const text = inlineText(block.children);
    if (!text) continue;

    if (block.type === 'heading') {
      if (!push(`${'#'.repeat(Math.min(3, block.level))} ${text}`)) break;
    } else if (block.type === 'quote') {
      if (!push(`> ${text}`)) break;
    } else if (!push(text)) {
      break;
    }
    push('');
  }

  return lines.join('\n').trim();
}

function promptImages(images: readonly ExtractedImage[]): CleanPromptImage[] {
  return images.slice(0, WEB_CLEAN_MAX_DOCUMENT_IMAGES).map((image) => ({
    ref: image.ref,
    alt: cleanText(image.alt || image.title || '').slice(0, MAX_ALT_LENGTH),
  }));
}

/* ------------------------------------------------------------------ */
/* Reply collection and parsing                                        */
/* ------------------------------------------------------------------ */

/** Defensive ceiling; the transport already caps a reply at 1 MiB. */
const MAX_REPLY_CHARS = 512 * 1024;
/** A cleanup that drops most of the body is treated as a failed reply. */
const MIN_KEEP_RATIO = 0.35;
const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 200;
const MAX_HEADING_CHARS = 200;
const MAX_PARAGRAPH_CHARS = 4_000;

async function collectReply(stream: CleanStream, args: StreamChatArgs): Promise<string> {
  const iterator = stream(args)[Symbol.asyncIterator]();
  let text = '';
  let finished = false;

  try {
    for (;;) {
      const next = await iterator.next();
      if (next.done) {
        finished = true;
        break;
      }
      if (typeof next.value !== 'string' || next.value.length === 0) continue;
      text += next.value;
      if (text.length > MAX_REPLY_CHARS) {
        throw new Error('The cleanup reply was too long.');
      }
    }
  } finally {
    if (!finished) {
      try {
        await iterator.return?.(undefined as never);
      } catch {
        // The original error is the one worth reporting.
      }
    }
  }

  return text;
}

interface CappedText {
  text: string;
  capped: boolean;
}

function cappedText(value: unknown, limit: number): CappedText {
  if (typeof value !== 'string') return { text: '', capped: false };
  const text = cleanText(value);
  if (text.length <= limit) return { text, capped: false };
  return { text: text.slice(0, limit).trimEnd(), capped: true };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function tryParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

interface ExtractedJson {
  value: unknown;
  repaired: boolean;
}

/**
 * Accept a bare object, a fenced object, or an object surrounded by prose.
 * Anything else is not repaired into a document.
 */
function extractJsonObject(raw: string): ExtractedJson | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const direct = tryParse(trimmed);
  if (direct.ok) return { value: direct.value, repaired: false };

  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (stripped !== trimmed) {
    const fenced = tryParse(stripped);
    if (fenced.ok) return { value: fenced.value, repaired: true };
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const slice = tryParse(trimmed.slice(start, end + 1));
    if (slice.ok) return { value: slice.value, repaired: true };
  }

  return null;
}

export interface ParsedCleanReply {
  document: WebDocument;
  repaired: boolean;
}

/**
 * Validate and repair one reply. `repaired` is true when the text needed a
 * fence peel, a string paragraph was coerced, an unknown ref was dropped, a
 * missing image entry was rebuilt or a field was capped. A reply that still has
 * no usable sections or drops most of the body is rejected; the caller then
 * falls back to the heuristic document. Unknown image refs are never trusted.
 */
export function parseCleanReply(
  raw: string,
  article: ExtractedArticle,
  headImages: readonly ExtractedImage[],
  headWords: number,
): ParsedCleanReply | null {
  const extracted = extractJsonObject(raw);
  if (!extracted) return null;

  let repaired = extracted.repaired;
  let record = asRecord(extracted.value);
  if (!record && Array.isArray(extracted.value)) {
    // The reply was only the sections array. Wrap it; the rest is repaired by
    // the field-level pass below.
    record = { sections: extracted.value };
    repaired = true;
  }
  if (!record) return null;

  const headByRef = new Map(headImages.map((image) => [image.ref, image] as const));

  const title = cappedText(record.title, MAX_TITLE_CHARS);
  if (title.capped) repaired = true;

  const author = cappedText(record.author, MAX_AUTHOR_CHARS);
  if (author.capped) repaired = true;

  const imageMeta = new Map<string, WebDocumentImage>();
  const rawImages = Array.isArray(record.images) ? record.images : [];
  for (const entry of rawImages) {
    const image = asRecord(entry);
    if (!image) {
      repaired = true;
      continue;
    }
    const ref = typeof image.ref === 'string' ? image.ref.trim() : '';
    const source = headByRef.get(ref);
    if (!source || imageMeta.has(ref)) {
      repaired = true;
      continue;
    }

    const alt = cappedText(image.alt ?? source.alt ?? '', MAX_ALT_LENGTH);
    const caption = cappedText(image.caption ?? source.title ?? '', MAX_ALT_LENGTH);
    if (alt.capped || caption.capped) repaired = true;

    imageMeta.set(ref, {
      ref,
      alt: alt.text || cleanText(source.alt || source.title || '').slice(0, MAX_ALT_LENGTH),
      ...(caption.text ? { caption: caption.text } : {}),
    });
  }

  const sections: WebSection[] = [];
  const rawSections = Array.isArray(record.sections)
    ? record.sections
    : record.sections && typeof record.sections === 'object'
      ? [record.sections]
      : [];
  if (!Array.isArray(record.sections) && rawSections.length > 0) repaired = true;
  if (rawSections.length > WEB_CLEAN_MAX_SECTIONS) repaired = true;

  let paragraphs = 0;
  let cleanedWords = 0;
  let paragraphWords = 0;
  const usedImageRefs = new Set<string>();

  for (const entry of rawSections.slice(0, WEB_CLEAN_MAX_SECTIONS)) {
    const section = asRecord(entry);
    if (!section) {
      repaired = true;
      continue;
    }

    const heading = cappedText(section.heading, MAX_HEADING_CHARS);
    if (heading.capped) repaired = true;

    const rawParagraphs = Array.isArray(section.paragraphs)
      ? section.paragraphs
      : typeof section.paragraphs === 'string' ||
          (section.paragraphs && typeof section.paragraphs === 'object')
        ? [section.paragraphs]
        : [];
    if (!Array.isArray(section.paragraphs) && rawParagraphs.length > 0) repaired = true;
    const parsedParagraphs: WebParagraph[] = [];

    for (const item of rawParagraphs) {
      if (paragraphs >= WEB_CLEAN_MAX_PARAGRAPHS) {
        repaired = true;
        break;
      }

      let text = '';
      let imageRef: string | undefined;

      if (typeof item === 'string') {
        const coerced = cappedText(item, MAX_PARAGRAPH_CHARS);
        text = coerced.text;
        repaired = true;
      } else {
        const paragraph = asRecord(item);
        if (!paragraph) {
          repaired = true;
          continue;
        }

        const rawText = paragraph.text ?? paragraph.content ?? '';
        const capped = cappedText(rawText, MAX_PARAGRAPH_CHARS);
        text = capped.text;
        if (capped.capped) repaired = true;
        if (typeof paragraph.text !== 'string' && rawText !== '') repaired = true;

        const ref = typeof paragraph.imageRef === 'string' ? paragraph.imageRef.trim() : '';
        if (ref) {
          if (headByRef.has(ref)) imageRef = ref;
          else repaired = true;
        }
      }

      if (!text && !imageRef) continue;

      if (imageRef) {
        if (!usedImageRefs.has(imageRef)) {
          if (usedImageRefs.size >= WEB_CLEAN_MAX_DOCUMENT_IMAGES) {
            imageRef = undefined;
            repaired = true;
          } else {
            usedImageRefs.add(imageRef);
          }
        }

        if (imageRef && !imageMeta.has(imageRef)) {
          const source = headByRef.get(imageRef);
          imageMeta.set(imageRef, {
            ref: imageRef,
            alt: cleanText(source?.alt || source?.title || '').slice(0, MAX_ALT_LENGTH),
          });
          repaired = true;
        }
      }

      parsedParagraphs.push({ text, ...(imageRef ? { imageRef } : {}) });
      if (text) {
        const words = countWords(text);
        cleanedWords += words;
        paragraphWords += words;
      }
      paragraphs += 1;
    }

    if (parsedParagraphs.length === 0 && !heading.text) continue;
    if (heading.text) cleanedWords += countWords(heading.text);
    sections.push({
      ...(heading.text ? { heading: heading.text } : {}),
      paragraphs: parsedParagraphs,
    });
  }

  if (sections.length === 0) return null;
  if (paragraphWords === 0 && usedImageRefs.size === 0) return null;
  if (headWords > 0 && cleanedWords < Math.max(1, Math.floor(headWords * MIN_KEEP_RATIO))) {
    return null;
  }

  // Keep only metadata for images that a paragraph actually references.
  const used = referencedRefs(sections);
  const images = [...imageMeta.values()].filter((image) => used.has(image.ref));
  if (images.length !== imageMeta.size) repaired = true;

  const finalTitle = title.text || cleanText(article.title) || 'Untitled';
  if (!title.text) repaired = true;

  const finalAuthor =
    author.text || cleanText(article.byline ?? article.siteName ?? '').slice(0, MAX_AUTHOR_CHARS);

  return {
    repaired,
    document: {
      title: finalTitle,
      ...(finalAuthor ? { author: finalAuthor } : {}),
      language: article.lang ?? undefined,
      sections,
      images,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Heuristic fallback and tail merge                                   */
/* ------------------------------------------------------------------ */

async function heuristicDocument(article: ExtractedArticle): Promise<WebDocument> {
  // Lazy so the shelf bundle does not pull the EPUB archive builder until an
  // import actually needs it. `build.ts` is a type-only import above.
  const { webDocumentFromArticle } = await import('./build');
  return webDocumentFromArticle(article);
}

async function mergeTail(
  article: ExtractedArticle,
  split: SplitArticle,
  document: WebDocument,
): Promise<WebDocument> {
  if (split.tailBlocks.length === 0) return document;

  const tailImages = imagesForBlocks(article.images, split.tailBlocks);
  const tailArticle: ExtractedArticle = {
    ...article,
    blocks: split.tailBlocks,
    images: tailImages,
    wordCount: split.tailWords,
  };

  const tail = await heuristicDocument(tailArticle);
  const used = referencedRefs(tail.sections);
  const seen = new Set((document.images ?? []).map((image) => image.ref));
  const extraImages = (tail.images ?? []).filter(
    (image) => used.has(image.ref) && !seen.has(image.ref),
  );

  return {
    ...document,
    author: document.author || tail.author,
    language: document.language ?? tail.language,
    sections: [...document.sections, ...tail.sections],
    images: [...(document.images ?? []), ...extraImages],
  };
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

function fallbackReason(error: unknown): CleanFallbackReason {
  if (isByokError(error)) {
    if (error.kind === 'config' || error.kind === 'auth' || error.kind === 'payment') {
      return 'unavailable';
    }
    return 'failed';
  }
  return 'failed';
}

/**
 * Clean one extracted article with a single AI call, or return the heuristic
 * document when that is impossible. An abort is propagated; every AI or
 * validation failure is a normal result with `usedAi: false`.
 */
export async function cleanArticle(
  article: ExtractedArticle,
  options: CleanArticleOptions = {},
): Promise<CleanArticleResult> {
  throwIfAborted(options.signal);

  const fallback = async (reason: CleanFallbackReason): Promise<CleanArticleResult> => ({
    document: await heuristicDocument(article),
    usedAi: false,
    repaired: false,
    fallbackReason: reason,
  });

  if (article.wordCount <= 0 || article.blocks.length === 0) {
    return fallback('empty');
  }

  const split = splitArticle(article.blocks);
  if (split.headWords === 0) return fallback('empty');

  const headImages = imagesForBlocks(article.images, split.headBlocks);
  const blocks = serializeBlocks(split.headBlocks, headImages);
  if (!blocks.trim()) return fallback('empty');

  const prompt = buildCleanPrompt({
    title: article.title,
    author: article.byline ?? article.siteName ?? '',
    siteName: article.siteName ?? '',
    language: article.lang ?? '',
    blocks,
    images: promptImages(headImages),
  });

  try {
    const reply = await collectReply(options.stream ?? defaultCleanStream, {
      messages: [{ role: 'user', content: prompt.prompt }],
      system: prompt.system,
      temperature: WEB_CLEAN_TEMPERATURE,
      maxTokens: WEB_CLEAN_MAX_TOKENS,
      mode: 'chat',
      ...(options.signal ? { signal: options.signal } : {}),
    });

    throwIfAborted(options.signal);

    const parsed = parseCleanReply(reply, article, headImages, split.headWords);
    if (!parsed) return fallback('invalid');

    const document = await mergeTail(article, split, parsed.document);
    return {
      document,
      usedAi: true,
      repaired: parsed.repaired,
      fallbackReason: null,
    };
  } catch (error) {
    if (options.signal?.aborted) throw abortReason(options.signal);
    if (isByokError(error) && error.kind === 'aborted') throw error;
    return fallback(fallbackReason(error));
  }
}
