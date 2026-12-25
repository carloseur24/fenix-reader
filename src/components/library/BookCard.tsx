import { bookDownloadLabelKey, type ShelfEntry } from '../../lib/storage';
import { useT, type MessageKey } from '../../i18n';
import { COMPARE_MAX_BOOKS } from '../../lib/compare/types';
import CoverImage from './CoverImage';
import { percentValue, progressLabel, readUrl, sourceDomain } from './format';

interface BookCardProps {
  entry: ShelfEntry;
  /** True only for a Markdown book whose `source.md` was recovered. */
  canEditMarkdown?: boolean;
  onDelete: (entry: ShelfEntry) => void;
  onEditCover: (entry: ShelfEntry) => void;
  onDownload: (entry: ShelfEntry) => void;
  /** The shelf is choosing books for a comparison. */
  compareMode?: boolean;
  /** 1–3 when selected in the comparison, 0 when not. */
  compareIndex?: number;
  /** False on a one-book shelf: there is nothing to compare yet. */
  canCompare?: boolean;
  /** Toggles this book in the current comparison. */
  onToggleCompare?: (entry: ShelfEntry) => void;
  /** Starts a comparison with this book as the first pick. */
  onCompare?: (entry: ShelfEntry) => void;
  /** Opens the translation studio for this book. */
  onTranslate?: (entry: ShelfEntry) => void;
}

/** The two-column mark used on the card's add-to-compare action. */
function CompareIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <rect
        x="1.6"
        y="2.4"
        width="5.2"
        height="11.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <rect
        x="9.2"
        y="2.4"
        width="5.2"
        height="11.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

