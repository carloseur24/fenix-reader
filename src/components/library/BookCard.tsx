import type { ShelfEntry } from '../../lib/storage';
import { useT } from '../../i18n';
import CoverImage from './CoverImage';
import { percentValue, progressLabel, readUrl } from './format';

interface BookCardProps {
  entry: ShelfEntry;
  onDelete: (entry: ShelfEntry) => void;
  onEditCover: (entry: ShelfEntry) => void;
}

export default function BookCard({ entry, onDelete, onEditCover }: BookCardProps) {
  const { t } = useT();
  const { book, percent, stats } = entry;
  const value = percentValue(percent);

  return (
    <article className="lib-card">
      <a
        className="lib-card__link"
        href={readUrl(book.id)}
        aria-label={
          book.author
            ? t('a11y.openBookByAuthor', { title: book.title, author: book.author })
            : t('a11y.openBook', { title: book.title })
        }
      >
        <CoverImage book={book} className="lib-card__cover" />
        <span className="lib-card__title">{book.title}</span>
        <span className="lib-card__author">
          {book.author || t(book.kind === 'pdf' ? 'shelf.pdfDocument' : 'shelf.unknownAuthor')}
        </span>
      </a>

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

      <p className="lib-card__meta">{progressLabel(percent, stats?.words)}</p>
    </article>
  );
}
