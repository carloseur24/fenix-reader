/**
 * React binding for the dictionary.
 *
 * `useSyncExternalStore` subscribes to the locale cache, so a language change
 * re-renders every component that calls `useT()` — no page reload, no context
 * provider, no provider ordering problem in islands.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { getLocale, setLocale, subscribeLocale } from './store';
import { translate, type Vars } from './t';
import type { Locale, MessageKey } from './types';

export interface UseT {
  t: (key: MessageKey, vars?: Vars) => string;
  locale: Locale;
  setLocale: (locale: Locale) => Promise<void>;
}

export function useT(): UseT {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);

  const boundT = useCallback(
    (key: MessageKey, vars?: Vars) => translate(locale, key, vars),
    [locale],
  );

  return { t: boundT, locale, setLocale };
}
