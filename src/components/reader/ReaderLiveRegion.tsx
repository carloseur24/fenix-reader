/**
 * One spoken position for every reader format.
 *
 * The visible chrome can differ (a chapter line, a page counter), but a screen
 * reader should hear the same shape on both: the current place, the page when
 * the format has one, and the reading percentage.
 */
import { useT } from '../../i18n';

export interface ReaderAnnouncement {
  title: string;
  page: number | null;
  /** Whole percentage, 0–100. */
  percent: number;
}

export default function ReaderLiveRegion({
  announcement,
}: {
  announcement: ReaderAnnouncement | null;
}) {
  const { t } = useT();

  return (
    <div className="visually-hidden" aria-live="polite" aria-atomic="true">
      {announcement
        ? announcement.page !== null
          ? t('reader.announcementPage', {
              title: announcement.title,
              page: announcement.page,
              percent: announcement.percent,
            })
          : t('reader.announcementPercent', {
              title: announcement.title,
              percent: announcement.percent,
            })
        : ''}
    </div>
  );
}