/** The downward arrow used on the card's download action. */
function DownloadIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <path
        d="M8 2.5v7.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="m5 7.2 3 3 3-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3 13h10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function BookCard({
  entry,
  canEditMarkdown = false,
  onDelete,
  onEditCover,
  onDownload,
  compareMode = false,
  compareIndex = 0,
  canCompare = false,
  onToggleCompare,
  onCompare,
  onTranslate,
}: BookCardProps) {
  const { t } = useT();
  const { book, percent, stats } = entry;
  const value = percentValue(percent);
  const isWeb = book.sourceFormat === 'web';
  const downloadLabel = t(bookDownloadLabelKey(book, canEditMarkdown));
  const domain = isWeb ? sourceDomain(book.sourceUrl) : null;
  const translationLanguage = book.translation?.targetLang?.trim().toUpperCase() || 'und';
  const selected = compareMode && compareIndex > 0;
  // An author-less import should say what it is, not "Unknown author".
  const byline: MessageKey = isWeb
    ? 'shelf.webDocument'
    : book.sourceFormat === 'md'
      ? 'shelf.markdownDocument'
      : book.kind === 'pdf'
        ? 'shelf.pdfDocument'
        : 'shelf.unknownAuthor';

  const cover = (
    <>
      <CoverImage book={book} className="lib-card__cover" />
      <span className="lib-card__title">{book.title}</span>
      <span className="lib-card__author">{book.author || t(byline)}</span>
    </>
  );

  const openLabel = book.author
    ? t('a11y.openBookByAuthor', { title: book.title, author: book.author })
    : t('a11y.openBook', { title: book.title });

  return (
    <article
      className="lib-card"
      data-book-id={book.id}
      data-compare-selected={compareMode ? String(selected) : undefined}
    >
      {compareMode ? (
        // In compare mode the card stops being a link: activating it selects
        // the book. A real button keeps Space and Enter working and exposes the
        // pressed state instead of faking it with a link.
        <button
          type="button"
          className="lib-card__link lib-card__link--select"
          aria-pressed={selected}
          aria-label={
            selected
              ? t('shelf.compareDeselect', {
                  title: book.title,
                  index: compareIndex,
                  max: COMPARE_MAX_BOOKS,
                })
              : t('shelf.compareSelect', { title: book.title })
          }
          data-compare-select={book.id}
          data-compare-order={selected ? compareIndex : undefined}
          onClick={() => onToggleCompare?.(entry)}
        >
          {cover}
          <span className="lib-card__select-mark" aria-hidden="true">
            {selected ? compareIndex : null}
          </span>
        </button>
      ) : (
        <a className="lib-card__link" href={readUrl(book.id)} aria-label={openLabel}>
          {cover}
        </a>
      )}

      {!compareMode ? (
        <>
          <button
            type="button"
            className="lib-card__cover-edit"
            data-cover-edit={book.id}
            onClick={() => onEditCover(entry)}
            aria-label={t('a11y.changeCover', { title: book.title })}
            title={t('cover.change')}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
              <path
                d="M3.2 12.8h2.6L13 5.6 10.4 3 3.2 10.2v2.6Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <path
                d="m9.3 4.1 2.6 2.6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
            </svg>
          </button>

          <button
            type="button"
            className="lib-card__remove"
            onClick={() => onDelete(entry)}
            aria-label={t('a11y.removeBook', { title: book.title })}
            title={t('shelf.removeFromLibrary')}
          >
            <span aria-hidden="true">×</span>
          </button>

          <button
            type="button"
            className="lib-card__download"
            data-download-book={book.id}
            onClick={() => onDownload(entry)}
            aria-label={t('a11y.downloadBook', { title: book.title })}
            title={downloadLabel}
          >
            <span className="lib-card__download-face" aria-hidden="true">
              <DownloadIcon />
            </span>
          </button>

          {canCompare && onCompare ? (
            <button
              type="button"
              className="lib-card__compare"
              onClick={() => onCompare(entry)}
              aria-label={t('shelf.compareAddTitle', { title: book.title })}
              title={t('shelf.compareAdd')}
              data-compare-add={book.id}
            >
              <span className="lib-card__compare-face" aria-hidden="true">
                <CompareIcon />
              </span>
            </button>
          ) : null}
        </>
      ) : null}

      <div
        className="lib-meter lib-card__progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-label={t('reader.progressAria', { title: book.title })}
      >
        <span className="lib-meter__fill" style={{ width: `${value}%` }} />
      </div>

      <div className="lib-card__foot">
        <p className="lib-card__meta">
          {book.translation ? (
            <span
              className="lib-badge"
              title={t('shelf.translationBadgeTitle', { language: translationLanguage })}
            >
              {t('shelf.translatedBadge')}
            </span>
          ) : null}
          {book.sourceFormat === 'md' ? (
            <span className="lib-badge">{t('shelf.markdownBadge')}</span>
          ) : null}
          {isWeb ? <span className="lib-badge">{t('shelf.webBadge')}</span> : null}
          {domain ? (
            <span
              className="lib-badge lib-badge--source"
              title={t('shelf.webFrom', { domain })}
            >
              {domain}
            </span>
          ) : null}
          {progressLabel(percent, stats?.words)}
        </p>

        {!compareMode ? (
          <details className="lib-card__menu">
            <summary
              className="lib-card__menu-trigger"
              aria-label={t('translate.menuFor', { title: book.title })}
              title={t('translate.menuFor', { title: book.title })}
            >
              <span aria-hidden="true">⋯</span>
            </summary>
            <div className="lib-card__menu-panel" role="menu">
              <button
                type="button"
                role="menuitem"
                className="lib-card__menu-item"
                onClick={(event) => {
                  const details = event.currentTarget.closest('details');
                  if (details instanceof HTMLDetailsElement) details.open = false;
                  onDownload(entry);
                }}
              >
                {downloadLabel}
              </button>
              {onTranslate ? (
                <button
                  type="button"
                  role="menuitem"
                  className="lib-card__menu-item"
                  onClick={(event) => {
                    const details = event.currentTarget.closest('details');
                    if (details instanceof HTMLDetailsElement) details.open = false;
                    onTranslate(entry);
                  }}
                >
                  {t('translate.action')}
                </button>
              ) : null}
            </div>
          </details>
        ) : null}
      </div>

      {!compareMode && book.sourceFormat === 'md' && canEditMarkdown ? (
        <a
          className="lib-card__edit-md"
          data-edit-markdown={book.id}
          href={`${readUrl(book.id)}?edit=md`}
        >
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
            <path
              d="M3.2 12.8h2.6L13 5.6 10.4 3 3.2 10.2v2.6Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path d="m9.3 4.1 2.6 2.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          {t('editor.action')}
        </a>
      ) : null}

      {!compareMode && isWeb && book.sourceUrl ? (
        <details className="lib-card__details">
          <summary>{t('shelf.details')}</summary>
          <dl>
            <dt>{t('shelf.sourcePage')}</dt>
            <dd>{book.sourceUrl}</dd>
          </dl>
        </details>
      ) : null}
    </article>
  );
}
