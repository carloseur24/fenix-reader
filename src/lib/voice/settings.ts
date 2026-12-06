/**
 * Dictation language: the picker's three languages, the browser default, and
 * the `settings['dictationLang']` row.
 *
 * The recognizer's `lang` is a BCP-47 tag. The saved value is a plain string
 * inside `SettingRecord.value` — no bespoke shape, no second store — so Phase 13
 * can assert the row directly.
 *
 * No browser API at module scope.
 */

import type { MessageKey, Vars } from '../../i18n';
import { get, put, type SettingRecord } from '../db';

export const DICTATION_LANG_KEY = 'dictationLang';
export const FALLBACK_DICTATION_LANG = 'en-US';

export interface DictationLanguage {
  id: string;
  /** Autonym; never translated. */
  label: string;
  /** Set for the generated "Browser (…)" option instead of a fixed label. */
  labelKey?: MessageKey;
  labelVars?: Vars;
}

/** The three the design promises. Anything else is offered as a browser extra. */
export const DICTATION_LANGUAGES: readonly DictationLanguage[] = [
  { id: 'en-US', label: 'English (US)' },
  { id: 'es-ES', label: 'Español (España)' },
  { id: 'pt-BR', label: 'Português (Brasil)' },
];

const LANG_PATTERN = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;

/** A plausible BCP-47 tag, or ''. Used for both storage and `navigator.language`. */
export function normalizeDictationLang(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return LANG_PATTERN.test(trimmed) ? trimmed : '';
}

/** `navigator.languages[0]` when it is usable, else `navigator.language`, else en-US. */
export function browserDictationLang(): string {
  if (typeof navigator === 'undefined') return FALLBACK_DICTATION_LANG;
  const candidates = Array.isArray(navigator.languages) ? navigator.languages : [];
  for (const candidate of candidates) {
    const normalized = normalizeDictationLang(candidate);
    if (normalized) return normalized;
  }
  return normalizeDictationLang(navigator.language) || FALLBACK_DICTATION_LANG;
}

/**
 * Picker options: the three promised languages plus the active language when the
 * browser default is something else (a German browser must not show a blank
 * select, and must not be silently switched to English).
 */
export function dictationLangOptions(current: string): DictationLanguage[] {
  const options = [...DICTATION_LANGUAGES];
  const normalized = normalizeDictationLang(current);
  if (normalized && !options.some((option) => option.id === normalized)) {
    return [
      {
        id: normalized,
        label: normalized,
        labelKey: 'artifacts.dictationLangBrowser',
        labelVars: { lang: normalized },
      },
      ...options,
    ];
  }
  return options;
}

/** Saved language, else the browser's. Never throws: a broken row falls back. */
export async function loadDictationLang(): Promise<string> {
  try {
    const row = await get('settings', DICTATION_LANG_KEY);
    const stored = normalizeDictationLang(row?.value);
    if (stored) return stored;
  } catch (error) {
    console.warn('[reading-room] Could not read settings[dictationLang].', error);
  }
  return browserDictationLang();
}

/** Persist the choice. Throws when IndexedDB refuses the write. */
export async function saveDictationLang(lang: string): Promise<void> {
  const value = normalizeDictationLang(lang);
  if (!value) throw new Error('A BCP-47 language tag is required for dictation.');
  const row: SettingRecord<string> = {
    key: DICTATION_LANG_KEY,
    value,
    updatedAt: Date.now(),
  };
  await put('settings', row);
}
