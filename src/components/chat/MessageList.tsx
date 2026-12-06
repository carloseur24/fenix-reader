/**
 * The single Ask timeline.
 *
 * `AskPanel` decides what belongs here: task cards and legacy messages only.
 * A task-tagged message whose task is loaded is never passed in, so the card
 * owns the goal and the final answer without a duplicate bubble underneath.
 */
import { Fragment, type ReactNode } from 'react';
import type { AgentTask } from '../../lib/agent';
import type { ChatMessage } from '../../lib/contracts';
import { useT } from '../../i18n';
import MessageBubble from './MessageBubble';

export type AskTimelineItem =
  | { kind: 'task'; key: string; createdAt: number; task: AgentTask }
  | { kind: 'message'; key: string; createdAt: number; message: ChatMessage };

interface Props {
  items: AskTimelineItem[];
  loading: boolean;
  renderTask: (task: AgentTask) => ReactNode;
}

export default function MessageList({ items, loading, renderTask }: Props) {
  const { t } = useT();

  if (loading) {
    return (
      <div className="ask-timeline" aria-busy="true">
        <p className="ask-status">{t('ask.loading')}</p>
      </div>
    );
  }

  return (
    <div className="ask-timeline">
      {items.map((item) => (
        <Fragment key={item.key}>
          {item.kind === 'task' ? (
            renderTask(item.task)
          ) : item.message.role === 'system' ? null : (
            <MessageBubble message={item.message} />
          )}
        </Fragment>
      ))}
    </div>
  );
}
