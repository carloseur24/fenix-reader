/**
 * In-place Markdown editor for Markdown-derived books.
 *
 * One island, mounted on `/read/<id>` for the whole reader route. It returns
 * `null` unless the address bar asks for `?edit=md` *and* the stored book is an
 * editable Markdown book (`sourceFormat === 'md'` plus a recoverable
 * `source.md`). There is no second reader and no second route.
 *
 * The surface is a native `<dialog>` opened with `showModal()`:
 *
 *  - the top layer hides the reader and makes the rest of the document inert,
 *    so there is no double scroll and no rail/reader focus target behind it;
 *  - `cancel` is intercepted for the unsaved guard, so Escape asks exactly
 *    once before discarding;
 *  - closing is a real navigation back to `/read/<id>`, which is also the
 *    cleanest way to make the reader load the rebuilt blob after a save.
 *
 * The preview is the Markdown core's own renderer (`html: false`, allowed
 * links only, images reduced to alt text) rendered into a fully sandboxed
 * iframe. A second DOM pass removes anything interactive the renderer should
 * never emit, and the iframe's CSP blocks network access.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SyntheticEvent as ReactSyntheticEvent } from 'react';
import type { BookRecord } from '../../lib/contracts';
import { get } from '../../lib/db';
import { resolveBookId } from '../../lib/navigation';
import {
  isMarkdownEditError,
  MAX_EDITABLE_MARKDOWN_BYTES,
  readMarkdownSourceForEdit,
  readMarkdownSourceText,
  rebuildMarkdownBook,
  withTimeout,
} from '../../lib/storage';
import { useT, type MessageKey } from '../../i18n';
import type { Vars } from '../../i18n/t';
import './markdown-editor.css';

interface Props {
  bookId?: string;
}

/** Kept in sync with the listener in `EpubReader.tsx`; both strings are local. */
const MARKDOWN_EDITOR_EVENT = 'rr:markdown-editor';
const PREVIEW_DEBOUNCE_MS = 180;
const SAVED_RELOAD_DELAY_MS = 700;

type Phase = 'loading' | 'editing' | 'saving' | 'saved' | 'unavailable';
type PaneTab = 'source' | 'preview';

interface EditorCopyError {
  key: MessageKey;
  vars?: Vars;
}

export interface PreviewPalette {
  paper: string;
  paperSunk: string;
  ink: string;
  inkSoft: string;
  rule: string;
  accent: string;
}

/** Renders Markdown source to the sanitized preview HTML. */
type PreviewRenderer = (source: string) => string;

let previewRendererPromise: Promise<PreviewRenderer> | null = null;

function loadPreviewRenderer(): Promise<PreviewRenderer> {
  // Lazy on purpose: the reader mounts this island on every `/read/<id>` so the
  // Markdown engine must not join the bundle unless the editor actually opens.
  // The front-matter block is metadata for the book, not body text, so the
  // preview drops it exactly as the importer does.
  previewRendererPromise ??= Promise.all([
    import('../../lib/markdown/core/render'),
    import('../../lib/markdown/core/frontmatter'),
  ])
    .then(([{ createMarkdownRenderer }, { parseFrontMatter }]) => {
      const renderer = createMarkdownRenderer();
      return (source: string) => renderer.render(parseFrontMatter(source).body);
    })
    .catch((error: unknown) => {
      // A failed chunk must not poison every later preview in this session.
      previewRendererPromise = null;
      throw error;
    });
  return previewRendererPromise;
}

function notifyMarkdownEditor(open: boolean): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  // The reader island can mount before or after this one; the DOM marker is
  // the late-mount answer to "is the editor actually open?" when the event has
  // already fired.
  document.documentElement.dataset.markdownEditorState = open ? 'open' : 'closed';
  window.dispatchEvent(
    new CustomEvent(MARKDOWN_EDITOR_EVENT, { detail: { open } }),
  );
}

function editingRequested(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('edit') === 'md';
  } catch {
    return false;
  }
}

/** Resolve after one paint, so a reader that was somehow open has torn down. */
function afterEditorStopsReader(): Promise<void> {
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    // A hidden tab pauses rAF. A save is user-initiated, but this bound keeps
    // the promise from hanging if the browser throttles the frame anyway.
    window.setTimeout(finish, 250);
  });
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function wordCount(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/u).length;
}

function formatWords(count: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(count);
  } catch {
    return String(count);
  }
}

