/**
 * The agent runner: one module-level singleton, one task at a time.
 *
 * A task is created by `start`, planned by one LLM call, persisted, then run
 * step by step. Each step gets a fresh `StepContext`, its own AbortController
 * and a persisted status; only its `summary` reaches later steps. A new goal
 * while another task is running is queued, never dropped.
 *
 * The runner owns all writes. Skills never save anything, and proposed notes
 * stay proposals for Phase 6's Save button.
 *
 * Failure rules:
 *   - a failed step becomes `error`, its dependents become `skipped`, and
 *     independent steps still run;
 *   - retry resets that step and its dependents to `pending`;
 *   - cancel aborts the current fetch and keeps completed steps;
 *   - a missing provider key pauses the task with one actionable sentence;
 *   - a task whose book was deleted is cancelled and never resumed;
 *   - the planner + 8-call budget is never silently truncated.
 *
 * No React and no browser API at module scope. `resume()` is explicit: the
 * client calls it on mount; importing this module during `astro build` starts
 * nothing.
 */

import { getAiConfig } from '../ai/config';
import { artifactRefLabel, listGroups, loadArtifacts, resolveArtifactRefs } from '../artifacts';
import { isByokError } from '../byok/errors';
import { requireProviderKey } from '../byok/keys';
import { baseUrlFor, loadPrefs, modelFor } from '../byok/prefs';
import { requireProvider } from '../byok/providers';
import { proxyEnabled, streamChat, type StreamSummary } from '../byok/stream';
import {
  appendAssistantMessage,
  appendUserMessage,
  deleteMessage,
  loadMessages,
  threadIdFor,
} from '../byok/threads';
import type { BookRecord, ChatMessage, SelectionQuote } from '../contracts';
import { del, get, put } from '../db';
import { withBookLock } from '../storage/book-lock';
import { newId } from '../storage/id';
import { truncateText } from '../study/text';
import { loadOutline } from '../study/outline';
import { buildStepContext, type StepContextResult } from './context';
import { extractJsonObject, resolveAgentCitations } from './json';
import { resolveGoalGroups } from './mentions';
import { planTask } from './planner';
import { briefFor, getSkill } from './registry';
import {
  deleteTask,
  listTasks,
  loadTask,
  normalizeTaskSelection,
  resumableTasks,
  saveTask,
} from './store';
import {
  MAX_CALLS,
  MAX_STEPS,
  type AgentCallRequest,
  type AgentStep,
  type AgentTask,
} from './types';

/* ------------------------------------------------------------------ */
/* Public event surface                                                */
/* ------------------------------------------------------------------ */

export type AgentEventType =
  | 'task'
  | 'delta'
  | 'done'
  | 'error'
  | 'paused'
  | 'cancelled';

export interface AgentEvent {
  type: AgentEventType;
  /**
   * Snapshot of the task at this moment. Delta events are deliberately cheap:
   * treat every event's task as read-only.
   */
  task: AgentTask;
  /** Set for step-scoped events. */
  stepId?: string;
  /** Text delta for `type === 'delta'`. */
  delta?: string;
}

export type AgentListener = (event: AgentEvent) => void;

const listeners = new Set<AgentListener>();

/** Subscribe to every task state change and streamed delta. */
export function subscribe(listener: AgentListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function cloneTask(task: AgentTask): AgentTask {
  return {
    ...task,
    refs: [...task.refs],
    ...(task.selection ? { selection: { ...task.selection } } : {}),
    steps: task.steps.map((step) => ({
      ...step,
      citations: step.citations.map((citation) => ({ ...citation })),
      proposedNotes: step.proposedNotes.map((note) => ({
        ...note,
        ...(note.bookmarkIds ? { bookmarkIds: [...note.bookmarkIds] } : {}),
      })),
      dependsOn: [...step.dependsOn],
    })),
  };
}

function emit(
  type: AgentEventType,
  task: AgentTask,
  extra?: { stepId?: string; delta?: string },
): void {
  if (listeners.size === 0) return;
  const snapshot = type === 'delta' ? { ...task } : cloneTask(task);
  for (const listener of [...listeners]) {
    try {
      listener({
        type,
        task: snapshot,
        ...(extra?.stepId ? { stepId: extra.stepId } : {}),
        ...(extra?.delta !== undefined ? { delta: extra.delta } : {}),
      });
    } catch {
      // A broken pane must not stop the run or the other listeners.
    }
  }
}

/* ------------------------------------------------------------------ */
/* Queue                                                               */
/* ------------------------------------------------------------------ */

interface QueueEntry {
  taskId: string;
  /** A reader-initiated retry/run appends a new final message. */
  forceMessage?: boolean;
}

interface ActiveRun {
  taskId: string;
  controller: AbortController | null;
  cancelled: boolean;
  /** Step ids the reader asked to retry while this task is still running. */
  retry: Set<string>;
  forceMessage: boolean;
}

let active: ActiveRun | null = null;
let pumping = false;
const queue: QueueEntry[] = [];
const idleWaiters: Array<() => void> = [];

/** The task currently consuming a provider call, if any. */
export function activeTaskId(): string | null {
  return active?.taskId ?? null;
}

/** Task ids waiting behind the active one, oldest first. */
export function queuedTaskIds(): string[] {
  return queue.map((entry) => entry.taskId);
}

/** Resolve when the queue is empty and no task is running. */
export function waitForIdle(): Promise<void> {
  if (!pumping && !active && queue.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    idleWaiters.push(resolve);
  });
}

