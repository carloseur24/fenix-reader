/**
 * The reader workspace.
 *
 * One island owns the book load, the format switch and — when the URL carries a
 * valid `?compare=` — the pane tree. The single-book path is deliberately the
 * same reader the route mounted before this extraction: same state cards, same
 * EPUB/PDF component, same rail hydration. Compare only changes what surrounds
 * the readers:
 *
 *   - the route book is the primary pane and keeps full reader chrome;
 *   - companions are compact panes with their own header and no portal;
 *   - the study rail is hidden by the page while compare is active.
 *
 * An invalid compare query never mounts the stage. It keeps the single reader
 * alive and adds one sentence, exactly as the parser contract requires.
 */
import { useEffect, useMemo, useState } from 'react';
import { useT, type MessageKey } from '../../i18n';
import type { BookRecord } from '../../lib/contracts';
import { get } from '../../lib/db';
import { resolveBookId } from '../../lib/navigation';
import { listShelf } from '../../lib/storage';
import { COMPARE_QUERY_PARAM } from '../../lib/compare/types';
import { parseCompareFromSearch } from '../../lib/compare/url';
import {
  ComparePaneContext,
  createComparePaneBinding,
} from '../../lib/compare/pane';
import { hydrateRail, setRailBookId, setRailBooks } from '../chrome/rail-store';
import CompareStage, { type CompareStagePane } from '../compare/CompareStage';
import EpubReader from '../epub/EpubReader';
import ReaderState from '../epub/ReaderState';
import PdfReader from '../pdf/PdfReader';
import '../epub/reader.css';
import '../compare/compare.css';

interface Props {
  /** Build-time shell hint (always '' or 'offline'); resolve from the URL. */
  bookId?: string;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'missing' }
  | { status: 'error'; detail: string }
  | { status: 'ready'; book: BookRecord };

type PaneState =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'error'; detail: string }
  | { status: 'ready'; book: BookRecord };

interface CompareRequest {
  active: boolean;
  invalid: boolean;
  ids: string[];
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error.trim();
  return 'reader.libraryReadError';
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = 0;

    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      if (timer) window.clearTimeout(timer);
      reject(error);
    };

    timer = window.setTimeout(() => fail(new Error(message)), ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        if (timer) window.clearTimeout(timer);
        resolve(value);
      },
      fail,
    );
  });
}

/** Read the compare request once; the URL is the source of truth. */
function readCompareRequest(primaryId: string): CompareRequest {
  if (typeof window === 'undefined') return { active: false, invalid: false, ids: [] };

  const params = new URLSearchParams(window.location.search);
  if (!params.has(COMPARE_QUERY_PARAM)) {
    return { active: false, invalid: false, ids: [] };
  }

  const parsed = parseCompareFromSearch(window.location.search, primaryId);
  return {
    active: !parsed.invalid && parsed.ids.length > 0,
    invalid: parsed.invalid,
    ids: parsed.ids,
  };
}

function isEmptyEpub(book: BookRecord): boolean {
  return (
    book.kind === 'epub' &&
    (!book.fileBlob ||
      typeof book.fileBlob.arrayBuffer !== 'function' ||
      book.fileBlob.size === 0)
  );
}

/**
 * One compare pane's content. The binding is per pane and stable for the
 * book's lifetime; the reader publishes a `ComparePaneHandle` into it, never
 * into the global `ReaderHandle`.
 */
function PaneReader({
  book,
  chrome,
  dockBar,
  onRemove,
}: {
  book: BookRecord;
  chrome: 'full' | 'compact';
  /** Primary compare pane: keep the full bar inside the pane, not the strip. */
  dockBar?: boolean;
  onRemove?: () => void;
}) {
  const binding = useMemo(() => createComparePaneBinding(book.id), [book.id]);

  return (
    <ComparePaneContext.Provider value={binding}>
      {book.kind === 'epub' ? (
        <EpubReader book={book} chrome={chrome} dockBar={dockBar} onRemove={onRemove} />
      ) : (
        <PdfReader
          bookId={book.id}
          bookRecord={book}
          chrome={chrome}
          dockBar={dockBar}
          onRemove={onRemove}
        />
      )}
    </ComparePaneContext.Provider>
  );
}

