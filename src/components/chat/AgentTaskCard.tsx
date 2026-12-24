/**
 * One agent task in the Ask timeline.
 *
 * The card owns the goal, the plan, every step answer and the final answer, so
 * the timeline never repeats them as chat bubbles. A running task exposes
 * Cancel; a paused task exposes Continue; a failed step exposes Retry. Every
 * completed step's proposed notes are cards with their own Save / Dismiss and
 * are written only after the reader taps Save.
 */
import { useEffect, useId, useState } from 'react';
import type { AgentProposedNote, AgentStep, AgentTask, AgentTaskStatus } from '../../lib/agent';
import { formatDuration } from '../../lib/agent';
import type { Citation } from '../../lib/study/citations';
import { loadOutline, type StudyOutline } from '../../lib/study/outline';
import { useT, type MessageKey } from '../../i18n';
import AgentPlan from './AgentPlan';
import Markdown from './Markdown';
import ReadAloudButton from './ReadAloudButton';
import { skillLabelFor } from './AgentStep';
import CitationChips from './study/CitationChips';
import { splitAnswer } from './bridge/markers';
import { proposalKey, type AgentStreams, type SaveProposalResult } from './useAgent';

const STATUS_KEYS: Record<AgentTaskStatus, MessageKey> = {
  planning: 'ask.statusPlanning',
  running: 'ask.statusRunning',
  paused: 'ask.statusPaused',
  done: 'ask.statusDone',
  error: 'ask.statusError',
  cancelled: 'ask.statusCancelled',
};

interface ProposedCardProps {
  task: AgentTask;
  proposed: AgentProposedNote;
  /** Localized skill label of the step that drafted this note. */
  from: string;
  saved: boolean;
  onSave: (task: AgentTask, proposed: AgentProposedNote) => Promise<SaveProposalResult>;
  onDismiss: (taskId: string, proposedId: string) => void;
}

type SaveOutcome = 'idle' | 'saving' | 'saved' | 'already' | 'failed';

function ProposedNoteCard({
  task,
  proposed,
  from,
  saved,
  onSave,
  onDismiss,
}: ProposedCardProps) {
  const { t } = useT();
  const [outcome, setOutcome] = useState<SaveOutcome>('idle');

  const saving = outcome === 'saving';
  const isSaved = saved || outcome === 'saved' || outcome === 'already';

  const save = async () => {
    if (saving || isSaved) return;
    setOutcome('saving');
    const result = await onSave(task, proposed);
    setOutcome(result === 'saved' ? 'saved' : result === 'already-saved' ? 'already' : 'failed');
  };

  return (
    <article className="ask-proposal" data-proposal-id={proposed.id}>
      <p className="ask-proposal__body">{proposed.body}</p>
      {from ? (
        <p className="ask-proposal__saved">{t('ask.proposalFrom', { step: from })}</p>
      ) : null}
      {isSaved ? (
        <p className="ask-proposal__saved" role="status">
          {outcome === 'saved' ? t('ask.noteSaved') : t('ask.noteAlreadySaved')}
        </p>
      ) : (
        <div className="ask-proposal__actions">
          <button
            type="button"
            className="ask-btn ask-btn--primary"
            onClick={() => void save()}
            disabled={saving}
          >
            {saving ? t('common.saving') : t('ask.saveNote')}
          </button>
          <button
            type="button"
            className="ask-btn"
            onClick={() => onDismiss(task.id, proposed.id)}
            disabled={saving}
          >
            {t('ask.dismissNote')}
          </button>
        </div>
      )}
      {outcome === 'failed' ? (
        <p className="ask-error" role="alert">
          {t('ask.saveNoteFailed')}
        </p>
      ) : null}
    </article>
  );
}

interface Props {
  task: AgentTask;
  streams: AgentStreams;
  savedProposals: ReadonlySet<string>;
  dismissedProposals: ReadonlySet<string>;
  onCancel: (taskId: string) => void;
  onRetry: (taskId: string, stepId: string) => void;
  /** Continue a paused task through `run(taskId)`; not age-filtered. */
  onContinue: (taskId: string) => void;
  onSaveProposed: (task: AgentTask, proposed: AgentProposedNote) => Promise<SaveProposalResult>;
  onDismissProposed: (taskId: string, proposedId: string) => void;
  /** Show model latency per step and the task total. */
  showTimings?: boolean;
}

