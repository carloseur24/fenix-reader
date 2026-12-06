/**
 * The study shell: one header (the book title), the four-view nav, and exactly
 * one active view.
 *
 * Scroll ownership is the point of this component: the header and nav are
 * `flex: none`, and `.study-shell__view` is the only `overflow-y: auto`
 * element. A view never adds a page-level scroller of its own.
 */
import { useSyncExternalStore } from 'react';
import { useT } from '../../i18n';
import type { BookRecord } from '../../lib/contracts';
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

  return (
    <div className="study-shell" data-study-view={view}>
      <header className="study-shell__head">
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
