/**
 * The plan inside a task card: one row per step, in execution order.
 *
 * The final step's answer is owned by the card's answer section, so the
 * expanded details never repeat it; intermediate answers appear only there.
 */
import type { AgentTask } from '../../lib/agent';
import { useT } from '../../i18n';
import type { AgentStreams } from './useAgent';
import AgentStep from './AgentStep';

interface Props {
  task: AgentTask;
  streams: AgentStreams;
  expanded: boolean;
  onRetry: (stepId: string) => void;
  showTimings?: boolean;
}

export default function AgentPlan({ task, streams, expanded, onRetry, showTimings }: Props) {
  const { t } = useT();
  if (task.steps.length === 0) return null;

  const lastIndex = task.steps.length - 1;

  return (
    <section className="ask-plan" aria-label={t('ask.planLabel')}>
      <ol className="ask-plan__list">
        {task.steps.map((step, index) => (
          <AgentStep
            key={step.id}
            step={step}
            index={index}
            total={task.steps.length}
            streamText={streams[step.id] ?? ''}
            expanded={expanded && index < lastIndex}
            onRetry={() => onRetry(step.id)}
            showTimings={showTimings}
          />
        ))}
      </ol>
    </section>
  );
}
