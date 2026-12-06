/**
 * Locale identifiers, message keys and the metadata a picker needs.
 *
 * `MessageKey` is derived from the English dictionary, so a key that does not
 * exist in `en.ts` cannot be passed to `t()` — TypeScript rejects it before the
 * string can ever reach the screen.
 */
import { en } from './en';

export type Locale = 'en' | 'es';

export type MessageKey = keyof typeof en;

export interface LocaleMeta {
  id: Locale;
  /** Endonym shown in the picker. */
  label: string;
  /** Value for `<html lang>`. */
  htmlLang: string;
}

export const LOCALES: LocaleMeta[] = [
  { id: 'en', label: 'English', htmlLang: 'en' },
  { id: 'es', label: 'Español', htmlLang: 'es' },
];

export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'es';
}

export function localeMeta(locale: Locale): LocaleMeta {
  return LOCALES.find((entry) => entry.id === locale) ?? LOCALES[0];
}
