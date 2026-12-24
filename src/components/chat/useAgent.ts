/**
 * The one component-facing API for the agent.
 *
 * `AskPanel` never talks to the runner directly. This hook subscribes to the
 * runner events, loads the book's last 50 messages and 20 tasks, accumulates
 * streamed deltas per step, and exposes the five actions the workspace needs:
 * send, cancel, retry, resume and save a proposed note.
 *
 * Resume is owned by the study rail, not this hook: it must run even when Ask
 * is not the active view. The `resume` action stays exposed for a task card's
 * Continue button.
 *
 * A new goal while another task is running is queued by the runner, never
 * blocked here. Proposed notes are written only when the reader taps Save.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bookmark, ChatMessage, Note, SelectionQuote } from '../../lib/contracts';
import {
  activeTaskId,
  cancel as cancelTask,
  deleteTask,
  listTasks,
  queuedTaskIds,
  resume as resumeTasks,
  retryStep,
  start as startTask,
  subscribe,
  type AgentEvent,
  type AgentProposedNote,
  type AgentTask,
} from '../../lib/agent';
import {
  errorMessage,
  linkNoteToBookmarks,
  listNotes,
  loadArtifacts,
  makeNote,
  normalizeBookmarkIds,
  saveNote,
} from '../../lib/artifacts';
import { loadMessages, threadIdFor } from '../../lib/byok/threads';
import { ensureChunks } from '../../lib/study';
import { t } from '../../i18n';
import { announceArtifactsChanged } from './bridge/events';

const MESSAGE_LIMIT = 50;
const TASK_LIMIT = 20;

export type AgentStreams = Record<string, string>;

/** Outcome of one Save tap; `already-saved` is not an error. */
export type SaveProposalResult = 'saved' | 'already-saved' | 'failed';

export interface UseAgentResult {
  /** Oldest first, capped at the last 50 rows. */
  messages: ChatMessage[];
  /** Newest first; the timeline sorts by `createdAt`. */
  tasks: AgentTask[];
  loading: boolean;
  /** Text streamed for the step that is currently running, keyed by step id. */
  streams: AgentStreams;
  activeId: string | null;
  queuedIds: string[];
  sendError: string | null;
  savedProposals: ReadonlySet<string>;
  dismissedProposals: ReadonlySet<string>;
  send: (
    goal: string,
    refs?: readonly string[],
    selection?: SelectionQuote,
  ) => Promise<AgentTask | null>;
  cancel: (taskId: string) => Promise<void>;
  retry: (taskId: string, stepId: string) => Promise<void>;
  resume: () => Promise<void>;
  clearFinished: () => Promise<number>;
  saveProposedNote: (task: AgentTask, proposed: AgentProposedNote) => Promise<SaveProposalResult>;
  dismissProposedNote: (taskId: string, proposedId: string) => void;
  clearSendError: () => void;
}

export function proposalKey(taskId: string, proposedId: string): string {
  return `${taskId}:${proposedId}`;
}

function mergeTask(current: AgentTask[], task: AgentTask): AgentTask[] {
  const next = current.filter((row) => row.id !== task.id);
  next.push(task);
  next.sort(
    (left, right) =>
      right.updatedAt - left.updatedAt ||
      right.createdAt - left.createdAt ||
      left.id.localeCompare(right.id),
  );
  return next.slice(0, TASK_LIMIT);
}