function drainIdle(): void {
  if (pumping || active || queue.length > 0) return;
  for (const resolve of idleWaiters.splice(0)) resolve();
}

function enqueue(taskId: string, options: { forceMessage?: boolean } = {}): void {
  if (active?.taskId === taskId) return;
  if (queue.some((entry) => entry.taskId === taskId)) return;
  queue.push({
    taskId,
    ...(options.forceMessage ? { forceMessage: true } : {}),
  });
  void pump();
}

async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;

  try {
    while (queue.length > 0) {
      const entry = queue.shift();
      if (!entry) break;

      const runState: ActiveRun = {
        taskId: entry.taskId,
        controller: null,
        cancelled: false,
        retry: new Set<string>(),
        forceMessage: entry.forceMessage === true,
      };
      active = runState;

      try {
        await executeTask(entry.taskId, runState);
      } catch (error) {
        await failTask(entry.taskId, error);
      } finally {
        active = null;
      }
    }
  } finally {
    pumping = false;
    drainIdle();
    if (queue.length > 0) void pump();
  }
}

/* ------------------------------------------------------------------ */
/* Provider plumbing                                                   */
/* ------------------------------------------------------------------ */

/**
 * Turn a thrown value into one readable sentence. Byok messages that carry an
 * i18n key are translated in the active locale; the dynamic import keeps React
 * and the i18n bundle out of this module's static graph.
 */
async function readableError(error: unknown): Promise<string> {
  if (isByokError(error)) {
    if (error.messageKey) {
      try {
        // `i18n/t` is a leaf on purpose: the agent's error path must not pull
        // the React language-picker (the public i18n index re-exports it) into
        // a library that is also imported by the static build.
        const { t } = await import('../../i18n/t');
        return t(error.messageKey, error.messageVars);
      } catch {
        return error.message;
      }
    }
    return error.message;
  }

  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return 'Something went wrong. Try again.';
}

interface ReadyResult {
  ok: boolean;
  message?: string;
}

/** Check the provider, model and key before a task spends a call. */
async function providerReady(): Promise<ReadyResult> {
  // Hosted mode has no reader key or model: the gateway owns both.
  if (getAiConfig().mode === 'hosted') return { ok: true };

  try {
    const prefs = await loadPrefs();
    const provider = requireProvider(prefs.provider);
    if (!modelFor(prefs, provider.id).trim()) {
      return {
        ok: false,
        message: `Choose a ${provider.label} model in Chat settings before running a task.`,
      };
    }
    // Decrypts once to prove the key exists; the plaintext is dropped here.
    await requireProviderKey(provider);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: await readableError(error) };
  }
}

interface ModelReply {
  text: string;
  /** True when the reply is not a complete answer (no terminator, or a cap). */
  incomplete: boolean;
  finishReason: string | null;
}

/**
 * Stop reasons that mean a provider hit a token cap, not a natural end.
 * OpenAI sends `length`, Anthropic `max_tokens`, Gemini `MAX_TOKENS`; the
 * comparison is case-insensitive so an OpenAI-compatible server that echoes
 * the upstream spelling is still caught.
 */
export function isTruncatedFinishReason(
  finishReason: string | null | undefined,
): boolean {
  if (typeof finishReason !== 'string') return false;
  return /^(length|max_tokens)$/i.test(finishReason.trim());
}

/** The reply opened as the JSON envelope the skills demand. */
const ENVELOPE_START = /^(?:```(?:json)?\s*)?\{/i;

/**
 * True when the reply began as the skill's JSON envelope but no complete
 * object was found. A half-written envelope parses as prose by design; the
 * runner must not persist it as a finished answer.
 */
export function hasUnfinishedEnvelope(text: string): boolean {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!ENVELOPE_START.test(trimmed)) return false;
  const hit = extractJsonObject(trimmed);
  if (!hit) return true;
  // The first complete object must be the envelope that opened the reply, not
  // a nested fragment recovered from inside a half-written one.
  const body = trimmed.replace(/^```(?:json)?\s*/i, '');
  return !body.startsWith(hit.json);
}

/**
 * Advance a stream by hand so the generator's return value
 * (`{ finishReason, incomplete }`) is not discarded: a cut reply must not be
 * stored as a complete step.
 */
async function collectReply(
  stream: AsyncGenerator<string, StreamSummary, void>,
  onDelta?: (delta: string) => void,
): Promise<ModelReply> {
  let text = '';
  const iterator = stream[Symbol.asyncIterator]();
  let summary: StreamSummary | undefined;
  let finished = false;

  try {
    for (;;) {
      const next = await iterator.next();
      if (next.done) {
        summary = next.value;
        finished = true;
        break;
      }

      const delta = next.value;
      text += delta;
      if (onDelta) {
        try {
          onDelta(delta);
        } catch {
          // Rendering a delta is best-effort; the call must keep going.
        }
      }
    }
  } finally {
    if (!finished) {
      // An abort or a throw must still close the generator so its own
      // `finally` releases the key and the response body.
      try {
        await iterator.return?.(undefined as never);
      } catch {
        // The original error, if any, is the one worth reporting.
      }
    }
  }

  const finishReason =
    typeof summary?.finishReason === 'string' ? summary.finishReason : null;
  return {
    text,
    // A token-cap stop is a cut reply even though the socket closed cleanly.
    incomplete:
      summary?.incomplete === true || isTruncatedFinishReason(finishReason),
    finishReason,
  };
}

