/**
 * One readable state for every non-reading outcome: empty shelf URL, missing
 * book, unreadable file, failed rendition. Never a blank screen.
 */
import type { ReactNode } from 'react';

interface Props {
  kicker?: string;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  tone?: 'status' | 'alert';
  loading?: boolean;
}

export default function ReaderState({
  kicker,
  title,
  body,
  action,
  tone = 'status',
  loading = false,
}: Props) {
  return (
    <section
      className={`rr-reader-state rr-reader-state--${tone}`}
      role={tone === 'alert' ? 'alert' : 'status'}
      aria-live={tone === 'alert' ? 'assertive' : 'polite'}
      aria-atomic="true"
    >
      {loading ? <span className="rr-reader-state__spinner" aria-hidden="true" /> : null}
      {kicker ? <p className="rr-reader-state__kicker">{kicker}</p> : null}
      <h2 className="rr-reader-state__title">{title}</h2>
      {body ? <div className="rr-reader-state__body">{body}</div> : null}
      {action ? <div className="rr-reader-state__actions">{action}</div> : null}
    </section>
  );
}
