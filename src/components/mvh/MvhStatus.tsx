/**
 * Compact, local MVH status chip.
 *
 * It is a button rather than a popup trigger: pressing it asks the mounted
 * MvhHost to open the edit sheet through the window-level edit event. That
 * keeps the reader bar and the library header decoupled from the host island.
 */
import { useT } from '../../i18n';
import { useMvh } from '../../lib/mvh';
import { requestMvhEdit } from '../../lib/mvh/store';
import './mvh.css';

interface Props {
  className?: string;
}

function formatNumber(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale === 'es' ? 'es' : 'en').format(value);
  } catch {
    return String(value);
  }
}

export default function MvhStatus({ className }: Props) {
  const { t, locale } = useT();
  const { snapshot, summary } = useMvh();

  if (!snapshot.loaded || !summary.onboarded) return null;

  const pages = formatNumber(summary.pagesTodayWhole, locale);
  const floor = formatNumber(summary.floorPages, locale);
  const status = summary.floorMet
    ? t('mvh.statusFloorMet', { pages, floor })
    : t('mvh.statusToday', { pages, floor });
  const streak =
    summary.streak > 0
      ? t('mvh.statusStreak', { count: formatNumber(summary.streak, locale) })
      : t('mvh.statusNoStreak');

  return (
    <button
      type="button"
      className={`mvh-status${className ? ` ${className}` : ''}`}
      aria-label={t('mvh.statusEdit')}
      title={t('mvh.statusEdit')}
      data-mvh-status=""
      data-mvh-floor-met={summary.floorMet ? 'true' : 'false'}
      data-mvh-pages={summary.pagesToday}
      data-mvh-floor={summary.floorPages}
      data-mvh-streak={summary.streak}
      onClick={requestMvhEdit}
    >
      <span className="mvh-status__pages">{status}</span>
      <span className="mvh-status__divider" aria-hidden="true" />
      <span className="mvh-status__streak">{streak}</span>
    </button>
  );
}