/**
 * One streaming call. In `hosted` the gateway owns the key and model; in
 * `byok` the plaintext key lives only in this function and is released in
 * `finally` as soon as the stream ends or fails.
 */
async function callModel(
  request: AgentCallRequest,
  onDelta?: (delta: string) => void,
): Promise<ModelReply> {
  if (getAiConfig().mode === 'hosted') {
    return collectReply(
      streamChat({
        messages: [{ role: 'user', content: request.prompt }],
        system: request.system,
        temperature: 0.4,
        mode: 'chat',
        ...(request.signal ? { signal: request.signal } : {}),
      }),
      onDelta,
    );
  }

  const prefs = await loadPrefs();
  const provider = requireProvider(prefs.provider);
  const model = modelFor(prefs, provider.id).trim();
  if (!model) throw new Error(`Choose a ${provider.label} model in Chat settings first.`);

  const baseUrl = baseUrlFor(prefs, provider.id).trim();

  let apiKey: string | null = null;
  try {
    apiKey = await requireProviderKey(provider);

    // A deployed build can give `custom` a same-origin route (`/api/chat`)
    // when the upstream gateway refuses the browser preflight. Other
    // providers keep their direct path, which already passes CORS.
    const useProxy = provider.id === 'custom' && proxyEnabled();
    return await collectReply(
      streamChat({
        provider: provider.id,
        model,
        apiKey,
        ...(baseUrl ? { baseUrl } : {}),
        ...(useProxy ? { useProxy: true } : {}),
        messages: [{ role: 'user', content: request.prompt }],
        system: request.system,
        temperature: 0.4,
        mode: 'chat',
        ...(request.signal ? { signal: request.signal } : {}),
      }),
      onDelta,
    );
  } finally {
    apiKey = null;
  }
}

/* ------------------------------------------------------------------ */
/* Task lifecycle                                                      */
/* ------------------------------------------------------------------ */

function uniqueRefs(refs: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (typeof ref !== 'string') continue;
    const clean = ref.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 32) break;
  }
  return out;
}

/**
 * Attach the quote to the user message `threads` just wrote. `threads` owns
 * the row shape and the thread title; this second whole-row put only adds the
 * optional selection, and a failed attach costs the quote, never the goal.
 */
async function attachMessageSelection(
  message: ChatMessage | undefined,
  selection: SelectionQuote | undefined,
): Promise<void> {
  if (!message || !selection) return;
  try {
    await put('messages', { ...message, selection });
  } catch {
    // The task row still carries the quote and the goal is already saved.
  }
}

/**
 * Create and queue a task for one goal. The user message is written before the
 * provider check, so a paused task still has the reader's words in the thread.
 *
 * `selection` is the active reader selection, when the goal was asked from
 * one. It is copied onto the task and the user message, then only ever read
 * through `AgentTask.selection`.
 */
export async function start(
  bookId: string,
  goal: string,
  refs: readonly string[] = [],
  selection?: SelectionQuote,
): Promise<AgentTask> {
  const cleanBook = bookId.trim();
  const cleanGoal = goal.trim();
  if (!cleanBook) throw new Error('Open a book before asking the agent.');
  if (!cleanGoal) throw new Error('Write a goal first.');

  const bookRead = await readTaskBook(cleanBook);
  if (bookRead.state === 'missing') throw new Error('This book is no longer in your library.');
  if (bookRead.state === 'unavailable') {
    throw new Error('The library could not be read. Try again when storage is available.');
  }

  // A quote from another book is not evidence for this task.
  const normalizedSelection = normalizeTaskSelection(selection);
  const taskSelection =
    normalizedSelection && normalizedSelection.bookId === cleanBook
      ? normalizedSelection
      : undefined;

  // `@slug` mentions are resolved once, against this book's groups. A storage
  // failure degrades to no groups; an unknown slug never blocks the send.
  const mentions = await resolveGoalGroups(cleanBook, cleanGoal);

  const now = Date.now();
  const task: AgentTask = {
    id: newId('task'),
    bookId: cleanBook,
    threadId: threadIdFor(cleanBook),
    goal: cleanGoal,
    refs: uniqueRefs(refs),
    ...(mentions.groupIds.length > 0 ? { groupIds: mentions.groupIds } : {}),
    ...(taskSelection ? { selection: taskSelection } : {}),
    status: 'planning',
    steps: [],
    calls: 0,
    maxSteps: MAX_STEPS,
    maxCalls: MAX_CALLS,
    createdAt: now,
    updatedAt: now,
  };

  // If this write fails, nothing has been created and the caller may retry.
  await saveTask(task);
  const userMessage = await appendUserMessage(cleanBook, cleanGoal, {
    taskId: task.id,
  }).catch(() => undefined);
  await attachMessageSelection(userMessage, taskSelection);

  emit('task', task);

  const ready = await providerReady();
  if (!ready.ok) {
    await pauseTask(task, ready.message ?? 'Connect a provider before running a task.');
    return task;
  }

  enqueue(task.id);
  return task;
}

