/**
 * One reading bar for every format.
 *
 * The shared parts are always here: back to the library, the Contents trigger,
 * the book/chapter title, the settings handoff, and the desktop portal into the
 * shell's top strip. A format supplies only:
 *
 *   - `variant="epub"` → Contents + title + page nav + settings (one row)
 *   - `variant="pdf"`  → the same head, plus an actions group, an extra row
 *                        (fit controls) and a foot row (page nav + notice)
 *
 * A new shared control is added here once. A format-only control goes in
 * `actions` or `extra`; the other reader never sees it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import { resolveBookId } from '../../lib/navigation';
import { READER_MOBILE_CONTENTS_SLOT_ID, READER_TOP_BAR_SLOT_ID } from '../../lib/reader/slots';
import { useMediaQuery } from '../../lib/reader/use-media-query';
import { usePortalSlot } from '../../lib/reader/use-portal-slot';
import TranslationStudio from '../translation/TranslationStudio';

export interface ReaderBarClasses {
  root: string;
  start: string;
  /** Shared button base class for back / contents / settings. */
  tool: string;
  back: string;
  contents: string;
  contentsIcon: string;
  contentsLabel?: string;
  title: string;
  book: string;
  subtitle: string;
  controls: string;
  foot?: string;
  settings: string;
}

interface TocConfig {
  expanded: boolean;
  disabled: boolean;
  onOpen: () => void;
}

interface Props {
  variant: 'epub' | 'pdf';
  title: string;
  subtitle: string;
  ariaLabel: string;
  toc?: TocConfig;
  pageNav: ReactNode;
  scale?: ReactNode;
  actions?: ReactNode;
  extra?: ReactNode;
  /** Local MVH habit chip; only the full single-book reader passes it. */
  mvh?: ReactNode;
  footExtra?: ReactNode;
  onSettings: () => void;
  /** Extra overflow-menu action for formats with a source file to save. */
  download?: { label: string; onDownload: () => void };
  classes: ReaderBarClasses;
  /**
   * Compare-pane chrome: no portal, no back link and no appearance trigger.
   * The full reader is the default and keeps its current layout.
   */
  compact?: boolean;
  /**
   * Keep the full bar in the reader's own column instead of portalling it into
   * the shell's top strip. Used by the primary compare pane, which must keep
   * its full chrome (and its `ReaderProvider`) inside its pane.
   */
  dock?: boolean;
  /** A compact pane can remove itself while the set has three books. */
  remove?: { label: string; onRemove: () => void };
}

