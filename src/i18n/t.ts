/**
 * String lookup and `{name}` interpolation.
 *
 * Resolution is `active locale → English → the key itself`. A missing
 * translation therefore never renders `undefined` and never throws; the key is
 * visible (and greppable) instead.
 */
import { en } from './en';
import { es } from './es';
import { getLocale } from './store';
import type { Locale, MessageKey } from './types';

const DICTIONARIES: Record<Locale, Record<string, string>> = { en, es };

export type Vars = Record<string, string | number>;

const TOKEN = /\{([a-zA-Z0-9_]+)\}/g;

/**
 * Pure lookup for an explicit locale. Used by `t()` and by code that already
 * knows which language it is rendering (e.g. a test).
 */
export function translate(locale: Locale, key: MessageKey, vars?: Vars): string {
  const template =
    DICTIONARIES[locale]?.[key] ?? (en as Record<string, string>)[key] ?? key;

  if (!vars) return template;

  return template.replace(TOKEN, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

/** Translate a key in the active locale. Never throws, never returns undefined. */
export function t(key: MessageKey, vars?: Vars): string {
  return translate(getLocale(), key, vars);
}
