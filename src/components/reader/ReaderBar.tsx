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
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import { READER_MOBILE_CONTENTS_SLOT_ID, READER_TOP_BAR_SLOT_ID } from '../../lib/reader/slots';
import { useMediaQuery } from '../../lib/reader/use-media-query';
import { usePortalSlot } from '../../lib/reader/use-portal-slot';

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
  footExtra?: ReactNode;
  onSettings: () => void;
  classes: ReaderBarClasses;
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
  footExtra,
  onSettings,
  classes,
}: Props) {
  const { t } = useT();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const slot = usePortalSlot(READER_TOP_BAR_SLOT_ID);
  const mobileContentsSlot = usePortalSlot(READER_MOBILE_CONTENTS_SLOT_ID);

  // The appearance panel is another island. Click its trigger rather than
  // mounting a second copy of the panel.
  const openAppearance = (): void => {
    if (typeof document === 'undefined') return;
    document.querySelector<HTMLElement>('.appearance__trigger')?.click();
  };

  const back = (
    <a className={`${classes.tool} ${classes.back}`} href="/" aria-label={t('reader.backToLibrary')}>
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

  const inTopBar = desktop && slot;
  // On a phone the whole settings sheet is hidden until the three-dot button
  // opens it. Keep Contents in the always-visible reader bar instead, so the
  // table of contents is one tap away and not buried in the sheet.
  const contentsInMobileBar = !desktop && mobileContentsSlot !== null;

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
        {settings}
      </nav>
    );

  if (inTopBar) return createPortal(topBar, slot);

  return (
    <>
      {contentsInMobileBar ? createPortal(contents, mobileContentsSlot) : null}
      {bar}
    </>
  );
}
