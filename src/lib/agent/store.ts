/**
 * Task persistence for the study agent.
 *
 * Every write is a single `put` of a whole row. There is no read-modify-write
 * transaction and no partial update, so a failed write leaves the previous row
 * exactly as it was; the runner keeps the in-memory task and reports the
 * failure. A corrupt row is repaired by `normalizeTask` on read, never thrown
 * into the UI.
 *
 * `resumableTasks` is the only query with a time window: planning/running/
 * paused tasks touched in the last 24 hours. It returns [] when the store is
 * missing, blocked or full of junk.
 *
 * No browser API at module scope.
 */

import { normalizeBookmarkIds } from '../artifacts/links';
import type { SelectionQuote } from '../contracts';
import { all, allByIndex, del, get, put } from '../db';
import {
  SELECTION_BOOK_ID_LIMIT,
  SELECTION_CFI_LIMIT,
  SELECTION_CONTEXT_LIMIT,
  SELECTION_LABEL_LIMIT,
  SELECTION_TEXT_LIMIT,
  capCharacters,
  normalizeContext,
  normalizeSelection,
} from '../selection/text';
import { isEpubCfi } from '../selection/parse';
import { truncateText } from '../study/text';
import { MAX_CITATIONS, MAX_PROPOSED_NOTES } from './json';
import {
  MAX_CALLS,
  MAX_STEPS,
  MAX_TASK_GROUPS,
  type AgentCitation,
  type AgentProposedNote,
  type AgentStep,
  type AgentStepStatus,
  type AgentTask,
  type AgentTaskStatus,
} from './types';

/** A task older than this is history, not work to resume silently. */
export const RESUME_WINDOW_MS = 24 * 60 * 60 * 1_000;

const DEFAULT_STEP_SKILL = 'answer-from-book';

/** Corrupt rows are repaired to these ceilings, never rendered unbounded. */
const MAX_TASK_GOAL_CHARS = 2_000;
const MAX_TASK_ERROR_CHARS = 1_000;
const MAX_STEP_ANSWER_CHARS = 8_000;
const MAX_STEP_SUMMARY_CHARS = 1_000;
const MAX_STEP_INPUT_CHARS = 1_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 32) break;
  }
  return out;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isTaskStatus(value: unknown): value is AgentTaskStatus {
  return (
    value === 'planning' ||
    value === 'running' ||
    value === 'paused' ||
    value === 'done' ||
    value === 'error' ||
    value === 'cancelled'
  );
}

function isStepStatus(value: unknown): value is AgentStepStatus {
  return (
    value === 'pending' ||
    value === 'running' ||
    value === 'done' ||
    value === 'error' ||
    value === 'skipped'
  );
}

function normalizeCitation(raw: unknown): AgentCitation | null {
  if (!isRecord(raw)) return null;
  const chapter =
    typeof raw.chapter === 'number' && Number.isFinite(raw.chapter) && raw.chapter >= 1
      ? Math.floor(raw.chapter)
      : undefined;
  const label = text(raw.label).trim();
  const quote = text(raw.quote).trim();
  if (!label && chapter === undefined && !quote) return null;
  return {
    ...(chapter !== undefined ? { chapter } : {}),
    label: label || (chapter !== undefined ? `Chapter ${chapter}` : 'The book'),
    ...(quote ? { quote } : {}),
  };
}

function normalizeProposedNote(raw: unknown, index: number): AgentProposedNote | null {
  if (!isRecord(raw)) return null;
  const body = text(raw.body).trim();
  if (!body) return null;
  const bookmarkIds = normalizeBookmarkIds(raw.bookmarkIds);
  return {
    id: text(raw.id).trim() || `pn_${index + 1}`,
    body,
    ...(bookmarkIds.length > 0 ? { bookmarkIds } : {}),
  };
}

