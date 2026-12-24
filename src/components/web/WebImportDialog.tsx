/**
 * URL → preview → import, with an explicit, costed AI step.
 *
 * The dialog owns the guarded page fetch, Readability extraction and the
 * preview. It does **not** import on paste or on fetch: the reader sees the
 * title, byline, site, word count, image count and estimated cost first, then
 * presses Import. A long article is cleaned only up to the model's reply
 * budget; the rest is carried as readable heuristic text, and the dialog says
 * so before any spend.
 *
 * The AI cleanup goes through the Plan 7 transport, so a hosted build spends
 * the gateway's monthly budget and never sees a key. When AI is unavailable the
 * dialog offers Import without AI with a clear label. Every page failure has a
 * typed sentence: invalid URL, blocked address, robots refusal, paywall/empty,
 * too large, unsupported, network, timeout or rate limit.
 *
 * The same-title decision is the shelf's existing dialog: the web import calls
 * `onConflict`, which Library resolves with `requestConflict`.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  IngestError,
  isIngestCancelled,
  type ConflictDecision,
  type ImportConflict,
} from '../../lib/epub/ingest';
import { canImportFromWeb } from '../../lib/plans/gates';
import {
  cleanArticle,
  estimateWebImportCost,
  formatUsd,
  webAiAvailable,
  WEB_CLEAN_MAX_IMAGE_COUNT,
  WEB_CLEAN_MAX_WORDS,
  type CleanArticleResult,
} from '../../lib/web/clean';
import type { WebImportResult, WebBuildMode } from '../../lib/web/build';
import { extractArticle, ExtractError } from '../../lib/web/extract';
import { checkRobots } from '../../lib/web/robots';
import { MIN_ARTICLE_WORDS } from '../../lib/web/sanitize';
import type { ExtractedArticle } from '../../lib/web/types';
import { tryValidatePublicUrl } from '../../lib/web/url';
import { useT, type MessageKey } from '../../i18n';
import { formatBytes } from '../library/format';
import './web-import.css';

/* ------------------------------------------------------------------ */
/* Small contracts                                                     */
/* ------------------------------------------------------------------ */

type Stage = 'idle' | 'fetching' | 'preview' | 'importing';

type ProgressPhase = 'cleaning' | 'images' | 'building' | 'saving';

interface Progress {
  phase: ProgressPhase;
  done: number;
  total: number;
}

type WebErrorCode =
  | 'invalid-url'
  | 'blocked'
  | 'robots'
  | 'empty'
  | 'too-large'
  | 'unsupported'
  | 'network'
  | 'timeout'
  | 'rate-limited'
  | 'cost'
  | 'build'
  | 'images';

const ERROR_KEYS: Record<WebErrorCode, MessageKey> = {
  'invalid-url': 'web.errorInvalidUrl',
  blocked: 'web.errorBlocked',
  robots: 'web.errorRobots',
  empty: 'web.errorEmpty',
  'too-large': 'web.errorTooLarge',
  unsupported: 'web.errorUnsupported',
  network: 'web.errorNetwork',
  timeout: 'web.errorTimeout',
  'rate-limited': 'web.errorRateLimited',
  cost: 'web.errorCost',
  build: 'web.errorBuild',
  images: 'web.errorImages',
};

const PHASE_KEYS: Record<ProgressPhase, MessageKey> = {
  cleaning: 'web.phaseCleaning',
  images: 'web.phaseImages',
  building: 'web.phaseBuilding',
  saving: 'web.phaseSaving',
};

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const FETCH_TIMEOUT_MS = 20_000;

class WebPageError extends Error {
  readonly code: WebErrorCode;

  constructor(code: WebErrorCode) {
    super(code);
    this.name = 'WebPageError';
    this.code = code;
  }
}

interface FetchFailureBody {
  code?: unknown;
}