export default function AgentTaskCard({
  task,
  streams,
  savedProposals,
  dismissedProposals,
  onCancel,
  onRetry,
  onContinue,
  onSaveProposed,
  onDismissProposed,
  showTimings = false,
}: Props) {
  const { t } = useT();
  const goalId = useId();
  const [expanded, setExpanded] = useState(false);
  // Citations are always resolved against the book's own outline, even for a
  // task persisted before runner-side validation existed. Until it loads, no
  // chapter number is shown; the chips are inert placeholders.
  const [outline, setOutline] = useState<StudyOutline | null>(null);

  useEffect(() => {
    let cancelled = false;
    setOutline(null);
    loadOutline(task.bookId)
      .then((stored) => {
        if (!cancelled) setOutline(stored);
      })
      .catch(() => {
        // The chips stay unresolved; the answer is still readable.
      });
    return () => {
      cancelled = true;
    };
  }, [task.bookId]);

  const running = task.status === 'planning' || task.status === 'running';
  const total = task.steps.length;
  const runningIndex = task.steps.findIndex((step) => step.status === 'running');
  const doneCount = task.steps.filter(
    (step) => step.status === 'done' || step.status === 'skipped',
  ).length;
  const current =
    task.status === 'done'
      ? total
      : runningIndex >= 0
        ? runningIndex + 1
        : Math.min(total, Math.max(1, doneCount + 1));

  const totalTime =
    showTimings && task.finishedAt && task.finishedAt > task.createdAt
      ? formatDuration(task.finishedAt - task.createdAt)
      : '';

  const lastStep = task.steps[total - 1];
  const selection = task.selection;
  const taskSelectionText =
    selection && typeof selection.text === 'string' ? selection.text.trim() : '';
  const finalAnswer =
    task.status === 'done' && lastStep?.status === 'done' ? lastStep.answer.trim() : '';
  const finalBody = finalAnswer ? splitAnswer(finalAnswer).body : '';
  const citations: Citation[] = finalAnswer
    ? (lastStep?.citations ?? []).map((citation) => ({
        // A citation without a number cannot be verified by the strict
        // resolver, so `0` is an intentionally unmatched key (never displayed).
        chapter: citation.chapter ?? 0,
        title: citation.label,
        raw: '',
      }))
    : [];

  // Every completed step may propose notes, not just the final one. Dedupe by
  // id and by body so a retried or overlapping draft never renders twice.
  const proposals: Array<{ step: AgentStep; proposed: AgentProposedNote }> = [];
  const seenIds = new Set<string>();
  const seenBodies = new Set<string>();
  for (const step of task.steps) {
    if (step.status !== 'done') continue;
    for (const note of step.proposedNotes) {
      const bodyKey = note.body.trim();
      if (!bodyKey || seenIds.has(note.id) || seenBodies.has(bodyKey)) continue;
      if (dismissedProposals.has(proposalKey(task.id, note.id))) continue;
      seenIds.add(note.id);
      seenBodies.add(bodyKey);
      proposals.push({ step, proposed: note });
    }
  }

  const detailsAvailable = total > 1;

  return (
    <article
      className={`ask-task is-${task.status}`}
      aria-labelledby={goalId}
      data-task-id={task.id}
      data-task-status={task.status}
    >
      <header className="ask-task__head">
        <div className="ask-task__heading">
          <p className="ask-task__kicker">{t('ask.taskCardLabel')}</p>
          {taskSelectionText ? (
            <blockquote
              className="chat-quote chat-quote--task"
              dir="auto"
              title={taskSelectionText}
              data-task-selection="true"
            >
              <span className="visually-hidden">{t('ask.quoteLabel')}: </span>
              {taskSelectionText}
            </blockquote>
          ) : null}
          <h4 className="ask-task__goal" id={goalId}>
            {task.goal}
          </h4>
        </div>
        <div className="ask-task__controls">
          <span className={`ask-task__status is-${task.status}`}>
            {t(STATUS_KEYS[task.status])}
          </span>
          {running ? (
            <button
              type="button"
              className="ask-link"
              onClick={() => onCancel(task.id)}
            >
              {t('ask.cancelTask')}
            </button>
          ) : null}
        </div>
      </header>

      <div className="ask-task__meta">
        {total > 0 ? (
          <span className="ask-task__step-of">
            {t('ask.stepOf', { current, total })}
          </span>
        ) : null}
        {totalTime ? (
          <span className="ask-task__time" title={t('ask.taskTimeTitle')}>
            {t('ask.taskTime', { duration: totalTime })}
          </span>
        ) : null}
        {detailsAvailable ? (
          <button
            type="button"
            className="ask-link"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? t('ask.hideDetails') : t('ask.details')}
          </button>
        ) : null}
      </div>

      {total === 0 ? (
        task.status === 'planning' ? (
          <div className="ask-task__planning">
            <p>{t('ask.planning')}</p>
            <div className="ask-step__progress" role="progressbar" aria-label={t('ask.planning')}>
              <span />
            </div>
          </div>
        ) : null
      ) : (
        <AgentPlan
          task={task}
          streams={streams}
          expanded={expanded}
          onRetry={(stepId) => onRetry(task.id, stepId)}
          showTimings={showTimings}
        />
      )}

      {task.status === 'paused' ? (
        <div className="ask-task__notice" role="status">
          <p>{task.error?.trim() || t('ask.taskError')}</p>
          <button type="button" className="ask-link" onClick={() => onContinue(task.id)}>
            {t('ask.continue')}
          </button>
        </div>
      ) : null}

      {task.status === 'error' ? (
        <div className="ask-task__notice ask-task__notice--error" role="alert">
          <p>{task.error?.trim() || t('ask.taskError')}</p>
        </div>
      ) : null}

      {task.status === 'cancelled' ? (
        <p className="ask-task__notice">{t('ask.cancelledSentence')}</p>
      ) : null}

      {task.status === 'done' ? (
        <section className="ask-task__final" aria-label={t('ask.finalAnswer')}>
          <h5 className="ask-task__final-title">{t('ask.finalAnswer')}</h5>
          {finalBody ? (
            <>
              <Markdown text={finalBody} />
              <ReadAloudButton
                text={finalBody}
                label={t('ask.finalAnswer')}
                scope="task"
              />
            </>
          ) : (
            <p className="ask-status">{t('ask.emptyAnswer')}</p>
          )}

          {citations.length > 0 ? (
            <CitationChips bookId={task.bookId} outline={outline} citations={citations} />
          ) : null}
        </section>
      ) : null}

      {proposals.length > 0 ? (
        <section className="ask-proposals ask-task__final" aria-label={t('ask.proposedNotes')}>
          <h5 className="ask-task__final-title">{t('ask.proposedNotes')}</h5>
          {proposals.map(({ step, proposed: note }) => (
            <ProposedNoteCard
              key={`${step.id}:${note.id}`}
              task={task}
              proposed={note}
              from={skillLabelFor(step.skill, t)}
              saved={savedProposals.has(proposalKey(task.id, note.id))}
              onSave={onSaveProposed}
              onDismiss={onDismissProposed}
            />
          ))}
        </section>
      ) : null}
    </article>
  );
}