function normalizeStep(raw: unknown, index: number): AgentStep | null {
  if (!isRecord(raw)) return null;
  const createdAt = finiteNumber(raw.createdAt, Date.now());
  const dependsOn: number[] = [];
  const seen = new Set<number>();
  if (Array.isArray(raw.dependsOn)) {
    for (const dependency of raw.dependsOn) {
      if (
        typeof dependency !== 'number' ||
        !Number.isInteger(dependency) ||
        dependency < 0 ||
        dependency >= index ||
        seen.has(dependency)
      ) {
        continue;
      }
      seen.add(dependency);
      dependsOn.push(dependency);
    }
  }

  const citations: AgentCitation[] = [];
  if (Array.isArray(raw.citations)) {
    for (const entry of raw.citations) {
      if (citations.length >= MAX_CITATIONS) break;
      const citation = normalizeCitation(entry);
      if (citation) citations.push(citation);
    }
  }

  const proposedNotes: AgentProposedNote[] = [];
  if (Array.isArray(raw.proposedNotes)) {
    for (const [noteIndex, entry] of raw.proposedNotes.entries()) {
      if (proposedNotes.length >= MAX_PROPOSED_NOTES) break;
      const note = normalizeProposedNote(entry, noteIndex);
      if (note) proposedNotes.push(note);
    }
  }

  const error = text(raw.error).trim();
  const latencyMs = finiteNumber(raw.latencyMs, NaN);

  return {
    id: text(raw.id).trim() || `step_${index + 1}`,
    skill: text(raw.skill).trim() || DEFAULT_STEP_SKILL,
    input: truncateText(text(raw.input), MAX_STEP_INPUT_CHARS),
    status: isStepStatus(raw.status) ? raw.status : 'pending',
    summary: truncateText(text(raw.summary), MAX_STEP_SUMMARY_CHARS),
    answer: truncateText(text(raw.answer), MAX_STEP_ANSWER_CHARS),
    citations,
    proposedNotes,
    dependsOn,
    ...(Number.isFinite(latencyMs) && latencyMs > 0 ? { latencyMs } : {}),
    createdAt,
    updatedAt: finiteNumber(raw.updatedAt, createdAt),
    ...(error ? { error } : {}),
  };
}

/**
 * Repair the step array and remap its dependencies.
 *
 * `normalizeStep` validates a dependency against the row's original index, but
 * corrupt rows are dropped and the array compacts. A dependency that pointed at
 * a dropped row must be removed, and a surviving one must keep pointing at the
 * same step — otherwise a repaired row can acquire a self/forward dependency.
 */
function normalizeSteps(raw: unknown): AgentStep[] {
  if (!Array.isArray(raw)) return [];

  const normalized: AgentStep[] = [];
  const indexByRawIndex = new Map<number, number>();

  for (let rawIndex = 0; rawIndex < raw.length && normalized.length < MAX_STEPS; rawIndex += 1) {
    const step = normalizeStep(raw[rawIndex], rawIndex);
    if (!step) continue;
    indexByRawIndex.set(rawIndex, normalized.length);
    normalized.push(step);
  }

  return normalized.map((step, index) => {
    const dependsOn: number[] = [];
    const seen = new Set<number>();

    for (const dependency of step.dependsOn) {
      const mapped = indexByRawIndex.get(dependency);
      if (mapped === undefined || mapped >= index || seen.has(mapped)) continue;
      seen.add(mapped);
      dependsOn.push(mapped);
    }

    const unchanged =
      dependsOn.length === step.dependsOn.length &&
      dependsOn.every((value, position) => value === step.dependsOn[position]);

    return unchanged ? step : { ...step, dependsOn };
  });
}

/**
 * Repair a stored selection. A quote is optional, but once present every
 * field is bounded and the source decides which anchor is legal: EPUB keeps a
 * valid CFI range, PDF keeps a 1-based page. A row with neither still keeps
 * the text, exactly like a live selection.
 */
