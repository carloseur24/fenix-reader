/**
 * A per-view error boundary.
 *
 * The reader, the other views and the rail chrome live outside this subtree.
 * If one view throws during render, its own panel shows one sentence and a
 * Retry action; switching tabs unmounts the broken boundary (the shell keys it
 * by view), so a crash never traps the whole rail.
 */
import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** One sentence, already translated by the shell. */
  message: string;
  retryLabel: string;
}

interface State {
  failed: boolean;
  attempt: number;
}

export default class StudyViewBoundary extends Component<Props, State> {
  state: State = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the failure visible in development without surfacing a stack to the
    // reader. The UI stays on the one-sentence recovery card.
    console.error('[study] view failed to render', error, info.componentStack);
  }

  private retry = (): void => {
    this.setState((current) => ({ failed: false, attempt: current.attempt + 1 }));
  };

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="study-error" role="alert">
          <p className="study-error__message">{this.props.message}</p>
          <button type="button" className="study-error__retry" onClick={this.retry}>
            {this.props.retryLabel}
          </button>
        </div>
      );
    }

    // A new key remounts the view for Retry; the old subtree is discarded.
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}
