import { bookDownloadLabelKey, type ShelfEntry } from '../../lib/storage';
import { useT } from '../../i18n';
import CoverImage from './CoverImage';
import { percentValue, progressLabel, readUrl, sourceDomain } from './format';

interface ContinueHeroProps {
  entry: ShelfEntry;
  /** True only for a Markdown book whose `source.md` was recovered. */
  canEditMarkdown?: boolean;
  onDelete: (entry: ShelfEntry) => void;
  onEditCover: (entry: ShelfEntry) => void;
  onDownload: (entry: ShelfEntry) => void;
}

/**
 * The most recent book, given the space it deserves: the shelf's job is to put
 * the reader back where they stopped in one click.
 */
export default function ContinueHero({
  entry,
  canEditMarkdown = false,
  onDelete,
  onEditCover,
  onDownload,
}: ContinueHeroProps) {
  const { t } = useT();
  const { book, percent, stats } = entry;
  const value = percentValue(percent);
  const isWeb = book.sourceFormat === 'web';
  const domain = isWeb ? sourceDomain(book.sourceUrl) : null;
  const finished = percent >= 0.995;
  const downloadLabel = t(bookDownloadLabelKey(book, canEditMarkdown));
  const action = finished
    ? t('shelf.readAgain')
    : percent > 0
      ? t('shelf.continueReading')
      : t('shelf.startReading');

  return (
    <section className="lib-hero" aria-labelledby="lib-hero-title">
      <p className="smallcaps">
        {finished ? t('shelf.finished') : t('shelf.continueReading')}
      </p>

      <div className="lib-hero__inner">
        <CoverImage book={book} className="lib-hero__cover" />

        <div className="lib-hero__text">
          <h2 className="lib-hero__title" id="lib-hero-title">
            {book.title}
          </h2>
          {book.author ? <p className="lib-hero__author">{book.author}</p> : null}
          <p className="lib-hero__meta">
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

          <div
            className="lib-meter lib-hero__progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
            aria-label={t('reader.progressAria', { title: book.title })}
          >
            <span className="lib-meter__fill" style={{ width: `${value}%` }} />
          </div>

          <div className="lib-hero__actions">
            <a className="lib-btn lib-btn--primary" href={readUrl(book.id)}>
              {action}
            </a>
            <button
              type="button"
              className="lib-btn lib-btn--quiet"
              onClick={() => onDownload(entry)}
            >
              {downloadLabel}
            </button>
            <button
              type="button"
              className="lib-btn lib-btn--quiet"
              onClick={() => onEditCover(entry)}
            >
              {t('cover.change')}
            </button>
            <button type="button" className="lib-btn lib-btn--quiet" onClick={() => onDelete(entry)}>
              {t('shelf.remove')}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