export function normalizeTaskSelection(raw: unknown): SelectionQuote | undefined {
  if (!isRecord(raw)) return undefined;

  const quoteText = normalizeSelection(raw.text, SELECTION_TEXT_LIMIT);
  const bookId = capCharacters(text(raw.bookId).trim(), SELECTION_BOOK_ID_LIMIT);
  if (!quoteText || !bookId) return undefined;

  const source =
    raw.source === 'epub' ? 'epub' : raw.source === 'pdf' ? 'pdf' : undefined;
  if (!source) return undefined;

  const createdAt = finiteNumber(raw.createdAt, Date.now());
  const chapterLabel = capCharacters(
    text(raw.chapterLabel).replace(/\s+/g, ' ').trim(),
    SELECTION_LABEL_LIMIT,
  );
  const context = normalizeContext(raw.context, SELECTION_CONTEXT_LIMIT);

  const cfiRange =
    source === 'epub'
      ? capCharacters(text(raw.cfiRange).trim(), SELECTION_CFI_LIMIT)
      : '';
  const page =
    source === 'pdf' && typeof raw.page === 'number' && Number.isFinite(raw.page) && raw.page >= 1
      ? Math.floor(raw.page)
      : undefined;

  return {
    text: quoteText,
    source,
    bookId,
    ...(isEpubCfi(cfiRange) ? { cfiRange } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(chapterLabel ? { chapterLabel } : {}),
    ...(context ? { context } : {}),
    createdAt: createdAt > 0 ? Math.floor(createdAt) : Date.now(),
  };
}

/**
 * Repair one stored row. Returns null only when the row cannot identify a task
 * at all; every other field gets a safe default.
 */
export function normalizeTask(raw: unknown): AgentTask | null {
  if (!isRecord(raw)) return null;

  const id = text(raw.id).trim();
  const bookId = text(raw.bookId).trim();
  const goal = truncateText(text(raw.goal), MAX_TASK_GOAL_CHARS);
  if (!id || !bookId || !goal) return null;

  const createdAt = finiteNumber(raw.createdAt, Date.now());
  const steps = normalizeSteps(raw.steps);

  const status = isTaskStatus(raw.status) ? raw.status : 'planning';
  const error = truncateText(text(raw.error), MAX_TASK_ERROR_CHARS);
  const finishedAt = finiteNumber(raw.finishedAt, NaN);
  const normalizedSelection = normalizeTaskSelection(raw.selection);
  const selection =
    normalizedSelection && normalizedSelection.bookId === bookId
      ? normalizedSelection
      : undefined;
  const groupIds = stringList(raw.groupIds).slice(0, MAX_TASK_GROUPS);

  return {
    id,
    bookId,
    threadId: text(raw.threadId).trim() || `thread:${bookId}`,
    goal,
    refs: stringList(raw.refs),
    ...(groupIds.length > 0 ? { groupIds } : {}),
    ...(selection ? { selection } : {}),
    status,
    steps,
    calls: Math.max(0, Math.floor(finiteNumber(raw.calls, 0))),
    maxSteps: Math.min(
      MAX_STEPS,
      Math.max(1, Math.floor(finiteNumber(raw.maxSteps, MAX_STEPS))),
    ),
    maxCalls: Math.min(
      MAX_CALLS,
      Math.max(1, Math.floor(finiteNumber(raw.maxCalls, MAX_CALLS))),
    ),
    ...(error ? { error } : {}),
    createdAt,
    updatedAt: finiteNumber(raw.updatedAt, createdAt),
    ...(Number.isFinite(finishedAt) ? { finishedAt } : {}),
  };
}

/** One whole-row write. A failure leaves the previous row untouched. */
export async function saveTask(task: AgentTask): Promise<void> {
  await put('tasks', task);
}

export async function loadTask(id: string): Promise<AgentTask | undefined> {
  if (!id) return undefined;
  try {
    const row = await get('tasks', id);
    return row ? normalizeTask(row) ?? undefined : undefined;
  } catch {
    return undefined;
  }
}

/** Newest first: the task the reader just ran sits at the top of the rail. */
export async function listTasks(bookId: string): Promise<AgentTask[]> {
  if (!bookId) return [];
  let rows: AgentTask[];
  try {
    rows = await allByIndex('tasks', 'bookId', bookId);
  } catch {
    return [];
  }

  return rows
    .map((row) => normalizeTask(row))
    .filter((row): row is AgentTask => Boolean(row))
    .sort(
      (left, right) =>
        right.updatedAt - left.updatedAt ||
        right.createdAt - left.createdAt ||
        left.id.localeCompare(right.id),
    );
}

export async function deleteTask(id: string): Promise<void> {
  if (!id) return;
  await del('tasks', id);
}

/**
 * Work worth continuing after a reload: planning, running or paused, updated
 * within the last 24 hours. Sorted oldest first so the queue resumes in the
 * order the reader created it.
 */
export async function resumableTasks(now = Date.now()): Promise<AgentTask[]> {
  if (typeof indexedDB === 'undefined') return [];

  let rows: AgentTask[];
  try {
    rows = await all('tasks');
  } catch {
    return [];
  }

  const cutoff = now - RESUME_WINDOW_MS;
  const resumable: AgentTask[] = [];

  for (const row of rows) {
    const task = normalizeTask(row);
    if (!task) continue;
    if (task.status !== 'planning' && task.status !== 'running' && task.status !== 'paused') {
      continue;
    }
    if (!(task.updatedAt >= cutoff)) continue;
    resumable.push(task);
  }

  return resumable.sort(
    (left, right) => left.updatedAt - right.updatedAt || left.id.localeCompare(right.id),
  );
}
