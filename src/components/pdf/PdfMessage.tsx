/**
 * The two non-reader states of the PDF island: opening and failure.
 *
 * Both are rendered inside the reader chrome, so the title and page controls
 * stay visible. A failure always carries a next step; a dark blank page is not
 * an error message.
 *
 * `PdfProblem` now carries i18n keys, not sentences; this file is the render
 * site that translates them.
 */
import { useT } from '../../i18n';
import type { PdfProblem } from '../../lib/pdf/errors';

interface ProblemProps {
  problem: PdfProblem;
  onRetry: () => void;
  downloadUrl: string | null;
  downloadName: string;
}

export function PdfProblemCard({ problem, onRetry, downloadUrl, downloadName }: ProblemProps) {
  const { t } = useT();
  return (
    <section className="pdf-problem" role="alert">
      <p className="smallcaps">PDF</p>
      <h2 className="pdf-problem__title">{t(problem.title)}</h2>
      <p className="pdf-problem__body">{t(problem.body, problem.vars)}</p>
      <div className="pdf-problem__actions">
        {problem.retry ? (
          <button
            type="button"
            className="pdf-action pdf-action--solid"
            onClick={
              problem.reload
                ? () => window.location.reload()
                : onRetry
            }
          >
            {problem.reload ? t('pdf.reloadReader') : t('common.tryAgain')}
          </button>
        ) : null}
        <a className="pdf-action" href="/">
          {t('pdf.backToLibrary')}
        </a>
        {downloadUrl ? (
          <a className="pdf-action" href={downloadUrl} download={downloadName}>
            {t('pdf.downloadOriginal')}
          </a>
        ) : null}
      </div>
      {import.meta.env.DEV && problem.detail ? (
        <p className="pdf-problem__detail">{problem.detail}</p>
      ) : null}
    </section>
  );
}

export function PdfOpeningState() {
  const { t } = useT();
  return (
    <div className="pdf-opening">
      <div className="pdf-opening__sheet" aria-hidden="true">
        <span className="pdf-opening__line" />
        <span className="pdf-opening__line" />
        <span className="pdf-opening__line pdf-opening__line--short" />
      </div>
      <p className="pdf-opening__label" role="status">
        {t('pdf.opening')}
      </p>
    </div>
  );
}
