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
import ReaderNotice, { type ReaderNoticeAction } from '../reader/ReaderNotice';

interface ProblemProps {
  problem: PdfProblem;
  onRetry: () => void;
  downloadUrl: string | null;
  downloadName: string;
}

export function PdfProblemCard({ problem, onRetry, downloadUrl, downloadName }: ProblemProps) {
  const { t } = useT();
  const actions: ReaderNoticeAction[] = [];

  if (problem.retry) {
    actions.push({
      id: 'retry',
      label: problem.reload ? t('pdf.reloadReader') : t('common.tryAgain'),
      solid: true,
      onClick: problem.reload ? () => window.location.reload() : onRetry,
    });
  }
  actions.push({ id: 'library', label: t('pdf.backToLibrary'), href: '/library' });
  if (downloadUrl) {
    actions.push({
      id: 'download',
      label: t('pdf.downloadOriginal'),
      href: downloadUrl,
      download: downloadName,
    });
  }

  return (
    <ReaderNotice
      role="alert"
      kicker="PDF"
      title={t(problem.title)}
      body={t(problem.body, problem.vars)}
      actions={actions}
      detail={problem.detail}
      classes={{
        root: 'pdf-problem',
        kicker: 'smallcaps',
        title: 'pdf-problem__title',
        body: 'pdf-problem__body',
        actions: 'pdf-problem__actions',
        action: 'pdf-action',
        actionSolid: 'pdf-action--solid',
        detail: 'pdf-problem__detail',
      }}
    />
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