/**
 * Distinguish "the book row is gone" from "IndexedDB could not be read".
 * A missing row is a deletion and cancels the task; a rejected read is
 * transient, so the task must be paused, never deleted.
 */
const TRANSIENT_BOOK_READ_MESSAGE =
  'The library could not be read. Continue when storage is available.';

type BookRead =
  | { state: 'found'; book: BookRecord }
  | { state: 'missing' }
  | { state: 'unavailable' };

async function readTaskBook(bookId: string): Promise<BookRead> {
  try {
    const book = await get('books', bookId);
    return book ? { state: 'found', book } : { state: 'missing' };
  } catch {
    return { state: 'unavailable' };
  }
}

/**
 * Forget a task whose book vanished. The book cascade may already have deleted
 * the task row; deleting is idempotent and must never write a tombstone back
 * into a store the cascade just emptied.
 */
async function cancelMissingBook(task: AgentTask): Promise<void> {
  task.status = 'cancelled';
  task.error = 'The book for this task is no longer in your library.';
  task.updatedAt = Date.now();

  await deleteTask(task.id).catch(() => undefined);
  emit('cancelled', task);
}

/**
 * Run an existing task. Useful for a task whose planning call failed and for a
 * host that loads a task by id. A queued task waits for the active one.
 */
export async function run(taskId: string): Promise<AgentTask | undefined> {
  if (active?.taskId === taskId) return loadTask(taskId);

  const task = await loadTask(taskId);
  if (!task || task.status === 'cancelled') return task;
  if (
    task.status === 'done' &&
    task.steps.every((step) => step.status === 'done' || step.status === 'skipped')
  ) {
    return task;
  }

  const bookRead = await readTaskBook(task.bookId);
  if (bookRead.state === 'missing') {
    await cancelMissingBook(task);
    return task;
  }
  if (bookRead.state === 'unavailable') {
    await pauseTask(task, TRANSIENT_BOOK_READ_MESSAGE);
    return task;
  }

  task.status = task.steps.length === 0 ? 'planning' : 'running';
  delete task.error;
  delete task.finishedAt;
  task.updatedAt = Date.now();
  await saveTask(task);
  emit('task', task);

  const ready = await providerReady();
  if (!ready.ok) {
    await pauseTask(task, ready.message ?? 'Connect a provider before running a task.');
    return task;
  }

  if (task.calls >= task.maxCalls) {
    await pauseTask(task, budgetMessage(task));
    return task;
  }

  enqueue(task.id, { forceMessage: true });
  return task;
}

/** Stop a task. The current fetch is aborted; completed steps are kept. */
export async function cancel(taskId: string): Promise<void> {
  const queuedAt = queue.findIndex((entry) => entry.taskId === taskId);
  if (queuedAt !== -1) queue.splice(queuedAt, 1);

  const runState = active?.taskId === taskId ? active : null;
  if (runState) {
    runState.cancelled = true;
    runState.controller?.abort();
  }

  const task = await loadTask(taskId);
  if (!task) return;
  if (task.status === 'cancelled' || task.status === 'done') return;

  task.status = 'cancelled';
  delete task.error;
  task.updatedAt = Date.now();
  for (const step of task.steps) {
    if (step.status === 'running') {
      step.status = 'pending';
      step.updatedAt = task.updatedAt;
    }
  }

  await saveTask(task).catch(() => undefined);
  emit('cancelled', task);
}

/**
 * Reset one step and everything that depends on it, then run again. While the
 * task is active the request is queued and applied between steps, so the
 * runner's in-memory task cannot overwrite it.
 */
export async function retryStep(
  taskId: string,
  stepId: string,
): Promise<AgentTask | undefined> {
  if (active?.taskId === taskId) {
    active.retry.add(stepId);
    return loadTask(taskId);
  }

  const task = await loadTask(taskId);
  if (!task || task.status === 'cancelled') return task;
  if (!resetStepAndDependents(task, stepId)) return task;

  const bookRead = await readTaskBook(task.bookId);
  if (bookRead.state === 'missing') {
    await cancelMissingBook(task);
    return task;
  }
  if (bookRead.state === 'unavailable') {
    await pauseTask(task, TRANSIENT_BOOK_READ_MESSAGE);
    return task;
  }

  task.status = 'running';
  delete task.error;
  delete task.finishedAt;
  task.updatedAt = Date.now();
  await saveTask(task);
  emit('task', task);

  const ready = await providerReady();
  if (!ready.ok) {
    await pauseTask(task, ready.message ?? 'Connect a provider before running a task.');
    return task;
  }

  if (task.calls >= task.maxCalls) {
    await pauseTask(task, budgetMessage(task));
    return task;
  }

  enqueue(task.id, { forceMessage: true });
  return task;
}

/**
 * Continue every resumable task (planning/running/paused, touched in the last
 * 24 h). A deleted book cancels its task; a missing provider key pauses it with
 * one sentence instead of failing the step. Call this from the client only.
 */
