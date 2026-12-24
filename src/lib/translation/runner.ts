/**
 * The module-level translation runner.
 *
 * One job runs chapter by chapter, in reading order, and every chapter is
 * written as one whole row after it finishes (or after a batch failure leaves a
 * partial result). A tab close, a pause or a cancel never leaves a half-written
 * chapter: the in-flight chapter has no row update until it is complete, and a
 * failure writes a complete partial row in one `put`.
 *
 * Lifecycle:
 *   draft/ready/paused/error/running → running → done
 *                                      ↘ paused (retryable; 429/402 lands here)
 *                                      ↘ cancelled
 *                                      ↘ error (source book gone / unreadable)
 *
 * The runner is module-level on purpose: the studio panel can close and
 * navigate while a job keeps going. Pause and cancel abort the in-flight fetch
 * through the engine's AbortSignal; resume reloads every chapter from
 * IndexedDB, skips complete `done` chapters and continues with the stored
 * source paragraphs. Nothing depends on React state.
 *
 * Re-running a chapter reuses any aligned translations that are still present,
 * so a failure halfway through a long chapter does not pay for those paragraphs
 * twice. Chapters are sequential; two books may run at once, but one book can
 * only have one active job.
 *
 * Tokens and cost are accumulated per call. A connection may report exact
 * usage; today's `streamChat` does not, so the engine's documented estimate is
 * used instead. The job row is the durable counter.
 *
 * No browser API at module scope. Importing this module starts nothing;
 * `resumeJob` is explicit and the studio calls it on mount.
 */

import { getAiConfig } from '../ai/config';
import { requireProviderKey } from '../byok/keys';
import { baseUrlFor, loadPrefs, modelFor } from '../byok/prefs';
import { requireProvider } from '../byok/providers';
import { proxyEnabled, streamChat } from '../byok/stream';
import type { BookRecord } from '../contracts';
import { getBook } from '../storage/library';
import { yieldToIdle } from '../study/text';
import {
  alignBatchPairs,
  isChapterComplete,
  sourceParagraphsFromPairs,
  validateChapterAlignment,
} from './align';
import { batchChapter, type SourceParagraph } from './chunk';
import {
  TRANSLATION_DEFAULT_PRICE,
  type TranslationPrice,
} from './cost';
import {
  isTranslationEngineError,
  translateBatch,
  TranslationEngineError,
  type TranslationEngineConnection,
} from './engine';
import { extractBook, type ExtractionResult } from './extract';
import { loadChapters, loadJob, saveChapter, saveJob } from './store';
import {
  MAX_TRANSLATION_CHAPTERS,
  MAX_TRANSLATION_ERROR_CHARS,
  type TranslationChapter,
  type TranslationJob,
  type TranslationPair,
} from './types';

/* ------------------------------------------------------------------ */
/* Public event surface                                                */
/* ------------------------------------------------------------------ */

export type TranslationRunEventType =
  | 'start'
  | 'extracting'
  | 'chapter'
  | 'paused'
  | 'error'
  | 'cancelled'
  | 'done';

export interface TranslationRunEvent {
  type: TranslationRunEventType;
  /** Persisted snapshot at the moment of the event. */
  job: TranslationJob;
  chapter?: TranslationChapter;
  chapterIndex?: number;
}

export type TranslationListener = (event: TranslationRunEvent) => void;

export type TranslationRunnerFailure =
  | 'busy'
  | 'missing-job'
  | 'missing-book'
  | 'empty-book'
  | 'config'
  | 'storage';

export class TranslationRunnerError extends Error {
  readonly code: TranslationRunnerFailure;

  constructor(code: TranslationRunnerFailure, message: string) {
    super(message);
    this.name = 'TranslationRunnerError';
    this.code = code;
    Object.setPrototypeOf(this, TranslationRunnerError.prototype);
  }
}

export type TranslationExtractor = (
  book: BookRecord,
  signal?: AbortSignal,
) => Promise<ExtractionResult>;

