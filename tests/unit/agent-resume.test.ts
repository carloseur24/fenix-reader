/**
 * The runner is a small durable state machine.
 *
 * These tests use the real task store, the real thread writer and fake-indexeddb;
 * only the provider call, the preferences read and the key read are mocked, so a
 * test observes persisted rows rather than internal variables. They cover
 * persistence between steps, failure isolation, retry, cancellation, resume,
 * the call budget, missing keys, and the runner/store fuzz gate.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as db from '../../src/lib/db';
import { all, clear, del, put, putMany, STORE_NAMES } from '../../src/lib/db';
import { configError } from '../../src/lib/byok/errors';
import { loadMessages } from '../../src/lib/byok/threads';
import type { BookRecord, Note } from '../../src/lib/contracts';
import { extractJsonObject } from '../../src/lib/agent/json';
import { withBookLock } from '../../src/lib/storage/book-lock';
import { deleteBookCascade } from '../../src/lib/storage/delete-book';
import {
  activeTaskId,
  cancel,
  queuedTaskIds,
  resume,
  retryStep,
  run,
  start,
  subscribe,
  waitForIdle,
} from '../../src/lib/agent/runner';
import {
  listTasks,
  loadTask,
  normalizeTask,
  resumableTasks,
  saveTask,
} from '../../src/lib/agent/store';
import {
  MAX_CALLS,
  MAX_STEPS,
  type AgentStep,
  type AgentTask,
} from '../../src/lib/agent/types';

const h = vi.hoisted(() => ({
  streamChat: vi.fn(),
  loadPrefs: vi.fn(),
  modelFor: vi.fn(),
  baseUrlFor: vi.fn(),
  requireProviderKey: vi.fn(),
}));

vi.mock('../../src/lib/byok/stream', () => ({ streamChat: h.streamChat }));
vi.mock('../../src/lib/byok/prefs', () => ({
  loadPrefs: h.loadPrefs,
  modelFor: h.modelFor,
  baseUrlFor: h.baseUrlFor,
}));
vi.mock('../../src/lib/byok/keys', () => ({ requireProviderKey: h.requireProviderKey }));

const NOW = 1_700_000_000_000;

type Behavior = { text: string } | { error: Error } | { hang: true };

let behaviors: Behavior[] = [];
let callCount = 0;
let onCall:
  | ((
      index: number,
      args: { signal?: AbortSignal; messages?: Array<{ content: string }> },
    ) => void | Promise<void>)
  | null = null;

function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function hangUntilAborted(signal?: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    if (!signal) {
      reject(new Error('The runner did not pass an abort signal.'));
      return;
    }
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    signal.addEventListener('abort', () => reject(abortError()), { once: true });
  });
}

function installModel(): void {
  h.streamChat.mockImplementation((args: { signal?: AbortSignal }) => {
    const index = callCount;
    callCount += 1;
    const behavior: Behavior = behaviors.shift() ?? { text: '' };

    return (async function* () {
      if (onCall) await onCall(index, args);
      if ('error' in behavior) throw behavior.error;
      if ('hang' in behavior) {
        await hangUntilAborted(args.signal);
        return;
      }
      yield behavior.text;
    })();
  });
}

function makeBook(id: string): BookRecord {
  return {
    id,
    kind: 'epub',
    title: 'The Loop',
    author: 'Ada Example',
    fileBlob: new Blob(['x']),
    size: 1,
    addedAt: NOW,
    lastOpenedAt: NOW,
    hash: `f:${id}`,
  };
}

function makeStep(overrides: Partial<AgentStep> & { id: string }): AgentStep {
  const { id, ...rest } = overrides;
  return {
    id,
    skill: 'answer-from-book',
    input: 'Answer the goal.',
    status: 'pending',
    summary: '',
    answer: '',
    citations: [],
    proposedNotes: [],
    dependsOn: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...rest,
  };
}

function makeTask(overrides: Partial<AgentTask> & { id: string; bookId: string }): AgentTask {
  const { id, bookId, ...rest } = overrides;
  const now = Date.now();
  return {
    id,
    bookId,
    threadId: `thread:${bookId}`,
    goal: 'What is the loop?',
    refs: [],
    status: 'paused',
    steps: [],
    calls: 0,
    maxSteps: MAX_STEPS,
    maxCalls: MAX_CALLS,
    createdAt: now,
    updatedAt: now,
    ...rest,
  };
}

function plan(...specs: Array<{ skill?: string; input?: string; dependsOn?: number[] }>): string {
  return JSON.stringify({
    steps: specs.map((spec) => ({
      skill: spec.skill ?? 'answer-from-book',
      input: spec.input ?? 'Answer the goal.',
      dependsOn: spec.dependsOn ?? [],
    })),
  });
}

function reply(summary: string, answer: string): string {
  return JSON.stringify({ summary, answer, citations: [], proposedNotes: [] });
}

beforeEach(async () => {
  for (const store of STORE_NAMES) await clear(store);
  behaviors = [];
  callCount = 0;
  onCall = null;

  h.loadPrefs.mockResolvedValue({
    provider: 'openai',
    temperature: 0.7,
    baseUrls: {},
    models: { openai: 'gpt-test' },
    mode: 'explain',
  });
  h.modelFor.mockReturnValue('gpt-test');
  h.baseUrlFor.mockReturnValue('');
  h.requireProviderKey.mockResolvedValue('sk-test');
  h.streamChat.mockReset();
  installModel();
});

afterEach(async () => {
  onCall = null;
  for (const id of queuedTaskIds()) await cancel(id);
  const active = activeTaskId();
  if (active) await cancel(active);
  await waitForIdle();
});

describe('runner: a normal task', () => {
  it('appends the goal with taskId, persists the step, and tags the final message', async () => {
    const book = makeBook('book_run_start');
    await put('books', book);
    const note: Note = {
      id: 'note_ctx',
      bookId: book.id,
      body: 'The loop needs rest.',
      source: 'typed',
      createdAt: NOW,
      updatedAt: NOW,
    };
    await put('notes', note);

    behaviors.push(
      { text: plan({ input: 'Answer the goal.' }) },
      { text: reply('Loop established', 'The loop is the unit of learning.') },
    );

    const task = await start(book.id, 'What is the loop?', ['note_ctx', 'note_missing']);
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(stored).toBeDefined();
    expect(stored!.status).toBe('done');
    expect(stored!.steps).toHaveLength(1);
    expect(stored!.steps[0]).toMatchObject({
      skill: 'answer-from-book',
      status: 'done',
      summary: 'Loop established',
      answer: 'The loop is the unit of learning.',
    });
    expect(stored!.calls).toBe(2);
    expect(stored!.maxSteps).toBe(MAX_STEPS);
    expect(stored!.maxCalls).toBe(MAX_CALLS);
    expect(stored!.refs).toEqual(['note_ctx', 'note_missing']);

    const messages = await loadMessages(book.id);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      role: 'user',
      content: 'What is the loop?',
      taskId: task.id,
    });
    expect(messages[1]).toMatchObject({
      role: 'assistant',
      content: 'The loop is the unit of learning.',
      taskId: task.id,
    });
    expect(messages[1]!.refs).toEqual(['note_ctx']);
  });

  it('persists a completed step before the next step starts', async () => {
    await put('books', makeBook('book_run_persist'));

    let snapshot: AgentTask | null = null;
    onCall = async (index) => {
      if (index !== 2) return;
      const rows = await all('tasks');
      snapshot = rows.length > 0 ? normalizeTask(rows[0]) : null;
    };

    behaviors.push(
      { text: plan({ input: 'First step.' }, { input: 'Second step.', dependsOn: [0] }) },
      { text: reply('First done', 'First answer') },
      { text: reply('Second done', 'Second answer') },
    );

    await start('book_run_persist', 'Two steps', []);
    await waitForIdle();

    expect(snapshot).not.toBeNull();
    expect(snapshot!.steps).toHaveLength(2);
    expect(snapshot!.steps[0]).toMatchObject({
      status: 'done',
      summary: 'First done',
      answer: 'First answer',
    });
    expect(snapshot!.steps[1]!.status).toBe('running');

    const stored = await loadTask(snapshot!.id);
    expect(stored!.steps.map((step) => step.status)).toEqual(['done', 'done']);
  });

  it('keeps a failed step isolated to its dependents', async () => {
    await put('books', makeBook('book_run_failure'));

    behaviors.push(
      {
        text: plan(
          { input: 'This one fails.' },
          { skill: 'summarize-section', input: 'Depends on the failure.', dependsOn: [0] },
          { skill: 'quiz', input: 'Independent work.' },
        ),
      },
      { error: new Error('The model exploded.') },
      { text: reply('Independent done', 'Independent answer') },
    );

    const task = await start('book_run_failure', 'Failure isolation', []);
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(stored!.steps.map((step) => step.status)).toEqual(['error', 'skipped', 'done']);
    expect(stored!.steps[0]!.error).toContain('The model exploded.');
    expect(stored!.steps[1]!.answer).toBe('');
    expect(stored!.steps[2]!.answer).toBe('Independent answer');
    expect(stored!.calls).toBe(3);
  });
});

describe('runner: planner history', () => {
  it('never falls back to a raw earlier answer when a summary is missing', async () => {
    const bookId = 'book_history_raw';
    await put('books', makeBook(bookId));

    const earlier = makeTask({
      id: 'task_history_raw',
      bookId,
      status: 'done',
      steps: [
        makeStep({
          id: 'step_history_raw',
          status: 'done',
          summary: '',
          answer: 'RAW PRIOR ANSWER SENTINEL',
        }),
      ],
    });
    await saveTask(earlier);

    let plannerPrompt = '';
    onCall = (index, args) => {
      if (index !== 0) return;
      plannerPrompt = args.messages?.[0]?.content ?? '';
    };

    behaviors.push(
      { text: plan({ input: 'Answer the new goal.' }) },
      { text: reply('New answer done', 'New answer') },
    );

    const task = await start(bookId, 'A new goal', []);
    await waitForIdle();

    expect(plannerPrompt).toContain('no summary');
    expect(plannerPrompt).not.toContain('RAW PRIOR ANSWER SENTINEL');
    expect((await loadTask(task.id))!.status).toBe('done');
  });
});

describe('runner: retry and cancel', () => {
  it('retry resets the failed step and its dependents, keeping completed work', async () => {
    const bookId = 'book_run_retry';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_retry',
      bookId,
      status: 'error',
      calls: 2,
      steps: [
        makeStep({ id: 'step_a', status: 'done', summary: 'kept', answer: 'kept answer' }),
        makeStep({ id: 'step_b', status: 'error', error: 'boom', dependsOn: [0] }),
        makeStep({ id: 'step_c', skill: 'quiz', status: 'skipped', dependsOn: [1] }),
      ],
    });
    await saveTask(task);

    const untouched = await retryStep(task.id, 'step_missing');
    expect(untouched!.steps.map((step) => step.status)).toEqual(['done', 'error', 'skipped']);
    expect(callCount).toBe(0);

    behaviors.push(
      { text: reply('B retried', 'B answer') },
      { text: reply('C completed', 'C answer') },
    );

    await retryStep(task.id, 'step_b');
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(stored!.status).toBe('done');
    expect(stored!.steps.map((step) => step.status)).toEqual(['done', 'done', 'done']);
    expect(stored!.steps[0]!.summary).toBe('kept');
    expect(stored!.steps[0]!.answer).toBe('kept answer');
    expect(stored!.steps[1]!.summary).toBe('B retried');
    expect(stored!.steps[2]!.summary).toBe('C completed');
    expect(stored!.calls).toBe(4);
  });

  it('applies a retry requested while the last step is running', async () => {
    const bookId = 'book_run_retry_last';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_retry_last',
      bookId,
      status: 'running',
      steps: [makeStep({ id: 'step_last' })],
    });
    await saveTask(task);

    let retryRequested = false;
    onCall = async (index) => {
      if (index !== 0 || retryRequested) return;
      retryRequested = true;
      await retryStep(task.id, 'step_last');
    };

    behaviors.push(
      { text: reply('First pass', 'First answer') },
      { text: reply('Retried pass', 'Retried answer') },
    );

    await run(task.id);
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(retryRequested).toBe(true);
    expect(stored!.status).toBe('done');
    expect(stored!.steps[0]).toMatchObject({
      status: 'done',
      summary: 'Retried pass',
      answer: 'Retried answer',
    });
    expect(callCount).toBe(2);
  });

  it('cancel aborts the in-flight step and keeps completed steps', async () => {
    const bookId = 'book_run_cancel';
    await put('books', makeBook(bookId));

    let hangStarted: () => void = () => undefined;
    const hanging = new Promise<void>((resolve) => {
      hangStarted = resolve;
    });
    onCall = (index) => {
      if (index === 2) hangStarted();
    };

    behaviors.push(
      { text: plan({ input: 'First step.' }, { input: 'Second step.', dependsOn: [0] }) },
      { text: reply('First done', 'First answer') },
      { hang: true },
    );

    const task = await start(bookId, 'Cancel me', []);
    await hanging;
    await cancel(task.id);
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(stored!.status).toBe('cancelled');
    expect(stored!.steps[0]).toMatchObject({ status: 'done', answer: 'First answer' });
    expect(stored!.steps[1]!.status).toBe('pending');
    expect(stored!.steps[1]!.answer).toBe('');

    const messages = await loadMessages(bookId);
    expect(messages.filter((message) => message.role === 'assistant')).toEqual([]);
  });
});

describe('runner: budgets and missing keys', () => {
  it('pauses at the call budget instead of looping', async () => {
    const bookId = 'book_run_budget';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_budget',
      bookId,
      status: 'running',
      calls: 7,
      steps: [makeStep({ id: 'step_budget_a' }), makeStep({ id: 'step_budget_b', dependsOn: [0] })],
    });
    await saveTask(task);

    behaviors.push({ text: reply('One done', 'One answer') });
    await run(task.id);
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(stored!.status).toBe('paused');
    expect(stored!.calls).toBe(8);
    expect(stored!.steps.map((step) => step.status)).toEqual(['done', 'pending']);
    expect(stored!.error).toContain('8-call limit');
    expect(callCount).toBe(1);
  });

  it('pauses at start when the provider key is missing, keeping the goal message', async () => {
    const bookId = 'book_run_nokey';
    await put('books', makeBook(bookId));
    h.requireProviderKey.mockRejectedValue(
      configError('Add a OpenAI API key in Chat settings before sending a message.'),
    );

    const task = await start(bookId, 'I need a key', []);
    await waitForIdle();

    expect(task.status).toBe('paused');
    const stored = await loadTask(task.id);
    expect(stored!.status).toBe('paused');
    expect(stored!.error).toContain('API key');
    expect(stored!.calls).toBe(0);
    expect(stored!.steps).toEqual([]);
    expect(callCount).toBe(0);

    const messages = await loadMessages(bookId);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: 'user', content: 'I need a key', taskId: task.id });
  });

  it('pauses instead of erroring a step when the key disappears mid-run', async () => {
    const bookId = 'book_run_keyloss';
    await put('books', makeBook(bookId));

    h.requireProviderKey
      .mockResolvedValueOnce('sk-test') // providerReady
      .mockResolvedValueOnce('sk-test') // planner call
      .mockRejectedValue(
        configError(
          'The saved OpenAI key cannot be decrypted on this device. Open Chat settings and replace it.',
        ),
      );

    behaviors.push({ text: plan({ input: 'Answer the goal.' }) });

    const task = await start(bookId, 'Mid-run key loss', []);
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(stored!.status).toBe('paused');
    expect(stored!.steps).toHaveLength(1);
    expect(stored!.steps[0]!.status).toBe('pending');
    expect(stored!.steps[0]!.error).toBeUndefined();
    expect(stored!.error).toContain('cannot be decrypted');
  });
});

describe('runner: resume', () => {
  it('continues a running task from its pending step after a reload', async () => {
    const bookId = 'book_resume';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_resume',
      bookId,
      status: 'running',
      calls: 1,
      steps: [
        makeStep({ id: 'step_r1', status: 'running' }),
        makeStep({ id: 'step_r2', status: 'pending', dependsOn: [0] }),
      ],
    });
    await saveTask(task);

    behaviors.push(
      { text: reply('R1 done', 'R1 answer') },
      { text: reply('R2 done', 'R2 answer') },
    );

    const resumed = await resume();
    await waitForIdle();

    expect(resumed.map((entry) => entry.id)).toContain(task.id);
    const stored = await loadTask(task.id);
    expect(stored!.status).toBe('done');
    expect(stored!.steps.map((step) => step.status)).toEqual(['done', 'done']);
    expect(stored!.calls).toBe(3);
  });

  it('continues a paused task with pending steps', async () => {
    const bookId = 'book_resume_paused';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_paused_resume',
      bookId,
      status: 'paused',
      steps: [makeStep({ id: 'step_p1' })],
    });
    await saveTask(task);

    behaviors.push({ text: reply('Paused task done', 'Paused answer') });

    const resumed = await resume();
    await waitForIdle();

    expect(resumed.map((entry) => entry.id)).toContain(task.id);
    const stored = await loadTask(task.id);
    expect(stored!.status).toBe('done');
    expect(stored!.steps[0]).toMatchObject({ status: 'done', summary: 'Paused task done' });
  });

  it('deletes a task whose book was deleted and never calls the model', async () => {
    const task = makeTask({
      id: 'task_gone',
      bookId: 'book_deleted',
      status: 'paused',
      steps: [makeStep({ id: 'step_gone' })],
    });
    await saveTask(task);

    const resumed = await resume();
    await waitForIdle();

    expect(resumed).toEqual([]);
    // Not a cancelled tombstone: the row must be gone, exactly as the book
    // deletion cascade left it.
    expect(await loadTask(task.id)).toBeUndefined();
    expect(await all('tasks')).toEqual([]);
    expect(callCount).toBe(0);
  });

  it('deletes, rather than re-creates, a task whose book vanished before a run', async () => {
    const bookId = 'book_deleted_before_run';
    await put('books', makeBook(bookId));
    const task = makeTask({
      id: 'task_deleted_before_run',
      bookId,
      status: 'paused',
      steps: [makeStep({ id: 'step_deleted_before_run' })],
    });
    await saveTask(task);
    // The cascade removed the book but the runner still holds the task.
    await del('books', bookId);

    const result = await run(task.id);
    await waitForIdle();

    expect(result?.status).toBe('cancelled');
    expect(await loadTask(task.id)).toBeUndefined();
    expect(await all('tasks')).toEqual([]);
    expect(callCount).toBe(0);
  });

  it('does not re-create a task whose book vanished while its step failed', async () => {
    const bookId = 'book_deleted_mid_error';
    await put('books', makeBook(bookId));
    const task = makeTask({
      id: 'task_deleted_mid_error',
      bookId,
      status: 'running',
      steps: [makeStep({ id: 'step_deleted_mid_error' })],
    });
    await saveTask(task);

    onCall = async (index) => {
      if (index !== 0) return;
      // The book cascade runs while the provider call is in flight.
      await del('books', bookId);
      await del('tasks', task.id);
    };
    behaviors.push({ error: new Error('The provider failed after the book vanished.') });

    await run(task.id);
    await waitForIdle();

    expect(await loadTask(task.id)).toBeUndefined();
    expect(await all('tasks')).toEqual([]);
  });

  it('turns unknown skills in a stored row into one error step, not a crash', async () => {
    const bookId = 'book_corrupt_run';
    await put('books', makeBook(bookId));
    await put('tasks', {
      id: 'task_corrupt_run',
      bookId,
      goal: 'A row with an unknown skill',
      status: 'running',
      calls: 1,
      steps: [
        {
          id: 'step_unknown',
          skill: 'not-a-skill',
          input: 'x',
          status: 'pending',
          dependsOn: [],
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as AgentTask);

    await expect(run('task_corrupt_run')).resolves.toBeDefined();
    await waitForIdle();

    const stored = await loadTask('task_corrupt_run');
    expect(stored!.status).toBe('error');
    expect(stored!.steps[0]!.status).toBe('error');
    expect(stored!.steps[0]!.error).toContain('unknown skill');
    expect(callCount).toBe(0);
  });
});

describe('task store', () => {
  it('round-trips a task and lists newest first', async () => {
    const bookId = 'book_store';
    const older = makeTask({ id: 'task_old', bookId, updatedAt: NOW - 1_000 });
    const newer = makeTask({ id: 'task_new', bookId, updatedAt: NOW });
    await saveTask(older);
    await saveTask(newer);

    expect((await loadTask('task_old'))!.goal).toBe(older.goal);
    expect((await listTasks(bookId)).map((task) => task.id)).toEqual(['task_new', 'task_old']);
    expect(await listTasks('')).toEqual([]);
    expect(await loadTask('')).toBeUndefined();
  });

  it('returns only recent planning/running/paused tasks, oldest first', async () => {
    const now = Date.now();
    await saveTask(
      makeTask({ id: 'task_running', bookId: 'book_store', status: 'running', updatedAt: now - 3_000 }),
    );
    await saveTask(
      makeTask({ id: 'task_paused', bookId: 'book_store', status: 'paused', updatedAt: now - 2_000 }),
    );
    await saveTask(
      makeTask({ id: 'task_done', bookId: 'book_store', status: 'done', updatedAt: now - 1_000 }),
    );
    await saveTask(
      makeTask({
        id: 'task_stale',
        bookId: 'book_store',
        status: 'paused',
        updatedAt: now - 25 * 60 * 60 * 1_000,
      }),
    );

    const resumable = await resumableTasks(now);
    expect(resumable.map((task) => task.id)).toEqual(['task_running', 'task_paused']);
  });

  it('repairs a corrupt row on read without losing its completed step', async () => {
    const done = makeStep({
      id: 'step_done',
      status: 'done',
      summary: 'kept summary',
      answer: 'kept answer',
      citations: [{ chapter: 2, label: 'Attention', quote: 'rest' }],
      proposedNotes: [{ id: 'pn_1', body: 'A proposed note.', bookmarkIds: ['bm_1'] }],
    });
    const pending = makeStep({ id: 'step_pending', dependsOn: [0] });

    await put('tasks', {
      id: 'task_corrupt',
      bookId: 'book_store',
      goal: 'Corrupt but readable',
      threadId: '',
      refs: ['note_a', 42, null, ' note_a ', '', 'note_b'],
      status: 'weird',
      steps: [done, null, 42, pending],
      calls: -5,
      maxSteps: 99,
      maxCalls: 0,
      createdAt: NOW,
      updatedAt: 'not-a-number',
    } as unknown as AgentTask);

    const loaded = await loadTask('task_corrupt');
    expect(loaded).not.toBeNull();
    expect(loaded!.refs).toEqual(['note_a', 'note_b']);
    expect(loaded!.status).toBe('planning');
    expect(loaded!.threadId).toBe('thread:book_store');
    expect(loaded!.calls).toBe(0);
    expect(loaded!.maxSteps).toBe(MAX_STEPS);
    expect(loaded!.maxCalls).toBe(1);
    expect(loaded!.updatedAt).toBe(loaded!.createdAt);

    expect(loaded!.steps).toHaveLength(2);
    expect(loaded!.steps[0]).toMatchObject({
      id: 'step_done',
      status: 'done',
      summary: 'kept summary',
      answer: 'kept answer',
    });
    expect(loaded!.steps[0]!.citations).toEqual([
      { chapter: 2, label: 'Attention', quote: 'rest' },
    ]);
    expect(loaded!.steps[0]!.proposedNotes).toEqual([
      { id: 'pn_1', body: 'A proposed note.', bookmarkIds: ['bm_1'] },
    ]);
  });

  it('caps citations, proposals and text fields on a corrupt row', async () => {
    await put('tasks', {
      id: 'task_oversized',
      bookId: 'book_store',
      goal: 'Oversized row',
      status: 'running',
      calls: 1,
      steps: [
        {
          id: 'step_oversized',
          skill: 'answer-from-book',
          input: 'i'.repeat(50_000),
          status: 'done',
          summary: 's'.repeat(50_000),
          answer: 'a'.repeat(2_000_000),
          citations: Array.from({ length: 50_000 }, (_, index) => ({
            chapter: index + 1,
            label: `Chapter ${index + 1}`,
          })),
          proposedNotes: Array.from({ length: 5_000 }, (_, index) => ({
            id: `pn_${index}`,
            body: `Proposed note ${index}`,
          })),
          dependsOn: [],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as AgentTask);

    const step = (await loadTask('task_oversized'))!.steps[0]!;
    expect(step.citations).toHaveLength(12);
    expect(step.proposedNotes).toHaveLength(5);
    expect(step.answer.length).toBeLessThanOrEqual(8_000);
    expect(step.summary.length).toBeLessThanOrEqual(1_000);
    expect(step.input.length).toBeLessThanOrEqual(1_000);
  });

  it('drops dependencies that pointed at rows removed during repair', async () => {
    const done = makeStep({ id: 'step_a', status: 'done', summary: 'kept' });
    const pending = makeStep({ id: 'step_c', status: 'pending', dependsOn: [1] });

    const removed = normalizeTask({
      id: 'task_remap',
      bookId: 'book_store',
      goal: 'Remap dependencies',
      status: 'running',
      calls: 1,
      steps: [done, 'not a step', pending],
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(removed).not.toBeNull();
    expect(removed!.steps.map((step) => step.id)).toEqual(['step_a', 'step_c']);
    // The dependency pointed at the dropped middle row; it must never become
    // a self-dependency after the array compacts.
    expect(removed!.steps[1]!.dependsOn).toEqual([]);

    const preserved = normalizeTask({
      id: 'task_remap_kept',
      bookId: 'book_store',
      goal: 'Keep a surviving dependency',
      status: 'running',
      calls: 1,
      steps: [done, 'not a step', makeStep({ id: 'step_d', dependsOn: [0] })],
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(preserved!.steps.map((step) => step.id)).toEqual(['step_a', 'step_d']);
    expect(preserved!.steps[1]!.dependsOn).toEqual([0]);
  });
});

describe('fuzz gate: malformed task rows, ref arrays and the store', () => {
  it('survives 500 corrupt rows and never loses a completed step', async () => {
    const rand = mulberry32(0x1234_abcd);
    const rows: unknown[] = [];

    for (let round = 0; round < 500; round += 1) {
      const done = makeStep({
        id: `step_done_${round}`,
        status: 'done',
        summary: `kept summary ${round}`,
        answer: `kept answer ${round}`,
        citations: [{ chapter: 1, label: 'The Loop' }],
        proposedNotes: [{ id: `pn_${round}`, body: `proposed ${round}` }],
      });

      const junkSteps = Array.from({ length: Math.floor(rand() * 5) }, () => {
        const choice = Math.floor(rand() * 6);
        if (choice === 0) return null;
        if (choice === 1) return 7;
        if (choice === 2) return 'not a step';
        return {
          id: pick(rand, [`step_junk_${round}_${Math.floor(rand() * 100)}`, 42, null]),
          skill: pick(rand, ['quiz', 'not-a-skill', '', 42, null]),
          status: pick(rand, ['pending', 'done', 'error', 'weird', null]),
          input: pick(rand, ['work', 42, null]),
          summary: pick(rand, ['junk summary', 42, null]),
          answer: pick(rand, ['junk answer', null]),
          citations: pick(rand, [null, 'x', [42, { chapter: '2', label: 7 }]]),
          proposedNotes: pick(rand, [null, 'x', [null, { body: 42 }, { body: 'ok' }]]),
          dependsOn: pick(rand, [null, 'x', [0, 0, -1, 1.5, 3]]),
          createdAt: pick(rand, [NOW, NaN, 'x', null]),
          updatedAt: pick(rand, [NOW, NaN, 'x', null]),
        };
      });

      const raw = {
        id: `task_fuzz_${round}`,
        bookId: 'book_fuzz',
        goal: 'Fuzz goal',
        threadId: pick(rand, ['', 42, null]),
        status: pick(rand, [
          'planning',
          'running',
          'paused',
          'done',
          'error',
          'cancelled',
          'nonsense',
          7,
          null,
        ]),
        refs: randomRefs(rand),
        calls: pick(rand, [-10, 0, 3, 1.7, Number.NaN, Number.POSITIVE_INFINITY, '4', null]),
        maxSteps: pick(rand, [-1, 0, 2, MAX_STEPS, 99, '3', null]),
        maxCalls: pick(rand, [-1, 0, 3, MAX_CALLS, 99, '3', null]),
        steps: [done, ...junkSteps],
        createdAt: pick(rand, [NOW, Number.NaN, 'x', null]),
        updatedAt: pick(rand, [NOW, Number.NaN, 'x', null]),
        finishedAt: pick(rand, [NOW, Number.NaN, 'x', null]),
      };

      expect(() => normalizeTask(raw)).not.toThrow();
      const normalized = normalizeTask(raw);
      expect(normalized).not.toBeNull();

      // A completed step is never lost by normalization.
      const kept = normalized!.steps.find((step) => step.id === done.id);
      expect(kept).toBeDefined();
      expect(kept).toMatchObject({
        status: 'done',
        summary: `kept summary ${round}`,
        answer: `kept answer ${round}`,
      });

      expect(normalized!.refs.every((ref) => typeof ref === 'string')).toBe(true);
      expect(new Set(normalized!.refs).size).toBe(normalized!.refs.length);
      expect(normalized!.refs.length).toBeLessThanOrEqual(32);
      expect(normalized!.steps.length).toBeLessThanOrEqual(MAX_STEPS);
      normalized!.steps.forEach((step, index) => {
        for (const dependency of step.dependsOn) {
          expect(Number.isInteger(dependency)).toBe(true);
          expect(dependency).toBeGreaterThanOrEqual(0);
          expect(dependency).toBeLessThan(index);
        }
      });
      expect(normalized!.calls).toBeGreaterThanOrEqual(0);
      expect(normalized!.maxSteps).toBeGreaterThanOrEqual(1);
      expect(normalized!.maxSteps).toBeLessThanOrEqual(MAX_STEPS);
      expect(normalized!.maxCalls).toBeGreaterThanOrEqual(1);
      expect(normalized!.maxCalls).toBeLessThanOrEqual(MAX_CALLS);

      rows.push(raw);
    }

    await putMany('tasks', rows as unknown as AgentTask[]);

    const listed = await listTasks('book_fuzz');
    expect(listed.length).toBeGreaterThan(0);
    for (const task of listed) {
      expect(task.id.startsWith('task_fuzz_')).toBe(true);
      expect(task.refs.every((ref) => typeof ref === 'string')).toBe(true);
    }

    const resumable = await resumableTasks();
    expect(Array.isArray(resumable)).toBe(true);
    for (const task of resumable) {
      expect(['planning', 'running', 'paused']).toContain(task.status);
    }
  });
});

describe('book lock', () => {
  it('serializes operations for the same book', async () => {
    const events: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = withBookLock('lock_same', async () => {
      events.push('first:start');
      await gate;
      events.push('first:end');
      return 1;
    });
    const second = withBookLock('lock_same', async () => {
      events.push('second:start');
      return 2;
    });

    await Promise.resolve();
    expect(events).toEqual(['first:start']);

    releaseFirst();
    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(2);
    expect(events).toEqual(['first:start', 'first:end', 'second:start']);
  });

  it('keeps different books independent', async () => {
    let releaseBlocked!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseBlocked = resolve;
    });

    const blocked = withBookLock('lock_book_a', async () => {
      await gate;
      return 'a';
    });
    // This must resolve while the other book's lock is still held.
    await expect(withBookLock('lock_book_b', async () => 'b')).resolves.toBe('b');

    releaseBlocked();
    await expect(blocked).resolves.toBe('a');
  });

  it('does not poison the chain after one operation rejects', async () => {
    await expect(
      withBookLock('lock_failure', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    await expect(withBookLock('lock_failure', async () => 'recovered')).resolves.toBe(
      'recovered',
    );
  });

  it('holds the deletion cascade until a finish write releases the book', async () => {
    const bookId = 'book_lock_cascade';
    await put('books', makeBook(bookId));

    let releaseHold!: () => void;
    const hold = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    const held = withBookLock(bookId, async () => {
      await hold;
    });

    const cascade = deleteBookCascade(bookId);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The lock owner has not released yet, so the cascade has not started.
    expect((await all('books')).map((row) => row.id)).toEqual([bookId]);

    releaseHold();
    await held;
    const summary = await cascade;

    expect(summary.tasks).toBe(0);
    expect(await all('books')).toEqual([]);
  });
});

describe('runner: final write vs book cascade', () => {
  it('serializes the final append with the cascade and leaves no re-created rows', async () => {
    const bookId = 'book_finish_race';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_finish_race',
      bookId,
      status: 'paused',
      steps: [
        makeStep({
          id: 'step_finish_race',
          status: 'done',
          summary: 'Ready',
          answer: 'The final answer.',
        }),
      ],
    });
    await saveTask(task);

    // Read the third book row (finishTask's check), then pause before the
    // append. Without the lock the cascade commits in that gap and the append
    // re-creates the thread, message and task row.
    const realGet = db.get;
    let bookReads = 0;
    let signalRead!: () => void;
    const readReached = new Promise<void>((resolve) => {
      signalRead = resolve;
    });
    let releaseRead!: () => void;
    const release = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });

    vi.spyOn(db, 'get').mockImplementation((async (store: string, key: string) => {
      if (store === 'books') {
        bookReads += 1;
        if (bookReads === 3) {
          const row = await realGet(store as never, key as never);
          signalRead();
          await release;
          return row;
        }
      }
      return realGet(store as never, key as never);
    }) as unknown as typeof db.get);

    const running = run(task.id);
    await readReached;

    const cascade = deleteBookCascade(bookId);
    // Let the cascade reach the lock; it must wait for the finish write, so
    // the book is still present while finishTask is gated.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await all('books')).map((row) => row.id)).toEqual([bookId]);
    releaseRead();

    const [finished, summary] = await Promise.all([running, cascade]);
    expect(finished).toBeDefined();
    expect(summary.tasks).toBe(1);

    expect(await all('books')).toEqual([]);
    expect(await all('tasks')).toEqual([]);
    expect(await all('messages')).toEqual([]);
    expect(await all('threads')).toEqual([]);
    expect(callCount).toBe(0);
  });

  it('removes a just-appended final answer when the book vanished after the append', async () => {
    const bookId = 'book_finish_cleanup';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_finish_cleanup',
      bookId,
      status: 'paused',
      steps: [
        makeStep({
          id: 'step_finish_cleanup',
          status: 'done',
          summary: 'Ready',
          answer: 'An answer that must be cleaned up.',
        }),
      ],
    });
    await saveTask(task);

    // Delete the book after finishTask has read it but before the final
    // append writes the thread and message. This is the branch that must
    // remove the rows it just created instead of leaving them orphaned.
    const realGet = db.get;
    let removed = false;
    vi.spyOn(db, 'get').mockImplementation((async (store: string, key: string) => {
      if (store === 'threads' && key === `thread:${bookId}` && !removed) {
        const row = await realGet(store as never, key as never);
        removed = true;
        await del('books', bookId);
        return row;
      }
      return realGet(store as never, key as never);
    }) as unknown as typeof db.get);

    const events: string[] = [];
    const off = subscribe((event) => {
      if (event.task.id === task.id) events.push(event.type);
    });

    await run(task.id);
    await waitForIdle();
    off();

    expect(removed).toBe(true);
    expect(await loadTask(task.id)).toBeUndefined();
    expect(await all('tasks')).toEqual([]);
    expect(await all('messages')).toEqual([]);
    expect(await all('threads')).toEqual([]);
    expect(events).toContain('cancelled');
    expect(callCount).toBe(0);
  });

  it('pauses instead of deleting a task when the final book read rejects', async () => {
    const bookId = 'book_finish_transient';
    await put('books', makeBook(bookId));

    const task = makeTask({
      id: 'task_finish_transient',
      bookId,
      status: 'paused',
      steps: [
        makeStep({
          id: 'step_finish_transient',
          status: 'done',
          summary: 'Ready',
          answer: 'An answer that must not be lost.',
        }),
      ],
    });
    await saveTask(task);

    const realGet = db.get;
    let bookReads = 0;
    vi.spyOn(db, 'get').mockImplementation((async (store: string, key: string) => {
      if (store === 'books') {
        bookReads += 1;
        if (bookReads === 3) throw new Error('storage temporarily unavailable');
      }
      return realGet(store as never, key as never);
    }) as unknown as typeof db.get);

    await run(task.id);
    await waitForIdle();

    const stored = await loadTask(task.id);
    expect(stored).toBeDefined();
    expect(stored!.status).toBe('paused');
    expect(stored!.error).toContain('storage is available');
    // The final message was never appended, and the task row still exists.
    expect(await loadMessages(bookId)).toEqual([]);
    expect(await all('tasks')).toHaveLength(1);
    expect(callCount).toBe(0);
  });
});

describe('task store: field caps', () => {
  it('caps a corrupt goal at 2,000 characters and its error at 1,000', async () => {
    await put('tasks', {
      id: 'task_capped_text',
      bookId: 'book_store',
      goal: 'g '.repeat(5_000),
      error: 'e '.repeat(5_000),
      status: 'error',
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as AgentTask);

    const loaded = await loadTask('task_capped_text');
    expect(loaded).toBeDefined();
    expect(loaded!.goal.length).toBeLessThanOrEqual(2_000);
    expect(loaded!.goal.length).toBeGreaterThan(1_900);
    expect(loaded!.error!.length).toBeLessThanOrEqual(1_000);
    expect(loaded!.error!.length).toBeGreaterThan(900);
  });
});

describe('extractJsonObject: bounded recovery', () => {
  it('recovers the envelope after an unmatched prose brace', () => {
    const body = JSON.stringify({ summary: 's', answer: 'Recovered.' });
    const raw = `A note about { this unmatched brace. Then: ${body}`;

    expect(extractJsonObject(raw)).toEqual({
      value: { summary: 's', answer: 'Recovered.' },
      json: body,
    });
  });

  it('stops after a bounded number of opening-brace candidates', () => {
    const body = JSON.stringify({ answer: 'too far' });
    // 40 unmatched openings precede the real envelope; the cap is 32.
    expect(extractJsonObject(`${'{'.repeat(40)}${body}`)).toBeNull();
  });
});

function pick<T>(rand: () => number, values: readonly T[]): T {
  return values[Math.floor(rand() * values.length)]!;
}

function randomRefs(rand: () => number): unknown[] {
  const values: unknown[] = [
    'note_a',
    ' bm_b ',
    '',
    null,
    7,
    { id: 'note_c' },
    ['note_nested'],
    'note_a',
    'note_dup',
  ];
  return Array.from({ length: Math.floor(rand() * 40) }, () => pick(rand, values));
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}