export default function ReaderBar({
  variant,
  title,
  subtitle,
  ariaLabel,
  toc,
  pageNav,
  scale,
  actions,
  extra,
  mvh,
  footExtra,
  onSettings,
  download,
  classes,
  compact = false,
  dock = false,
  remove,
}: Props) {
  const { t } = useT();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const slot = usePortalSlot(READER_TOP_BAR_SLOT_ID);
  const mobileContentsSlot = usePortalSlot(READER_MOBILE_CONTENTS_SLOT_ID);
  const [translateOpen, setTranslateOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTop, setMenuTop] = useState(0);
  const [menuRight, setMenuRight] = useState(0);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  // The reader route answers `/read/<id>` from a static shell; the address bar
  // is the source of truth, exactly as ReaderWorkspace resolves it.
  const [studioBookId] = useState(() =>
    typeof window === 'undefined' ? '' : resolveBookId(),
  );

  // The appearance panel is another island. Click its trigger rather than
  // mounting a second copy of the panel.
  const openAppearance = (): void => {
    if (typeof document === 'undefined') return;
    document.querySelector<HTMLElement>('.appearance__trigger')?.click();
  };

  const toggleTranslationMenu = (): void => {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const trigger = menuTriggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    // The phone sheet sits at the bottom of the viewport: open the panel above
    // the trigger when there is no room below. Both coordinates are viewport
    // fixed so the sheet's overflow can never clip the menu.
    const openAbove = rect.bottom + 72 > window.innerHeight;
    setMenuTop(Math.max(8, openAbove ? rect.top - 60 : rect.bottom + 8));
    setMenuRight(Math.max(8, window.innerWidth - rect.right));
    setMenuOpen(true);
  };

  useEffect(() => {
    if (!menuOpen) return undefined;

    const closeMenu = (): void => setMenuOpen(false);
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node) {
        if (menuPanelRef.current?.contains(target)) return;
        if (menuTriggerRef.current?.contains(target)) return;
      }
      closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeMenu();
      menuTriggerRef.current?.focus();
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);

    // The panel is portaled to body; keep its keys from reaching the reader's
    // document/window page-turn shortcuts.
    const panel = menuPanelRef.current;
    const onPanelKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu();
        menuTriggerRef.current?.focus();
        return;
      }
      event.stopPropagation();
    };
    panel?.addEventListener('keydown', onPanelKeyDown);

    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
      panel?.removeEventListener('keydown', onPanelKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    menuPanelRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [menuOpen]);

  const back = (
    <a className={`${classes.tool} ${classes.back}`} href="/library" aria-label={t('reader.backToLibrary')}>
      <span aria-hidden="true">‹</span>
    </a>
  );

  const contents = toc ? (
    <button
      type="button"
      className={`${classes.tool} ${classes.contents} reader-bar__contents`}
      aria-label={t('reader.contents')}
      aria-haspopup="dialog"
      aria-expanded={toc.expanded}
      aria-keyshortcuts="Control+Shift+C Meta+Shift+C"
      title={t('reader.contentsHint')}
      disabled={toc.disabled}
      onClick={toc.onOpen}
    >
      <svg className={classes.contentsIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M4 6h16M4 12h16M4 18h10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
      {classes.contentsLabel ? (
        <span className={classes.contentsLabel}>{t('reader.contents')}</span>
      ) : null}
    </button>
  ) : null;

  const heading = (
    <div className={classes.title}>
      <span className={classes.book} title={title}>
        {title}
      </span>
      <span className={classes.subtitle}>{subtitle}</span>
    </div>
  );

  const translationMenu = (
    <>
      <button
        ref={menuTriggerRef}
        type="button"
        className={`${classes.tool} tx-bar-menu__trigger`}
        aria-label={t('translate.menuFor', { title })}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={t('translate.menuFor', { title })}
        onClick={toggleTranslationMenu}
      >
        <span aria-hidden="true">⋯</span>
      </button>

      {menuOpen && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuPanelRef}
              className="tx-bar-menu__panel"
              role="menu"
              aria-label={t('translate.menuFor', { title })}
              style={{ top: menuTop, right: menuRight }}
              onBlur={(event) => {
                const next = event.relatedTarget;
                if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
                  setMenuOpen(false);
                }
              }}
            >
              {download ? (
                <button
                  type="button"
                  role="menuitem"
                  className="tx-bar-menu__item"
                  onClick={() => {
                    setMenuOpen(false);
                    download.onDownload();
                  }}
                >
                  {download.label}
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                className="tx-bar-menu__item"
                onClick={() => {
                  setMenuOpen(false);
                  setTranslateOpen(true);
                }}
              >
                {t('translate.action')}
              </button>
            </div>,
            document.body,
          )
        : null}
    </>
  );

  const settings = (
    <button
      type="button"
      className={`${classes.tool} ${classes.settings}`}
      data-appearance-handoff
      onClick={openAppearance}
      aria-label={t('reader.readingSettings')}
      aria-haspopup="dialog"
      title={t('reader.readingSettings')}
    >
      <span aria-hidden="true">Aa</span>
    </button>
  );

  const inTopBar = !dock && desktop && slot;
  // On a phone the whole settings sheet is hidden until the three-dot button
  // opens it. Keep Contents in the always-visible reader bar instead, so the
  // table of contents is one tap away and not buried in the sheet.
  const contentsInMobileBar = !desktop && mobileContentsSlot !== null;

  // A compare pane owns a header inside its own column. It must never portal
  // into the single-book top strip or offer a second appearance trigger: the
  // primary pane keeps the normal reader toolbar and owns the panel.
  if (compact) {
    return (
      <header
        className={`${classes.root} reader-pane-bar`}
        data-reader-compact="true"
        aria-label={ariaLabel}
      >
        <div className={`${classes.start} reader-pane-bar__start`}>
          {contents}
          {heading}
        </div>
        {scale ? <div className="reader-pane-bar__scale">{scale}</div> : null}
        <div className={`${classes.controls} reader-pane-bar__controls`}>{pageNav}</div>
        {remove ? (
          <button
            type="button"
            className={`${classes.tool} reader-pane-bar__remove`}
            aria-label={remove.label}
            title={remove.label}
            onClick={remove.onRemove}
          >
            <span aria-hidden="true">×</span>
          </button>
        ) : null}
      </header>
    );
  }

  // In the shell's top strip the controls are one centered cluster; the book
  // identity stays on the left. Outside it (dock, sheet) the format's original
  // two-row layout is preserved.
  const topBar =
    variant === 'pdf' ? (
      <header className={classes.root} aria-label={ariaLabel}>
        <div className={classes.start}>
          {back}
          {contents}
          {heading}
        </div>
        <div className="reader-bar__center">
          {scale}
          {actions}
          <div className={classes.foot}>
            <div className={classes.controls}>{pageNav}</div>
            {footExtra}
          </div>
          {mvh}
          {translationMenu}
          {settings}
        </div>
      </header>
    ) : (
      <nav className={classes.root} aria-label={ariaLabel}>
        <div className={classes.start}>
          {back}
          {contents}
          {heading}
        </div>
        <div className="reader-bar__center">
          {scale}
          <div className={classes.controls}>{pageNav}</div>
          {mvh}
          {translationMenu}
          {settings}
        </div>
      </nav>
    );

  const bar =
    variant === 'pdf' ? (
      <header className={classes.root} aria-label={ariaLabel}>
        <div className={classes.start}>
          {back}
          {contents}
          {heading}
          {scale}
          {actions}
          {mvh}
          {translationMenu}
          {settings}
        </div>
        {extra}
        <div className={classes.foot}>
          <div className={classes.controls}>{pageNav}</div>
          {footExtra}
        </div>
      </header>
    ) : (
      <nav className={classes.root} aria-label={ariaLabel}>
        <div className={classes.start}>
          {back}
          {contentsInMobileBar ? null : contents}
          {heading}
        </div>
        <div className={classes.controls}>{pageNav}</div>
        <div className="tx-bar-tools">
          {mvh}
          {translationMenu}
          {settings}
        </div>
      </nav>
    );

  const studio = (
    <TranslationStudio
      open={translateOpen}
      bookId={studioBookId}
      onClose={() => {
        setTranslateOpen(false);
        // The menu item that opened the studio was unmounted; return focus to
        // the trigger on the next frame instead of dropping it on the body.
        window.requestAnimationFrame(() => menuTriggerRef.current?.focus());
      }}
    />
  );

  if (inTopBar) {
    return (
      <>
        {createPortal(topBar, slot)}
        {studio}
      </>
    );
  }

  if (dock) {
    return (
      <>
        {topBar}
        {studio}
      </>
    );
  }

  return (
    <>
      {contentsInMobileBar ? createPortal(contents, mobileContentsSlot) : null}
      {bar}
      {studio}
    </>
  );
}