function markdownFileName(title: string): string {
  const base = title
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${base || 'book'}.md`;
}

function cssValue(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch {
    return fallback;
  }
}

function readPreviewPalette(): PreviewPalette {
  return {
    paper: cssValue('--paper', '#F6F2E9'),
    paperSunk: cssValue('--paper-sunk', '#EDE7DA'),
    ink: cssValue('--ink', '#071836'),
    inkSoft: cssValue('--ink-soft', '#4A5262'),
    rule: cssValue('--rule', '#D9D1C1'),
    accent: cssValue('--accent-text', '#7A5C16'),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Defence in depth on top of `html: false`: the core renderer cannot emit
 * raw HTML today, but the preview contract is "nothing interactive ever runs
 * in this frame", so remove the dangerous tag set and every `on*` attribute
 * before the HTML is handed to the sandbox.
 */
export function sanitizePreviewHtml(html: string): string {
  if (typeof DOMParser === 'undefined') return html;

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');
  } catch {
    return '';
  }

  doc.body
    .querySelectorAll(
      'script, iframe, object, embed, form, input, button, select, textarea, link, meta, base, style',
    )
    .forEach((element) => element.remove());

  for (const element of Array.from(doc.body.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      if (name.startsWith('on') || name === 'style' || name === 'srcdoc' || name === 'formaction') {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (name === 'href' && !/^(?:https?:|mailto:|#)/i.test(value)) {
        element.removeAttribute(attribute.name);
      }
      if (name === 'src' && !/^data:image\//i.test(value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }

  return doc.body.innerHTML;
}

export function buildPreviewDocument(
  html: string,
  palette: PreviewPalette,
  emptyLabel: string,
): string {
  const safe = sanitizePreviewHtml(html);
  const body = safe.trim()
    ? safe
    : `<p class="md-preview-empty">${escapeHtml(emptyLabel)}</p>`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; object-src 'none'; frame-src 'none'; form-action 'none';">
<base target="_blank">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  html { background: ${palette.paper}; }
  body {
    min-height: 100%;
    padding: 20px 22px 40px;
    background: ${palette.paper};
    color: ${palette.ink};
    font-family: Georgia, 'Times New Roman', serif;
    font-size: 16px;
    line-height: 1.65;
    overflow-wrap: anywhere;
  }
  h1, h2, h3, h4, h5, h6 {
    margin: 1.2em 0 0.45em;
    color: ${palette.ink};
    font-family: 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    line-height: 1.22;
  }
  h1 { font-size: 1.65em; }
  h2 { font-size: 1.38em; }
  h3 { font-size: 1.18em; }
  h4, h5, h6 { font-size: 1em; }
  p, ul, ol, blockquote, pre, table { margin: 0 0 0.9em; }
  ul, ol { padding-left: 1.4em; }
  li { margin: 0.18em 0; }
  a { color: ${palette.accent}; text-decoration: underline; text-underline-offset: 2px; }
  blockquote {
    margin-left: 0;
    padding: 0.15em 0 0.15em 1em;
    border-left: 3px solid ${palette.rule};
    color: ${palette.inkSoft};
  }
  code, pre {
    font-family: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.88em;
  }
  code { background: ${palette.paperSunk}; padding: 0.08em 0.3em; }
  pre {
    overflow-x: auto;
    padding: 12px 14px;
    border: 1px solid ${palette.rule};
    background: ${palette.paperSunk};
    line-height: 1.5;
  }
  pre code { padding: 0; background: transparent; }
  hr { border: 0; border-top: 1px solid ${palette.rule}; margin: 1.4em 0; }
  table { width: 100%; border-collapse: collapse; font-size: 0.94em; }
  th, td { border: 1px solid ${palette.rule}; padding: 6px 8px; text-align: left; }
  img { max-width: 100%; height: auto; }
  .md-preview-empty { color: ${palette.inkSoft}; font-style: italic; }
</style>
</head>
<body>${body}</body>
</html>`;
}

function editorErrorFor(error: unknown): EditorCopyError {
  if (isMarkdownEditError(error)) {
    switch (error.code) {
      case 'missing-book':
        return { key: 'editor.error.missingBook' };
      case 'not-markdown':
        return { key: 'editor.error.notMarkdown' };
      case 'hash-collision':
        return { key: 'editor.error.hashCollision', vars: error.vars };
      case 'invalid-source': {
        const reason = String(error.vars?.reason ?? 'conversion');
        if (reason === 'empty') return { key: 'editor.error.empty' };
        if (reason === 'too-large') return { key: 'editor.error.tooLarge' };
        if (reason === 'too-many-headings') return { key: 'editor.error.tooManyHeadings' };
        return { key: 'editor.error.invalid' };
      }
      case 'rebuild-failed':
        return { key: 'editor.error.rebuild' };
      case 'save-failed':
        return { key: 'editor.error.save' };
      default:
        return { key: 'editor.error.generic' };
    }
  }
  return { key: 'editor.error.generic' };
}

