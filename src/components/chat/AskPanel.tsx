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
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Bookmark, BookRecord, Note } from '../../lib/contracts';
import {
  artifactRefLabel,
  errorMessage,
  loadArtifacts,
  resolveArtifactRef,
} from '../../lib/artifacts';
import { readProviderKey, type KeyRead } from '../../lib/byok/keys';
import { loadPrefs, savePrefs, type ChatPrefs } from '../../lib/byok/prefs';
import { getProvider, PROVIDERS } from '../../lib/byok/providers';
import { run as runTask } from '../../lib/agent';
import { useT } from '../../i18n';
import { clearRailFocus, type RailFocus } from '../chrome/rail-store';
import AgentTaskCard from './AgentTaskCard';
import Composer from './Composer';
import ContextChips from './ContextChips';
import ContextPicker from './ContextPicker';
import MessageList, { type AskTimelineItem } from './MessageList';
import SettingsSheet from './SettingsSheet';
import { GearIcon, TrashIcon } from './icons';
import { onArtifactsChanged } from './bridge/events';
import { useAgent } from './useAgent';
import './ask.css';

type KeyState = 'checking' | 'ready' | 'missing' | 'unreadable';

interface ArtifactRows {
  bookmarks: Bookmark[];
  notes: Note[];
}

const EMPTY_ARTIFACTS: ArtifactRows = { bookmarks: [], notes: [] };

interface Props {
  book: BookRecord;
  focus: RailFocus | null;
}

export default function AskPanel({ book, focus }: Props) {
  const { t } = useT();
  const titleId = useId();

  const bookId = book?.id ?? '';
  const agent = useAgent(bookId);

  const [prefs, setPrefs] = useState<ChatPrefs | null>(null);
  const [keyState, setKeyState] = useState<KeyState>('checking');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [artifacts, setArtifacts] = useState<ArtifactRows>(EMPTY_ARTIFACTS);
  const [artifactsReady, setArtifactsReady] = useState(false);

  const [draft, setDraft] = useState('');
  const [selectedRefs, setSelectedRefs] = useState<string[]>([]);
  const [contextOpen, setContextOpen] = useState(false);
  const [focusToken, setFocusToken] = useState(0);

  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const handledFocusRef = useRef<string | null>(null);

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

  // A book switch is a new workspace; never carry a draft or chips over.
  useEffect(() => {
    setDraft('');
    setSelectedRefs([]);
    setContextOpen(false);
    setNotice(null);
    setConfirmClear(false);
  }, [bookId]);

  const checkKey = useCallback(async (providerId: string, keyOptional: boolean) => {
    setKeyState('checking');
    const read = await readProviderKey(providerId).catch<KeyRead>(() => ({ state: 'missing' }));
    if (read.state === 'ok') setKeyState('ready');
    else if (read.state === 'unreadable') setKeyState('unreadable');
    else setKeyState(keyOptional ? 'ready' : 'missing');
  }, []);

  useEffect(() => {
    if (!provider) return;
    void checkKey(provider.id, provider.keyOptional);
  }, [provider, checkKey]);

  const loadMarks = useCallback(
    async (live: () => boolean) => {
      if (!bookId) {
        if (live()) {
          setArtifacts(EMPTY_ARTIFACTS);
          setArtifactsReady(true);
        }
        return;
      }
      try {
        const rows = await loadArtifacts(bookId);
        if (!live()) return;
        setArtifacts(rows);
        setArtifactsReady(true);
      } catch {
        if (live()) {
          setArtifacts(EMPTY_ARTIFACTS);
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

    for (const message of agent.messages) {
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
  }, [agent.messages, agent.tasks]);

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

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  const startGoal = useCallback(
    async (goal: string, refs: readonly string[]) => {
      const task = await agent.send(goal, refs);
      if (task) {
        setDraft('');
        setSelectedRefs([]);
        setContextOpen(false);
      }
      return task;
    },
    [agent.send],
  );

  const submit = async (text: string): Promise<void> => {
    await startGoal(text, sendRefs);
  };

  const removeRef = (id: string) => {
    setSelectedRefs((current) => current.filter((ref) => ref !== id));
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

  /* ---------------------------------------------------------------- */
  /* Cross-surface focus                                               */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (!focus || focus.view !== 'ask') {
      handledFocusRef.current = null;
      return;
    }
    if (agent.loading || !artifactsReady) return;

    const key = `${focus.id ?? ''}|${focus.intent ?? ''}`;
    if (handledFocusRef.current === key) return;
    handledFocusRef.current = key;

    const raw = typeof focus.id === 'string' ? focus.id.trim() : '';
    const refs = raw
      ? [...new Set(raw.split(',').map((id) => id.trim()).filter(Boolean))]
      : [];

    const clear = () => clearRailFocus();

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
      <section className="ask" data-view="ask" aria-labelledby={titleId}>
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
    <section className="ask" data-view="ask" aria-labelledby={titleId}>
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
            aria-label={t('ask.settings')}
            title={t('ask.settings')}
          >
            <GearIcon size={16} />
          </button>
        </div>
      </header>

      {notice ? (
        <p className="ask-notice" role="status">
          {notice}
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
          <div className="ask-empty">
            <p className="ask-empty__line">{t('ask.emptyLine')}</p>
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
        onClose={() => setContextOpen(false)}
        onDone={(refs) => {
          setSelectedRefs(refs);
          setContextOpen(false);
          setFocusToken((value) => value + 1);
        }}
      />

      <div className="ask__dock">
        <ContextChips
          refs={selectedRefs}
          bookmarks={artifacts.bookmarks}
          notes={artifacts.notes}
          onRemove={removeRef}
          onAdd={() => setContextOpen(true)}
        />

        {keyState === 'missing' || keyState === 'unreadable' ? (
          <div className="ask-provider">
            <p>{t('ask.providerMissing')}</p>
            <button type="button" className="ask-btn" onClick={openSettings}>
              {t('ask.connectProvider')}
            </button>
          </div>
        ) : null}

        <Composer
          value={draft}
          onChange={(value) => {
            setDraft(value);
            agent.clearSendError();
          }}
          onSend={submit}
          onStop={() => {
            if (stopTarget) void agent.cancel(stopTarget);
          }}
          running={running}
          queuedCount={queuedCount}
          focusToken={focusToken}
        />

        {agent.sendError ? (
          <p className="ask-error" role="alert">
            {agent.sendError}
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
