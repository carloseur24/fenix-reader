/**
 * "Grounded in" chips for one answer.
 *
 * `ChatMessage.refs` stores artifact ids, not labels, so the chip resolves each
 * id against the current stores. A note deleted after the answer was written
 * becomes an inert "Deleted note" chip instead of a broken jump. Clicking a
 * live chip moves the reader through the frozen `ReaderHandle` (EPUB) or the
 * `rr:go-to-page` event (PDF); a failed CFI says so inline.
 */

import { useCallback, useEffect, useId, useState } from 'react';
import { isEpubCfi, loadArtifacts, resolveChapterLabel } from '../../../lib/artifacts';
import { resolveBookId } from '../../../lib/navigation';
import { loadOutline, goToPdfPage, peekReaderHandle, type StudyOutline } from '../../../lib/study';
import { useT } from '../../../i18n';
import { onArtifactsChanged } from './events';

interface Props {
  bookId: string;
  refs?: readonly string[];
}

type RefKind = 'bookmark' | 'note' | 'missing';

interface RefItem {
  id: string;
  kind: RefKind;
  label: string;
  cfi?: string;
  page?: number;
}

function readerIsVisibleOnMobile(): void {
  if (typeof window === 'undefined') return;
  if (typeof window.matchMedia !== 'function') return;
  if (!window.matchMedia('(max-width: 1023px)').matches) return;
  document.querySelector<HTMLButtonElement>('[data-sheet-grab]')?.click();
}

export default function MessageRefs({ bookId, refs }: Props) {
  const { t } = useT();
  const [items, setItems] = useState<RefItem[]>([]);
  const [outline, setOutline] = useState<StudyOutline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const labelId = useId();
  const refKey = refs?.join('\u0000') ?? '';

  const load = useCallback(
    async (live: () => boolean) => {
      const wanted = refs;
      if (!bookId || !wanted || wanted.length === 0) {
        if (live()) setItems([]);
        return;
      }

      try {
        const [artifacts, studyOutline] = await Promise.all([
          loadArtifacts(bookId),
          loadOutline(bookId).catch(() => null),
        ]);
        if (!live()) return;

        const kind = studyOutline?.kind ?? null;
        const bookmarks = new Map(artifacts.bookmarks.map((row) => [row.id, row]));
        const notes = new Map(artifacts.notes.map((row) => [row.id, row]));

        const resolved: RefItem[] = wanted.map((id) => {
          const bookmark = bookmarks.get(id);
          if (bookmark) {
            const stored = bookmark.chapterLabel.trim();
            const bookmarkPage =
              typeof bookmark.page === 'number' && bookmark.page >= 1 ? bookmark.page : undefined;
            return {
              id,
              kind: 'bookmark',
              label:
                stored ||
                resolveChapterLabel({
                  kind,
                  cfi: bookmark.cfi,
                  ...(bookmarkPage ? { page: bookmarkPage } : {}),
                  outline: studyOutline,
                }, t),
              ...(isEpubCfi(bookmark.cfi) ? { cfi: bookmark.cfi.trim() } : {}),
              ...(bookmarkPage ? { page: bookmarkPage } : {}),
            };
          }

          const note = notes.get(id);
          if (note) {
            const notePage =
              typeof note.page === 'number' && note.page >= 1 ? note.page : undefined;
            return {
              id,
              kind: 'note',
              label: resolveChapterLabel({
                kind,
                ...(note.cfi ? { cfi: note.cfi } : {}),
                ...(notePage ? { page: notePage } : {}),
                outline: studyOutline,
              }, t),
              ...(isEpubCfi(note.cfi) ? { cfi: note.cfi.trim() } : {}),
              ...(notePage ? { page: notePage } : {}),
            };
          }

          return { id, kind: 'missing', label: t('chat.deletedMark') };
        });

        setOutline(studyOutline);
        setItems(resolved);
      } catch {
        if (live()) setItems([]);
      }
    },
    // `refKey` re-reads when a different message is rendered.
    [bookId, refKey, t],
  );

  useEffect(() => {
    if (!refs || refs.length === 0) {
      setItems([]);
      return undefined;
    }

    let cancelled = false;
    setError(null);
    void load(() => !cancelled);

    // Only answers with refs subscribe; a 100-message thread must not open
    // 100 listeners for a note saved elsewhere.
    const off = onArtifactsChanged(() => {
      void load(() => !cancelled);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [load, refKey]);

  if (!refs || refs.length === 0 || items.length === 0) return null;

  const jump = async (item: RefItem): Promise<void> => {
    if (item.kind === 'missing') return;
    setError(null);

    // The message can belong to a book selected in `All Books` while a
    // different book is open. Never drive the wrong rendition.
    if (bookId !== resolveBookId('')) {
      setError(t('chat.refOpenThisBook'));
      return;
    }

    const cfi = item.cfi ?? '';
    const page = item.page;

    if (cfi) {
      const handle = peekReaderHandle();
      if (!handle) {
        setError(t('chat.refOpenBook'));
        return;
      }
      try {
        await handle.goTo({ cfi });
        readerIsVisibleOnMobile();
      } catch {
        setError(t('chat.refInvalid'));
      }
      return;
    }

    if (typeof page === 'number' && Number.isFinite(page)) {
      if (outline?.kind === 'epub') {
        const handle = peekReaderHandle();
        if (handle) {
          try {
            await handle.goTo({ page });
            readerIsVisibleOnMobile();
          } catch {
            setError(t('chat.refInvalid'));
          }
          return;
        }
      }
      goToPdfPage(page);
      readerIsVisibleOnMobile();
      return;
    }

    setError(t('chat.refNoPosition'));
  };

  return (
    <div className="chat-refs" role="group" aria-labelledby={labelId}>
      <span className="chat-refs__label" id={labelId}>
        {t('chat.groundedIn')}
      </span>
      {items.map((item) => {
        const inert = item.kind === 'missing';
        const kindLabel =
          item.kind === 'note'
            ? t('chat.note')
            : item.kind === 'bookmark'
              ? t('chat.bookmark')
              : t('chat.mark');
        const text = inert
          ? t('chat.deletedMark')
          : `${kindLabel} · ${item.label}`;
        return (
          <button
            key={item.id}
            type="button"
            className="chat-ref"
            aria-disabled={inert || undefined}
            title={
              inert
                ? t('chat.refDeleted')
                : t('chat.refOpenAt', {
                    kind: kindLabel.toLowerCase(),
                    label: item.label,
                  })
            }
            onClick={() => {
              if (!inert) void jump(item);
            }}
          >
            {text}
          </button>
        );
      })}
      {error ? (
        <p className="chat-refs__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