export function useAgent(bookId: string): UseAgentResult {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [loading, setLoading] = useState(Boolean(bookId));
  const [streams, setStreams] = useState<AgentStreams>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [queuedIds, setQueuedIds] = useState<string[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);

  const savedRef = useRef<Set<string>>(new Set());
  const dismissedRef = useRef<Set<string>>(new Set());
  const [savedProposals, setSavedProposals] = useState<ReadonlySet<string>>(new Set());
  const [dismissedProposals, setDismissedProposals] = useState<ReadonlySet<string>>(new Set());
  const currentBookRef = useRef(bookId);
  currentBookRef.current = bookId;

  const syncQueue = useCallback(() => {
    setActiveId(activeTaskId());
    setQueuedIds(queuedTaskIds());
  }, []);

  const load = useCallback(async (): Promise<{
    messages: ChatMessage[];
    tasks: AgentTask[];
    savedProposals: string[];
  }> => {
    if (!bookId) return { messages: [], tasks: [], savedProposals: [] };

    const [rows, taskRows, noteRows] = await Promise.all([
      loadMessages(bookId).catch(() => [] as ChatMessage[]),
      listTasks(bookId).catch(() => [] as AgentTask[]),
      listNotes(bookId).catch(() => [] as Note[]),
    ]);

    // Provenance is the durable Save state: a note written by a proposal keeps
    // its `taskId` + `proposalId`, so a remount never offers Save again.
    const saved = noteRows.flatMap((note) =>
      note.taskId && note.proposalId ? [proposalKey(note.taskId, note.proposalId)] : [],
    );

    return {
      messages: rows.slice(-MESSAGE_LIMIT),
      tasks: taskRows.slice(0, TASK_LIMIT),
      savedProposals: saved,
    };
  }, [bookId]);

  const resume = useCallback(async () => {
    try {
      // A task resumed after a reload may predate this session's indexing; the
      // step context reads chunks, so finish the pass before it runs.
      await ensureChunks(bookId).catch(() => undefined);
      const resumed = await resumeTasks();
      const mine = resumed.filter((task) => task.bookId === bookId);
      if (mine.length > 0 && currentBookRef.current === bookId) {
        setTasks((current) => mine.reduce((rows, task) => mergeTask(rows, task), current));
      }
    } catch {
      // A failed resume leaves the persisted rows untouched; the reader can
      // retry from a task card or by sending a new goal.
    }
    syncQueue();
  }, [bookId, syncQueue]);

  // Subscribe before the first read so a task started by another surface is
  // never missed between `listTasks` and the first event.
  useEffect(() => {
    if (!bookId) {
      setMessages([]);
      setTasks([]);
      setStreams({});
      setLoading(false);
      setActiveId(null);
      setQueuedIds([]);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setSendError(null);
    setStreams({});
    setMessages([]);
    setTasks([]);
    savedRef.current = new Set();
    dismissedRef.current = new Set();
    setSavedProposals(new Set());
    setDismissedProposals(new Set());

    const off = subscribe((event: AgentEvent) => {
      if (event.task.bookId !== bookId) return;

      if (event.type === 'delta') {
        const stepId = event.stepId;
        const delta = event.delta;
        if (!stepId || !delta) return;
        setStreams((current) => ({
          ...current,
          [stepId]: (current[stepId] ?? '') + delta,
        }));
        return;
      }

      setTasks((current) => mergeTask(current, event.task));
      setStreams((current) => {
        let changed = false;
        const next: AgentStreams = { ...current };
        for (const step of event.task.steps) {
          if (step.status === 'running') continue;
          if (step.id in next) {
            delete next[step.id];
            changed = true;
          }
        }
        return changed ? next : current;
      });
      syncQueue();

      if (
        event.type === 'done' ||
        event.type === 'error' ||
        event.type === 'cancelled'
      ) {
        // Keep the message rows current: clearing this task later must fall
        // back to its goal and final answer as bubbles, not drop them.
        void loadMessages(bookId)
          .then((rows) => {
            if (currentBookRef.current !== bookId) return;
            setMessages(rows.slice(-MESSAGE_LIMIT));
          })
          .catch(() => {
            /* The task card still owns the answer. */
          });
      }
    });

    void (async () => {
      try {
        const loaded = await load();
        if (cancelled) return;
        // Merge instead of replace: a task or message may have been written
        // while the initial read was in flight.
        const expectedThread = threadIdFor(bookId);
        setMessages((current) => {
          const byId = new Map(loaded.messages.map((message) => [message.id, message]));
          for (const message of current) {
            if (message.threadId === expectedThread) byId.set(message.id, message);
          }
          return [...byId.values()]
            .sort(
              (left, right) =>
                left.createdAt - right.createdAt || left.id.localeCompare(right.id),
            )
            .slice(-MESSAGE_LIMIT);
        });
        setTasks((current) =>
          current
            .filter((task) => task.bookId === bookId)
            .reduce((rows, task) => mergeTask(rows, task), loaded.tasks),
        );
        // Union with the live set: a Save tapped while this read was in flight
        // must not be rolled back.
        for (const key of loaded.savedProposals) savedRef.current.add(key);
        setSavedProposals(new Set(savedRef.current));
      } finally {
        if (!cancelled) {
          setLoading(false);
          syncQueue();
        }
      }
    })();

    // Resume belongs to the study rail: it must run even when Ask is not the
    // active view, and a second resume here would start a task twice.

    return () => {
      cancelled = true;
      off();
    };
  }, [bookId, load, syncQueue]);

  const send = useCallback(
    async (
      goal: string,
      refs: readonly string[] = [],
      selection?: SelectionQuote,
    ): Promise<AgentTask | null> => {
      setSendError(null);
      try {
        // The background pass starts when the rail mounts; a reader who asks in
        // the first seconds joins that same promise instead of racing it. An
        // empty chunk table is what makes a step answer "not in this book".
        await ensureChunks(bookId).catch(() => undefined);
        const task = await startTask(bookId, goal, refs, selection);
        if (task.bookId === currentBookRef.current) {
          setTasks((current) => mergeTask(current, task));
          syncQueue();
        }
        return task;
      } catch (error) {
        setSendError(errorMessage(error, t('ask.sendFailed')));
        return null;
      }
    },
    [bookId, syncQueue],
  );

  const cancel = useCallback(
    async (taskId: string): Promise<void> => {
      try {
        await cancelTask(taskId);
      } catch (error) {
        setSendError(errorMessage(error, t('ask.cancelFailed')));
      } finally {
        syncQueue();
      }
    },
    [syncQueue],
  );

  const retry = useCallback(
    async (taskId: string, stepId: string): Promise<void> => {
      // A retried step may draft a different note under the same proposal id;
      // drop the stale Save/Dismiss verdicts for this task before re-running.
      const prefix = `${taskId}:`;
      for (const key of [...savedRef.current]) {
        if (key.startsWith(prefix)) savedRef.current.delete(key);
      }
      for (const key of [...dismissedRef.current]) {
        if (key.startsWith(prefix)) dismissedRef.current.delete(key);
      }
      setSavedProposals(new Set(savedRef.current));
      setDismissedProposals(new Set(dismissedRef.current));

      try {
        await retryStep(taskId, stepId);
      } catch (error) {
        setSendError(errorMessage(error, t('ask.retryFailed')));
      } finally {
        syncQueue();
      }
    },
    [syncQueue],
  );

  const clearFinished = useCallback(async (): Promise<number> => {
    const finished = tasks.filter(
      (task) =>
        task.status === 'done' || task.status === 'error' || task.status === 'cancelled',
    );
    if (finished.length === 0) return 0;

    const ids = new Set(finished.map((task) => task.id));

    // Remove the structured task state only. The goal and final answer are
    // also plain thread messages, so clearing a task card leaves the reading
    // history readable as fallback bubbles.
    await Promise.allSettled(finished.map((task) => deleteTask(task.id)));

    setTasks((current) => current.filter((task) => !ids.has(task.id)));
    setStreams((current) => {
      const next: AgentStreams = { ...current };
      for (const task of finished) {
        for (const step of task.steps) delete next[step.id];
      }
      return next;
    });

    // A just-finished task's messages may not be in state yet; read them back
    // so the fallback bubbles appear immediately.
    const rows = await loadMessages(bookId).catch(() => messages);
    setMessages(rows.slice(-MESSAGE_LIMIT));
    syncQueue();
    return finished.length;
  }, [bookId, messages, tasks, syncQueue]);

  const saveProposedNote = useCallback(
    async (task: AgentTask, proposed: AgentProposedNote): Promise<SaveProposalResult> => {
      const key = proposalKey(task.id, proposed.id);
      if (savedRef.current.has(key)) return 'already-saved';
      if (dismissedRef.current.has(key)) return 'failed';

      const body = proposed.body.trim();
      if (!body) return 'failed';

      const targetBook = task.bookId || bookId;
      if (!targetBook) return 'failed';

      const requestedIds = normalizeBookmarkIds(
        proposed.bookmarkIds && proposed.bookmarkIds.length > 0
          ? proposed.bookmarkIds
          : task.refs.filter((ref) => ref.startsWith('bm_')),
      );

      try {
        const artifacts = await loadArtifacts(targetBook);

        // The same proposal may have been saved in another tab, or before a
        // remount that lost the in-memory verdict. Provenance is durable.
        const already = artifacts.notes.some(
          (note) => note.taskId === task.id && note.proposalId === proposed.id,
        );
        if (already) {
          savedRef.current.add(key);
          setSavedProposals(new Set(savedRef.current));
          return 'already-saved';
        }

        // A chat note copies its own anchor, exactly like a typed note, so a
        // deleted bookmark cannot leave it unjumpable. The first id that still
        // resolves wins; no anchor means the body still saves.
        const anchor = requestedIds
          .map((id) => artifacts.bookmarks.find((bookmark) => bookmark.id === id))
          .find((bookmark): bookmark is Bookmark => Boolean(bookmark));

        const draft = makeNote({
          bookId: targetBook,
          body,
          source: 'chat',
          bookmarkIds: requestedIds,
          taskId: task.id,
          proposalId: proposed.id,
          ...(anchor?.cfi.trim() ? { cfi: anchor.cfi } : {}),
          ...(anchor?.page !== undefined ? { page: anchor.page } : {}),
          ...(anchor?.excerpt.trim() ? { quote: anchor.excerpt } : {}),
        });
        const linked = linkNoteToBookmarks(
          draft,
          requestedIds,
          artifacts.bookmarks.map((bookmark) => bookmark.id),
        );
        await saveNote(linked.note);

        savedRef.current.add(key);
        dismissedRef.current.delete(key);
        setSavedProposals(new Set(savedRef.current));
        setDismissedProposals(new Set(dismissedRef.current));
        announceArtifactsChanged({ bookId: targetBook, kind: 'note', ids: [linked.note.id] });
        return 'saved';
      } catch {
        return 'failed';
      }
    },
    [bookId],
  );

  const dismissProposedNote = useCallback((taskId: string, proposedId: string) => {
    const key = proposalKey(taskId, proposedId);
    dismissedRef.current.add(key);
    setDismissedProposals(new Set(dismissedRef.current));
  }, []);

  // A book switch invalidates every loaded row; the load effect above owns
  // that read. Nothing else here touches storage on render.

  return {
    messages,
    tasks,
    loading,
    streams,
    activeId,
    queuedIds,
    sendError,
    savedProposals,
    dismissedProposals,
    send,
    cancel,
    retry,
    resume,
    clearFinished,
    saveProposedNote,
    dismissProposedNote,
    clearSendError: () => setSendError(null),
  };
}