function stateMessage(state: PaneState | LoadState, t: ReturnType<typeof useT>['t']): string | undefined {
  return state.status === 'error' ? t(state.detail as MessageKey) : undefined;
}

export default function ReaderWorkspace({ bookId = '' }: Props) {
  const { t } = useT();
  const [resolvedId] = useState(() => resolveBookId(bookId));
  const [request] = useState(() => readCompareRequest(resolvedId));
  const [primary, setPrimary] = useState<LoadState>(() =>
    resolvedId ? { status: 'loading' } : { status: 'empty' },
  );
  const [compareIds, setCompareIds] = useState<string[]>(() => request.ids);
  const [linked, setLinked] = useState(true);
  const [follow, setFollow] = useState<Record<string, boolean>>({});
  const [companions, setCompanions] = useState<Record<string, PaneState>>(() => {
    const initial: Record<string, PaneState> = {};
    for (const id of request.ids) initial[id] = { status: 'loading' };
    return initial;
  });

  /**
   * Compare owns the full width: the page hides the rail and collapses the
   * shell grid. The inline script in the route does this before hydration;
   * this effect corrects a malformed query back to the single-book layout.
   */
  useEffect(() => {
    const root = document.documentElement;
    if (request.active) root.dataset.compare = 'true';
    else delete root.dataset.compare;

    return () => {
      delete root.dataset.compare;
    };
  }, [request.active]);

  useEffect(() => {
    let cancelled = false;

    if (!resolvedId) {
      setPrimary({ status: 'empty' });
      return () => {
        cancelled = true;
      };
    }

    setPrimary({ status: 'loading' });

    /**
     * The rail store is per page. On `/` the shelf fills it; a direct reader
     * load starts empty (or hydrates an older `rr:rail`), so the `All Books`
     * select must be repopulated here. Compare hides the rail, so this only
     * runs for the single-book path.
     */
    const syncRail = (loaded: BookRecord): void => {
      hydrateRail();
      void listShelf()
        .then((entries) => {
          if (cancelled) return;
          setRailBooks(entries.map((entry) => ({ id: entry.book.id, title: entry.book.title })));
          setRailBookId(loaded.id);
        })
        .catch(() => {
          if (cancelled) return;
          setRailBooks([{ id: loaded.id, title: loaded.title }]);
          setRailBookId(loaded.id);
        });
    };

    void (async () => {
      try {
        const book = await withTimeout(
          get('books', resolvedId),
          12000,
          'reader.libraryTimeout',
        );
        if (cancelled) return;

        if (!book) {
          setPrimary({ status: 'missing' });
          return;
        }

        if (!request.active) syncRail(book);

        if (isEmptyEpub(book)) {
          setPrimary({ status: 'error', detail: 'reader.emptyFile' });
          return;
        }

        setPrimary({ status: 'ready', book });
      } catch (error) {
        if (!cancelled) {
          setPrimary({ status: 'error', detail: describeError(error) });
        }
      }
    })();

    for (const id of request.ids) {
      if (!request.active) break;
      void (async () => {
        try {
          const book = await withTimeout(
            get('books', id),
            12000,
            'reader.libraryTimeout',
          );
          if (cancelled) return;

          if (!book) {
            setCompanions((previous) => ({ ...previous, [id]: { status: 'empty' } }));
            return;
          }
          if (isEmptyEpub(book)) {
            setCompanions((previous) => ({
              ...previous,
              [id]: { status: 'error', detail: 'reader.emptyFile' },
            }));
            return;
          }

          setCompanions((previous) => ({ ...previous, [id]: { status: 'ready', book } }));
        } catch (error) {
          if (!cancelled) {
            setCompanions((previous) => ({
              ...previous,
              [id]: { status: 'error', detail: describeError(error) },
            }));
          }
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [request, resolvedId]);

  const removePane = (id: string): void => {
    const next = compareIds.filter((entry) => entry !== id);
    setCompareIds(next);

    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (next.length > 0) params.set(COMPARE_QUERY_PARAM, next.join(','));
    else params.delete(COMPARE_QUERY_PARAM);
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  };

  const canRemovePane = compareIds.length > 1;

  const panes = useMemo<CompareStagePane[]>(() => {
    const primaryPane: CompareStagePane = {
      id: resolvedId || 'primary',
      title: primary.status === 'ready' ? primary.book.title : '',
      kind: primary.status === 'ready' ? primary.book.kind : 'epub',
      status:
        primary.status === 'ready'
          ? 'ready'
          : primary.status === 'loading'
            ? 'loading'
            : primary.status === 'empty'
              ? 'empty'
              : 'error',
      message: stateMessage(primary, t),
      removable: false,
      follow: follow[resolvedId || 'primary'] ?? true,
      content:
        primary.status === 'ready' ? (
          <PaneReader book={primary.book} chrome="full" dockBar />
        ) : null,
    };

    const companionPanes = compareIds.map((id): CompareStagePane => {
      const state: PaneState = companions[id] ?? { status: 'loading' };
      return {
        id,
        title: state.status === 'ready' ? state.book.title : '',
        kind: state.status === 'ready' ? state.book.kind : 'epub',
        status:
          state.status === 'ready'
            ? 'ready'
            : state.status === 'loading'
              ? 'loading'
              : state.status === 'empty'
                ? 'empty'
                : 'error',
        message: stateMessage(state, t),
        removable: true,
        follow: follow[id] ?? true,
        content:
          state.status === 'ready' ? (
            <PaneReader
              book={state.book}
              chrome="compact"
              onRemove={canRemovePane ? () => removePane(id) : undefined}
            />
          ) : null,
      };
    });

    return [primaryPane, ...companionPanes];
  }, [canRemovePane, companions, compareIds, follow, primary, resolvedId, t]);

  const notice = request.invalid ? (
    <p className="compare-invalid" role="status">
      {t('compare.invalidBody')}
    </p>
  ) : null;

  if (request.active) {
    return (
      <CompareStage
        panes={panes}
        primaryId={resolvedId}
        linked={linked}
        onLinkedChange={setLinked}
        onFollowChange={(id, next) =>
          setFollow((previous) => ({ ...previous, [id]: next }))
        }
        onRemovePane={removePane}
        emptyMessage={t('compare.emptyBody')}
      />
    );
  }

  const content = (() => {
    if (primary.status === 'loading') {
      return (
        <ReaderState
          kicker={t('reader.kicker')}
          title={t('reader.openingTitle')}
          body={<p>{t('reader.openingBody')}</p>}
          loading
        />
      );
    }

    if (primary.status === 'empty') {
      return (
        <ReaderState
          kicker={t('meta.defaultTitle')}
          title={t('reader.noBookTitle')}
          body={<p>{t('reader.noBookBody')}</p>}
          action={
            <a className="rr-reader-state__action" href="/library">
              {t('reader.goToLibrary')}
            </a>
          }
        />
      );
    }

    if (primary.status === 'missing') {
      return (
        <ReaderState
          kicker={t('reader.kicker')}
          title={t('reader.bookNotFoundTitle')}
          body={<p>{t('reader.bookNotFoundBody')}</p>}
          action={
            <a className="rr-reader-state__action" href="/library">
              {t('reader.goToLibrary')}
            </a>
          }
        />
      );
    }

    if (primary.status === 'error') {
      return (
        <ReaderState
          kicker={t('reader.kicker')}
          title={t('reader.couldNotOpenTitle')}
          body={<p>{t(primary.detail as MessageKey)}</p>}
          tone="alert"
          action={
            <a className="rr-reader-state__action" href="/library">
              {t('reader.goToLibrary')}
            </a>
          }
        />
      );
    }

    return primary.book.kind === 'epub' ? (
      <EpubReader book={primary.book} />
    ) : (
      <PdfReader bookId={primary.book.id} bookRecord={primary.book} />
    );
  })();

  return (
    <>
      {notice}
      {content}
    </>
  );
}
