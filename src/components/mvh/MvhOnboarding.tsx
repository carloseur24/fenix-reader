/**
 * First-run / edit sheet for the local MVH profile.
 *
 * First run can be skipped with the documented defaults; skipping still saves
 * an onboarded profile so the app never nags on every open. Editing keeps the
 * existing values and can be cancelled without a write.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import { DEFAULT_MVH_FLOOR_PAGES, DEFAULT_MVH_TARGET_PAGES } from '../../lib/mvh';
import type { MvhProfile } from '../../lib/mvh/types';
import './mvh.css';

const FOCUSABLE = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface Props {
  mode: 'first' | 'edit';
  profile: MvhProfile;
  onClose: () => void;
  onShare?: () => void;
  onSave: (values: Pick<MvhProfile, 'floorPages' | 'targetPages' | 'reminderWindow'>) => void;
}

export default function MvhOnboarding({
  mode,
  profile,
  onClose,
  onShare,
  onSave,
}: Props) {
  const { t } = useT();
  const titleId = useId();
  const bodyId = useId();
  const floorId = useId();
  const targetId = useId();
  const reminderId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const floorRef = useRef<HTMLInputElement>(null);
  const [floor, setFloor] = useState(String(profile.floorPages || DEFAULT_MVH_FLOOR_PAGES));
  const [target, setTarget] = useState(String(profile.targetPages || DEFAULT_MVH_TARGET_PAGES));
  const [reminder, setReminder] = useState(profile.reminderWindow || '20:00');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTarget = floorRef.current ?? panelRef.current;
    focusTarget?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  useEffect(() => {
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
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const rawFloor = Number.parseInt(floor, 10);
    const rawTarget = Number.parseInt(target, 10);
    const floorPages = Number.isFinite(rawFloor) ? rawFloor : DEFAULT_MVH_FLOOR_PAGES;
    const targetPages = Number.isFinite(rawTarget) ? rawTarget : DEFAULT_MVH_TARGET_PAGES;
    setBusy(true);
    onSave({
      floorPages,
      targetPages: Math.max(floorPages, targetPages),
      reminderWindow: reminder || '20:00',
    });
  };

  const title = mode === 'first' ? t('mvh.onboardingTitle') : t('mvh.editTitle');
  const body = mode === 'first' ? t('mvh.onboardingBody') : t('mvh.editBody');

  return createPortal(
    <div className="mvh-backdrop" data-mvh-onboarding={mode}>
      <section
        ref={panelRef}
        className="mvh-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
      >
        <p className="smallcaps mvh-sheet__kicker">{t('mvh.kicker')}</p>
        <h2 className="mvh-sheet__title" id={titleId}>
          {title}
        </h2>
        <p className="mvh-sheet__body" id={bodyId}>
          {body}
        </p>

        <form className="mvh-form" onSubmit={submit}>
          <div className="mvh-field">
            <label className="mvh-field__label" htmlFor={floorId}>
              {t('mvh.floorLabel')}
            </label>
            <div className="mvh-field__row">
              <input
                ref={floorRef}
                id={floorId}
                className="mvh-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                step={1}
                value={floor}
                onChange={(event) => setFloor(event.target.value)}
              />
              <span className="mvh-field__unit">{t('mvh.pagesUnit')}</span>
            </div>
            <p className="mvh-field__hint">{t('mvh.floorHint')}</p>
          </div>

          <div className="mvh-field">
            <label className="mvh-field__label" htmlFor={targetId}>
              {t('mvh.targetLabel')}
            </label>
            <div className="mvh-field__row">
              <input
                id={targetId}
                className="mvh-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={500}
                step={1}
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              />
              <span className="mvh-field__unit">{t('mvh.pagesUnit')}</span>
            </div>
            <p className="mvh-field__hint">{t('mvh.targetHint')}</p>
          </div>

          <div className="mvh-field">
            <label className="mvh-field__label" htmlFor={reminderId}>
              {t('mvh.reminderLabel')}
            </label>
            <input
              id={reminderId}
              className="mvh-input mvh-input--time"
              type="time"
              value={reminder}
              onChange={(event) => setReminder(event.target.value)}
            />
            <p className="mvh-field__hint">{t('mvh.reminderHint')}</p>
          </div>

          <p className="mvh-sheet__note">{t('mvh.localNote')}</p>
          <div className="mvh-sheet__actions">
            {onShare ? (
              <button
                type="button"
                className="mvh-btn mvh-btn--ghost mvh-btn--share"
                data-mvh-share-open=""
                onClick={onShare}
                disabled={busy}
              >
                {t('mvh.shareAction')}
              </button>
            ) : null}
            <button
              type="button"
              className="mvh-btn mvh-btn--ghost"
              onClick={onClose}
              disabled={busy}
            >
              {mode === 'first' ? t('mvh.skip') : t('mvh.cancel')}
            </button>
            <button type="submit" className="mvh-btn mvh-btn--primary" disabled={busy}>
              {t('mvh.save')}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
