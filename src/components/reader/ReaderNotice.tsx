/**
 * One notice card for every reader format.
 *
 * The placement differs (EPUB overlays the stage, PDF replaces it), but the
 * card itself does not: a title, a body, and a small set of next steps. The
 * format supplies class names so each surface keeps its own skin.
 */
import type { ReactNode } from 'react';

export interface ReaderNoticeAction {
  id: string;
  label: string;
  href?: string;
  download?: string;
  onClick?: () => void;
  autoFocus?: boolean;
  /** The primary action (typically "Try again") gets the solid treatment. */
  solid?: boolean;
}

export interface ReaderNoticeClasses {
  root: string;
  kicker?: string;
  title: string;
  body: string;
  actions: string;
  action: string;
  actionSolid?: string;
  detail?: string;
}

interface Props {
  role: 'alert' | 'status';
  kicker?: string;
  title: string;
  body: ReactNode;
  actions: readonly ReaderNoticeAction[];
  detail?: string;
  classes: ReaderNoticeClasses;
}

export default function ReaderNotice({
  role,
  kicker,
  title,
  body,
  actions,
  detail,
  classes,
}: Props) {
  return (
    <section className={classes.root} role={role}>
      {kicker && classes.kicker ? <p className={classes.kicker}>{kicker}</p> : null}
      <h2 className={classes.title}>{title}</h2>
      <p className={classes.body}>{body}</p>
      <div className={classes.actions}>
        {actions.map((action) => {
          const className = action.solid
            ? `${classes.action} ${classes.actionSolid ?? ''}`.trim()
            : classes.action;
          if (action.href) {
            return (
              <a key={action.id} className={className} href={action.href} download={action.download}>
                {action.label}
              </a>
            );
          }
          return (
            <button
              key={action.id}
              type="button"
              className={className}
              autoFocus={action.autoFocus}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          );
        })}
      </div>
      {import.meta.env.DEV && detail && classes.detail ? (
        <p className={classes.detail}>{detail}</p>
      ) : null}
    </section>
  );
}
