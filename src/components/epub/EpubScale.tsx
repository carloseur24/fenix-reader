/**
 * EPUB text-size control for the shared top bar.
 *
 * It shows pixels (what EPUB actually changes) and edits the same per-book /
 * global appearance row as the appearance panel. `useAppearance` applies the
 * change through the reader handle and reconciles writes made elsewhere.
 */
import { useT } from '../../i18n';
import { DEFAULT_ZOOM, SIZE_MAX, SIZE_MIN, useAppearance } from '../../lib/appearance';
import ReadingScale from '../reader/ReadingScale';

export default function EpubScale({
  bookId,
  disabled = false,
}: {
  bookId: string;
  disabled?: boolean;
}) {
  const { t } = useT();
  const { appearance, update } = useAppearance(bookId);

  if (!appearance) return null;

  return (
    <ReadingScale
      label={t('appearance.textSize')}
      value={appearance.size}
      min={SIZE_MIN}
      max={SIZE_MAX}
      step={1}
      unit="px"
      formatValue={(size) => t('appearance.sizePixels', { size })}
      presets={[16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40]}
      disabled={disabled}
      decreaseLabel={t('appearance.smallerText')}
      increaseLabel={t('appearance.largerText')}
      onDecrease={() => update({ size: appearance.size - 1, zoom: DEFAULT_ZOOM })}
      onIncrease={() => update({ size: appearance.size + 1, zoom: DEFAULT_ZOOM })}
      onChange={(size) => update({ size, zoom: DEFAULT_ZOOM })}
    />
  );
}