export interface TranslationRunnerOptions {
  connection: TranslationEngineConnection;
  /** Test/fixture seam; defaults to the real EPUB/PDF extractor. */
  extract?: TranslationExtractor;
  /** Source units per request; defaults to the plan's ~700 words. */
  batchWords?: number;
  /** Per-batch deadline; defaults to the engine's 120 s. */
  batchTimeoutMs?: number;
  /** Reply cap; defaults to the engine's 1,200. */
  maxOutputTokens?: number;
  temperature?: number;
  /** Pricing used for `estimatedCostUsd`; defaults to `cost.ts`. */
  price?: TranslationPrice;
  /** One-run progress hook; `subscribe` sees every run. */
  onEvent?: TranslationListener;
}

export interface TranslationPrepareOptions {
  /** The already-loaded source row, when the caller has it. */
  book?: BookRecord;
  extract?: TranslationExtractor;
  signal?: AbortSignal;
}

/* ------------------------------------------------------------------ */
/* Module state                                                        */
/* ------------------------------------------------------------------ */

interface ActiveRun {
  controller: AbortController;
  stopReason: 'pause' | 'cancel' | null;
  promise: Promise<TranslationJob>;
}

const runs = new Map<string, ActiveRun>();
const byBook = new Map<string, string>();
const listeners = new Set<TranslationListener>();

/** Subscribe to every run's state changes. Returns an unsubscribe function. */
export function subscribe(listener: TranslationListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function activeJobForBook(sourceBookId: string): string | null {
  return byBook.get(sourceBookId) ?? null;
}

export function isJobActive(jobId: string): boolean {
  return runs.has(jobId);
}

export function activeJobIds(): string[] {
  return [...runs.keys()];
}

function cloneJob(job: TranslationJob): TranslationJob {
  return {
    ...job,
    ...(job.styleBible
      ? {
          styleBible: {
            ...job.styleBible,
            catchphrases: [...job.styleBible.catchphrases],
          },
        }
      : {}),
    ...(job.glossary ? { glossary: job.glossary.map((entry) => ({ ...entry })) } : {}),
  };
}

function cloneChapter(chapter: TranslationChapter): TranslationChapter {
  return {
    ...chapter,
    pairs: chapter.pairs.map((pair) => ({ ...pair })),
  };
}

function emit(
  type: TranslationRunEventType,
  job: TranslationJob,
  extra?: { chapter?: TranslationChapter; chapterIndex?: number },
  onEvent?: TranslationListener,
): void {
  const event: TranslationRunEvent = {
    type,
    job: cloneJob(job),
    ...(extra && extra.chapter ? { chapter: cloneChapter(extra.chapter) } : {}),
    ...(extra && extra.chapterIndex !== undefined
      ? { chapterIndex: extra.chapterIndex }
      : {}),
  };

  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch {
      // A broken pane must not stop the job or the other listeners.
    }
  }
  if (onEvent) {
    try {
      onEvent(event);
    } catch {
      // Same rule for the per-run hook.
    }
  }
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  const error = new Error('Translation was paused.');
  error.name = 'AbortError';
  throw error;
}

function isAbort(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError')
  );
}

function readable(error: unknown, fallback: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const clean = raw.replace(/\s+/g, ' ').trim();
  return (clean || fallback).slice(0, MAX_TRANSLATION_ERROR_CHARS);
}

function asEngineFailure(error: unknown): TranslationEngineError {
  if (isTranslationEngineError(error)) return error;
  if (isAbort(error)) {
    return new TranslationEngineError({ code: 'aborted', cause: error });
  }
  return new TranslationEngineError({ code: 'provider', cause: error });
}

function defaultExtractor(
  book: BookRecord,
  signal?: AbortSignal,
): Promise<ExtractionResult> {
  return extractBook(book, signal ? { signal } : {});
}

function cleanPrice(price: TranslationPrice | undefined): TranslationPrice {
  const input = price?.inputUsdPerMillion;
  const output = price?.outputUsdPerMillion;
  return {
    inputUsdPerMillion:
      typeof input === 'number' && Number.isFinite(input) && input >= 0
        ? input
        : TRANSLATION_DEFAULT_PRICE.inputUsdPerMillion,
    outputUsdPerMillion:
      typeof output === 'number' && Number.isFinite(output) && output >= 0
        ? output
        : TRANSLATION_DEFAULT_PRICE.outputUsdPerMillion,
  };
}

