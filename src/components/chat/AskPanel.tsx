/**
 * Ask: the agent workspace for the open book.
 *
 * One header, one timeline of tasks and legacy messages, one sticky footer with
 * the context chips and the composer. There is no mode bar, no bridge verbs, no
 * find-in-book field and no artifacts panel: the planner chooses the skills.
 *
 * Cross-surface focus from Notes and Bookmarks is consumed once, then cleared
 * so it cannot re-fire. A focus without an intent only prefills the composer
 * and the chips.
 *
 * Before a task exists, a short define/translate goal is routed to the fast
 * engine and stored as two ordinary messages with `quick` metadata; anything
 * else (or a failed fast call) goes to the planner.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  Bookmark,
  BookRecord,
  ChatMessage,
  Note,
  NoteGroup,
  SelectionQuote,
} from '../../lib/contracts';
import { getAiConfig } from '../../lib/ai';
import {
  artifactRefLabel,
  clipText,
  errorMessage,
  listGroups,
  loadArtifacts,
  resolveArtifactRef,
} from '../../lib/artifacts';
import { readProviderKey, type KeyRead } from '../../lib/byok/keys';
import { loadPrefs, savePrefs, type ChatPrefs } from '../../lib/byok/prefs';
import { getProvider, PROVIDERS } from '../../lib/byok/providers';
import { appendAssistantMessage, appendUserMessage, threadIdFor } from '../../lib/byok/threads';
import { put } from '../../lib/db';
import { ensureAuthReady } from '../../lib/auth/store';
import { requestSignIn } from '../../lib/auth/events';
import { useAuth } from '../../lib/auth/use-auth';
import { useEntitlement } from '../../lib/auth/entitlement';
import { chatGate, planFallbackNotice } from '../../lib/plans/gates';
import { runQuickAction, classifyQuickIntent, type QuickResult } from '../../lib/quick';
import {
  clearActiveSelection,
  getActiveSelection,
  normalizeContext,
  selectionKey,
} from '../../lib/selection';
import {
  parseGroupMentions,
  removeGroupMention,
  run as runTask,
  syncGroupMentions,
} from '../../lib/agent';
import {
  VOCABULARY_REVIEW_INTENT,
  VOCABULARY_WORD_REVIEW_INTENT,
  parseVocabularyBody,
} from '../../lib/vocabulary';
import { useT, type MessageKey, type Vars } from '../../i18n';
import { clearRailFocus, type RailFocus } from '../chrome/rail-store';
import UsageMeter from '../auth/UsageMeter';
import AgentTaskCard from './AgentTaskCard';
import Composer from './Composer';
import ContextChips, { type GroupChipInfo } from './ContextChips';
import ContextPicker from './ContextPicker';
import MessageList, { type AskTimelineItem } from './MessageList';
import SettingsSheet from './SettingsSheet';
import { GearIcon, TrashIcon } from './icons';
import { onArtifactsChanged } from './bridge/events';
import { useAgent } from './useAgent';
import './ask.css';
import '../selection/selection.css';

type KeyState = 'checking' | 'ready' | 'missing' | 'unreadable';

interface ArtifactRows {
  bookmarks: Bookmark[];
  notes: Note[];
}

/** The last send that failed before a task row existed, for Retry. */
interface FailedSend {
  goal: string;
  refs: string[];
  quote: SelectionQuote | null;
}

const EMPTY_ARTIFACTS: ArtifactRows = { bookmarks: [], notes: [] };

type Translate = (key: MessageKey, vars?: Vars) => string;

/** The line the reader came for: translation for translate, meaning for define. */
function quickPrimary(result: QuickResult): string {
  return result.kind === 'translate'
    ? (result.translation || result.meaning || '').trim()
    : (result.meaning || result.translation || '').trim();
}

/** The other field, when the model supplied a useful second reading. */
function quickSecondary(result: QuickResult): string {
  const primary = quickPrimary(result);
  const other = (result.kind === 'translate' ? result.meaning : result.translation) ?? '';
  return other.trim() && other.trim() !== primary ? other.trim() : '';
}

/**
 * A quick answer rendered as one normal assistant message. The Fast badge
 * lives in the bubble header; the body stays readable Markdown like any other
 * reply, so there is no second chat surface to learn.
 */
