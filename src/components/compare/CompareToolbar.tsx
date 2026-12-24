/**
 * The compare workspace toolbar.
 *
 * It is deliberately one component for desktop and mobile: the stage swaps
 * panes for tabs under 1024 px, but the title, the Link movement switch and the
 * per-pane Follow/Remove controls stay in the same place and keep the same
 * accessible names.
 *
 * The toolbar is controlled: the page (or the sync store) owns `linked` and
 * each pane's `follow` flag, so the URL, the store and the toolbar cannot drift
 * apart.
 */
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { COMPARE_MAX_BOOKS } from '../../lib/compare/types';
import type { ComparePaneKind } from '../../lib/compare/types';

export interface CompareToolbarPane {
  id: string;
  title: string;
  kind: ComparePaneKind;
  /** The route book, marked in the list. */
  primary?: boolean;
  /** Defaults to true. */
  follow?: boolean;
  /** A pane can opt out of removal; the shell defaults this to true. */
  removable?: boolean;
}

export interface CompareToolbarProps {
  panes: readonly CompareToolbarPane[];
  /** Defaults to the generic "Sources side by side" heading. */
  title?: string;
  linked: boolean;
  /**
   * The pane currently driving linked movement, if any. Shown as a small
   * "Source" badge so the announced pane is also visible; null while movement
   * is unlinked.
   */
  sourceId?: string | null;
  /** Where "Back to single book" goes, usually `/read/<primary>`. */
  backHref: string;
  onLinkedChange: (linked: boolean) => void;
  onFollowChange: (bookId: string, follow: boolean) => void;
  onRemovePane?: (bookId: string) => void;
  /** Wired to the shelf picker in Phase 4; disabled until then. */
  onAddPane?: () => void;
}

function kindLabel(kind: ComparePaneKind, t: ReturnType<typeof useT>['t']): string {
  return kind === 'pdf' ? t('compare.kindPdf') : t('compare.kindEpub');
}

export default function CompareToolbar({
  panes,
  title,
  linked,
  sourceId = null,
  backHref,
  onLinkedChange,
  onFollowChange,
  onRemovePane,
  onAddPane,
}: CompareToolbarProps) {
  const { t } = useT();
  const uid = useId().replace(/:/g, '');
  const hintId = `compare-link-hint-${uid}`;
  const titleId = `compare-title-${uid}`;
  const regionId = `compare-details-${uid}`;

  /*
   * Always collapsed on first render: this island hydrates from server HTML, so
   * a viewport-dependent initial value would mismatch. The details region holds
   * the hint and the pane chips.
   */
  const [expanded, setExpanded] = useState(false);

  const canRemove = panes.length > 2;

  return (
    <header
      className="compare-toolbar"
      aria-labelledby={titleId}
      data-expanded={expanded}
    >
      <div className="compare-toolbar__head">
        <div className="compare-toolbar__titles">
          <p className="compare-toolbar__kicker">{t('compare.kicker')}</p>
          <h2 className="compare-toolbar__title" id={titleId}>
            {title ?? t('compare.title')}
          </h2>
          <p className="compare-toolbar__count">
            {t('compare.paneCount', { count: panes.length })}
          </p>
        </div>

        <div className="compare-toolbar__actions">
          <button
            type="button"
            className="compare-switch"
            role="switch"
            aria-checked={linked}
            aria-describedby={hintId}
            onClick={() => onLinkedChange(!linked)}
          >
            <span className="compare-switch__label">{t('compare.linkMovement')}</span>
            <span className="compare-switch__track" aria-hidden="true">
              <span className="compare-switch__knob" />
            </span>
          </button>

          <button
            type="button"
            className="compare-toolbar__details"
            aria-expanded={expanded}
            aria-controls={regionId}
            onClick={() => setExpanded((open) => !open)}
          >
            <span>
              {expanded ? t('compare.detailsHide') : t('compare.details')}
            </span>
            <span className="compare-toolbar__details-icon" aria-hidden="true">
              ▾
            </span>
          </button>

          <a className="compare-toolbar__close" href={backHref}>
            <span className="compare-toolbar__close-icon" aria-hidden="true">
              ←
            </span>
            <span>{t('compare.close')}</span>
          </a>
        </div>
      </div>

      <p className="visually-hidden" id={hintId}>
        {t('compare.linkHint')}
      </p>

      <div
        className="compare-toolbar__details-region"
        id={regionId}
        hidden={!expanded}
      >
        <p className="compare-toolbar__hint">{t('compare.linkHint')}</p>

        <ul className="compare-toolbar__panes" aria-label={t('compare.paneListLabel')}>
          {panes.map((pane) => {
          const follow = pane.follow ?? true;
          const showRemove = canRemove && pane.removable !== false && Boolean(onRemovePane);
          const isSource = sourceId !== null && sourceId === pane.id;

          return (
            <li
              className="compare-toolbar__pane"
              key={pane.id}
              data-source={isSource ? 'true' : undefined}
            >
              <span className="compare-toolbar__pane-text">
                <span className="compare-toolbar__pane-title" title={pane.title}>
                  {pane.title || t('reader.untitled')}
                </span>
                <span className="compare-toolbar__pane-meta">
                  <span className="compare-toolbar__kind">{kindLabel(pane.kind, t)}</span>
                  {pane.primary ? (
                    <span className="compare-toolbar__primary">{t('compare.mainBook')}</span>
                  ) : null}
                  {isSource ? (
                    <span className="compare-toolbar__source">{t('compare.source')}</span>
                  ) : null}
                </span>
              </span>

              <button
                type="button"
                className="compare-toolbar__follow"
                aria-pressed={follow}
                aria-label={t('compare.followPane', {
                  title: pane.title || t('reader.untitled'),
                })}
                onClick={() => onFollowChange(pane.id, !follow)}
              >
                <span className="compare-toolbar__follow-dot" aria-hidden="true" />
                <span>{t('compare.follow')}</span>
              </button>

              {showRemove ? (
                <button
                  type="button"
                  className="compare-toolbar__remove"
                  aria-label={t('compare.removePane', {
                    title: pane.title || t('reader.untitled'),
                  })}
                  onClick={() => onRemovePane?.(pane.id)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              ) : null}
            </li>
          );
        })}

        {panes.length < COMPARE_MAX_BOOKS ? (
          <li className="compare-toolbar__pane compare-toolbar__pane--add">
            <button
              type="button"
              className="compare-toolbar__add"
              onClick={onAddPane}
              disabled={!onAddPane}
              title={onAddPane ? t('compare.addHint') : undefined}
            >
              <span className="compare-toolbar__add-icon" aria-hidden="true">
                +
              </span>
              <span>{t('compare.addPane')}</span>
            </button>
          </li>
        ) : (
          <li className="compare-toolbar__pane compare-toolbar__pane--limit">
            <span>{t('compare.paneLimit')}</span>
          </li>
        )}
        </ul>
      </div>
    </header>
  );
}
