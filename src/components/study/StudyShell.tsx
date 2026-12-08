/**
 * The study shell: one header (the book title), the four-view nav, and exactly
 * one active view.
 *
 * Scroll ownership is the point of this component: the header and nav are
 * `flex: none`, and `.study-shell__view` is the only `overflow-y: auto`
 * element. A view never adds a page-level scroller of its own.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useT } from '../../i18n';
import type { BookRecord } from '../../lib/contracts';
import {
  isRailCollapsed,
  subscribeRailCollapsed,
  toggleRailCollapsed,
} from '../../lib/rail-collapse';
import { scheduleChunking } from '../../lib/study';
import { getRailState, setRailView, subscribeRail } from '../chrome/rail-store';
import StudyNav, { studyPanelId, studyTabId } from './StudyNav';
import StudyViewBoundary from './StudyViewBoundary';
import StudyView from './views';
import './study.css';

interface Props {
  book: BookRecord;
}

export default function StudyShell({ book }: Props) {
  const { t } = useT();
  const rail = useSyncExternalStore(subscribeRail, getRailState, getRailState);
  const view = rail.view;
  const collapsed = useSyncExternalStore(
    subscribeRailCollapsed,
    isRailCollapsed,
    isRailCollapsed,
  );

  // Index the book in the background the moment its rail opens. Retrieval,
  // the outline and every agent step read the chunk table; without this pass
  // a fresh import has nothing to retrieve and answers "not in this book".
  // The pass is idempotent, so a second mount shares the same run.
  useEffect(() => scheduleChunking(book.id), [book.id]);

  return (
    <div className="study-shell" data-study-view={view}>
      <header className="study-shell__head">
        {/* Desktop only: collapse the rail to give the book the full width.
            On a phone the rail is already a sheet, so its own close button
            owns the job and this one stays out of the tab order. */}
        <button
          type="button"
          className="study-shell__hide"
          onClick={toggleRailCollapsed}
          aria-controls="rail"
          aria-expanded={!collapsed}
          aria-label={t('a11y.hideStudyRail')}
          title={t('a11y.hideStudyRailHint')}
        >
          <svg
            className="study-shell__hide-icon"
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
          >
            <path
              d="M14.5 6 8.5 12l6 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <h2 className="study-shell__title" title={book.title}>
          {book.title}
        </h2>
      </header>

      <StudyNav view={view} onChange={setRailView} />

      <div
        className="study-shell__view"
        id={studyPanelId(view)}
        role="tabpanel"
        aria-labelledby={studyTabId(view)}
        tabIndex={0}
      >
        <StudyViewBoundary
          key={view}
          message={t('nav.studyViewError')}
          retryLabel={t('nav.studyRetry')}
        >
          <StudyView view={view} book={book} focus={rail.focus} />
        </StudyViewBoundary>
      </div>
    </div>
  );
}
