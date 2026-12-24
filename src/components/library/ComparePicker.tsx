/**
 * The shelf's compare picker.
 *
 * Entering compare mode replaces the shelf's ordinary call to action with this
 * bar: the chosen books stay in pick order, the count and the two/three limit
 * are always visible, and the Compare button only opens the reader once the set
 * is valid. The first book picked becomes `/read/<first>` — the primary pane —
 * and the rest travel in `?compare=`.
 *
 * Selection is ordinary component state in `Library`: leaving the page, Escape
 * or Cancel discards it, and nothing is written to storage. The bar is a
 * region, not a dialog, so the shelf stays reachable while the set is built and
 * a screen reader hears the count change without losing its place.
 */
import { useId } from 'react';
import { useT } from '../../i18n';
import type { ShelfEntry } from '../../lib/storage';
import { COMPARE_MAX_BOOKS, COMPARE_MIN_BOOKS } from '../../lib/compare/types';
import CoverImage from './CoverImage';

interface ComparePickerProps {
  /** Selected shelf entries in pick order; the first is the primary book. */
  entries: readonly ShelfEntry[];
  /** Toggles a selected book off. */
  onRemove: (entry: ShelfEntry) => void;
  onStart: () => void;
  onCancel: () => void;
}

export default function ComparePicker({
  entries,
  onRemove,
  onStart,
  onCancel,
}: ComparePickerProps) {
  const { t } = useT();
  const hintId = `lib-compare-hint-${useId().replace(/:/g, '')}`;
  const count = entries.length;
  const ready = count >= COMPARE_MIN_BOOKS;

  const hint =
    count >= COMPARE_MAX_BOOKS
      ? t('shelf.compareLimit')
      : count === 0
        ? t('shelf.compareHint')
        : count < COMPARE_MIN_BOOKS
          ? t('shelf.compareNeedMore')
          : t('shelf.compareOrderHint');

  return (
    <section
      className="lib-compare"
      aria-label={t('shelf.comparePickerLabel')}
      tabIndex={-1}
      data-compare-picker=""
      data-compare-count={count}
      data-compare-max={COMPARE_MAX_BOOKS}
    >
      <div className="lib-compare__bar">
        <div className="lib-compare__status">
          <p className="lib-compare__kicker">{t('shelf.comparePickerLabel')}</p>
          <p className="lib-compare__count" role="status" aria-live="polite">
            {t('shelf.compareCount', { count, max: COMPARE_MAX_BOOKS })}
          </p>
          <p className="lib-compare__hint" id={hintId}>
            {hint}
          </p>
        </div>

        <div className="lib-compare__actions">
          <button
            type="button"
            className="lib-btn lib-btn--quiet"
            onClick={onCancel}
            data-compare-cancel=""
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="lib-btn lib-btn--primary"
            onClick={onStart}
            disabled={!ready}
            aria-describedby={hintId}
            data-compare-open=""
          >
            {ready ? t('shelf.compareStart', { count }) : t('shelf.compare')}
          </button>
        </div>
      </div>

      {count > 0 ? (
        <ol className="lib-compare__list">
          {entries.map((entry, index) => (
            <li
              key={entry.book.id}
              className="lib-compare__item"
              data-compare-id={entry.book.id}
            >
              <span className="lib-compare__order" aria-hidden="true">
                {index + 1}
              </span>
              <CoverImage book={entry.book} className="lib-compare__cover" />
              <span className="lib-compare__title" title={entry.book.title}>
                {entry.book.title}
              </span>
              <button
                type="button"
                className="lib-compare__remove"
                onClick={() => onRemove(entry)}
                aria-label={t('shelf.compareRemove', { title: entry.book.title })}
                data-compare-remove={entry.book.id}
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
