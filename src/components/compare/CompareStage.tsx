/**
 * The compare workspace shell.
 *
 * It owns layout, not reading: the toolbar is always visible, desktop shows
 * two or three panes side by side, and under 1024 px the same panes become tabs
 * with exactly one active. Every pane stays mounted while hidden, so switching
 * tabs never loses a position, a CFI or a scroll offset.
 *
 * The shell never scrolls at page level. `.compare-stage` is a full-height flex
 * column and each pane body is its own scroll container; the reader mounted
 * inside a pane can still own a finer-grained scroller (EPUB iframe, PDF page
 * list) without becoming a second page scroller.
 *
 * Phase 2 supplies the pane content and the pane handles. A pane can be
 * `loading`, `ready` with no content, `error` or `empty`; all four render a
 * stable slot instead of a blank region.
 *
 * Linked movement is sampled here, not pushed from the readers: the frozen
 * pane handle has no progress event, so a 250 ms tick asks each mounted pane for
 * its fraction and hands the change to `CompareSyncStore`. The store owns the
 * loop guard and the not-ready queue; this component only mirrors the source id
 * into the toolbar and the polite live region. A linked jump never focuses a
 * pane, so the reader keeps typing, paging and scrolling where it was.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { useT } from '../../i18n';
import { useMediaQuery } from '../../lib/reader/use-media-query';
import { findComparePaneBinding } from '../../lib/compare/pane';
import {
  COMPARE_SYNC_TICK_MS,
  CompareSyncStore,
  readStoredLinked,
  writeStoredLinked,
} from '../../lib/compare/sync';
import { COMPARE_MIN_BOOKS, type ComparePaneKind } from '../../lib/compare/types';
import CompareToolbar from './CompareToolbar';
import './compare.css';

export type ComparePaneStatus = 'loading' | 'ready' | 'error' | 'empty';

export interface CompareStagePane {
  /** Book id; unique inside the set. */
  id: string;
  title: string;
  kind: ComparePaneKind;
  /** Defaults to `ready`. */
  status?: ComparePaneStatus;
  /** Normalized 0–1 progress, shown in the mobile tab. */
  fraction?: number;
  /** Overrides the default sentence for `error` / `empty`. */
  message?: string;
  /** The mounted reader. Phase 2 supplies this. */
  content?: ReactNode;
  /** Compact header rendered inside the pane (Phase 2). */
  header?: ReactNode;
  /** Defaults to true. */
  follow?: boolean;
  /** Defaults to true; the shell hides removal while the set has two books. */
  removable?: boolean;
  /** Shown as "Try again" for an errored pane. */
  onRetry?: () => void;
}

export interface CompareStageProps {
  panes: readonly CompareStagePane[];
  /** The route book; the first pane is normally this one. */
  primaryId: string;
  /** Defaults to the generic compare heading. */
  title?: string;
  linked: boolean;
  onLinkedChange: (linked: boolean) => void;
  onFollowChange: (bookId: string, follow: boolean) => void;
  onRemovePane?: (bookId: string) => void;
  /** Wired to the shelf picker in Phase 4. */
  onAddPane?: () => void;
  /** Defaults to `/read/<primaryId>` or `/` when there is no primary. */
  backHref?: string;
  /** Optional sentence for the zero-pane state (e.g. a malformed link). */
  emptyMessage?: string;
  className?: string;
}

function clampFraction(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(1, Math.max(0, value));
}

function kindLabel(kind: ComparePaneKind, t: ReturnType<typeof useT>['t']): string {
  return kind === 'pdf' ? t('compare.kindPdf') : t('compare.kindEpub');
}

function tabMeta(
  pane: CompareStagePane,
  liveFraction: number | undefined,
  t: ReturnType<typeof useT>['t'],
): string {
  const status = pane.status ?? 'ready';
  if (status === 'loading') return t('compare.tabLoading');
  if (status === 'error') return t('compare.tabError');
  if (status === 'empty') return t('compare.tabEmpty');

  const fraction = clampFraction(pane.fraction ?? liveFraction);
  return fraction === null
    ? ''
    : t('compare.progress', { percent: Math.round(fraction * 100) });
}

function paneDisplayTitle(
  pane: CompareStagePane,
  t: ReturnType<typeof useT>['t'],
): string {
  if (pane.title) return pane.title;
  const status = pane.status ?? 'ready';
  return status === 'empty' || status === 'error'
    ? t('compare.paneEmptyTitle')
    : '';
}

