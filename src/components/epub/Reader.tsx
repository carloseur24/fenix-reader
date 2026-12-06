/**
 * EPUB island entry point.
 *
 * Loads the BookRecord by id from IndexedDB, then hands the actual engine to
 * EpubReader. Returns null for anything that is not an EPUB: PdfReader is
 * mounted beside this component on /read/[id] and owns PDFs, exactly as it owns
 * the wrong-kind case for us.
 */
import { useEffect, useState } from 'react';
import { useT, type MessageKey } from '../../i18n';
import type { BookRecord } from '../../lib/contracts';
import { get } from '../../lib/db';
import { resolveBookId } from '../../lib/navigation';
import { listShelf } from '../../lib/storage';
import { hydrateRail, setRailBookId, setRailBooks } from '../chrome/rail-store';
import EpubReader from './EpubReader';
import ReaderState from './ReaderState';
import './reader.css';

interface Props {
  bookId?: string;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'empty' }
  | { status: 'missing' }
  | { status: 'other' }
  | { status: 'error'; detail: string }
  | { status: 'ready'; book: BookRecord };

/**
 * Keeps a thrown message as-is (it may be an i18n key from a lib module, or raw
 * browser text) and falls back to a key the render site translates.
 */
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

export default function Reader({ bookId }: Props) {
  const { t } = useT();
  // The static shell is served for every /read/<id>; the address bar is the
  // source of truth. The prop only helps outside a browser.
  const [resolvedId] = useState(() => resolveBookId(bookId));
  const [state, setState] = useState<LoadState>(
    resolvedId ? { status: 'loading' } : { status: 'empty' },
  );

  useEffect(() => {
    let cancelled = false;

    if (!resolvedId) {
      setState({ status: 'empty' });
      return () => {
        cancelled = true;
      };
    }

    setState({ status: 'loading' });

    /**
     * The rail store is per page. On `/` the shelf fills it; a direct reader
     * load starts empty (or hydrates an older `rr:rail`), so the `All Books`
     * select must be repopulated here. This runs for PDFs too: BookRecord.kind
     * only decides which renderer owns the body.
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
          // A failed shelf read must not poison the reader; still point the
          // selector at the book whose page we are on.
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
          setState({ status: 'missing' });
          return;
        }

        syncRail(book);

        if (book.kind !== 'epub') {
          // PdfReader renders instead.
          setState({ status: 'other' });
          return;
        }

        if (
          !book.fileBlob ||
          typeof book.fileBlob.arrayBuffer !== 'function' ||
          book.fileBlob.size === 0
        ) {
          setState({ status: 'error', detail: 'reader.emptyFile' });
          return;
        }

        setState({ status: 'ready', book });
      } catch (error) {
        if (!cancelled) {
          setState({ status: 'error', detail: describeError(error) });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resolvedId]);

  if (state.status === 'other') return null;

  if (state.status === 'loading') {
    return (
      <ReaderState
        kicker={t('reader.kicker')}
        title={t('reader.openingTitle')}
        body={<p>{t('reader.openingBody')}</p>}
        loading
      />
    );
  }

  if (state.status === 'empty') {
    return (
      <ReaderState
        kicker={t('meta.defaultTitle')}
        title={t('reader.noBookTitle')}
        body={<p>{t('reader.noBookBody')}</p>}
        action={
          <a className="rr-reader-state__action" href="/">
            {t('reader.goToLibrary')}
          </a>
        }
      />
    );
  }

  if (state.status === 'missing') {
    return (
      <ReaderState
        kicker={t('reader.kicker')}
        title={t('reader.bookNotFoundTitle')}
        body={<p>{t('reader.bookNotFoundBody')}</p>}
        action={
          <a className="rr-reader-state__action" href="/">
            {t('reader.goToLibrary')}
          </a>
        }
      />
    );
  }

  if (state.status === 'error') {
    return (
      <ReaderState
        kicker={t('reader.kicker')}
        title={t('reader.couldNotOpenTitle')}
        body={<p>{t(state.detail as MessageKey)}</p>}
        tone="alert"
        action={
          <a className="rr-reader-state__action" href="/">
            {t('reader.goToLibrary')}
          </a>
        }
      />
    );
  }

  return <EpubReader book={state.book} />;
}
