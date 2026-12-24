/**
 * One step in a task plan. A pending step is quiet, the running step shows a
 * thin progress line and only its own streamed text, a done step shows a
 * one-line summary (or its full answer in the expanded details), and an error
 * step shows one sentence plus Retry.
 */
import type { AgentStep as AgentStepModel } from '../../lib/agent';
import { formatDuration } from '../../lib/agent';
import { useT, type MessageKey } from '../../i18n';
import Markdown from './Markdown';
import { splitAnswer } from './bridge/markers';

/**
 * The runner streams the raw JSON envelope. Extract the `answer` string as it
 * arrives so the reader sees prose, never `{"summary":"…`. A plain-prose reply
 * is shown as it is; a JSON skeleton before the answer key shows nothing but
 * the progress line.
 */
function partialAnswer(raw: string): string {
  if (!raw) return '';
  const key = /[{,]\s*"answer"\s*:\s*"/.exec(raw);
  if (!key) {
    const head = raw.trimStart();
    return head.startsWith('{') || head.startsWith('```') ? '' : raw;
  }

  const start = key.index + key[0].length;
  let out = '';
  for (let index = start; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '\\') {
      const next = raw[index + 1];
      if (!next) break;
      if (next === 'n') out += '\n';
      else if (next === 't') out += '\t';
      else if (next === 'r') out += '\r';
      else if (next === '"' || next === '\\' || next === '/') out += next;
      else if (next === 'u') {
        const hex = raw.slice(index + 2, index + 6);
        if (hex.length < 4) break;
        const code = Number.parseInt(hex, 16);
        if (Number.isFinite(code)) out += String.fromCharCode(code);
        index += 4;
      } else {
        out += next;
      }
      index += 1;
    } else if (char === '"') {
      break;
    } else {
      out += char;
    }
  }
  return out;
}

const SKILL_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  'answer-from-book': 'ask.skillAnswerFromBook',
  'explain-passage': 'ask.skillExplainPassage',
  'summarize-section': 'ask.skillSummarizeSection',
  quiz: 'ask.skillQuiz',
  'find-in-book': 'ask.skillFindInBook',
  'connect-ideas': 'ask.skillConnectIdeas',
  'plan-next': 'ask.skillPlanNext',
  'compose-note': 'ask.skillComposeNote',
  'recall-group': 'ask.skillRecallGroup',
};

const STATUS_KEYS: Record<AgentStepModel['status'], MessageKey> = {
  pending: 'ask.stepPending',
  running: 'ask.stepRunning',
  done: 'ask.stepDone',
  error: 'ask.stepError',
  skipped: 'ask.stepSkipped',
};

export function skillLabelFor(
  skill: string,
  translate: (key: MessageKey) => string,
): string {
  const key = SKILL_LABEL_KEYS[skill];
  return translate(key ?? 'ask.skillUnknown');
}

interface Props {
  step: AgentStepModel;
  index: number;
  total: number;
  streamText?: string;
  expanded: boolean;
  onRetry: () => void;
  /** Show the model call's round-trip time for this step. */
  showTimings?: boolean;
}

export default function AgentStep({
  step,
  index,
  total,
  streamText,
  expanded,
  onRetry,
  showTimings = false,
}: Props) {
  const { t } = useT();
  const name = skillLabelFor(step.skill, t);
  const running = step.status === 'running';
  const statusText = t(STATUS_KEYS[step.status]);
  const streamBody = streamText ? splitAnswer(partialAnswer(streamText)).body : '';
  const answerBody = step.answer ? splitAnswer(step.answer).body : '';
  const latency = typeof step.latencyMs === 'number' ? formatDuration(step.latencyMs) : '';

  return (
    <li
      className={`ask-step is-${step.status}`}
      aria-current={running ? 'step' : undefined}
      data-step-status={step.status}
    >
      <div className="ask-step__row">
        <span className="ask-step__marker" aria-hidden="true" />
        <span className="ask-step__name" title={step.input || name}>
          {name}
        </span>
        <span className="ask-step__status">{statusText}</span>
        {showTimings && latency ? (
          <span className="ask-step__time" title={t('ask.stepTimeTitle')}>
            {t('ask.stepTime', { duration: latency })}
          </span>
        ) : null}
        <span className="ask-step__count" aria-hidden="true">
          {index + 1}/{total}
        </span>
      </div>

      {running ? (
        <div
          className="ask-step__progress"
          role="progressbar"
          aria-label={t('ask.streamLabel')}
        >
          <span />
        </div>
      ) : null}

      {running && streamBody ? (
        <div className="ask-step__stream">
          <Markdown text={streamBody} />
        </div>
      ) : null}

      {step.status === 'done' && !running ? (
        expanded && answerBody ? (
          <div className="ask-step__answer">
            <Markdown text={answerBody} />
          </div>
        ) : step.summary ? (
          <p className="ask-step__summary">{step.summary}</p>
        ) : null
      ) : null}

      {step.status === 'error' ? (
        <div className="ask-step__error">
          <p>{step.error?.trim() || t('ask.stepErrorSentence')}</p>
          <button type="button" className="ask-link" onClick={onRetry}>
            {t('ask.retryStep')}
          </button>
        </div>
      ) : null}
    </li>
  );
}