/** The non-reading states share one card so loading never looks like an error. */
function PaneState({ pane, singleHref }: { pane: CompareStagePane; singleHref: string }) {
  const { t } = useT();
  // A `ready` slot without content would otherwise paint a blank pane; treat it
  // as the same stable empty card so the stage never shows an empty region.
  const requested = pane.status ?? 'ready';
  const status = requested === 'ready' && !pane.content ? 'empty' : requested;
  const title = pane.title || t('reader.untitled');

  if (status === 'loading') {
    return (
      <div className="compare-pane__state" role="status">
        <div className="compare-pane__skeleton" aria-hidden="true">
          <span className="compare-pane__skeleton-line" />
          <span className="compare-pane__skeleton-line" />
          <span className="compare-pane__skeleton-line compare-pane__skeleton-line--short" />
        </div>
        <p className="compare-pane__state-body">{t('compare.loading', { title })}</p>
      </div>
    );
  }

  if (status === 'empty') {
    return (
      <div className="compare-pane__state" role="status">
        <p className="compare-pane__state-kicker">{kindLabel(pane.kind, t)}</p>
        <h3 className="compare-pane__state-title">{t('compare.paneEmptyTitle')}</h3>
        <p className="compare-pane__state-body">{pane.message ?? t('compare.paneEmptyBody')}</p>
        <div className="compare-pane__state-actions">
          <a className="compare-pane__state-action" href={singleHref}>
            {t('compare.openSingle')}
          </a>
          <a className="compare-pane__state-action" href="/">
            {t('compare.backToLibrary')}
          </a>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="compare-pane__state" role="alert">
        <p className="compare-pane__state-kicker">{kindLabel(pane.kind, t)}</p>
        <h3 className="compare-pane__state-title">
          {pane.title
            ? t('compare.paneErrorTitle', { title })
            : t('compare.paneMissingTitle')}
        </h3>
        <p className="compare-pane__state-body">{pane.message ?? t('compare.paneErrorBody')}</p>
        <div className="compare-pane__state-actions">
          {pane.onRetry ? (
            <button
              type="button"
              className="compare-pane__state-action compare-pane__state-action--solid"
              onClick={pane.onRetry}
            >
              {t('compare.retry')}
            </button>
          ) : null}
          <a className="compare-pane__state-action" href={singleHref}>
            {t('compare.openSingle')}
          </a>
          <a className="compare-pane__state-action" href="/">
            {t('compare.backToLibrary')}
          </a>
        </div>
      </div>
    );
  }

  return null;
}