/** Map the function's stable code to the one sentence the dialog shows. */
async function readFetchFailure(response: Response): Promise<WebErrorCode> {
  let code = '';
  try {
    const body = (await response.json()) as FetchFailureBody;
    code = typeof body.code === 'string' ? body.code : '';
  } catch {
    // A non-JSON failure is still a network-level failure.
  }

  switch (code) {
    case 'invalid_url':
      return 'invalid-url';
    case 'blocked_address':
      return 'blocked';
    case 'rate_limited':
      return 'rate-limited';
    case 'response_too_large':
    case 'payload_too_large':
    case 'body_too_large':
      return 'too-large';
    case 'unsupported_content_type':
      return 'unsupported';
    case 'upstream_status':
      return 'unsupported';
    case 'timeout':
      return 'timeout';
    default:
      return 'network';
  }
}

async function fetchPageHtml(url: URL, signal: AbortSignal): Promise<string> {
  const controller = new AbortController();
  let timedOut = false;

  const forward = () => controller.abort(signal.reason);
  if (signal.aborted) forward();
  else signal.addEventListener('abort', forward, { once: true });

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch('/api/fetch-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/plain' },
        body: JSON.stringify({ url: url.href, mode: 'html' }),
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
    } catch {
      if (signal.aborted) throw new DOMException('The fetch was cancelled.', 'AbortError');
      throw new WebPageError(timedOut ? 'timeout' : 'network');
    }

    if (!response.ok) throw new WebPageError(await readFetchFailure(response));

    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (type && !type.startsWith('text/plain')) throw new WebPageError('unsupported');

    let text: string;
    try {
      text = await response.text();
    } catch {
      if (signal.aborted) throw new DOMException('The fetch was cancelled.', 'AbortError');
      throw new WebPageError(timedOut ? 'timeout' : 'network');
    }

    if (!text.trim()) throw new WebPageError('empty');
    return text;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', forward);
  }
}

function extractErrorCode(error: unknown): WebErrorCode {
  if (error instanceof ExtractError) {
    if (error.code === 'html-too-large') return 'too-large';
    if (error.code === 'invalid-url') return 'invalid-url';
    if (error.code === 'parser-unavailable' || error.code === 'parse-failed') {
      return 'unsupported';
    }
  }
  return 'unsupported';
}

/** Duck-typed so the dialog never statically imports the EPUB builder. */
function buildErrorKey(error: unknown): MessageKey | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as { name?: unknown; code?: unknown };
  if (record.name !== 'WebBuildError') return null;

  switch (record.code) {
    case 'too-large':
      return 'web.errorTooLarge';
    default:
      // Image failures are handled per image by the builder (placeholders and
      // warnings). A thrown build error means the book itself failed.
      return 'web.errorBuild';
  }
}