function tokenCost(
  current: number,
  tokensIn: number,
  tokensOut: number,
  price: TranslationPrice,
): number {
  const base =
    typeof current === 'number' && Number.isFinite(current) && current > 0 ? current : 0;
  const input = Math.max(0, Math.round(tokensIn));
  const output = Math.max(0, Math.round(tokensOut));
  return (
    base +
    (input * price.inputUsdPerMillion + output * price.outputUsdPerMillion) / 1_000_000
  );
}

function countDone(
  byIndex: ReadonlyMap<number, TranslationChapter>,
  chapterCount: number,
): number {
  let done = 0;
  for (let index = 0; index < chapterCount; index += 1) {
    const chapter = byIndex.get(index);
    if (chapter?.status === 'done' && isChapterComplete(chapter.pairs)) done += 1;
  }
  return done;
}

function sourceOf(chapter: TranslationChapter): SourceParagraph[] {
  return sourceParagraphsFromPairs(chapter.index, chapter.pairs);
}

function translationMap(
  source: readonly SourceParagraph[],
  pairs: readonly TranslationPair[],
): Map<string, { translation: string; note?: string }> {
  const aligned = alignBatchPairs(source, pairs);
  const translations = new Map<string, { translation: string; note?: string }>();
  for (const pair of aligned) {
    if (!pair.translation.trim()) continue;
    translations.set(pair.id, {
      translation: pair.translation,
      ...(pair.note ? { note: pair.note } : {}),
    });
  }
  return translations;
}

function buildChapterPairs(
  source: readonly SourceParagraph[],
  translations: ReadonlyMap<string, { translation: string; note?: string }>,
): TranslationPair[] {
  return source.map((paragraph) => {
    const hit = translations.get(paragraph.id);
    return {
      id: paragraph.id,
      original: paragraph.text,
      translation: hit?.translation ?? '',
      ...(hit?.note ? { note: hit.note } : {}),
    };
  });
}

function withoutFinished(job: TranslationJob): TranslationJob {
  const next: TranslationJob = { ...job };
  delete next.error;
  delete next.finishedAt;
  return next;
}

/* ------------------------------------------------------------------ */
/* Connection factory                                                  */
/* ------------------------------------------------------------------ */

/**
 * Adapt Plan 7's `streamChat` to the engine's connection seam.
 *
 * Hosted builds send only the prompt and `mode: "translate"`; the gateway owns
 * the key and model. BYOK builds decrypt the reader's key lazily inside the
 * stream, exactly like the quick and agent paths.
 */