function quickAnswerContent(result: QuickResult, t: Translate): string {
  const blocks: string[] = [];

  const primary = quickPrimary(result);
  if (primary) blocks.push(primary);

  const secondary = quickSecondary(result);
  if (secondary) {
    blocks.push(
      `${result.kind === 'translate' ? t('selection.defineResult') : t('selection.translateResult')}: ${secondary}`,
    );
  }

  if (result.examples.length > 0) {
    blocks.push(
      [
        `**${t('ask.quickExamples')}**`,
        ...result.examples
          .slice(0, 4)
          .map((example) => `- ${example.source} — ${example.target}`),
      ].join('\n'),
    );
  }

  if (result.registerNote?.trim()) {
    blocks.push(`${t('selection.registerNote')}: ${result.registerNote.trim()}`);
  }
  if (result.uncertain) blocks.push(t('ask.quickUncertain'));

  return blocks.join('\n\n');
}

/** Local id for a row whose write failed; it only has to be unique in memory. */
function localMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `msg_${crypto.randomUUID()}`;
  }
  return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Add the optional selection/quick fields to a just-appended row. The threads
 * module owns the row shape; this second whole-row put only adds metadata, and
 * a failed put still leaves the message readable.
 */
async function writeMessageMeta(
  message: ChatMessage,
  patch: Pick<ChatMessage, 'selection' | 'quick'>,
): Promise<ChatMessage> {
  const next: ChatMessage = { ...message, ...patch };
  await put('messages', next).catch(() => undefined);
  return next;
}

/* ------------------------------------------------------------------ */
/* Sign-in goal preservation                                           */
/* ------------------------------------------------------------------ */

/**
 * The sign-in redirect reloads the document, so a goal typed before it would
 * otherwise be lost. `sessionStorage` survives the redirect in the same tab and
 * dies with it; the record is scoped to the book and expires after a day so a
 * stale question cannot reappear weeks later. A blocked storage API is a
 * no-op: the in-memory draft still survives the sheet.
 */
const PENDING_ASK_KEY = 'fenix:ask-pending-goal';
const PENDING_ASK_TTL_MS = 24 * 60 * 60 * 1000;

interface PendingAsk {
  bookId: string;
  goal: string;
  at: number;
}

function stashPendingAsk(bookId: string, goal: string): void {
  if (typeof window === 'undefined' || !bookId) return;
  const text = goal.trim().slice(0, 4_000);
  if (!text) return;

  try {
    const record: PendingAsk = { bookId, goal: text, at: Date.now() };
    window.sessionStorage.setItem(PENDING_ASK_KEY, JSON.stringify(record));
  } catch {
    // Storage is blocked; the React draft is still on screen.
  }
}

function readPendingRecord(): Partial<PendingAsk> | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_ASK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Partial<PendingAsk>;
  } catch {
    return null;
  }
}

function takePendingAsk(bookId: string): string | null {
  if (typeof window === 'undefined' || !bookId) return null;

  const record = readPendingRecord();
  if (!record) return null;

  // Another book's goal is left untouched: a navigation before sign-in must
  // not steal the question the reader will return to.
  if (record.bookId !== bookId) return null;

  try {
    window.sessionStorage.removeItem(PENDING_ASK_KEY);
  } catch {
    // A read-only storage still lets the goal return for this load.
  }

  if (typeof record.goal !== 'string') return null;
  if (typeof record.at !== 'number' || Date.now() - record.at > PENDING_ASK_TTL_MS) {
    return null;
  }

  return record.goal.trim() || null;
}

function clearPendingAsk(bookId: string): void {
  if (typeof window === 'undefined' || !bookId) return;

  const record = readPendingRecord();
  if (record?.bookId !== bookId) return;

  try {
    window.sessionStorage.removeItem(PENDING_ASK_KEY);
  } catch {
    // Nothing else to clear.
  }
}

interface Props {
  book: BookRecord;
  focus: RailFocus | null;
}

