/**
 * The single Ask timeline.
 *
 * `AskPanel` decides what belongs here: task cards and legacy messages only.
 * A task-tagged message whose task is loaded is never passed in, so the card
 * owns the goal and the final answer without a duplicate bubble underneath.
 */
import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import type { AgentTask } from '../../lib/agent';
import type { ChatMessage } from '../../lib/contracts';
import { useT } from '../../i18n';
import { stop as stopSpeech } from '../../lib/tts/controller';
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

  // A new goal or answer changes the timeline keys. Stop the previous answer
  // before it can talk under the new one; task stream updates keep the same
  // keys and are deliberately ignored.
  const timelineKey = items.map((item) => item.key).join('\n');
  const previousTimelineKey = useRef<string | null>(null);

  useEffect(() => {
    if (previousTimelineKey.current === null) {
      previousTimelineKey.current = timelineKey;
      return;
    }
    if (previousTimelineKey.current === timelineKey) return;
    previousTimelineKey.current = timelineKey;
    stopSpeech();
  }, [timelineKey]);

  // Opening another thread or leaving Ask is a new context; never read in the
  // background after the reader has moved on.
  useEffect(() => {
    if (loading) stopSpeech();
  }, [loading]);

  // The composer owns Send/Stop (and later dictation). Its action row is the
  // one explicit "new turn" control outside this timeline, so stop before the
  // click or Cmd/Ctrl+Enter reaches it. The timeline-key effect above remains
  // the fallback when a turn takes a moment to appear.
  useEffect(() => {
    const onActionClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.ask-composer__actions')) stopSpeech();
    };
    const onSendKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.ask-composer__input')) stopSpeech();
    };

    document.addEventListener('click', onActionClick, true);
    document.addEventListener('keydown', onSendKey, true);
    return () => {
      document.removeEventListener('click', onActionClick, true);
      document.removeEventListener('keydown', onSendKey, true);
    };
  }, []);

  useEffect(() => () => stopSpeech(), []);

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
