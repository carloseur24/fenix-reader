/**
 * Public i18n surface. Import from `../i18n`, never from a leaf module, so a
 * later refactor (or adding a locale) does not touch every call site.
 */
export { LOCALES, isLocale, localeMeta } from './types';
export type { Locale, LocaleMeta, MessageKey } from './types';

export { en } from './en';
export { es } from './es';

export { t, translate } from './t';
export type { Vars } from './t';

export {
  UI_LOCALE_KEY,
  getLocale,
  loadLocale,
  setLocale,
  subscribeLocale,
} from './store';

export { useT } from './use-t';
export type { UseT } from './use-t';

export { applyStaticTranslations } from './static-strings';

export { default as LanguagePicker } from './language-picker';
export { default } from './language-picker';
