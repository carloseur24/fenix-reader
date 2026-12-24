/**
 * Vocabulary capture preferences.
 *
 * One boolean lives in the shared `settings` store under `vocab:autoCapture`.
 * It is on by default: the reader opted into a study surface, and the note is
 * cheap to undo. A missing or corrupt row falls back to the default instead of
 * breaking the selection panel.
 *
 * Saving announces the new value on `window` so an already-mounted selection
 * panel hears a Preferences toggle without a reload.
 *
 * No browser API at module scope.
 */

import { get, put } from '../db';

/** The `settings` store key. */
export const VOCABULARY_AUTO_CAPTURE_SETTING = 'vocab:autoCapture';

/** Fired after a successful save; detail is the saved `VocabularySettings`. */
export const VOCABULARY_SETTINGS_EVENT = 'rr:vocab-settings';

export interface VocabularySettings {
  /** Save each successful Define/Translate as a vocabulary note. */
  autoCapture: boolean;
}

export const DEFAULT_VOCABULARY_SETTINGS: VocabularySettings = { autoCapture: true };

function normalizeSettings(value: unknown): VocabularySettings {
  if (typeof value === 'boolean') return { autoCapture: value };
  if (value && typeof value === 'object') {
    const autoCapture = (value as { autoCapture?: unknown }).autoCapture;
    if (typeof autoCapture === 'boolean') return { autoCapture };
  }
  return { ...DEFAULT_VOCABULARY_SETTINGS };
}

/** Read the setting; a blocked or corrupt store reads as the default (on). */
export async function loadVocabularySettings(): Promise<VocabularySettings> {
  try {
    const row = await get('settings', VOCABULARY_AUTO_CAPTURE_SETTING);
    if (!row) return { ...DEFAULT_VOCABULARY_SETTINGS };
    return normalizeSettings(row.value);
  } catch {
    return { ...DEFAULT_VOCABULARY_SETTINGS };
  }
}

function announce(settings: VocabularySettings): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(VOCABULARY_SETTINGS_EVENT, { detail: settings }));
}

/** Persist the setting and announce it. Storage failures reject to the caller. */
export async function saveVocabularySettings(
  settings: VocabularySettings,
): Promise<VocabularySettings> {
  const clean: VocabularySettings = { autoCapture: settings.autoCapture === true };
  await put('settings', {
    key: VOCABULARY_AUTO_CAPTURE_SETTING,
    value: clean.autoCapture,
    updatedAt: Date.now(),
  });
  announce(clean);
  return clean;
}

/** Convenience for the Preferences checkbox. */
export async function setVocabularyAutoCapture(
  autoCapture: boolean,
): Promise<VocabularySettings> {
  return saveVocabularySettings({ autoCapture: autoCapture === true });
}

/** Subscribe to saves from another island. Safe during server render. */
export function onVocabularySettingsChanged(
  handler: (settings: VocabularySettings) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail;
    handler(normalizeSettings(detail));
  };

  window.addEventListener(VOCABULARY_SETTINGS_EVENT, listener as EventListener);
  return () => {
    window.removeEventListener(VOCABULARY_SETTINGS_EVENT, listener as EventListener);
  };
}
