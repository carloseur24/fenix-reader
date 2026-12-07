/**
 * PDF page-fit control.
 *
 * It lives in the appearance panel, beside the rest of the page layout, and
 * reads and writes the single `reader:pdf-fit` store so the live reader applies
 * the choice immediately.
 *
 * Vertical fixed pages own the up/down gesture and must show the whole sheet,
 * so the control is disabled there and explains why; continuous scrolling does
 * not use a fit mode at all.
 */
import { useId } from 'react';
import { useT } from '../../i18n';
import { useViewPrefs } from '../../lib/reader/use-view-prefs';
import { PDF_FIT_MODES, defaultPdfFit, savePdfFit, type PdfFit } from '../../lib/pdf/fit';
import { usePdfFit } from '../../lib/pdf/use-pdf-fit';

function fitLabel(t: ReturnType<typeof useT>['t'], fit: PdfFit): string {
  return fit === 'page'
    ? t('pdf.fitPage')
    : fit === 'width'
      ? t('pdf.fitWidth')
      : t('pdf.fitFill');
}

function fitHint(t: ReturnType<typeof useT>['t'], fit: PdfFit): string {
  return fit === 'page'
    ? t('pdf.fitPageHint')
    : fit === 'width'
      ? t('pdf.fitWidthHint')
      : t('pdf.fitFillHint');
}

export function PdfFitControls() {
  const { t } = useT();
  const id = useId();
  const fitChoice = usePdfFit();
  const { direction, flow } = useViewPrefs();
  const fixed = flow === 'fixed';
  const fit = fitChoice ?? defaultPdfFit();
  // Vertical fixed pages force `page`; continuous scrolling ignores fit.
  const effectiveFit: PdfFit = fixed && direction === 'vertical' ? 'page' : fit;
  const canChoose = fixed && direction === 'horizontal';
  const note = !fixed
    ? t('pdf.continuousScrollNote')
    : direction === 'vertical'
      ? t('pdf.verticalFitNote')
      : fitHint(t, effectiveFit);

  return (
    <div className="rr-nav rr-nav--compact">
      <div className="rr-nav__field">
        <div className="rr-nav__row">
          <p className="rr-nav__label" id={`${id}-fit`}>
            {t('pdf.fit')}
          </p>
          <div className="rr-nav__seg" role="group" aria-labelledby={`${id}-fit`}>
            {PDF_FIT_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                className="rr-nav__option"
                aria-pressed={effectiveFit === mode}
                disabled={!canChoose}
                aria-label={fitHint(t, mode)}
                title={fitHint(t, mode)}
                onClick={() => void savePdfFit(mode)}
              >
                {fitLabel(t, mode)}
              </button>
            ))}
          </div>
        </div>
        <p className="rr-nav__note">{note}</p>
      </div>
    </div>
  );
}
