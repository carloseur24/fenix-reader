import { useT } from '../../i18n';

interface EmptyShelfProps {
  onPick: () => void;
  busy: boolean;
}

/**
 * The empty shelf is the drop zone. A reader who has never used the app should
 * understand two things before clicking: what is accepted, and that nothing
 * leaves the device.
 *
 * Styling note: this is the reference conversion of a component from a
 * `lib-*` CSS block to Tailwind utilities (see tailwind.css). Type comes from
 * the `text-*` scale, colour from the theme tokens, spacing from the 4px grid.
 * The kicker keeps `.smallcaps` because 16px small caps reads better than
 * 12px uppercase and nothing here may be shrunk.
 */
export default function EmptyShelf({ onPick, busy }: EmptyShelfProps) {
  const { t } = useT();

  return (
    <section
      className="grid justify-items-center gap-3 border border-dashed border-rule bg-paper-sunk px-6 py-16 text-center"
      aria-labelledby="lib-empty-title"
    >
      <p className="smallcaps">{t('shelf.kicker')}</p>
      <h2
        className="text-3xl font-medium leading-tight tracking-[-0.01em] text-ink"
        id="lib-empty-title"
      >
        {t('shelf.emptyTitle')}
      </h2>
      <p className="max-w-[46ch] text-base leading-body text-ink-soft">{t('shelf.emptyBody')}</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          className="lib-btn lib-btn--primary"
          onClick={onPick}
          disabled={busy}
        >
          {t('shelf.chooseFiles')}
        </button>
      </div>
      <p className="max-w-[46ch] text-sm leading-body text-ink-soft">{t('shelf.mdHint')}</p>
      <p className="font-sans text-2xs font-semibold uppercase tracking-[0.2em] text-ink-soft">
        {t('shelf.acceptedFormats')}
      </p>
    </section>
  );
}