export default function AskPanel({ book, focus }: Props) {
  const { t } = useT();
  const titleId = useId();

  const bookId = book?.id ?? '';
  const agent = useAgent(bookId);

  // The entitlement provider is mounted by StudyRail, which keeps the rail
  // rendering immediately while the server read settles. A caller outside it
  // gets the free snapshot, so this panel still works in isolation.
  const auth = useAuth();
  const { entitlement, isPro, loading: planLoading } = useEntitlement();

  const ai = getAiConfig();
  // Hosted mode keeps the key on the server. The composer is ready from the
  // first render and the "add a provider key" state cannot be reached.
  const hosted = ai.mode === 'hosted';
  // The fallback sentence belongs to the hosted quota. A BYOK build pays the
  // reader's provider directly, so a past-due account changes nothing there.
  const planNotice =
    hosted && auth.user
      ? planFallbackNotice(entitlement.status, planLoading)
      : null;

  const [prefs, setPrefs] = useState<ChatPrefs | null>(null);
  const [keyState, setKeyState] = useState<KeyState>(hosted ? 'ready' : 'checking');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [offline, setOffline] = useState(false);
  const [failedSend, setFailedSend] = useState<FailedSend | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactRows>(EMPTY_ARTIFACTS);
  const [groups, setGroups] = useState<NoteGroup[]>([]);
  const [artifactsReady, setArtifactsReady] = useState(false);

  const [draft, setDraft] = useState('');
  const [selectedRefs, setSelectedRefs] = useState<string[]>([]);
  const [selection, setSelection] = useState<SelectionQuote | null>(null);
  const [quickMessages, setQuickMessages] = useState<ChatMessage[]>([]);
  const [quickPending, setQuickPending] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [focusToken, setFocusToken] = useState(0);

  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const handledFocusRef = useRef<string | null>(null);
  const quickAbortRef = useRef<AbortController | null>(null);

  const provider = prefs ? getProvider(prefs.provider) ?? PROVIDERS[0]! : null;

  /* ---------------------------------------------------------------- */
  /* Preferences, key state and marks                                  */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;
    loadPrefs()
      .then((loaded) => {
        if (!cancelled) setPrefs(loaded);
      })
      .catch(() => {
        if (!cancelled) setPrefs(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Hosted Ask needs the same-origin gateway. Tracking the browser's offline
  // state lets the composer answer with one sentence before starting a task
  // that cannot reach the server; reading and stored notes keep working.
  useEffect(() => {
    if (!hosted || typeof window === 'undefined') return undefined;
    const sync = () => setOffline(window.navigator.onLine === false);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, [hosted]);

  // A book switch is a new workspace; never carry a draft or chips over.
  useEffect(() => {
    quickAbortRef.current?.abort();
    quickAbortRef.current = null;
    setDraft('');
    setSelectedRefs([]);
    setSelection(null);
    setQuickMessages([]);
    setQuickPending(false);
    setContextOpen(false);
    setNotice(null);
    setConfirmClear(false);
    setFailedSend(null);
    setGroups([]);
  }, [bookId]);

  // A sign-in redirect reloads the page. The stashed goal belongs to this book
  // and is consumed exactly once; it never sends on its own, so the reader
  // still confirms (and may edit) the question after signing in.
  useEffect(() => {
    const pending = takePendingAsk(bookId);
    if (pending) setDraft((current) => current || pending);
  }, [bookId]);

  const checkKey = useCallback(
    async (providerId: string, keyOptional: boolean) => {
      if (hosted) {
        setKeyState('ready');
        return;
      }
      setKeyState('checking');
      const read = await readProviderKey(providerId).catch<KeyRead>(() => ({ state: 'missing' }));
      if (read.state === 'ok') setKeyState('ready');
      else if (read.state === 'unreadable') setKeyState('unreadable');
      else setKeyState(keyOptional ? 'ready' : 'missing');
    },
    [hosted],
  );

  useEffect(() => {
    if (!provider) return;
    void checkKey(provider.id, provider.keyOptional);
  }, [provider, checkKey]);

  const loadMarks = useCallback(
    async (live: () => boolean) => {
      if (!bookId) {
        if (live()) {
          setArtifacts(EMPTY_ARTIFACTS);
          setGroups([]);
          setArtifactsReady(true);
        }
        return;
      }
      try {
        const [rows, groupRows] = await Promise.all([
          loadArtifacts(bookId),
          listGroups(bookId).catch((): NoteGroup[] => []),
        ]);
        if (!live()) return;
        setArtifacts(rows);
        setGroups(groupRows);
        setArtifactsReady(true);
      } catch {
        if (live()) {
          setArtifacts(EMPTY_ARTIFACTS);
          setGroups([]);
          setArtifactsReady(true);
        }
      }
    },
    [bookId],
  );

  useEffect(() => {
    let cancelled = false;
    setArtifactsReady(false);
    setArtifacts(EMPTY_ARTIFACTS);
    setGroups([]);
    void loadMarks(() => !cancelled);

    const off = onArtifactsChanged((detail) => {
      if (detail.bookId && detail.bookId !== bookId) return;
      void loadMarks(() => !cancelled);
    });

    return () => {
      cancelled = true;
      off();
    };
  }, [bookId, loadMarks]);

  /* ---------------------------------------------------------------- */
  /* Timeline                                                          */
  /* ---------------------------------------------------------------- */

  const timeline = useMemo(() => {
    const loadedTaskIds = new Set(agent.tasks.map((task) => task.id));
    const items: AskTimelineItem[] = [];

    for (const task of agent.tasks) {
      items.push({
        kind: 'task',
        key: `task:${task.id}`,
        createdAt: task.createdAt,
        task,
      });
    }

    const seenMessages = new Set<string>();
    for (const message of [...agent.messages, ...quickMessages]) {
      if (seenMessages.has(message.id)) continue;
      seenMessages.add(message.id);
      if (message.role === 'system') continue;
      // The task card owns its goal and final answer. A task row that fell out
      // of the 20-task window is no longer loaded, so its message falls back to
      // a bubble instead of disappearing.
      if (message.taskId && loadedTaskIds.has(message.taskId)) continue;
      items.push({
        kind: 'message',
        key: `message:${message.id}`,
        createdAt: message.createdAt,
        message,
      });
    }

    items.sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.key.localeCompare(right.key),
    );
    return items;
  }, [agent.messages, agent.tasks, quickMessages]);

  const finishedCount = agent.tasks.filter(
    (task) =>
      task.status === 'done' || task.status === 'error' || task.status === 'cancelled',
  ).length;

  const runningTask =
    agent.tasks.find(
      (task) => task.status === 'running' || task.status === 'planning',
    ) ?? null;
  // The runner is global; another book's resumed task must not put a Stop
  // button on this book's composer. Only trust the active id when its row is
  // one of this book's loaded tasks.
  const activeIsMine =
    agent.activeId !== null && agent.tasks.some((task) => task.id === agent.activeId);
  const stopTarget = activeIsMine ? agent.activeId : runningTask?.id ?? null;
  const running = stopTarget !== null;
  const queuedCount = agent.queuedIds.filter((id) =>
    agent.tasks.some((task) => task.id === id),
  ).length;

  const knownRefs = useMemo(
    () =>
      new Set([
        ...artifacts.bookmarks.map((bookmark) => bookmark.id),
        ...artifacts.notes.map((note) => note.id),
      ]),
    [artifacts],
  );

  const sendRefs = useMemo(
    () => selectedRefs.filter((ref) => knownRefs.has(ref)),
    [selectedRefs, knownRefs],
  );

  /**
   * The group chips are derived from the goal text, never from a second list:
   * the same `@slug` grammar the runner resolves drives what the row shows.
   * An unknown slug stays visible as a muted chip instead of failing a send.
   */
  const groupChips = useMemo<GroupChipInfo[]>(() => {
    const slugs = parseGroupMentions(draft);
    if (slugs.length === 0) return [];

    const bySlug = new Map(
      groups.map((group): [string, NoteGroup] => [group.slug, group]),
    );
    const noteCounts = new Map<string, number>();
    for (const note of artifacts.notes) {
      const groupId = typeof note.groupId === 'string' ? note.groupId.trim() : '';
      if (!groupId) continue;
      noteCounts.set(groupId, (noteCounts.get(groupId) ?? 0) + 1);
    }

    return slugs.map((slug): GroupChipInfo => {
      const group = bySlug.get(slug);
      if (!group) return { slug, name: '', noteCount: 0, known: false };
      return {
        slug,
        name: group.name,
        noteCount: noteCounts.get(group.id) ?? 0,
        ...(group.system === true ? { system: true } : {}),
        known: true,
      };
    });
  }, [draft, groups, artifacts.notes]);

  const selectedGroupSlugs = useMemo(
    () => groupChips.filter((chip) => chip.known).map((chip) => chip.slug),
    [groupChips],
  );

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  /** Clear the transient store only when it still holds the quote we sent. */
  const clearSentQuote = useCallback((quote?: SelectionQuote | null) => {
    if (!quote) return;
    const stored = getActiveSelection()?.quote ?? null;
    if (stored && selectionKey(stored) === selectionKey(quote)) {
      clearActiveSelection();
    }
  }, []);

  /**
   * Hosted Ask is account-only. The check runs at the ask action, never at
   * mount, so the book, notes and every local surface stay usable signed out.
   * A build without Supabase, or a BYOK build, is always allowed.
   *
   * The goal is stashed before the sheet opens so the OAuth/magic-link reload
   * returns it to the composer. A signed-in free reader is allowed through:
   * `consume_quota` at the gateway is the authority that spends the day.
   */
  const askAllowed = useCallback(
    async (goal: string): Promise<boolean> => {
      if (!hosted) return true;

      const state = await ensureAuthReady();
      const decision = chatGate({
        configured: state.configured,
        signedIn: Boolean(state.user),
        pro: isPro,
      });

      if (decision.action === 'sign-in') {
        stashPendingAsk(bookId, goal);
        requestSignIn({
          reason: 'ask',
          returnTo: `${window.location.pathname}${window.location.search}`,
        });
        return false;
      }

      return true;
    },
    [bookId, hosted, isPro],
  );

  const startGoal = useCallback(
    async (
      goal: string,
      refs: readonly string[],
      quote?: SelectionQuote | null,
    ) => {
      if (!(await askAllowed(goal))) return null;

      const task = await agent.send(goal, refs, quote ?? undefined);
      if (task) {
        clearPendingAsk(bookId);
        setFailedSend(null);
        setDraft('');
        setSelectedRefs([]);
        if (quote) {
          setSelection(null);
          clearSentQuote(quote);
        }
        setContextOpen(false);
      } else {
        // Keep the exact goal so the Retry next to the error can resend it
        // without making the reader retype anything.
        setFailedSend({ goal, refs: [...refs], quote: quote ?? null });
      }
      return task;
    },
    [agent.send, askAllowed, bookId, clearSentQuote],
  );

  /**
   * Persist one quick exchange as two normal chat rows. The quote and the
   * `quick` marker are optional metadata on the frozen `ChatMessage`; a
   * failed write falls back to an in-memory row so the answer stays visible.
   */
  const appendQuickExchange = useCallback(
    async (
      goal: string,
      quote: SelectionQuote | null,
      result: QuickResult,
      translate: Translate,
    ): Promise<ChatMessage[]> => {
      const threadId = threadIdFor(bookId);
      const now = Date.now();
      const content = quickAnswerContent(result, translate);
      const selectionPatch = quote ? { selection: quote } : {};
      const quickPatch: Pick<ChatMessage, 'quick'> = {
        quick: { kind: result.kind, latencyMs: result.latencyMs },
      };

      const userRow = await appendUserMessage(bookId, goal).catch(() => null);
      const userMessage: ChatMessage = userRow
        ? await writeMessageMeta(userRow, selectionPatch)
        : {
            id: localMessageId(),
            threadId,
            role: 'user',
            content: goal,
            ...selectionPatch,
            createdAt: now,
          };

      const assistantRow = await appendAssistantMessage(bookId, content).catch(() => null);
      const assistantMessage: ChatMessage = assistantRow
        ? await writeMessageMeta(assistantRow, quickPatch)
        : {
            id: localMessageId(),
            threadId,
            role: 'assistant',
            content,
            ...quickPatch,
            createdAt: now + 1,
          };

      return [userMessage, assistantMessage];
    },
    [bookId],
  );

  const submit = async (text: string): Promise<void> => {
    const goal = text.trim();
    if (!goal) return;
    agent.clearSendError();

    // A hosted build has no local key or provider to fall back on. Do not start
    // a task that can only fail on the gateway: show the same one sentence the
    // task card would show, and leave the reader free to keep reading. This
    // precedes the account gate so an offline reader is not sent to a sign-in
    // sheet that cannot reach the network either.
    if (hosted && offline) {
      setNotice(t('ask.hostedOffline'));
      return;
    }

    // Hosted Ask is account-only. Gate at the ask action, never at mount: the
    // book, notes, bookmarks and import stay usable signed out, and the draft
    // is kept while the shell opens the sign-in sheet. A build without
    // Supabase skips this branch entirely.
    if (!(await askAllowed(goal))) return;

    // Before a task exists, check whether this is one short word/phrase the
    // fast engine can answer. A match never reaches the planner; a miss (or a
    // failed call) falls back to the agent with the original goal, exactly once.
    const intent = classifyQuickIntent(goal, Boolean(selection));
    if (intent) {
      const phrase = (intent.text ?? selection?.text ?? '').trim();
      if (phrase) {
        quickAbortRef.current?.abort();
        const controller = new AbortController();
        quickAbortRef.current = controller;
        setQuickPending(true);

        try {
          const result = await runQuickAction({
            kind: intent.kind,
            text: phrase,
            ...(selection?.context ? { context: selection.context } : {}),
            targetLang: intent.targetLang,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;

          const rows = await appendQuickExchange(goal, selection, result, t);
          if (controller.signal.aborted) return;
          clearPendingAsk(bookId);
          setQuickMessages((current) => [...current, ...rows].slice(-50));
          setDraft('');
          setSelectedRefs([]);
          setContextOpen(false);
          setSelection(null);
          clearSentQuote(selection);
          return;
        } catch {
          if (controller.signal.aborted) return;
          // Fall through to the agent below; no quick row was written.
        } finally {
          if (quickAbortRef.current === controller) quickAbortRef.current = null;
          setQuickPending(false);
        }
      }
    }

    await startGoal(goal, sendRefs, selection);
  };

  const removeSelection = () => {
    clearSentQuote(selection);
    setSelection(null);
  };

  const removeRef = (id: string) => {
    setSelectedRefs((current) => current.filter((ref) => ref !== id));
  };

  const removeGroupChip = (slug: string) => {
    setDraft((current) => removeGroupMention(current, slug));
    setFocusToken((value) => value + 1);
  };

  const toggleClear = () => {
    if (finishedCount === 0) return;
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    void (async () => {
      try {
        const count = await agent.clearFinished();
        setNotice(
          count === 1
            ? t('ask.clearedOne')
            : count > 1
              ? t('ask.clearedMany', { count })
              : null,
        );
      } catch (error) {
        setNotice(errorMessage(error, t('ask.clearFailed')));
      }
    })();
  };

  const closeSettings = () => {
    setSettingsOpen(false);
    if (provider) void checkKey(provider.id, provider.keyOptional);
    requestAnimationFrame(() => settingsButtonRef.current?.focus());
  };

  const changePrefs = (next: ChatPrefs) => {
    setPrefs(next);
    void savePrefs(next);
  };

  const openSettings = () => {
    if (!prefs) return;
    setSettingsOpen(true);
  };

  useEffect(() => {
    if (!confirmClear) return undefined;
    const timer = window.setTimeout(() => setConfirmClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Leaving the rail cancels a fast call that has not answered yet.
  useEffect(
    () => () => {
      quickAbortRef.current?.abort();
      quickAbortRef.current = null;
    },
    [],
  );

  /* ---------------------------------------------------------------- */
  /* Cross-surface focus                                               */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (!focus || focus.view !== 'ask') {
      handledFocusRef.current = null;
      return;
    }

    const selectionPart = focus.selection ? selectionKey(focus.selection) : '';
    const key = `${focus.id ?? ''}|${focus.intent ?? ''}|${selectionPart}`;
    if (handledFocusRef.current === key) return;

    const clear = () => clearRailFocus();

    // The selection hand-off needs no loaded rows: show the chip and move the
    // caret immediately, even while the thread is still opening. It never
    // sends. "Open in Ask" (from the result card) also prefills a goal.
    if (focus.intent === 'selection-quote' || focus.intent === 'selection-quote-ask') {
      handledFocusRef.current = key;
      const stored = getActiveSelection()?.quote ?? null;
      const quote = focus.selection ?? stored;
      if (quote) {
        setSelection(quote);
        if (focus.intent === 'selection-quote-ask') {
          setDraft(t('ask.goalSelectionAsk', { text: normalizeContext(quote.text, 180) }));
        }
      }
      // Clear only the quote this hand-off consumed; a newer selection made
      // while the rail was opening must survive for the next hand-off.
      if (stored && (!quote || selectionKey(stored) === selectionKey(quote))) {
        clearActiveSelection();
      }
      setFocusToken((value) => value + 1);
      clear();
      return;
    }

    if (agent.loading || !artifactsReady) return;
    handledFocusRef.current = key;

    const raw = typeof focus.id === 'string' ? focus.id.trim() : '';
    const refs = raw
      ? [...new Set(raw.split(',').map((id) => id.trim()).filter(Boolean))]
      : [];

    // Vocabulary review is a group mention, not a note quiz. Both intents
    // only prefill: the reader confirms (and may edit) the goal before send.
    if (focus.intent === VOCABULARY_REVIEW_INTENT) {
      setSelectedRefs([]);
      setDraft(t('notes.vocabularyReviewGoal'));
      setFocusToken((value) => value + 1);
      clear();
      return;
    }

    if (focus.intent === VOCABULARY_WORD_REVIEW_INTENT) {
      const target = refs[0] ? resolveArtifactRef(refs[0], artifacts) : null;
      const word =
        target?.kind === 'note'
          ? parseVocabularyBody(target.note.body)?.word ?? ''
          : '';

      setSelectedRefs([]);
      if (word) {
        setDraft(
          t('notes.vocabularyWordReviewGoal', { word: clipText(word, 80) }),
        );
      } else {
        // The captured note is gone; the group review still has a purpose.
        setDraft(t('notes.vocabularyReviewGoal'));
        setNotice(t('ask.vocabularyWordMissing'));
      }
      setFocusToken((value) => value + 1);
      clear();
      return;
    }

    if (focus.intent === 'explain-passage') {
      const target = refs[0] ? resolveArtifactRef(refs[0], artifacts) : null;
      if (target && refs[0]) {
        const place = artifactRefLabel(refs[0], target);
        void agent.send(t('ask.goalExplainPlace', { place }), [target.id]);
        clear();
        return;
      }

      // No usable ref: keep the missing mark visible as a chip and let the
      // reader send (or edit) the prefilled goal themselves.
      setSelectedRefs(refs);
      setDraft(t('ask.goalExplainSelected'));
      setFocusToken((value) => value + 1);
      clear();
      return;
    }

    if (focus.intent === 'quiz-notes') {
      const noteIds = refs.filter((id) => {
        const resolved = resolveArtifactRef(id, artifacts);
        return resolved?.kind === 'note';
      });

      if (noteIds.length > 0) {
        void agent.send(t('ask.goalQuizNotes'), noteIds);
        clear();
        return;
      }

      setSelectedRefs(refs);
      setDraft(t('ask.goalQuizNotes'));
      setFocusToken((value) => value + 1);
      clear();
      return;
    }

    // No intent: prefill instead of sending.
    setSelectedRefs(refs);
    if (refs.length === 1 && refs[0]) {
      const target = resolveArtifactRef(refs[0], artifacts);
      if (target) {
        setDraft(
          t('ask.goalExplainPlace', {
            place: artifactRefLabel(refs[0], target),
          }),
        );
      } else {
        setDraft(t('ask.goalExplainSelected'));
      }
    }
    setFocusToken((value) => value + 1);
    clear();
  }, [focus, agent.loading, agent.send, artifacts, artifactsReady, t]);

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  if (!bookId) {
    return (
      <section
        className="ask"
        data-view="ask"
        data-ai-mode={ai.mode}
        data-ask-hosted={hosted ? 'true' : 'false'}
        data-ask-ready={keyState === 'ready' ? 'true' : 'false'}
        aria-labelledby={titleId}
      >
        <header className="ask__head">
          <div className="ask__heading">
            <h3 className="ask__title" id={titleId}>
              {t('ask.title')}
            </h3>
          </div>
        </header>
        <div className="ask__dock">
          <Composer
            value=""
            onChange={() => undefined}
            onSend={() => undefined}
            onStop={() => undefined}
            running={false}
            queuedCount={0}
            disabled
            disabledReason={t('ask.noBook')}
            focusToken={0}
          />
        </div>
      </section>
    );
  }

  return (
    <section
      className="ask"
      data-view="ask"
      data-ai-mode={ai.mode}
      data-ask-hosted={hosted ? 'true' : 'false'}
      data-ask-ready={keyState === 'ready' ? 'true' : 'false'}
      data-ask-key-state={keyState}
      data-ask-plan={planLoading ? 'loading' : entitlement.plan}
      data-ask-plan-status={entitlement.status}
      aria-labelledby={titleId}
    >
      <header className="ask__head">
        <div className="ask__heading">
          <h3 className="ask__title" id={titleId}>
            {t('ask.title')}
          </h3>
          <p className="ask__book" title={book.title}>
            {book.title}
          </p>
        </div>
        <div className="ask__actions">
          {hosted ? (
            <span
              className="ask-badge"
              title={t('ask.hostedBadgeTitle')}
              data-ask-hosted-badge="true"
            >
              {t('ask.hostedBadge')}
            </span>
          ) : null}
          <button
            type="button"
            className={`ask-icon${confirmClear ? ' is-confirming' : ''}`}
            onClick={toggleClear}
            disabled={finishedCount === 0}
            aria-label={
              confirmClear ? t('ask.clearFinishedConfirm') : t('ask.clearFinished')
            }
            title={confirmClear ? t('ask.clearFinishedConfirm') : t('ask.clearFinished')}
          >
            <TrashIcon size={15} />
          </button>
          <button
            ref={settingsButtonRef}
            type="button"
            className="ask-icon"
            onClick={openSettings}
            disabled={!prefs}
            data-ask-settings-mode={hosted ? 'hosted' : 'byok'}
            aria-label={t('ask.settings')}
            title={t('ask.settings')}
          >
            <GearIcon size={16} />
          </button>
        </div>
      </header>

      {notice ? (
        <p className="ask-notice" role="status" data-ask-notice="true">
          {notice}
        </p>
      ) : null}

      {planNotice ? (
        <p
          className="ask-notice"
          role="status"
          data-ask-plan-notice={planNotice}
        >
          {t(
            planNotice === 'past-due'
              ? 'plans.pastDueAskNotice'
              : 'plans.endedAskNotice',
          )}
        </p>
      ) : null}

      <div className="ask__timeline">
        <MessageList
          items={timeline}
          loading={agent.loading}
          renderTask={(task) => (
            <AgentTaskCard
              task={task}
              streams={agent.streams}
              savedProposals={agent.savedProposals}
              dismissedProposals={agent.dismissedProposals}
              onCancel={(id) => void agent.cancel(id)}
              onRetry={(taskId, stepId) => void agent.retry(taskId, stepId)}
              onContinue={(taskId) => void runTask(taskId)}
              onSaveProposed={agent.saveProposedNote}
              onDismissProposed={agent.dismissProposedNote}
              showTimings={prefs?.showTimings ?? false}
            />
          )}
        />

        {!agent.loading && timeline.length === 0 ? (
          <div className="ask-empty" data-ask-empty="true">
            <p className="ask-empty__line">
              {hosted ? t('ask.hostedEmptyLine') : t('ask.emptyLine')}
            </p>
            <div className="ask-empty__suggestions">
              <button
                type="button"
                className="ask-suggestion"
                onClick={() => void startGoal(t('ask.suggestionChapterGoal'), [])}
              >
                {t('ask.suggestionChapter')}
              </button>
              <button
                type="button"
                className="ask-suggestion"
                onClick={() =>
                  void startGoal(
                    t('ask.suggestionQuizGoal'),
                    artifacts.notes.slice(0, 32).map((note) => note.id),
                  )
                }
                disabled={artifacts.notes.length === 0}
                title={
                  artifacts.notes.length === 0 ? t('ask.quizNoNotes') : undefined
                }
              >
                {t('ask.suggestionQuiz')}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <ContextPicker
        open={contextOpen}
        bookId={bookId}
        selected={selectedRefs}
        selectedGroups={selectedGroupSlugs}
        onClose={() => setContextOpen(false)}
        onDone={(refs, pickedGroups, knownSlugs) => {
          setSelectedRefs(refs);
          setDraft((current) => syncGroupMentions(current, knownSlugs, pickedGroups));
          setContextOpen(false);
          setFocusToken((value) => value + 1);
        }}
      />

      <div className="ask__dock">
        <ContextChips
          refs={selectedRefs}
          bookmarks={artifacts.bookmarks}
          notes={artifacts.notes}
          selection={selection}
          groups={groupChips}
          onRemove={removeRef}
          onRemoveSelection={removeSelection}
          onRemoveGroup={removeGroupChip}
          onAdd={() => setContextOpen(true)}
        />

        {quickPending ? (
          <p className="ask-status" role="status">
            {t('ask.quickThinking')}
          </p>
        ) : null}

        {!hosted && (keyState === 'missing' || keyState === 'unreadable') ? (
          <div className="ask-provider">
            <p>{t('ask.providerMissing')}</p>
            <button type="button" className="ask-btn" onClick={openSettings}>
              {t('ask.connectProvider')}
            </button>
          </div>
        ) : null}

        {hosted ? <UsageMeter kind="chat" variant="ask" /> : null}

        <Composer
          value={draft}
          onChange={(value) => {
            setDraft(value);
            setFailedSend(null);
            agent.clearSendError();
          }}
          onSend={submit}
          onStop={() => {
            if (stopTarget) void agent.cancel(stopTarget);
          }}
          running={running}
          queuedCount={queuedCount}
          placeholder={hosted ? t('ask.hostedPlaceholder') : undefined}
          hintSuffix={
            groups.length > 0 && groupChips.length === 0 ? t('ask.groupHint') : undefined
          }
          focusToken={focusToken}
        />

        {agent.sendError ? (
          <p className="ask-error" role="alert" data-ask-error="send">
            {agent.sendError}
            {failedSend ? (
              <>
                {' '}
                <button
                  type="button"
                  className="ask-link"
                  data-ask-error-action="retry"
                  onClick={() =>
                    void startGoal(failedSend.goal, failedSend.refs, failedSend.quote)
                  }
                >
                  {t('common.retry')}
                </button>
              </>
            ) : null}
          </p>
        ) : null}
      </div>

      {settingsOpen && prefs ? (
        <SettingsSheet
          prefs={prefs}
          onPrefsChange={changePrefs}
          onKeysChanged={() => {
            if (provider) void checkKey(provider.id, provider.keyOptional);
          }}
          onClose={closeSettings}
        />
      ) : null}
    </section>
  );
}