export async function resume(): Promise<AgentTask[]> {
  if (typeof indexedDB === 'undefined') return [];

  const tasks = await resumableTasks();
  if (tasks.length === 0) return [];

  const ready = await providerReady();
  const resumed: AgentTask[] = [];

  for (const task of tasks) {
    if (active?.taskId === task.id || queue.some((entry) => entry.taskId === task.id)) {
      resumed.push(task);
      continue;
    }

    const bookRead = await readTaskBook(task.bookId);
    if (bookRead.state === 'missing') {
      await cancelMissingBook(task);
      continue;
    }
    if (bookRead.state === 'unavailable') {
      await pauseTask(task, TRANSIENT_BOOK_READ_MESSAGE);
      resumed.push(task);
      continue;
    }

    // A tab closed mid-step leaves `running` behind; no call is in flight now.
    for (const step of task.steps) {
      if (step.status === 'running') {
        step.status = 'pending';
        step.updatedAt = Date.now();
      }
    }

    if (!ready.ok) {
      task.status = 'paused';
      task.error = ready.message ?? 'Connect a provider before running a task.';
      task.updatedAt = Date.now();
      await saveTask(task).catch(() => undefined);
      emit('paused', task);
      resumed.push(task);
      continue;
    }

    task.status = task.steps.length === 0 ? 'planning' : 'running';
    delete task.error;
    task.updatedAt = Date.now();
    await saveTask(task).catch(() => undefined);
    emit('task', task);
    enqueue(task.id);
    resumed.push(task);
  }

  return resumed;
}

/* ------------------------------------------------------------------ */
/* Execution                                                           */
/* ------------------------------------------------------------------ */

function budgetMessage(task: AgentTask): string {
  return `This task reached its ${task.maxCalls}-call limit. Start a new task to continue.`;
}

async function pauseTask(task: AgentTask, message: string): Promise<void> {
  task.status = 'paused';
  task.error = message;
  task.updatedAt = Date.now();
  await saveTask(task).catch(() => undefined);
  emit('paused', task);
}

async function failTask(taskId: string, error: unknown): Promise<void> {
  const task = await loadTask(taskId);
  if (!task || task.status === 'cancelled') return;

  const message = await readableError(error);
  task.status = 'error';
  task.error = message;
  task.updatedAt = Date.now();

  for (const step of task.steps) {
    if (step.status === 'running') {
      step.status = 'error';
      step.error = message;
      step.updatedAt = task.updatedAt;
    }
  }

  await saveTask(task).catch(() => undefined);
  emit('error', task);
}

function resetStep(step: AgentStep, now = Date.now()): void {
  step.status = 'pending';
  step.summary = '';
  step.answer = '';
  step.citations = [];
  step.proposedNotes = [];
  step.updatedAt = now;
  delete step.error;
  delete step.latencyMs;
}

function resetStepAndDependents(task: AgentTask, stepId: string): boolean {
  const index = task.steps.findIndex((step) => step.id === stepId);
  if (index === -1) return false;

  const reset = new Set<number>([index]);
  for (let later = index + 1; later < task.steps.length; later += 1) {
    const step = task.steps[later];
    if (!step) continue;
    if (step.dependsOn.some((dependency) => reset.has(dependency))) reset.add(later);
  }

  const now = Date.now();
  for (const position of reset) {
    const step = task.steps[position];
    if (step) resetStep(step, now);
  }
  return true;
}

function dependenciesSatisfied(task: AgentTask, step: AgentStep): boolean {
  return step.dependsOn.every((index) => task.steps[index]?.status === 'done');
}

/** A failed step blocks only what declared a dependency on it. */
function skipDependents(task: AgentTask, failedIndex: number, now: number): void {
  const blocked = new Set<number>([failedIndex]);

  for (let later = failedIndex + 1; later < task.steps.length; later += 1) {
    const step = task.steps[later];
    if (!step) continue;
    if (step.status !== 'pending') continue;
    if (!step.dependsOn.some((dependency) => blocked.has(dependency))) continue;

    blocked.add(later);
    step.status = 'skipped';
    step.summary = '';
    step.answer = '';
    step.citations = [];
    step.proposedNotes = [];
    step.updatedAt = now;
    delete step.error;
  }
}

async function applyPendingRetries(task: AgentTask, runState: ActiveRun): Promise<boolean> {
  if (runState.retry.size === 0) return false;

  const ids = [...runState.retry];
  runState.retry.clear();

  let changed = false;
  for (const stepId of ids) {
    if (resetStepAndDependents(task, stepId)) changed = true;
  }
  if (!changed) return false;

  task.status = 'running';
  delete task.error;
  task.updatedAt = Date.now();
  await saveTask(task);
  emit('task', task);
  return true;
}

/**
 * Only a step's `summary` may reach a later task's planner. A done step with
 * no summary contributes nothing: falling back to `answer` would put a raw
 * answer into the history this boundary exists to keep out.
 */
function taskSummary(task: AgentTask): string {
  for (let index = task.steps.length - 1; index >= 0; index -= 1) {
    const step = task.steps[index];
    if (!step || step.status !== 'done') continue;
    if (step.summary.trim()) return truncateText(step.summary, 300);
  }
  return '';
}

function bookMeta(book: BookRecord): { title: string; author: string; kind: 'epub' | 'pdf' } {
  return { title: book.title, author: book.author, kind: book.kind };
}

/**
 * One planner call. Returns the new steps, or null when the task was paused,
 * cancelled or errored (the caller just stops).
 */
