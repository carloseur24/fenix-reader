/**
 * Share sheet for the local MVH progress card.
 *
 * Generates the story card locally from today's summary, shows a preview and
 * the localized caption, and hands the PNG to the native share sheet when the
 * browser supports file sharing. Otherwise the reader can download the PNG or
 * copy the caption. No account, analytics or network upload is involved.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import {
  buildMvhSharePack,
  MVH_SHARE_HEIGHT,
  MVH_SHARE_MIME,
  MVH_SHARE_WIDTH,
  renderMvhShareCardBlob,
  resolveMvhShareSiteUrl,
  useMvh,
} from '../../lib/mvh';

const FOCUSABLE = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface Props {
  onClose: () => void;
}

function canShareFiles(file: File | null): boolean {
  if (!file || typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function') return false;
  try {
    if (typeof navigator.canShare === 'function') {
      return navigator.canShare({ files: [file] });
    }
    return true;
  } catch {
    return false;
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy selection copy.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    area.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export default function MvhShareSheet({ onClose }: Props) {
  const { t, locale } = useT();
  const { summary } = useMvh();
  const titleId = useId();
  const bodyId = useId();
  const captionId = useId();
  const panelRef = useRef<HTMLElement>(null);

  const siteUrl = useMemo(() => resolveMvhShareSiteUrl(), []);
  const pack = useMemo(
    () => buildMvhSharePack(summary, { locale, siteUrl }),
    // Every summary field used by the pack is listed so a once-a-minute clock
    // tick does not repaint an unchanged card.
    [
      summary.dayKey,
      summary.pagesToday,
      summary.pagesTodayWhole,
      summary.floorPages,
      summary.targetPages,
      summary.remainingFloor,
      summary.floorMet,
      summary.targetMet,
      summary.streak,
      summary.bestStreak,
      locale,
      siteUrl,
    ],
  );

  const [preview, setPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setPreview(null);
    setError(false);
    setStatus('');
    void (async () => {
      try {
        const blob = await renderMvhShareCardBlob(pack);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview({ url: objectUrl, blob });
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pack]);

  const shareFile = useMemo(() => {
    if (!preview) return null;
    try {
      return new File([preview.blob], pack.filename, { type: MVH_SHARE_MIME });
    } catch {
      return null;
    }
  }, [preview, pack.filename]);
  const canShare = canShareFiles(shareFile);

  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      event.stopPropagation();
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((node) => node.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [onClose]);

  const handleShare = async () => {
    if (!preview || !shareFile || !canShare || busy) return;
    setBusy(true);
    setStatus('');
    try {
      await navigator.share({
        files: [shareFile],
        title: pack.title,
        text: pack.caption,
      });
      setStatus(t('mvh.shareShared'));
    } catch (shareError) {
      const name = (shareError as { name?: string } | null)?.name;
      if (name !== 'AbortError') setStatus(t('mvh.shareError'));
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = () => {
    if (!preview) return;
    try {
      const link = document.createElement('a');
      link.href = preview.url;
      link.download = pack.filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setStatus(t('mvh.shareDownloaded'));
    } catch {
      setStatus(t('mvh.shareError'));
    }
  };

  const handleCopy = async () => {
    const copied = await copyToClipboard(pack.caption);
    setStatus(copied ? t('mvh.shareCopied') : t('mvh.shareCopyError'));
  };

  return createPortal(
    <div className="mvh-backdrop" data-mvh-share="">
      <section
        ref={panelRef}
        className="mvh-sheet mvh-share"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
      >
        <p className="smallcaps mvh-sheet__kicker">{t('mvh.kicker')}</p>
        <h2 className="mvh-sheet__title" id={titleId}>
          {t('mvh.shareTitle')}
        </h2>
        <p className="mvh-sheet__body" id={bodyId}>
          {t('mvh.shareBody')}
        </p>

        <div className="mvh-share__layout">
          <figure
            className="mvh-share__preview"
            data-mvh-share-preview=""
            aria-busy={!preview && !error}
          >
            {preview ? (
              <img
                src={preview.url}
                alt={t('mvh.sharePreviewAlt')}
                width={MVH_SHARE_WIDTH}
                height={MVH_SHARE_HEIGHT}
              />
            ) : error ? (
              <p className="mvh-share__placeholder" role="alert">
                {t('mvh.shareError')}
              </p>
            ) : (
              <p className="mvh-share__placeholder">{t('mvh.sharePreparing')}</p>
            )}
          </figure>

          <div className="mvh-share__side">
            <label className="mvh-field__label" htmlFor={captionId}>
              {t('mvh.shareCaptionLabel')}
            </label>
            <textarea
              id={captionId}
              className="mvh-share__caption"
              data-mvh-share-caption=""
              readOnly
              rows={5}
              value={pack.caption}
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="mvh-share__actions">
              {canShare ? (
                <button
                  type="button"
                  className="mvh-btn mvh-btn--primary"
                  data-mvh-share-action="share"
                  disabled={!preview || busy}
                  onClick={() => void handleShare()}
                >
                  {t('mvh.sharePrimary')}
                </button>
              ) : null}
              <button
                type="button"
                className={`mvh-btn ${canShare ? 'mvh-btn--ghost' : 'mvh-btn--primary'}`}
                data-mvh-share-action="download"
                disabled={!preview}
                onClick={handleDownload}
              >
                {t('mvh.shareDownload')}
              </button>
              <button
                type="button"
                className="mvh-btn mvh-btn--ghost"
                data-mvh-share-action="copy"
                onClick={() => void handleCopy()}
              >
                {t('mvh.shareCopyCaption')}
              </button>
            </div>
            <p
              className="mvh-share__status"
              role="status"
              aria-live="polite"
              data-mvh-share-status=""
            >
              {status}
            </p>
          </div>
        </div>

        <div className="mvh-sheet__actions">
          <button type="button" className="mvh-btn mvh-btn--ghost" onClick={onClose}>
            {t('mvh.close')}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
