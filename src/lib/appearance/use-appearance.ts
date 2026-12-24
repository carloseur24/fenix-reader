/**
 * Appearance controller for the panel.
 *
 * Responsibilities:
 *  - read the persisted value once per book (per-book override → global →
 *    DEFAULT) before any control renders;
 *  - apply typography through the frozen ReaderHandle as soon as one exists,
 *    and again whenever it changes;
 *  - write changes to `settings['appearance:<id>']` while a book is open, or to
 *    `settings['appearance']` when it is not;
 *  - apply/persist the chrome-wide theme and notify the rendition.
 *
 * A compare session passes `{ compare: true }`. Compare deliberately resolves
 * and writes the GLOBAL appearance, ignoring per-book overrides: a single `Aa`
 * panel then restyles every pane, so two books with different stored overrides
 * cannot disagree on screen.
 *
 * The panel renders no controls while `appearance` is null, so a stored value
 * can never flash as DEFAULT_APPEARANCE first. The reader iframe is Phase 3's
 * paint; this hook applies the persisted row as soon as the handle is
 * published, and Phase 3 reuses that CSS for every section it renders.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MessageKey } from '../../i18n';
import type { Appearance, ReaderHandle, ThemeId } from '../contracts';
import { useOptionalReaderHandle } from './reader-handle';
import { appearancesEqual, withAppearancePatch } from './resolve';
import {
  GLOBAL_APPEARANCE_KEY,
  appearanceKey,
  clearBookAppearance,
  readCachedAppearance,
  resolveAppearance,
  saveBookAppearance,
  saveGlobalAppearance,
  subscribeAppearance,
  type AppearanceSource,
} from './settings';
import { applyTheme, readTheme } from './theme';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface AppearanceController {
  /** Null until the stored value has been read; controls wait for it. */
  appearance: Appearance | null;
  /** Global chrome theme (localStorage, not part of Appearance). */
  theme: ThemeId;
  /** Where the current typography came from. */
  source: AppearanceSource | null;
  /** True while a settings write is in flight. */
  saving: boolean;
  /** One actionable sentence key when persistence fails. */
  error: MessageKey | null;
  setTheme(theme: ThemeId): void;
  update(patch: Partial<Appearance>): void;
  /** Promote the current typography to the global default and drop the override. */
  useForAllBooks(): void;
}

interface ResolvedState {
  appearance: Appearance;
  source: AppearanceSource;
}

export interface AppearanceOptions {
  /**
   * Compare mode: resolve and write the global appearance only, so every pane
   * shares one value. Any per-book override is intentionally ignored.
   */
  compare?: boolean;
}