function siteLabel(article: ExtractedArticle): string {
  if (article.siteName) return article.siteName;
  try {
    return new URL(article.sourceUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export interface WebImportDialogProps {
  open: boolean;
  onClose: () => void;
  /** The shelf's existing same-title decision. */
  onConflict: (conflict: ImportConflict) => Promise<ConflictDecision>;
  onImported: (result: WebImportResult, cleanup: CleanArticleResult | null) => void;
  onBusyChange?: (busy: boolean) => void;
}

export default function WebImportDialog({
  open,
  onClose,
  onConflict,
  onImported,
  onBusyChange,
}: WebImportDialogProps) {
  const { t, locale } = useT();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const subtitleId = `${baseId}-subtitle`;
  const urlId = `${baseId}-url`;
  const errorId = `${baseId}-error`;
  const previewId = `${baseId}-preview`;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const [url, setUrl] = useState('');
  const [stage, setStage] = useState<Stage>('idle');
  const [article, setArticle] = useState<ExtractedArticle | null>(null);
  const [mode, setMode] = useState<WebBuildMode>('text');
  const [useAi, setUseAi] = useState(false);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);

  const quota = useMemo(() => canImportFromWeb(), []);
  const numberFormat = useMemo(
    () => new Intl.NumberFormat(locale === 'es' ? 'es' : 'en'),
    [locale],
  );

  const busy = stage === 'fetching' || stage === 'importing';

  const estimate = useMemo(
    () =>
      estimateWebImportCost({
        words: article?.wordCount ?? 0,
        images: article?.images.length ?? 0,
        mode,
      }),
    [article, mode],
  );

  const imageCount = Math.min(
    article?.images.length ?? 0,
    WEB_CLEAN_MAX_IMAGE_COUNT,
  );

  /* ---------------------------------------------------------------- */
  /* Open, close, reset                                                */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        returnFocus.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        try {
          dialog.showModal();
        } catch {
          // A second request before the browser settled: already open.
        }
        window.setTimeout(() => urlRef.current?.focus(), 0);
      }
    } else if (dialog.open) {
      dialog.close();
      const target = returnFocus.current;
      returnFocus.current = null;
      target?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void webAiAvailable().then((available) => {
      if (!alive) return;
      setAiAvailable(available);
      setUseAi(available);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (open) return;

    // Reset while the dialog is hidden so a reopen never flashes the previous
    // preview. The URL is kept so a retry is one click.
    abortRef.current?.abort();
    abortRef.current = null;
    setStage('idle');
    setArticle(null);
    setMode('text');
    setError(null);
    setProgress(null);
    setAiAvailable(null);
    setUseAi(false);
    onBusyChange?.(false);
  }, [open, onBusyChange]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const requestClose = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    onBusyChange?.(false);
    onClose();
  }, [onBusyChange, onClose]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.key === 'Escape') {
      // `onCancel` handles Escape natively; this also covers environments that
      // do not dispatch it. Closing aborts an in-flight fetch or import.
      event.preventDefault();
      requestClose();
      return;
    }
    if (event.key !== 'Tab') return;

    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;

    const active = document.activeElement;
    const inside =
      active instanceof HTMLElement && active !== dialog && dialog.contains(active);

    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault();
        last.focus();
      }
    } else if (!inside || active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // A drop on the modal is not a second import; the shelf's window handler must
  // never start one behind an open dialog.
  const swallowDrag = (event: ReactDragEvent<HTMLDialogElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  /* ---------------------------------------------------------------- */
  /* Fetch and preview                                                 */
  /* ---------------------------------------------------------------- */

  const handleFetch = useCallback(async () => {
    if (stage === 'fetching' || stage === 'importing') return;
    setError(null);

    const validation = tryValidatePublicUrl(url);
    if (!validation.ok) {
      const blocked =
        validation.code === 'localhost' ||
        validation.code === 'ip-literal' ||
        validation.code === 'hostname';
      setError(blocked ? 'web.errorBlocked' : 'web.errorInvalidUrl');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setStage('fetching');
    setArticle(null);
    setProgress(null);

    try {
      const robots = await checkRobots(validation.url, { signal: controller.signal });
      if (controller.signal.aborted) return;

      if (!robots.allowed) {
        setError('web.errorRobots');
        setStage('idle');
        return;
      }

      const html = await fetchPageHtml(validation.url, controller.signal);
      if (controller.signal.aborted) return;

      let extracted: ExtractedArticle;
      try {
        extracted = extractArticle(html, validation.url);
      } catch (extractError) {
        setError(ERROR_KEYS[extractErrorCode(extractError)]);
        setStage('idle');
        return;
      }

      if (extracted.wordCount < MIN_ARTICLE_WORDS) {
        setError('web.errorEmpty');
        setStage('idle');
        return;
      }

      // The reader may have closed the dialog while the page was parsing.
      if (!dialogRef.current?.open) return;

      setArticle(extracted);
      setMode('text');
      setError(null);
      setStage('preview');
    } catch (fetchError) {
      if (controller.signal.aborted) return;
      if (!dialogRef.current?.open) return;
      if (fetchError instanceof WebPageError) {
        setError(ERROR_KEYS[fetchError.code]);
      } else if (fetchError instanceof ExtractError) {
        setError(ERROR_KEYS[extractErrorCode(fetchError)]);
      } else {
        setError('web.errorNetwork');
      }
      setStage('idle');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [stage, url]);

  /* ---------------------------------------------------------------- */
  /* Import                                                            */
  /* ---------------------------------------------------------------- */

  const handleImport = useCallback(async () => {
    if (!article || stage !== 'preview' || !quota.allowed) return;
    if (useAi && estimate.overCap) {
      setError('web.errorCost');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setStage('importing');
    setProgress({ phase: useAi ? 'cleaning' : 'building', done: 0, total: 0 });
    onBusyChange?.(true);

    let cleanup: CleanArticleResult | null = null;

    try {
      let document: CleanArticleResult['document'] | undefined;

      if (useAi) {
        cleanup = await cleanArticle(article, { signal: controller.signal });
        if (controller.signal.aborted) return;
        document = cleanup.document;
        if (!cleanup.usedAi) setProgress({ phase: 'building', done: 0, total: 0 });
      }

      const { importWebArticle } = await import('../../lib/web/build');
      if (controller.signal.aborted) return;

      const result = await importWebArticle(article, {
        ...(document ? { document } : {}),
        mode,
        onConflict,
        signal: controller.signal,
        onPhase: (phase) => setProgress({ phase, done: 0, total: 0 }),
        onImageProgress: (done, total) => setProgress({ phase: 'images', done, total }),
      });

      if (controller.signal.aborted) return;
      onImported(result, cleanup);
      onBusyChange?.(false);
      onClose();
    } catch (importError) {
      onBusyChange?.(false);
      // Closing the dialog aborts the import; a late rejection must not
      // resurrect state behind a dialog the reader already dismissed.
      if (!dialogRef.current?.open) return;
      if (controller.signal.aborted) {
        setStage('preview');
        return;
      }
      if (isIngestCancelled(importError)) {
        setStage('preview');
        return;
      }
      if (importError instanceof IngestError) {
        // `IngestError` guarantees the message is a dictionary key.
        setError(importError.message as MessageKey);
        setStage('preview');
        return;
      }
      setError(buildErrorKey(importError) ?? 'web.errorBuild');
      setStage('preview');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [
    article,
    estimate.overCap,
    mode,
    onBusyChange,
    onClose,
    onConflict,
    onImported,
    quota.allowed,
    stage,
    useAi,
  ]);

  const actionsDisabled = stage === 'importing';

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <dialog
      ref={dialogRef}
      className="lib-dialog web-import"
      aria-labelledby={titleId}
      aria-describedby={subtitleId}
      aria-modal="true"
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onKeyDown={handleKeyDown}
      onDragEnter={swallowDrag}
      onDragOver={swallowDrag}
      onDrop={swallowDrag}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        // A click on the dialog's own scrollbar also targets the dialog; only
        // a click outside its box is a backdrop click.
        const rect = event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        if (!inside) requestClose();
      }}
    >
      <div className="lib-dialog__body web-import__body">
        <header className="web-import__head">
          <h2 className="lib-dialog__title" id={titleId}>
            {t('web.importTitle')}
          </h2>
          <p className="lib-dialog__text" id={subtitleId}>
            {t('web.importSubtitle')}
          </p>
        </header>

        <form
          className="web-import__form"
          onSubmit={(event) => {
            event.preventDefault();
            void handleFetch();
          }}
        >
          <label className="web-import__label" htmlFor={urlId}>
            {t('web.urlLabel')}
          </label>
          <div className="web-import__url-row">
            <input
              ref={urlRef}
              id={urlId}
              className="web-import__url"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={t('web.urlPlaceholder')}
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                if (error) setError(null);
                // The preview belongs to the fetched URL; editing the address
                // invalidates it rather than letting Import use a stale page.
                if (article) {
                  setArticle(null);
                  setStage('idle');
                  setProgress(null);
                }
              }}
              disabled={busy}
              aria-invalid={error === 'web.errorInvalidUrl' || error === 'web.errorBlocked'}
              aria-describedby={error ? errorId : undefined}
            />
            <button type="submit" className="lib-btn" disabled={busy || !url.trim()}>
              {stage === 'fetching' ? t('web.fetching') : t('web.fetch')}
            </button>
          </div>
        </form>

        {error ? (
          <p className="web-import__error" id={errorId} role="alert">
            {t(error)}
          </p>
        ) : null}

        {article && (stage === 'preview' || stage === 'importing') ? (
          <section className="web-import__preview" aria-labelledby={previewId}>
            <p className="smallcaps" id={previewId}>
              {t('web.preview')}
            </p>
            <h3 className="web-import__title">{article.title}</h3>
            <p className="web-import__byline">
              {article.byline
                ? t('web.byline', { author: article.byline })
                : t('web.unknownAuthor')}
            </p>

            <ul className="web-import__facts">
              <li>
                <span>{t('web.site')}</span>
                <strong>{siteLabel(article) || '—'}</strong>
              </li>
              <li>
                <span>{t('web.words', { count: numberFormat.format(article.wordCount) })}</span>
              </li>
              <li>
                <span>{t('web.images', { count: numberFormat.format(article.images.length) })}</span>
              </li>
            </ul>

            <fieldset className="web-import__modes" disabled={actionsDisabled}>
              <legend className="web-import__label">{t('web.mode')}</legend>

              <label
                className={`web-import__mode${mode === 'text' ? ' is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name={`${baseId}-mode`}
                  value="text"
                  checked={mode === 'text'}
                  onChange={() => setMode('text')}
                />
                <span>
                  <strong>{t('web.modeText')}</strong>
                  <small>{t('web.modeTextHint')}</small>
                </span>
              </label>

              <label
                className={`web-import__mode${mode === 'rich' ? ' is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name={`${baseId}-mode`}
                  value="rich"
                  checked={mode === 'rich'}
                  disabled={imageCount === 0}
                  onChange={() => setMode('rich')}
                />
                <span>
                  <strong>{t('web.modeRich')}</strong>
                  <small>{t('web.modeRichHint', { count: imageCount })}</small>
                </span>
              </label>
            </fieldset>

            <label className={`web-import__ai${useAi ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                checked={useAi}
                disabled={aiAvailable !== true || actionsDisabled}
                onChange={(event) => setUseAi(event.target.checked)}
              />
              <span>
                <strong>{t('web.useAi')}</strong>
                <small>
                  {aiAvailable === null
                    ? t('web.aiChecking')
                    : aiAvailable
                      ? t('web.useAiHint')
                      : t('web.aiUnavailable')}
                </small>
              </span>
            </label>

            <div className="web-import__cost" aria-live="polite">
              <p>
                {t('web.estimatedCost', {
                  cost: formatUsd(useAi ? estimate.aiUsd : 0),
                })}
              </p>
              {mode === 'rich' ? (
                <p>
                  {t('web.estimatedSize', {
                    size: formatBytes(estimate.imageDownloadBytes),
                  })}
                </p>
              ) : null}
              {useAi && estimate.words > WEB_CLEAN_MAX_WORDS ? (
                <p className="web-import__note">
                  {t('web.firstWords', { count: numberFormat.format(WEB_CLEAN_MAX_WORDS) })}
                </p>
              ) : null}
              {useAi && estimate.overCap ? (
                <p className="web-import__error" role="alert">
                  {t('web.errorCost')}
                </p>
              ) : null}
              <p className="web-import__quota">
                {quota.allowance.remaining === null
                  ? t('web.remainingUnlimited')
                  : t('web.remaining', {
                      count: numberFormat.format(quota.allowance.remaining),
                    })}
              </p>
            </div>
          </section>
        ) : null}

        {stage === 'importing' && progress ? (
          <div className="web-import__progress" role="status" aria-live="polite">
            <p>
              {t('web.importingProgress', {
                current: progress.total > 0 ? progress.done : 1,
                total: progress.total > 0 ? progress.total : 1,
                phase: t(PHASE_KEYS[progress.phase]),
              })}
            </p>
            <progress
              max={progress.total > 0 ? progress.total : 1}
              value={progress.total > 0 ? progress.done : undefined}
            />
          </div>
        ) : null}

        <footer className="web-import__legal">
          <p>{t('web.legalNotice')}</p>
          <p>{t('web.robotsNotice')}</p>
        </footer>

        <div className="lib-dialog__actions web-import__actions">
          <button type="button" className="lib-btn lib-btn--quiet" onClick={requestClose}>
            {t('web.cancel')}
          </button>
          {stage === 'preview' ? (
            <button
              type="button"
              className="lib-btn lib-btn--primary"
              onClick={() => void handleImport()}
              disabled={!quota.allowed || (useAi && estimate.overCap)}
            >
              {useAi ? t('web.import') : t('web.importWithoutAi')}
            </button>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