async function planSteps(
  task: AgentTask,
  book: BookRecord,
  runState: ActiveRun,
): Promise<AgentStep[] | null> {
  if (task.calls >= task.maxCalls) {
    await pauseTask(task, budgetMessage(task));
    return null;
  }

  const [artifacts, previous, groupRows] = await Promise.all([
    loadArtifacts(task.bookId).catch(() => ({ bookmarks: [], notes: [] })),
    listTasks(task.bookId).catch(() => []),
    listGroups(task.bookId).catch(() => []),
  ]);

  const resolved = resolveArtifactRefs(task.refs, artifacts).resolved;
  const refs = resolved.map((artifact) => ({
    id: artifact.id,
    label: artifactRefLabel(artifact.id, artifact),
  }));

  // The planner may choose `recall-group`, so it needs the available handles
  // and their sizes. Names and counts only: no note body reaches planning.
  const noteCounts = new Map<string, number>();
  for (const note of artifacts.notes) {
    const groupId = typeof note.groupId === 'string' ? note.groupId.trim() : '';
    if (!groupId) continue;
    noteCounts.set(groupId, (noteCounts.get(groupId) ?? 0) + 1);
  }
  const groups = groupRows.map((group) => ({
    name: group.name,
    slug: group.slug,
    noteCount: noteCounts.get(group.id) ?? 0,
  }));

  const history = previous
    .filter(
      (candidate) =>
        candidate.id !== task.id &&
        (candidate.status === 'done' || candidate.status === 'error'),
    )
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 4)
    .map((candidate) => ({
      goal: candidate.goal,
      summary: taskSummary(candidate),
    }));

  const controller = new AbortController();
  runState.controller = controller;

  task.calls += 1;
  task.updatedAt = Date.now();
  await saveTask(task);
  emit('task', task);

  try {
    const planned = await planTask(
      {
        goal: task.goal,
        book: bookMeta(book),
        refs,
        ...(task.selection ? { selection: task.selection } : {}),
        groups,
        history,
      },
      (request) =>
        callModel({
          ...request,
          signal: controller.signal,
        }).then((reply) => reply.text),
    );

    const now = Date.now();
    return planned.map((step): AgentStep => ({
      id: newId('step'),
      skill: step.skill,
      input: step.input,
      status: 'pending',
      summary: '',
      answer: '',
      citations: [],
      proposedNotes: [],
      dependsOn: [...step.dependsOn],
      createdAt: now,
      updatedAt: now,
    }));
  } catch (error) {
    if (runState.cancelled || controller.signal.aborted) {
      task.status = 'cancelled';
      task.updatedAt = Date.now();
      await saveTask(task).catch(() => undefined);
      emit('cancelled', task);
      return null;
    }

    const message = await readableError(error);
    if (runState.cancelled) {
      task.status = 'cancelled';
      task.updatedAt = Date.now();
      await saveTask(task).catch(() => undefined);
      emit('cancelled', task);
      return null;
    }
    if (isByokError(error) && error.kind === 'config') {
      await pauseTask(task, message);
    } else {
      // Give the reader something to retry: a planning failure becomes one
      // failed answer step, not a task with no controls. Phase 6's Retry calls
      // `retryStep` on this id and the answer runs with the goal as its input.
      const now = Date.now();
      if (task.steps.length === 0) {
        task.steps = [
          {
            id: newId('step'),
            skill: 'answer-from-book',
            input:
              truncateText(task.goal, 400) ||
              'Answer the reader’s goal from the book and the selected marks.',
            status: 'error',
            summary: '',
            answer: '',
            citations: [],
            proposedNotes: [],
            dependsOn: [],
            createdAt: now,
            updatedAt: now,
            error: message,
          },
        ];
      }
      task.status = 'error';
      task.error = message;
      task.updatedAt = now;
      await saveTask(task).catch(() => undefined);
      emit('error', task, { stepId: task.steps[0]?.id });
    }
    return null;
  } finally {
    runState.controller = null;
  }
}

async function hasAssistantMessage(task: AgentTask): Promise<boolean> {
  try {
    const messages = await loadMessages(task.bookId);
    return messages.some(
      (message) => message.role === 'assistant' && message.taskId === task.id,
    );
  } catch {
    return false;
  }
}

async function groundingRefs(task: AgentTask): Promise<string[]> {
  if (task.refs.length === 0) return [];
  const artifacts = await loadArtifacts(task.bookId).catch(() => ({
    bookmarks: [],
    notes: [],
  }));
  return resolveArtifactRefs(task.refs, artifacts).resolved.map((artifact) => artifact.id);
}

/**
 * Remove the final message written for a task whose book disappeared between
 * the check and the write. A thread that still holds other messages is left
 * alone: only the rows this run created are ours to remove.
 */
async function discardFinalAnswer(
  bookId: string,
  message: { id: string } | null,
): Promise<void> {
  if (!message) return;
  await deleteMessage(message.id).catch(() => undefined);
  try {
    const remaining = await loadMessages(bookId);
    if (remaining.length === 0) await del('threads', threadIdFor(bookId));
  } catch {
    // The cascade may already have removed the thread row.
  }
}

/**
 * Close a task: check the book, append the final answer and save the row as
 * one locked unit. The check, the append and the `done` write must not be
 * interleaved with `deleteBookCascade`, or the append re-creates the thread the
 * cascade just deleted and the `done` row survives the emptied task store.
 */