export default function MarkdownEditor({ bookId = '' }: Props) {
  const { t, locale } = useT();
  const requested = useMemo(editingRequested, []);
  const [resolvedId] = useState(() => resolveBookId(bookId));
  const [book, setBook] = useState<BookRecord | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [original, setOriginal] = useState('');
  const [source, setSource] = useState('');
  const [tab, setTab] = useState<PaneTab>('source');
  const [error, setError] = useState<EditorCopyError | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [palette] = useState<PreviewPalette>(readPreviewPalette);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const leavingRef = useRef(false);
  const savingRef = useRef(false);

  const dirty = phase !== 'loading' && phase !== 'unavailable' && source !== original;
  const open = phase === 'editing' || phase === 'saving' || phase === 'saved';
  const busy = phase === 'saving' || phase === 'saved';
  const words = useMemo(() => wordCount(source), [source]);
  const formattedWords = useMemo(() => formatWords(words, locale), [locale, words]);
  const previewDocument = useMemo(
    () => buildPreviewDocument(previewHtml, palette, t('editor.previewEmpty')),
    [palette, previewHtml, t],
  );

  /* ---------------------------------------------------------------- */
  /* Load the source                                                   */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;

    if (!requested) {
      setPhase('unavailable');
      return () => {
        cancelled = true;
      };
    }

    if (!resolvedId) {
      notifyMarkdownEditor(false);
      setPhase('unavailable');
      return () => {
        cancelled = true;
      };
    }

    setPhase('loading');

    void (async () => {
      try {
        const record = await withTimeout(
          get('books', resolvedId),
          12000,
          'editor.loadTimeout',
        );
        if (cancelled) return;

        if (!record || record.sourceFormat !== 'md') {
          notifyMarkdownEditor(false);
          setPhase('unavailable');
          return;
        }

        const recovered = await withTimeout(
          readMarkdownSourceForEdit(record),
          20000,
          'editor.loadTimeout',
        );
        if (cancelled) return;

        if (recovered === null) {
          // An older or foreign EPUB has no `source.md`; the reader owns the
          // page again and the editor must not stay in front of it.
          notifyMarkdownEditor(false);
          setPhase('unavailable');
          return;
        }

        // Stop any reader that booted before this island resolved its source.
        notifyMarkdownEditor(true);
        setBook(record);
        setOriginal(recovered);
        setSource(recovered);
        setPhase('editing');
      } catch {
        if (cancelled) return;
        notifyMarkdownEditor(false);
        setPhase('unavailable');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [requested, resolvedId]);

  /* ---------------------------------------------------------------- */
  /* Dialog, scroll lock and focus                                     */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;
    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch {
        // Older engines without dialog support still get the `open` attribute.
        dialog.setAttribute('open', '');
      }
    }

    const body = document.body;
    const root = document.documentElement;
    // The editor island is a sibling of `.reader-stage` on the page, so this
    // inerts the reader even on an engine whose dialog fallback is not modal.
    const stage = document.querySelector<HTMLElement>('.reader-stage');
    const previousOverflow = body.style.overflow;
    const previousRootOverflow = root.style.overflow;
    const previousStageInert = stage?.inert ?? false;
    body.style.overflow = 'hidden';
    root.style.overflow = 'hidden';
    body.classList.add('md-editor-open');
    if (stage) stage.inert = true;

    return () => {
      body.style.overflow = previousOverflow;
      root.style.overflow = previousRootOverflow;
      body.classList.remove('md-editor-open');
      if (stage) stage.inert = previousStageInert;
    };
  }, [open]);

  useEffect(() => {
    if (phase !== 'editing') return;
    const frame = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [phase]);

  useEffect(
    () => () => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      try {
        if (dialog.open) dialog.close();
      } catch {
        // Already detached.
      }
    },
    [],
  );

  /* ---------------------------------------------------------------- */
  /* Unsaved guard                                                     */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (!dirty) return;

    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (leavingRef.current || phase === 'saved') return;
      event.preventDefault();
      // Legacy browsers still require a truthy value.
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, phase]);

  /* ---------------------------------------------------------------- */
  /* Live preview                                                      */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadPreviewRenderer()
        .then((renderer) => {
          if (cancelled) return;
          setPreviewHtml(renderer(source));
        })
        .catch(() => {
          if (!cancelled) setPreviewHtml('');
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, source]);

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  const leaveEditor = useCallback(() => {
    leavingRef.current = true;
    abortRef.current?.abort(new DOMException('The editor was closed.', 'AbortError'));
    // `replace` keeps the editor out of the history: Back goes to whatever
    // opened the reader, not to a query that reopens the editor. The full
    // navigation (and its unmount cleanup) is what closes the dialog; doing it
    // manually here would leave an inert stage behind if navigation stalled.
    window.location.replace(`/read/${encodeURIComponent(resolvedId)}`);
  }, [resolvedId]);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    leaveEditor();
  }, [busy, dirty, leaveEditor]);

  const save = useCallback(async () => {
    if (!book || busy || savingRef.current) return;
    if (!dirty) return;

    if (source.trim() === '') {
      setError({ key: 'editor.error.empty' });
      return;
    }

    if (source.length > MAX_EDITABLE_MARKDOWN_BYTES || utf8Bytes(source) > MAX_EDITABLE_MARKDOWN_BYTES) {
      setError({ key: 'editor.error.tooLarge' });
      return;
    }

    setError(null);
    setConfirmDiscard(false);
    savingRef.current = true;
    setPhase('saving');

    // The reader is suppressed while `?edit=md` is present, but a rendition
    // that booted before this island resolved must be gone before the row is
    // rebuilt: its cleanup flushes the old CFI. Wait for that commit, then let
    // the rebuild write the new progress row.
    const controller = new AbortController();
    abortRef.current = controller;
    notifyMarkdownEditor(true);
    await afterEditorStopsReader();

    // A close/discard during that wait must not rebuild a book the reader is
    // already leaving.
    if (controller.signal.aborted || leavingRef.current) {
      abortRef.current = null;
      savingRef.current = false;
      return;
    }

    try {
      await rebuildMarkdownBook(book.id, source, { signal: controller.signal });
      if (controller.signal.aborted || leavingRef.current) return;
      setOriginal(source);
      setPhase('saved');
      setError(null);
      leavingRef.current = true;
      window.setTimeout(() => {
        window.location.replace(`/read/${encodeURIComponent(book.id)}`);
      }, SAVED_RELOAD_DELAY_MS);
    } catch (caught) {
      if (controller.signal.aborted || leavingRef.current) {
        savingRef.current = false;
        return;
      }
      savingRef.current = false;
      setPhase('editing');
      setError(editorErrorFor(caught));
    } finally {
      abortRef.current = null;
    }
  }, [book, busy, dirty, source]);

  const download = useCallback(async () => {
    if (!book || downloading || busy) return;
    setDownloading(true);
    setError(null);
    try {
      const text = await readMarkdownSourceText(book.fileBlob);
      if (text === null) {
        setError({ key: 'editor.error.downloadUnavailable' });
        return;
      }

      const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = markdownFileName(book.title);
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError({ key: 'editor.error.downloadUnavailable' });
    } finally {
      setDownloading(false);
    }
  }, [book, busy, downloading]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      void save();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, save]);

  const onCancel = useCallback(
    (event: ReactSyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      if (confirmDiscard) {
        setConfirmDiscard(false);
        window.requestAnimationFrame(() => textareaRef.current?.focus());
        return;
      }
      requestClose();
    },
    [confirmDiscard, requestClose],
  );

  if (!requested || !open || !book) return null;

  const count = formattedWords;
  const savedStatus = phase === 'saved';
  const editorLabel = t('editor.kicker');

  return (
    <dialog
      ref={dialogRef}
      className="md-editor"
      data-markdown-editor
      data-md-editor
      data-md-dirty={dirty ? 'true' : 'false'}
      aria-label={`${editorLabel}: ${book.title}`}
      onCancel={onCancel}
    >
      <div
        className="md-editor__shell"
        aria-hidden={confirmDiscard ? 'true' : undefined}
        inert={confirmDiscard ? true : undefined}
      >
        <header className="md-editor__head">
          <div className="md-editor__identity">
            <p className="md-editor__kicker">{editorLabel}</p>
            <h1 className="md-editor__title" title={book.title}>
              {book.title}
            </h1>
            <p className="md-editor__meta">
              <span data-md-word-count={words}>
                {t('editor.wordCount', { count })}
              </span>
              <span className="md-editor__dirty" data-md-dirty={dirty ? 'true' : 'false'}>
                {dirty ? t('editor.unsaved') : t('editor.noChanges')}
              </span>
            </p>
          </div>

          <div className="md-editor__actions">
            <button
              type="button"
              className="md-editor__button"
              data-md-download
              onClick={() => void download()}
              disabled={busy || downloading}
            >
              {t('editor.download')}
            </button>
            <button
              type="button"
              className="md-editor__button"
              data-md-close
              onClick={requestClose}
              disabled={busy}
            >
              {t('common.close')}
            </button>
            <button
              type="button"
              className="md-editor__button md-editor__button--primary"
              data-md-save
              onClick={() => void save()}
              disabled={busy || !dirty}
            >
              {phase === 'saving'
                ? t('common.saving')
                : phase === 'saved'
                  ? t('common.saved')
                  : t('common.save')}
            </button>
          </div>
        </header>

        <div
          className="md-editor__tabs"
          data-md-tabs
          role="tablist"
          aria-label={t('editor.viewLabel')}
        >
          <button
            type="button"
            className="md-editor__tab"
            data-md-tab="source"
            role="tab"
            id="md-editor-tab-source"
            aria-selected={tab === 'source'}
            aria-controls="md-editor-pane-source"
            onClick={() => setTab('source')}
          >
            {t('editor.sourceTab')}
          </button>
          <button
            type="button"
            className="md-editor__tab"
            data-md-tab="preview"
            role="tab"
            id="md-editor-tab-preview"
            aria-selected={tab === 'preview'}
            aria-controls="md-editor-pane-preview"
            onClick={() => setTab('preview')}
          >
            {t('editor.previewTab')}
          </button>
        </div>

        <div className="md-editor__panes">
          <section
            className="md-editor__pane md-editor__pane--source"
            data-md-pane="source"
            data-active={tab === 'source' ? 'true' : 'false'}
            id="md-editor-pane-source"
            role="tabpanel"
            aria-labelledby="md-editor-tab-source"
          >
            <label className="visually-hidden" htmlFor="md-editor-textarea">
              {t('editor.sourceLabel')}
            </label>
            <textarea
              ref={textareaRef}
              id="md-editor-textarea"
              className="md-editor__textarea"
              data-md-textarea
              value={source}
              onChange={(event) => {
                setSource(event.target.value);
                setError(null);
              }}
              spellCheck
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              wrap="soft"
              readOnly={busy}
              aria-describedby="md-editor-hint md-editor-shortcut"
            />
          </section>

          <section
            className="md-editor__pane md-editor__pane--preview"
            data-md-pane="preview"
            data-active={tab === 'preview' ? 'true' : 'false'}
            id="md-editor-pane-preview"
            role="tabpanel"
            aria-labelledby="md-editor-tab-preview"
          >
            {/* Same-origin only so the app's `frame-src 'self'` policy accepts
                the srcdoc; without allow-scripts nothing inside can execute. */}
            <iframe
              className="md-editor__preview"
              data-md-preview
              title={t('editor.previewLabel')}
              sandbox="allow-same-origin"
              tabIndex={-1}
              referrerPolicy="no-referrer"
              srcDoc={previewDocument}
            />
          </section>
        </div>

        <footer className="md-editor__foot">
          <p className="md-editor__hint" id="md-editor-hint">
            {t('editor.hint')}
          </p>
          <p className="md-editor__shortcut" id="md-editor-shortcut">
            {t('editor.saveHint')}
          </p>
          {error ? (
            <p className="md-editor__error" data-md-error role="alert">
              {t(error.key, error.vars)}
            </p>
          ) : null}
          {savedStatus ? (
            <p className="md-editor__saved" data-md-status="saved" role="status">
              {t('editor.savedReloading')}
            </p>
          ) : null}
        </footer>
      </div>

      {confirmDiscard ? (
        <div
          className="md-editor__confirm"
          data-md-discard
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="md-editor-confirm-title"
          aria-describedby="md-editor-confirm-body"
        >
          <div className="md-editor__confirm-card">
            <h2 className="md-editor__confirm-title" id="md-editor-confirm-title">
              {t('editor.unsavedTitle')}
            </h2>
            <p className="md-editor__confirm-body" id="md-editor-confirm-body">
              {t('editor.unsavedBody')}
            </p>
            <div className="md-editor__confirm-actions">
              <button
                type="button"
                className="md-editor__button"
                data-md-keep-editing
                onClick={() => {
                  setConfirmDiscard(false);
                  window.requestAnimationFrame(() => textareaRef.current?.focus());
                }}
                autoFocus
              >
                {t('editor.keepEditing')}
              </button>
              <button
                type="button"
                className="md-editor__button md-editor__button--danger"
                data-md-discard-confirm
                onClick={leaveEditor}
              >
                {t('editor.discard')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