export default function CompareStage({
  panes,
  primaryId,
  title,
  linked,
  onLinkedChange,
  onFollowChange,
  onRemovePane,
  onAddPane,
  backHref,
  emptyMessage,
  className,
}: CompareStageProps) {
  const { t } = useT();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const baseId = useId().replace(/:/g, '');
  const [activeId, setActiveId] = useState(() => panes[0]?.id ?? '');
  /**
   * Sampled progress for the mobile tab strip. The pane prop can override it;
   * otherwise the 250 ms tick reads each ready handle. Hidden panes stay
   * mounted, so a tab always resumes the exact position it was left at.
   */
  const [fractions, setFractions] = useState<Record<string, number>>({});
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const storeRef = useRef<CompareSyncStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = new CompareSyncStore();
  }
  const store = storeRef.current;
  const panesRef = useRef<readonly CompareStagePane[]>(panes);
  const announcedSourceRef = useRef<string | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  // Keep the latest topology for the sampling tick; the interval itself is
  // mounted once, so a rerender never resets the guard or the queue.
  useEffect(() => {
    panesRef.current = panes;
  }, [panes]);

  // The stored preference wins over the default on, but only once. Later
  // changes are written by the toolbar handler, never by an effect: writing on
  // the first render would overwrite a stored `false` before it is applied.
  useEffect(() => {
    const stored = readStoredLinked();
    if (stored !== null && stored !== linked) onLinkedChange(stored);
    // Mount-only on purpose: `linked` is the pre-hydration default here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror the controlled prop into the store. `setLinked` only snaps on a
  // false → true transition, so the initial mount and a topology change never
  // move a pane by themselves.
  useEffect(() => {
    store.setLinked(linked, panesRef.current[0]?.id);
    const next = store.getState().sourceId;
    setSourceId((current) => (current === next ? current : next));
  }, [linked, store]);

  /**
   * The only interaction signal: sample every mounted pane. A changed
   * fraction publishes from the store; followers that are still loading keep
   * the last target and catch up on a later tick. Nothing here awaits a
   * display, so a slow pane cannot block the reader in another one.
   */
  useEffect(() => {
    const refresh = (): void => {
      const current = panesRef.current;
      store.setPanes(
        current.map((pane) => ({ id: pane.id, follow: pane.follow ?? true })),
      );

      const nextFractions: Record<string, number> = {};
      for (const pane of current) {
        const handle = findComparePaneBinding(pane.id)?.current() ?? null;
        store.setHandle(pane.id, handle);
        if (!handle?.isReady()) continue;

        try {
          const fraction = clampFraction(handle.getFraction());
          if (fraction === null) continue;
          // Three decimals is enough for a tab readout and keeps the tick from
          // rerendering on every sub-pixel scroll.
          nextFractions[pane.id] = Math.round(fraction * 1000) / 1000;
        } catch {
          // A renderer that is tearing down is not a progress source.
        }
      }

      setFractions((previous) => {
        const nextIds = Object.keys(nextFractions);
        if (nextIds.length !== Object.keys(previous).length) return nextFractions;
        for (const id of nextIds) {
          if (previous[id] !== nextFractions[id]) return nextFractions;
        }
        return previous;
      });
    };

    const publishSource = (): void => {
      const state = store.getState();
      const next = state.sourceId;
      setSourceId((current) => (current === next ? current : next));

      // While unlinked the badge is hidden and there is nothing to announce.
      // Clear the region and the mark so re-enabling linked introduces the
      // source once, even when it is the same pane as before.
      if (!state.linked || !next) {
        announcedSourceRef.current = null;
        setAnnouncement('');
        return;
      }
      if (announcedSourceRef.current === next) return;
      announcedSourceRef.current = next;

      const pane = panesRef.current.find((entry) => entry.id === next);
      const title = pane?.title?.trim() || t('reader.untitled');
      setAnnouncement(t('compare.sourceAnnounce', { title }));
    };

    refresh();
    store.tick();
    publishSource();

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      refresh();
      store.tick();
      publishSource();
    }, COMPARE_SYNC_TICK_MS);

    return () => window.clearInterval(timer);
  }, [store, t]);

  const handleLinkedChange = (next: boolean): void => {
    onLinkedChange(next);
    writeStoredLinked(next);
    if (next) store.setLinked(true, panesRef.current[0]?.id);
    else store.setLinked(false);
    setSourceId(store.getState().sourceId);
  };

  const handleFollowChange = (bookId: string, follow: boolean): void => {
    onFollowChange(bookId, follow);
    store.setFollow(bookId, follow);
    const next = store.getState().sourceId;
    setSourceId((current) => (current === next ? current : next));
  };

  const singleHref =
    backHref ??
    (() => {
      const primaryStatus = panes[0]?.status ?? 'ready';
      // If the route book was deleted or failed, "single book" should still
      // open something readable: the first ready companion. A loading primary
      // keeps its own id so a slow load is not silently replaced.
      const usableId =
        primaryStatus === 'error' || primaryStatus === 'empty'
          ? panes.find((pane) => (pane.status ?? 'ready') === 'ready')?.id ?? primaryId
          : primaryId;
      return usableId ? `/read/${encodeURIComponent(usableId)}` : '/';
    })();
  const tabbed = !desktop && panes.length > 1;
  const columns = Math.min(3, Math.max(1, panes.length));

  // A removed pane must never leave the tab strip pointing at a hidden id.
  useEffect(() => {
    if (panes.length === 0) {
      if (activeId !== '') setActiveId('');
      return;
    }
    if (!panes.some((pane) => pane.id === activeId)) {
      setActiveId(panes[0].id);
    }
  }, [panes, activeId]);

  const tabId = (index: number): string => `compare-tab-${baseId}-${index}`;
  const panelId = (index: number): string => `compare-panel-${baseId}-${index}`;

  const onTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    if (panes.length < 2) return;

    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight':
        nextIndex = (index + 1) % panes.length;
        break;
      case 'ArrowLeft':
        nextIndex = (index - 1 + panes.length) % panes.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = panes.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const next = panes[nextIndex];
    setActiveId(next.id);
    tabRefs.current[next.id]?.focus();
  };

  if (panes.length < COMPARE_MIN_BOOKS) {
    // Compare needs two books. A malformed link, a set whose companions were
    // deleted, or a stage mounted with only its route book all land here: one
    // sentence and two ways out, never an empty reading surface.
    const lonePane = panes.length === 1 ? panes[0] : null;
    const openSingleHref = lonePane
      ? `/read/${encodeURIComponent(lonePane.id)}`
      : singleHref;
    const canOpenSingle = Boolean(primaryId || lonePane);
    const body = lonePane
      ? t('compare.onlyPrimaryBody')
      : (emptyMessage ?? t('compare.emptyBody'));

    return (
      <div
        className={`compare-stage compare-stage--empty ${className ?? ''}`.trim()}
        data-compare-state="empty"
        data-compare-reason={lonePane ? 'only-primary' : 'no-panes'}
        data-layout="empty"
        data-pane-count={panes.length}
      >
        <section className="compare-empty" role="alert">
          <p className="compare-empty__kicker">{t('compare.kicker')}</p>
          <h2 className="compare-empty__title">{t('compare.emptyTitle')}</h2>
          <p className="compare-empty__body">{body}</p>
          <div className="compare-empty__actions">
            {canOpenSingle ? (
              <a className="compare-empty__action compare-empty__action--solid" href={openSingleHref}>
                {t('compare.openSingle')}
              </a>
            ) : null}
            <a className="compare-empty__action" href="/">
              {t('compare.backToLibrary')}
            </a>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div
      className={`compare-stage ${className ?? ''}`.trim()}
      data-pane-count={panes.length}
      data-primary-id={primaryId || undefined}
      data-layout={tabbed ? 'tabs' : 'panes'}
    >
      {/* Source changes are the one linked event worth hearing: announcers
          should not read every sampled fraction. The region is polite and
          never focused, so a jump cannot pull the user out of a pane. */}
      <p
        className="visually-hidden"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement}
      </p>

      <CompareToolbar
        panes={panes.map((pane, index) => ({
          id: pane.id,
          title: paneDisplayTitle(pane, t),
          kind: pane.kind,
          primary: index === 0,
          follow: pane.follow,
          removable: pane.removable,
        }))}
        title={title}
        linked={linked}
        sourceId={linked ? sourceId : null}
        backHref={singleHref}
        onLinkedChange={handleLinkedChange}
        onFollowChange={handleFollowChange}
        onRemovePane={onRemovePane}
        onAddPane={onAddPane}
      />

      {tabbed ? (
        <div className="compare-tabs" role="tablist" aria-label={t('compare.tabsLabel')}>
          {panes.map((pane, index) => {
            const selected = pane.id === activeId;
            const meta = tabMeta(pane, fractions[pane.id], t);
            const label = paneDisplayTitle(pane, t) || t('reader.untitled');

            return (
              <button
                key={pane.id}
                ref={(node) => {
                  tabRefs.current[pane.id] = node;
                }}
                type="button"
                className="compare-tab"
                role="tab"
                id={tabId(index)}
                aria-selected={selected}
                aria-controls={panelId(index)}
                tabIndex={selected ? 0 : -1}
                data-compare-tab={pane.id}
                data-compare-kind={pane.kind}
                data-compare-status={pane.status ?? 'ready'}
                data-active={selected ? 'true' : undefined}
                onClick={() => setActiveId(pane.id)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                <span className="compare-tab__title" title={label}>
                  {label}
                </span>
                <span className="compare-tab__meta">
                  <span className="compare-tab__kind">{kindLabel(pane.kind, t)}</span>
                  {meta ? <span className="compare-tab__progress">{meta}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="compare-panes" data-columns={columns}>
        {panes.map((pane, index) => {
          const status = pane.status ?? 'ready';
          const title = paneDisplayTitle(pane, t) || t('reader.untitled');
          const hidden = tabbed && pane.id !== activeId;

          return (
            <section
              key={pane.id}
              id={panelId(index)}
              className="compare-pane"
              role={tabbed ? 'tabpanel' : 'region'}
              aria-labelledby={tabbed ? tabId(index) : undefined}
              aria-label={tabbed ? undefined : t('compare.paneRegion', { title })}
              data-status={status}
              data-pane-id={pane.id}
              data-primary={index === 0 ? 'true' : undefined}
              hidden={hidden}
            >
              {pane.header ? <div className="compare-pane__header">{pane.header}</div> : null}
              <div className="compare-pane__body">
                {status === 'ready' && pane.content ? (
                  pane.content
                ) : (
                  <PaneState pane={pane} singleHref={singleHref} />
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
