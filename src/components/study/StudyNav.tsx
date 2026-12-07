/**
 * The four first-class study views, as a real ARIA tablist.
 *
 * Rules that later phases depend on:
 *  - one tab per view, icon + visible label;
 *  - a roving tabindex: only the selected tab is in the page tab order;
 *  - Home/End jump to the ends; on phones Left/Right also wrap;
 *  - selection and focus move together, and the focus ring is always visible.
 *
 * On desktop the Left/Right arrows are deliberately left to the reader: a tab
 * can hold focus while the user is reading, and the page turn must still work.
 *
 * Counts are intentionally absent until a phase has an honest number to show;
 * nothing here animates.
 */
import { useRef, type KeyboardEvent } from 'react';
import { useT } from '../../i18n';
import { RAIL_VIEWS, type RailView } from '../chrome/rail-store';
import './study.css';

interface Props {
  view: RailView;
  onChange: (view: RailView) => void;
}

const LABELS = {
  ask: 'nav.ask',
  notes: 'nav.notes',
  bookmarks: 'nav.bookmarks',
  listen: 'nav.listen',
} as const;

export function studyTabId(view: RailView): string {
  return `study-tab-${view}`;
}

export function studyPanelId(view: RailView): string {
  return `study-panel-${view}`;
}

function TabIcon({ view }: { view: RailView }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: 'false' as const,
    className: 'study-nav__icon',
  };

  switch (view) {
    case 'ask':
      return (
        <svg {...common}>
          <path d="M4 5h16v11H9l-5 4z" />
          <path d="M8 9h8M8 12h5" />
        </svg>
      );
    case 'notes':
      return (
        <svg {...common}>
          <path d="M6 3h9l4 4v14H6z" />
          <path d="M15 3v5h4" />
          <path d="M9 12h7M9 16h5" />
        </svg>
      );
    case 'bookmarks':
      return (
        <svg {...common}>
          <path d="M7 3h10v18l-5-4-5 4z" />
        </svg>
      );
    case 'listen':
      return (
        <svg {...common}>
          <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
          <path d="M4 14h3v5H5a1 1 0 0 1-1-1zM20 14h-3v5h2a1 1 0 0 0 1-1z" />
        </svg>
      );
  }
}

export default function StudyNav({ view, onChange }: Props) {
  const { t } = useT();
  const refs = useRef<Partial<Record<RailView, HTMLButtonElement | null>>>({});

  const select = (next: RailView): void => {
    onChange(next);
    // Keyboard moves selection and focus together; a click keeps the browser's
    // own focus behaviour.
    requestAnimationFrame(() => {
      refs.current[next]?.focus();
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Desktop keeps a tab focusable beside the open book. There the arrows
    // belong to the reader, so a focused tab must not swallow a page turn.
    // The mobile sheet has no reader behind it, so it keeps the full tablist.
    const desktop =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 1024px)').matches;
    const index = RAIL_VIEWS.indexOf(view);
    let next: RailView | null = null;

    if (!desktop && event.key === 'ArrowRight') {
      next = RAIL_VIEWS[(index + 1) % RAIL_VIEWS.length];
    } else if (!desktop && event.key === 'ArrowLeft') {
      next = RAIL_VIEWS[(index - 1 + RAIL_VIEWS.length) % RAIL_VIEWS.length];
    } else if (event.key === 'Home') {
      next = RAIL_VIEWS[0];
    } else if (event.key === 'End') {
      next = RAIL_VIEWS[RAIL_VIEWS.length - 1];
    }

    if (!next) return;
    event.preventDefault();
    select(next);
  };

  return (
    <div
      className="study-nav"
      role="tablist"
      aria-label={t('nav.studyViews')}
      onKeyDown={onKeyDown}
    >
      {RAIL_VIEWS.map((item) => {
        const selected = item === view;
        return (
          <button
            key={item}
            ref={(node) => {
              refs.current[item] = node;
            }}
            type="button"
            className="study-nav__tab"
            role="tab"
            id={studyTabId(item)}
            aria-selected={selected}
            aria-controls={selected ? studyPanelId(item) : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item)}
          >
            <TabIcon view={item} />
            <span className="study-nav__label">{t(LABELS[item])}</span>
          </button>
        );
      })}
    </div>
  );
}