export function useAppearance(
  bookId?: string,
  options?: AppearanceOptions,
): AppearanceController {
  const handle: ReaderHandle | null = useOptionalReaderHandle();

  // Settings helpers treat a falsy id as "no per-book scope": `null` therefore
  // means the global key everywhere below, with no new storage helper needed.
  const scopeId = options?.compare ? null : bookId;

  const [resolved, setResolved] = useState<ResolvedState | null>(() =>
    readCachedAppearance(scopeId),
  );
  const [theme, setThemeState] = useState<ThemeId>(() => readTheme());
  const [error, setError] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState(false);

  const resolvedRef = useRef<ResolvedState | null>(resolved);
  const aliveRef = useRef(true);
  const pendingWrites = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Load before the controls paint. The synchronous cache (when present) is
  // already in state; IDB reconciles it. On a first visit there is no cache, so
  // `resolved` stays null and controls wait instead of flashing defaults.
  useEffect(() => {
    let cancelled = false;

    // Paint the last persisted value immediately (from the localStorage
    // mirror), then reconcile with IndexedDB. On a first visit there is no
    // cache, so controls stay hidden until the real row arrives — never a
    // default flash.
    const cached = readCachedAppearance(scopeId);
    resolvedRef.current = cached;
    setResolved(cached);
    setError(null);

    void resolveAppearance(scopeId).then((next) => {
      if (cancelled) return;
      resolvedRef.current = next;
      setResolved(next);
    });

    return () => {
      cancelled = true;
    };
  }, [scopeId]);

  // A second controller can write the same row (the top-bar text-size slider).
  // Reconcile its write here so the panel and the reader never disagree.
  useEffect(() => {
    const key = appearanceKey(scopeId);
    return subscribeAppearance((change) => {
      if (change.key === key && change.appearance) {
        const next: ResolvedState = {
          appearance: change.appearance,
          source: scopeId ? 'book' : 'global',
        };
        resolvedRef.current = next;
        setResolved(next);
        return;
      }
      if (change.appearance === null) {
        if (change.key !== key) return;
        void resolveAppearance(scopeId).then((next) => {
          if (!aliveRef.current) return;
          resolvedRef.current = next;
          setResolved(next);
        });
        return;
      }
      // A global write only reaches a book that has no override of its own.
      if (change.key === GLOBAL_APPEARANCE_KEY && resolvedRef.current?.source !== 'book') {
        const next: ResolvedState = { appearance: change.appearance, source: 'global' };
        resolvedRef.current = next;
        setResolved(next);
      }
    });
  }, [scopeId]);

  // Apply typography through the reader boundary. Re-runs when the engine
  // publishes its handle, which is how settings reach a reader that mounted
  // after the panel.
  useIsomorphicLayoutEffect(() => {
    if (!resolved || !handle) return;
    handle.applyAppearance(resolved.appearance);
  }, [resolved, handle]);

  // Re-announce the theme when a rendition becomes available. Phase 3 may
  // subscribe after this island mounted; applyTheme is idempotent and only
  // notifies when persist is false.
  useIsomorphicLayoutEffect(() => {
    if (!handle) return;
    applyTheme(theme, { persist: false });
  }, [handle, theme]);

  const beginWrite = useCallback(() => {
    pendingWrites.current += 1;
    if (pendingWrites.current === 1) setSaving(true);
  }, []);

  const endWrite = useCallback(() => {
    pendingWrites.current = Math.max(0, pendingWrites.current - 1);
    if (pendingWrites.current === 0 && aliveRef.current) setSaving(false);
  }, []);

  const persist = useCallback(
    async (next: Appearance, scope: AppearanceSource) => {
      if (scope === 'default') return;
      beginWrite();
      try {
        if (scope === 'book' && scopeId) {
          await saveBookAppearance(scopeId, next);
        } else {
          await saveGlobalAppearance(next);
        }
        if (aliveRef.current) setError(null);
      } catch (writeError) {
        console.warn('[reading-room] Could not save appearance.', writeError);
        if (aliveRef.current) {
          setError('appearance.saveFailed');
        }
      } finally {
        endWrite();
      }
    },
    [beginWrite, endWrite, scopeId],
  );

  const update = useCallback(
    (patch: Partial<Appearance>) => {
      const current = resolvedRef.current;
      if (!current) return;

      const nextAppearance = withAppearancePatch(current.appearance, patch);
      if (appearancesEqual(nextAppearance, current.appearance)) return;

      const scope: AppearanceSource = scopeId ? 'book' : 'global';
      const next: ResolvedState = { appearance: nextAppearance, source: scope };
      resolvedRef.current = next;
      setResolved(next);
      void persist(nextAppearance, scope);
    },
    [persist, scopeId],
  );

  const setTheme = useCallback(
    (next: ThemeId) => {
      const applied = applyTheme(next);
      setThemeState(applied);

      // Nudge the reader to repaint its palette. Phase 3's applyAppearance
      // re-reads the app tokens, so a theme click reaches the open section as
      // well as the chrome. Harmless when the handle is null (PDF, loading).
      const current = resolvedRef.current;
      if (handle && current) handle.applyAppearance(current.appearance);
    },
    [handle],
  );

  const useForAllBooks = useCallback(() => {
    const current = resolvedRef.current;
    if (!current) return;

    beginWrite();
    void (async () => {
      try {
        await saveGlobalAppearance(current.appearance);
        if (bookId) await clearBookAppearance(bookId);

        const next: ResolvedState = { appearance: current.appearance, source: 'global' };
        resolvedRef.current = next;
        if (aliveRef.current) {
          setResolved(next);
          setError(null);
        }
      } catch (writeError) {
        console.warn('[reading-room] Could not save the global appearance.', writeError);
        if (aliveRef.current) {
          setError('appearance.saveDefaultFailed');
        }
      } finally {
        endWrite();
      }
    })();
  }, [beginWrite, bookId, endWrite]);

  return {
    appearance: resolved?.appearance ?? null,
    theme,
    source: resolved?.source ?? null,
    saving,
    error,
    setTheme,
    update,
    useForAllBooks,
  };
}
