/**
 * The rail's single body owner.
 *
 * Replaces ChatRail: the rail is always scoped to the book in the address bar,
 * so there is no `All Books` selector here. This component resolves the route
 * id, loads its BookRecord, publishes the scope for the reader/shelf
 * compatibility path, and hands the record to StudyShell.
 *
 * A missing or unreadable book is a sentence and a way back to the shelf — it
 * never throws, because the reader beside this rail must stay usable.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useT } from '../../i18n';
import { resume } from '../../lib/agent';
import { EntitlementProvider } from '../../lib/auth/entitlement';
import type { BookRecord } from '../../lib/contracts';
import { get } from '../../lib/db';
import { resolveBookId } from '../../lib/navigation';
import {
  getRailState,
  hydrateRail,
  setRailBookId,
  subscribeRail,
} from '../chrome/rail-store';
import StudyShell from './StudyShell';
import './study.css';

/**
 * One resume per page load, independent of which view the rail hydrated with.
 * With `notes` (or any non-Ask view) persisted, AskPanel never mounts, so its
 * own resume would never run. The flag keeps the call idempotent when Ask does
 * mount, and the indexedDB guard keeps it inert outside a browser.
 */
let resumeStarted = false;

function resumeOnce(): void {
  if (resumeStarted || typeof indexedDB === 'undefined') return;
  resumeStarted = true;
  void resume().catch(() => undefined);
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; book: BookRecord }
  | { status: 'missing' }
  | { status: 'error' };

interface Props {
  /** Build-time shell hint (always '' or 'offline'); resolve from the URL. */
  bookId?: string;
}

export default function StudyRail({ bookId: hint = '' }: Props) {
  const { t } = useT();
  const [routeBookId] = useState(() => resolveBookId(hint));
  const [state, setState] = useState<LoadState>(
    routeBookId ? { status: 'loading' } : { status: 'missing' },
  );
  const rail = useSyncExternalStore(subscribeRail, getRailState, getRailState);

  useEffect(() => {
    hydrateRail();
    resumeOnce();
  }, []);

  // A cross-feature focus (the selection panel's Note/Ask, a bookmark's
  // "ask", a note's quiz hand-off) must reveal the rail on a phone. The sheet
  // opener already exists in AppShell; click its public affordance instead of
  // duplicating the focus/overflow logic here.
  useEffect(() => {
    if (!rail.focus) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(max-width: 1023px)').matches) return;

    const sheet = document.getElementById('rail');
    if (sheet?.classList.contains('is-open')) return;
    document.querySelector<HTMLButtonElement>('[data-sheet-toggle]')?.click();
  }, [rail.focus]);

  // Publish the scope even though this rail no longer renders a selector:
  // Reader/Library still call the pair of setters and later phases can read
  // the same store without a second source of truth.
  useEffect(() => {
    if (routeBookId) setRailBookId(routeBookId);
  }, [routeBookId]);

  useEffect(() => {
    let cancelled = false;

    if (!routeBookId) {
      setState({ status: 'missing' });
      return () => {
        cancelled = true;
      };
    }

    setState({ status: 'loading' });

    void get('books', routeBookId)
      .then((book) => {
        if (cancelled) return;
        const next: LoadState = book
          ? { status: 'ready', book }
          : { status: 'missing' };
        setState(next);
      })
      .catch(() => {
        if (cancelled) return;
        setState({ status: 'error' });
      });

    return () => {
      cancelled = true;
    };
  }, [routeBookId]);

  if (state.status === 'ready') {
    // The entitlement read is scoped to the rail, not the whole app: the shell
    // renders immediately and only Ask/account-aware copy waits for the
    // snapshot. Reading, notes and bookmarks never consult it.
    return (
      <EntitlementProvider>
        <StudyShell book={state.book} />
      </EntitlementProvider>
    );
  }

  const sentence =
    state.status === 'loading'
      ? t('nav.studyOpening')
      : state.status === 'error'
        ? t('nav.studyLoadError')
        : routeBookId
          ? t('nav.studyBookMissing')
          : t('nav.studyNoBook');

  return (
    <div className="study-empty" data-rail-scope={routeBookId || 'none'}>
      <p className="study-empty__sentence">{sentence}</p>
      {state.status === 'loading' ? null : (
        <a className="study-empty__link" href="/library">
          {t('nav.studyBackToShelf')}
        </a>
      )}
    </div>
  );
}
