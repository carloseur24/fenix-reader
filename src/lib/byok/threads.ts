/**
 * Thread and message persistence for the rail chat.
 *
 * One conversation per scope: a book id, or `all` for the library scope. The
 * thread id is deterministic (`thread:<scope>`) so a reload finds the same
 * conversation without a lookup table; messages are keyed by id and queried
 * through the frozen `threadId` index.
 *
 * The frozen `ChatMessage` has no status field. A reply interrupted by Stop is
 * persisted with the text that exists; nothing invents a `complete` flag.
 *
 * Phase 5's agent tags its own messages through the optional `MessageTag`
 * argument. Existing two- and three-argument callers keep working unchanged.
 */

import type { ChatMessage } from '../contracts';
import { allByIndex, del, delMany, get, put } from '../db';
import type { ThreadRecord } from '../db';

export interface MessageTag {
  /** The agent task that produced this message. */
  taskId?: string;
  /** `bm_…` / `note_…` ids or citation labels that grounded it. */
  refs?: string[];
}

export const ALL_BOOKS_SCOPE = 'all';

export function threadIdFor(bookId: string): string {
  const scope = bookId.trim() || ALL_BOOKS_SCOPE;
  return `thread:${scope}`;
}

/**
 * Monotonic within this page so two messages created in the same millisecond
 * keep their order after a reload. (A clock jump backwards is the one case
 * this cannot repair; the id tie-break keeps the sort deterministic.)
 */
let lastTimestamp = 0;
function nextTimestamp(): number {
  const now = Date.now();
  lastTimestamp = now > lastTimestamp ? now : lastTimestamp + 1;
  return lastTimestamp;
}

function newMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `msg_${crypto.randomUUID()}`;
  }
  return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function titleFrom(content: string): string {
  const clean = content.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New conversation';
  return clean.length > 64 ? `${clean.slice(0, 63).trimEnd()}…` : clean;
}

export async function ensureThread(bookId: string): Promise<ThreadRecord> {
  const id = threadIdFor(bookId);
  const existing = await get('threads', id);
  if (existing) return existing;

  const now = Date.now();
  const thread: ThreadRecord = {
    id,
    ...(bookId && bookId !== ALL_BOOKS_SCOPE ? { bookId } : {}),
    createdAt: now,
    updatedAt: now,
  };
  await put('threads', thread);
  return thread;
}

/** Oldest first, with a stable id tie-break for equal timestamps. */
export async function loadMessages(bookId: string): Promise<ChatMessage[]> {
  let rows: ChatMessage[];
  try {
    rows = await allByIndex('messages', 'threadId', threadIdFor(bookId));
  } catch {
    return [];
  }
  return rows.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function cleanRefs(refs: readonly string[] | undefined): string[] {
  if (!Array.isArray(refs)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of refs) {
    if (typeof value !== 'string') continue;
    const clean = value.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 32) break;
  }
  return out;
}

async function persist(
  bookId: string,
  role: ChatMessage['role'],
  content: string,
  tag?: MessageTag,
): Promise<ChatMessage> {
  const thread = await ensureThread(bookId);
  const refs = cleanRefs(tag?.refs);
  const taskId = tag?.taskId?.trim();
  const message: ChatMessage = {
    id: newMessageId(),
    threadId: thread.id,
    role,
    content,
    ...(refs.length > 0 ? { refs } : {}),
    ...(taskId ? { taskId } : {}),
    createdAt: nextTimestamp(),
  };

  await put('messages', message);

  const nextThread: ThreadRecord = {
    ...thread,
    updatedAt: message.createdAt,
    ...(!thread.title && role === 'user' && content.trim()
      ? { title: titleFrom(content) }
      : {}),
  };
  await put('threads', nextThread);

  return message;
}

export function appendUserMessage(
  bookId: string,
  content: string,
  options?: MessageTag,
): Promise<ChatMessage> {
  return persist(bookId, 'user', content, options);
}

export function appendAssistantMessage(
  bookId: string,
  content: string,
  refsOrOptions?: string[] | MessageTag,
  options?: MessageTag,
): Promise<ChatMessage> {
  // The pre-agent signature put `refs` third; the runner passes refs third and
  // `{ taskId }` fourth. Both shapes arrive at the same stored row.
  const tag: MessageTag = Array.isArray(refsOrOptions)
    ? { ...(options ?? {}), ...(refsOrOptions.length > 0 ? { refs: refsOrOptions } : {}) }
    : { ...(refsOrOptions ?? {}), ...(options ?? {}) };
  return persist(bookId, 'assistant', content, tag);
}

export async function deleteMessage(id: string): Promise<void> {
  await del('messages', id);
}

/** Keep the thread row (so the id stays stable) but empty its messages. */
export async function clearThread(bookId: string): Promise<void> {
  const threadId = threadIdFor(bookId);
  let rows: ChatMessage[] = [];
  try {
    rows = await allByIndex('messages', 'threadId', threadId);
  } catch {
    return;
  }

  await delMany(
    'messages',
    rows.map((row) => row.id),
  );

  const thread = await get('threads', threadId);
  if (thread) {
    await put('threads', {
      id: thread.id,
      ...(thread.bookId ? { bookId: thread.bookId } : {}),
      createdAt: thread.createdAt,
      updatedAt: Date.now(),
    });
  }
}