async function finishTask(
  task: AgentTask,
  answer: string,
  runState: ActiveRun,
): Promise<void> {
  await withBookLock(task.bookId, async () => {
    const bookRead = await readTaskBook(task.bookId);
    if (bookRead.state === 'missing') {
      await cancelMissingBook(task);
      return;
    }
    if (bookRead.state === 'unavailable') {
      // A rejected read is not a deletion. Keep the task and let Continue retry.
      await pauseTask(task, TRANSIENT_BOOK_READ_MESSAGE);
      return;
    }

    task.status = 'done';
    task.finishedAt = Date.now();
    task.updatedAt = task.finishedAt;
    delete task.error;

    const already = !runState.forceMessage && (await hasAssistantMessage(task));
    let appended: { id: string } | null = null;
    if (!already) {
      const refs = await groundingRefs(task);
      appended = await appendAssistantMessage(task.bookId, answer, refs, {
        taskId: task.id,
      }).catch(() => null);
    }

    // A direct delete in this tab, or a cascade in another tab, does not share
    // this page's lock. Re-check before making the task durable as `done`.
    const after = await readTaskBook(task.bookId);
    if (after.state === 'missing') {
      await discardFinalAnswer(task.bookId, appended);
      await cancelMissingBook(task);
      return;
    }

    await saveTask(task).catch(() => undefined);
    emit('done', task);
  });
}