export async function createTranslationConnection(): Promise<TranslationEngineConnection> {
  const config = getAiConfig();

  if (config.mode === 'hosted') {
    return {
      model: config.hostedModel || 'hosted',
      label: config.hostedProviderLabel,
      stream: (request) =>
        streamChat({
          messages: [{ role: 'user', content: request.prompt }],
          system: request.system,
          temperature: request.temperature,
          maxTokens: request.maxTokens,
          mode: 'translate',
          ...(request.signal ? { signal: request.signal } : {}),
        }),
    };
  }

  try {
    const prefs = await loadPrefs();
    const provider = requireProvider(prefs.provider);
    const model = modelFor(prefs, provider.id).trim();
    if (!model) {
      throw new TranslationRunnerError(
        'config',
        `Choose a ${provider.label} model in Chat settings first.`,
      );
    }

    const baseUrl = baseUrlFor(prefs, provider.id).trim();
    const useProxy = provider.id === 'custom' && proxyEnabled();

    return {
      model,
      label: provider.label,
      stream: async function* (request) {
        const apiKey = await requireProviderKey(provider);
        const stream = streamChat({
          provider: provider.id,
          model,
          apiKey,
          ...(baseUrl ? { baseUrl } : {}),
          ...(useProxy ? { useProxy: true } : {}),
          messages: [{ role: 'user', content: request.prompt }],
          system: request.system,
          temperature: request.temperature,
          maxTokens: request.maxTokens,
          mode: 'translate',
          ...(request.signal ? { signal: request.signal } : {}),
        });
        for await (const delta of stream) yield delta;
      },
    };
  } catch (error) {
    if (error instanceof TranslationRunnerError) throw error;
    throw new TranslationRunnerError(
      'config',
      readable(error, 'The translation provider is not configured.'),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Chapter preparation                                                 */
/* ------------------------------------------------------------------ */

/**
 * Make sure every chapter row exists with its source paragraphs.
 *
 * This is safe to call before Start: it extracts the book, writes one pending
 * row per chapter and sets `chapterCount`. A later call sees the rows and does
 * no work. Existing `done` chapters survive; a changed source invalidates the
 * old translations for that chapter instead of silently aligning them.
 */
export async function prepareJobChapters(
  job: TranslationJob,
  options: TranslationPrepareOptions = {},
): Promise<TranslationJob> {
  if (!job?.id || !job.sourceBookId) {
    throw new TranslationRunnerError(
      'missing-job',
      'This translation job is missing its source book.',
    );
  }

  const book =
    options.book ??
    (await getBook(job.sourceBookId).catch(() => {
      throw new TranslationRunnerError(
        'storage',
        'The library could not be read. Try again when storage is available.',
      );
    }));
  if (!book) {
    throw new TranslationRunnerError(
      'missing-book',
      'The source book is no longer on the shelf.',
    );
  }
  const signal = options.signal;
  if (signal) throwIfAborted(signal);

  const existing = await loadChapters(job.id);
  const byIndex = new Map<number, TranslationChapter>();
  for (const chapter of existing) byIndex.set(chapter.index, chapter);

  const declared = Math.max(0, Math.min(MAX_TRANSLATION_CHAPTERS, job.chapterCount));
  const hasSource = (chapter: TranslationChapter | undefined): boolean =>
    Boolean(
      chapter &&
        chapter.pairs.length > 0 &&
        chapter.pairs.every((pair) => pair.original.trim().length > 0),
    );
  const needsExtraction =
    declared <= 0 ||
    existing.length === 0 ||
    Array.from({ length: declared }, (_, index) => index).some(
      (index) => !hasSource(byIndex.get(index)),
    );

  if (!needsExtraction) {
    const done = countDone(byIndex, declared);
    if (done !== job.doneChapters) {
      return saveJob({ ...job, doneChapters: done, updatedAt: Date.now() });
    }
    return job;
  }

  const extract = options.extract ?? defaultExtractor;
  const result = await extract(book, options.signal);
  const chapters = result.chapters.slice(0, MAX_TRANSLATION_CHAPTERS);
  if (chapters.length === 0) {
    throw new TranslationRunnerError(
      'empty-book',
      'No readable text was found in this book.',
    );
  }

  const stamp = Date.now();

  for (const chapter of chapters) {
    if (signal) throwIfAborted(signal);
    const previous = byIndex.get(chapter.index);

    // A complete done chapter is already the source of truth. A done row whose
    // pairs no longer match the extracted text is rebuilt below.
    if (previous && previous.status === 'done') {
      const report = validateChapterAlignment(
        chapter.index,
        chapter.paragraphs,
        previous.pairs,
      );
      if (report.complete) continue;
    }

    const previousPairs = new Map<string, TranslationPair>();
    if (previous) {
      for (const pair of previous.pairs) {
        if (!previousPairs.has(pair.id)) previousPairs.set(pair.id, pair);
      }
    }

    const pairs: TranslationPair[] = chapter.paragraphs.map((paragraph) => {
      const old = previousPairs.get(paragraph.id);
      const reusable =
        old && old.original === paragraph.text && old.translation.trim()
          ? old
          : null;
      return {
        id: paragraph.id,
        original: paragraph.text,
        translation: reusable ? reusable.translation : '',
        ...(reusable?.note ? { note: reusable.note } : {}),
      };
    });

    const saved = await saveChapter({
      jobId: job.id,
      index: chapter.index,
      sourceHref: chapter.sourceHref,
      label: chapter.label,
      status: 'pending',
      pairs,
      tokens: previous?.tokens ?? 0,
      createdAt: previous?.createdAt ?? stamp,
      updatedAt: stamp,
    });
    byIndex.set(chapter.index, saved);
  }

  const done = countDone(byIndex, chapters.length);
  return saveJob({
    ...job,
    chapterCount: chapters.length,
    doneChapters: done,
    updatedAt: Date.now(),
  });
}

/* ------------------------------------------------------------------ */
/* Job execution                                                       */
/* ------------------------------------------------------------------ */

interface RunTokens {
  input: number;
  output: number;
}

async function finishStop(
  job: TranslationJob,
  run: ActiveRun,
  options: TranslationRunnerOptions,
  price: TranslationPrice,
  tokens: RunTokens,
): Promise<TranslationJob> {
  const stamp = Date.now();
  const cancel = run.stopReason === 'cancel';

  const next: TranslationJob = {
    ...withoutFinished(job),
    status: cancel ? 'cancelled' : 'paused',
    updatedAt: stamp,
    ...(cancel ? { finishedAt: stamp } : {}),
    ...(tokens.input > 0 || tokens.output > 0
      ? {
          tokensIn: job.tokensIn + tokens.input,
          tokensOut: job.tokensOut + tokens.output,
          estimatedCostUsd: tokenCost(
            job.estimatedCostUsd,
            tokens.input,
            tokens.output,
            price,
          ),
        }
      : {}),
  };

  try {
    job = await saveJob(next);
  } catch {
    job = next;
  }
  emit(cancel ? 'cancelled' : 'paused', job, undefined, options.onEvent);
  return job;
}

async function fatalJob(
  job: TranslationJob,
  message: string,
  options: TranslationRunnerOptions,
): Promise<TranslationJob> {
  const stamp = Date.now();
  const next: TranslationJob = {
    ...job,
    status: 'error',
    error: message,
    updatedAt: stamp,
    finishedAt: stamp,
  };

  try {
    job = await saveJob(next);
  } catch {
    job = next;
  }
  emit('error', job, undefined, options.onEvent);
  return job;
}

async function pauseForBatchFailure(
  job: TranslationJob,
  chapter: TranslationChapter,
  source: readonly SourceParagraph[],
  translations: Map<string, { translation: string; note?: string }>,
  mistake: TranslationEngineError,
  runTokens: RunTokens,
  byIndex: Map<number, TranslationChapter>,
  options: TranslationRunnerOptions,
  price: TranslationPrice,
  chapterTokens: number,
): Promise<TranslationJob> {
  const pairs = buildChapterPairs(source, translations);
  const stamp = Date.now();

  let savedChapter: TranslationChapter | null = null;
  try {
    savedChapter = await saveChapter({
      ...chapter,
      status: 'error',
      pairs,
      tokens: chapterTokens + runTokens.input + runTokens.output,
      updatedAt: stamp,
    });
    byIndex.set(chapter.index, savedChapter);
  } catch {
    // The previous whole row survives; the job still pauses with the sentence.
  }

  const done = countDone(byIndex, job.chapterCount);
  const next: TranslationJob = {
    ...job,
    status: 'paused',
    error: mistake.message,
    doneChapters: done,
    tokensIn: job.tokensIn + runTokens.input,
    tokensOut: job.tokensOut + runTokens.output,
    estimatedCostUsd: tokenCost(
      job.estimatedCostUsd,
      runTokens.input,
      runTokens.output,
      price,
    ),
    updatedAt: stamp,
  };
  delete next.finishedAt;

  try {
    job = await saveJob(next);
  } catch {
    job = next;
  }

  emit(
    'chapter',
    job,
    { chapter: savedChapter ?? chapter, chapterIndex: chapter.index },
    options.onEvent,
  );
  emit('paused', job, { chapterIndex: chapter.index }, options.onEvent);
  return job;
}

async function executeJob(
  initial: TranslationJob,
  options: TranslationRunnerOptions,
  run: ActiveRun,
): Promise<TranslationJob> {
  let job = initial;
  const price = cleanPrice(options.price);

  // Tokens from the in-flight chapter. Persisted on chapter completion, on a
  // batch failure, or when a pause/cancel stops the chapter.
  let pending: RunTokens = { input: 0, output: 0 };

  try {
    let book: BookRecord | undefined;
    try {
      book = await getBook(job.sourceBookId);
    } catch {
      return await fatalJob(
        job,
        'The library could not be read. Try again when storage is available.',
        options,
      );
    }
    if (!book) {
      return await fatalJob(
        job,
        'The source book is no longer on the shelf.',
        options,
      );
    }

    job = await saveJob({
      ...withoutFinished(job),
      status: 'running',
      updatedAt: Date.now(),
    });
    emit('start', job, undefined, options.onEvent);

    try {
      emit('extracting', job, undefined, options.onEvent);
      job = await prepareJobChapters(job, {
        book,
        extract: options.extract,
        signal: run.controller.signal,
      });
    } catch (error) {
      if (run.stopReason || isAbort(error)) {
        return await finishStop(job, run, options, price, pending);
      }
      return await fatalJob(
        job,
        readable(error, 'This book could not be prepared for translation.'),
        options,
      );
    }

    const loaded = await loadChapters(job.id);
    const byIndex = new Map<number, TranslationChapter>();
    for (const chapter of loaded) byIndex.set(chapter.index, chapter);

    for (let index = 0; index < job.chapterCount; index += 1) {
      throwIfAborted(run.controller.signal);

      const chapter = byIndex.get(index);
      if (
        !chapter ||
        chapter.pairs.length === 0 ||
        chapter.pairs.some((pair) => !pair.original.trim())
      ) {
        return await fatalJob(
          job,
          'A chapter of the source book is missing. Retry to rebuild it.',
          options,
        );
      }

      const source = sourceOf(chapter);
      if (source.length === 0) {
        return await fatalJob(
          job,
          'A chapter of the source book has no readable text.',
          options,
        );
      }

      const translations = translationMap(source, chapter.pairs);
      if (chapter.status === 'done' && source.every((p) => translations.has(p.id))) {
        continue;
      }

      const skipIds = new Set(translations.keys());
      const batches = batchChapter(index, source, {
        skipIds,
        ...(options.batchWords !== undefined ? { maxWords: options.batchWords } : {}),
      });

      // Announce the chapter before its first request; Phase 5 can show which
      // chapter is active without a second "running" row to clean up on pause.
      emit('chapter', job, { chapter, chapterIndex: index }, options.onEvent);

      pending = { input: 0, output: 0 };
      let chapterTokens = chapter.tokens ?? 0;
      let failed: TranslationEngineError | null = null;

      for (const batch of batches) {
        throwIfAborted(run.controller.signal);

        try {
          const result = await translateBatch(
            {
              paragraphs: batch.paragraphs,
              previous: batch.previous,
              sourceLang: job.sourceLang,
              targetLang: job.targetLang,
              styleBible: job.styleBible ?? null,
              glossary: job.glossary ?? [],
              signal: run.controller.signal,
              ...(options.batchTimeoutMs !== undefined
                ? { batchTimeoutMs: options.batchTimeoutMs }
                : {}),
              ...(options.maxOutputTokens !== undefined
                ? { maxTokens: options.maxOutputTokens }
                : {}),
              ...(options.temperature !== undefined
                ? { temperature: options.temperature }
                : {}),
            },
            {
              connection: options.connection,
              ...(options.batchTimeoutMs !== undefined
                ? { batchTimeoutMs: options.batchTimeoutMs }
                : {}),
              ...(options.maxOutputTokens !== undefined
                ? { maxTokens: options.maxOutputTokens }
                : {}),
              ...(options.temperature !== undefined
                ? { temperature: options.temperature }
                : {}),
            },
          );

          pending.input += result.tokensIn;
          pending.output += result.tokensOut;

          for (const pair of result.pairs) {
            if (!pair.translation.trim()) continue;
            translations.set(pair.id, {
              translation: pair.translation,
              ...(pair.note ? { note: pair.note } : {}),
            });
          }
        } catch (error) {
          const mistake = asEngineFailure(error);
          pending.input += mistake.tokensIn;
          pending.output += mistake.tokensOut;

          for (const pair of mistake.pairs) {
            if (!pair.translation.trim() || translations.has(pair.id)) continue;
            translations.set(pair.id, {
              translation: pair.translation,
              ...(pair.note ? { note: pair.note } : {}),
            });
          }

          if (mistake.code === 'aborted') {
            return await finishStop(job, run, options, price, pending);
          }

          failed = mistake;
          break;
        }
      }

      if (failed) {
        return await pauseForBatchFailure(
          job,
          chapter,
          source,
          translations,
          failed,
          pending,
          byIndex,
          options,
          price,
          chapterTokens,
        );
      }

      const pairs = buildChapterPairs(source, translations);
      const report = validateChapterAlignment(index, source, pairs);

      if (!report.ok || !report.complete) {
        return await pauseForBatchFailure(
          job,
          chapter,
          source,
          translations,
          new TranslationEngineError({ code: 'incomplete' }),
          pending,
          byIndex,
          options,
          price,
          chapterTokens,
        );
      }

      const savedChapter = await saveChapter({
        ...chapter,
        status: 'done',
        pairs,
        tokens: chapterTokens + pending.input + pending.output,
        updatedAt: Date.now(),
      });
      byIndex.set(index, savedChapter);

      const done = countDone(byIndex, job.chapterCount);
      job = await saveJob({
        ...job,
        doneChapters: done,
        tokensIn: job.tokensIn + pending.input,
        tokensOut: job.tokensOut + pending.output,
        estimatedCostUsd: tokenCost(
          job.estimatedCostUsd,
          pending.input,
          pending.output,
          price,
        ),
        updatedAt: Date.now(),
      });
      pending = { input: 0, output: 0 };

      emit(
        'chapter',
        job,
        { chapter: savedChapter, chapterIndex: index },
        options.onEvent,
      );
      await yieldToIdle();
    }

    const done = countDone(byIndex, job.chapterCount);

    // A pause that lands on the last chapter must not turn a finished book
    // into "paused with 300/300 chapters". Completed work wins.
    if (done < job.chapterCount) {
      if (run.stopReason) {
        return await finishStop(job, run, options, price, pending);
      }
      return await fatalJob(
        job,
        'A chapter of the source book was not completed. Retry to rebuild it.',
        options,
      );
    }

    job = await saveJob({
      ...withoutFinished(job),
      status: 'done',
      doneChapters: done,
      finishedAt: Date.now(),
      updatedAt: Date.now(),
    });
    emit('done', job, undefined, options.onEvent);
    return job;
  } catch (error) {
    if (run.stopReason || isAbort(error)) {
      return await finishStop(job, run, options, price, pending);
    }
    return await fatalJob(
      job,
      readable(error, 'The translation stopped unexpectedly.'),
      options,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Public lifecycle                                                    */
/* ------------------------------------------------------------------ */

/**
 * Start or resume one job. Resolves when the job stops running (done, paused,
 * cancelled or error). Calling it twice for the same job returns the same run.
 * A second job for the same book is refused synchronously with `busy`.
 */
export async function startJob(
  jobId: string,
  options: TranslationRunnerOptions,
): Promise<TranslationJob> {
  if (!jobId) {
    throw new TranslationRunnerError(
      'missing-job',
      'That translation job does not exist.',
    );
  }
  if (!options?.connection || typeof options.connection.stream !== 'function') {
    throw new TranslationRunnerError(
      'config',
      'The translation provider is not configured.',
    );
  }

  const alreadyRunning = runs.get(jobId);
  if (alreadyRunning) return alreadyRunning.promise;

  const initial = await loadJob(jobId);
  if (!initial) {
    throw new TranslationRunnerError(
      'missing-job',
      'That translation job does not exist.',
    );
  }
  if (initial.status === 'done' || initial.status === 'cancelled') return initial;

  // Re-check after the load: two calls can interleave at the await.
  const startedMeanwhile = runs.get(jobId);
  if (startedMeanwhile) return startedMeanwhile.promise;

  const other = byBook.get(initial.sourceBookId);
  if (other && other !== jobId) {
    throw new TranslationRunnerError(
      'busy',
      'Another translation is already running for this book. Wait for it to finish or pause it.',
    );
  }

  const controller = new AbortController();
  const run: ActiveRun = {
    controller,
    stopReason: null,
    promise: Promise.resolve(initial),
  };

  // Reserve both maps before any further await.
  runs.set(jobId, run);
  byBook.set(initial.sourceBookId, jobId);

  const promise = executeJob(initial, options, run)
    .catch(async (error): Promise<TranslationJob> => {
      // `executeJob` handles its own failures; this is the last line of defence
      // against an unhandled rejection from a broken store write.
      const next: TranslationJob = {
        ...initial,
        status: 'error',
        error: readable(error, 'The translation stopped unexpectedly.'),
        updatedAt: Date.now(),
        finishedAt: Date.now(),
      };
      try {
        return await saveJob(next);
      } catch {
        return next;
      }
    })
    .finally(() => {
      if (runs.get(jobId) === run) runs.delete(jobId);
      if (byBook.get(initial.sourceBookId) === jobId) {
        byBook.delete(initial.sourceBookId);
      }
    });

  run.promise = promise;
  return promise;
}

/** Resume a paused, errored or crashed job. */
export function resumeJob(
  jobId: string,
  options: TranslationRunnerOptions,
): Promise<TranslationJob> {
  return startJob(jobId, options);
}

/** Retry a chapter/job after a batch failure; alias of `resumeJob`. */
export function retryJob(
  jobId: string,
  options: TranslationRunnerOptions,
): Promise<TranslationJob> {
  return startJob(jobId, options);
}

/**
 * Pause an active job (aborting its current fetch) or mark a persisted
 * `running` row as paused after a reload. Resolves with the stored job.
 */
export async function pauseJob(
  jobId: string,
): Promise<TranslationJob | undefined> {
  const run = runs.get(jobId);
  if (run) {
    if (run.stopReason !== 'cancel') run.stopReason = 'pause';
    try {
      run.controller.abort();
    } catch {
      // Already aborted.
    }
    return await run.promise;
  }

  const job = await loadJob(jobId);
  if (!job) return undefined;
  if (job.status === 'done' || job.status === 'cancelled' || job.status === 'paused') {
    return job;
  }
  if (job.status !== 'running' && job.status !== 'error') return job;

  const next: TranslationJob = {
    ...withoutFinished(job),
    status: 'paused',
    updatedAt: Date.now(),
  };
  const saved = await saveJob(next);
  emit('paused', saved);
  return saved;
}

/**
 * Cancel a job and abort its current fetch. Completed chapters stay; the
 * in-flight chapter is never written halfway.
 */
export async function cancelJob(
  jobId: string,
): Promise<TranslationJob | undefined> {
  const run = runs.get(jobId);
  if (run) {
    run.stopReason = 'cancel';
    try {
      run.controller.abort();
    } catch {
      // Already aborted.
    }
    return await run.promise;
  }

  const job = await loadJob(jobId);
  if (!job) return undefined;
  if (job.status === 'done' || job.status === 'cancelled') return job;

  const stamp = Date.now();
  const next: TranslationJob = {
    ...withoutFinished(job),
    status: 'cancelled',
    updatedAt: stamp,
    finishedAt: stamp,
  };
  const saved = await saveJob(next);
  emit('cancelled', saved);
  return saved;
}

/**
 * The singleton surface. Phase 5 may import either the named functions or this
 * object; both are the same module-level run map and listener set.
 */
export const runner = {
  start: startJob,
  resume: resumeJob,
  retry: retryJob,
  pause: pauseJob,
  cancel: cancelJob,
  prepare: prepareJobChapters,
  connection: createTranslationConnection,
  subscribe,
  activeJobForBook,
  isJobActive,
  activeJobIds,
};