async function executeTask(taskId: string, runState: ActiveRun): Promise<void> {
  const task = await loadTask(taskId);
  if (!task || task.status === 'cancelled') return;
  if (task.status === 'done' && !runState.forceMessage) return;

  const bookRead = await readTaskBook(task.bookId);
  if (bookRead.state === 'missing') {
    await cancelMissingBook(task);
    return;
  }
  if (bookRead.state === 'unavailable') {
    await pauseTask(task, TRANSIENT_BOOK_READ_MESSAGE);
    return;
  }

  // A tab closed mid-step leaves `running` behind; this run owns a new call.
  for (const step of task.steps) {
    if (step.status === 'running') {
      step.status = 'pending';
      step.updatedAt = Date.now();
    }
  }

  if (task.steps.length === 0) {
    task.status = 'planning';
    delete task.error;
    task.updatedAt = Date.now();
    await saveTask(task);
    emit('task', task);

    const steps = await planSteps(task, bookRead.book, runState);
    if (!steps) return;

    task.steps = steps;
    task.status = 'running';
    task.updatedAt = Date.now();
    await saveTask(task);
    emit('task', task);
  } else if (task.status !== 'running') {
    task.status = 'running';
    delete task.error;
    task.updatedAt = Date.now();
    await saveTask(task);
    emit('task', task);
  }

  let index = 0;
  for (;;) {
    while (index < task.steps.length) {
      if (runState.cancelled) {
        task.status = 'cancelled';
        task.updatedAt = Date.now();
        await saveTask(task).catch(() => undefined);
        emit('cancelled', task);
        return;
      }

      if (await applyPendingRetries(task, runState)) {
        index = 0;
        continue;
      }

      const step = task.steps[index];
      if (!step) {
        index += 1;
        continue;
      }

      if (step.status === 'done' || step.status === 'skipped' || step.status === 'error') {
        index += 1;
        continue;
      }

      if (!dependenciesSatisfied(task, step)) {
        skipDependents(task, index, Date.now());
        step.status = 'skipped';
        step.updatedAt = Date.now();
        await saveTask(task);
        emit('task', task, { stepId: step.id });
        index += 1;
        continue;
      }

      if (task.calls >= task.maxCalls) {
        await pauseTask(task, budgetMessage(task));
        return;
      }

      const skill = getSkill(step.skill);
      if (!skill) {
        step.status = 'error';
        step.error = 'That step selected an unknown skill. Start a new task.';
        step.updatedAt = Date.now();
        skipDependents(task, index, Date.now());
        task.updatedAt = Date.now();
        await saveTask(task);
        emit('error', task, { stepId: step.id });
        index += 1;
        continue;
      }

      // The book can disappear while a long task is running.
      const stillThere = await readTaskBook(task.bookId);
      if (stillThere.state === 'missing') {
        await cancelMissingBook(task);
        return;
      }
      if (stillThere.state === 'unavailable') {
        await pauseTask(task, TRANSIENT_BOOK_READ_MESSAGE);
        return;
      }

      const controller = new AbortController();
      runState.controller = controller;

      let contextResult: StepContextResult;
      try {
        contextResult = await buildStepContext({
          task,
          step,
          skill: briefFor(skill),
          book: bookMeta(stillThere.book),
        });
      } catch (error) {
        runState.controller = null;
        step.status = 'error';
        step.error = await readableError(error);
        step.updatedAt = Date.now();
        skipDependents(task, index, Date.now());
        task.updatedAt = Date.now();
        await saveTask(task).catch(() => undefined);
        emit('error', task, { stepId: step.id });
        index += 1;
        continue;
      }

      const prompt = skill.buildPrompt(contextResult.context);

      step.status = 'running';
      delete step.error;
      step.updatedAt = Date.now();
      task.calls += 1;
      task.updatedAt = Date.now();
      await saveTask(task);
      emit('task', task, { stepId: step.id });

      let modelReply: ModelReply | null = null;
      const callStartedAt = Date.now();
      try {
        modelReply = await callModel(
          { ...prompt, signal: controller.signal },
          (delta) => emit('delta', task, { stepId: step.id, delta }),
        );
      } catch (error) {
        if (runState.cancelled || controller.signal.aborted) {
          step.status = 'pending';
          step.updatedAt = Date.now();
          task.status = 'cancelled';
          task.updatedAt = Date.now();
          await saveTask(task).catch(() => undefined);
          emit('cancelled', task);
          return;
        }

        const message = await readableError(error);
        if (runState.cancelled) {
          step.status = 'pending';
          step.updatedAt = Date.now();
          task.status = 'cancelled';
          task.updatedAt = Date.now();
          await saveTask(task).catch(() => undefined);
          emit('cancelled', task);
          return;
        }

        // A missing key or base URL is a pause, not a wasted step.
        if (isByokError(error) && error.kind === 'config') {
          step.status = 'pending';
          step.updatedAt = Date.now();
          await pauseTask(task, message);
          return;
        }

        step.status = 'error';
        step.error = message;
        step.updatedAt = Date.now();
        skipDependents(task, index, Date.now());
        task.updatedAt = Date.now();
        await saveTask(task).catch(() => undefined);
        emit('error', task, { stepId: step.id });
        index += 1;
        continue;
      } finally {
        runState.controller = null;
      }

      if (modelReply) {
        step.latencyMs = Math.max(1, Date.now() - callStartedAt);
      }

      if (!modelReply) {
        step.status = 'error';
        step.error = 'The model returned no reply. Try again.';
        step.updatedAt = Date.now();
        skipDependents(task, index, Date.now());
        task.updatedAt = Date.now();
        await saveTask(task).catch(() => undefined);
        emit('error', task, { stepId: step.id });
        index += 1;
        continue;
      }

      // A socket that closed without a provider terminator, a token-cap stop,
      // or a half-written JSON envelope has usable text, but it is not a
      // complete answer. Never persist it as `done`: the reader gets a retry,
      // and the task ends in `error` rather than a false finish.
      if (
        modelReply.incomplete ||
        isTruncatedFinishReason(modelReply.finishReason) ||
        hasUnfinishedEnvelope(modelReply.text)
      ) {
        step.status = 'error';
        step.error = 'The reply was cut short before it finished. Retry this step.';
        step.summary = '';
        step.answer = '';
        step.citations = [];
        step.proposedNotes = [];
        step.updatedAt = Date.now();
        skipDependents(task, index, Date.now());
        task.updatedAt = Date.now();
        await saveTask(task).catch(() => undefined);
        emit('error', task, { stepId: step.id });
        index += 1;
        continue;
      }

      const reply = skill.parse(modelReply.text);
      if (!reply.answer.trim()) {
        step.status = 'error';
        step.error = 'The model returned an empty answer. Try again.';
        step.updatedAt = Date.now();
        skipDependents(task, index, Date.now());
        task.updatedAt = Date.now();
        await saveTask(task).catch(() => undefined);
        emit('error', task, { stepId: step.id });
        index += 1;
        continue;
      }

      const outline = await loadOutline(task.bookId).catch(() => null);
      step.summary = reply.summary || truncateText(reply.answer, 400);
      step.answer = reply.answer;
      // Persist only citations a human could click: the model's raw chapter
      // number is never stored unless the outline has that exact entry.
      step.citations = resolveAgentCitations(reply.citations, outline);
      step.proposedNotes = reply.proposedNotes;
      step.status = 'done';
      step.updatedAt = Date.now();
      delete step.error;
      task.updatedAt = Date.now();
      await saveTask(task);
      emit('task', task, { stepId: step.id });

      index += 1;
    }

    // Every pause/cancel path above returns immediately; reaching here means
    // the task still owns the answer. `runState.cancelled` is the one async
    // signal TypeScript cannot see through the local row.
    if (runState.cancelled) return;

    // A retry requested while the last step was running can arrive after the
    // loop's final check. Apply it and re-run the reset steps instead of
    // finishing a task that still has pending work.
    if (!(await applyPendingRetries(task, runState))) break;
    index = 0;
  }

  const last = task.steps[task.steps.length - 1];
  const answer = last && last.status === 'done' ? last.answer.trim() : '';

  if (!answer) {
    // A failed last step must not re-create a row for a book that vanished
    // mid-run; the deletion is the cascade's final state.
    const bookStillThere = await readTaskBook(task.bookId);
    if (bookStillThere.state === 'missing') {
      await cancelMissingBook(task);
      return;
    }
    if (bookStillThere.state === 'unavailable') {
      await pauseTask(task, TRANSIENT_BOOK_READ_MESSAGE);
      return;
    }

    const firstError = task.steps.find((step) => step.status === 'error')?.error;
    task.status = 'error';
    task.error =
      firstError ?? 'The agent did not produce an answer. Retry a step to continue.';
    task.updatedAt = Date.now();
    await saveTask(task).catch(() => undefined);
    emit('error', task);
    return;
  }

  await finishTask(task, answer, runState);
}

/**
 * The singleton surface. Phase 6 may import either the named functions or this
 * object; both are the same module-level queue and listener set.
 */
export const runner = {
  start,
  run,
  cancel,
  retryStep,
  resume,
  subscribe,
  waitForIdle,
  activeTaskId,
  queuedTaskIds,
};
