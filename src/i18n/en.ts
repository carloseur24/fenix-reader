/**
 * Thin re-export. The English dictionary now lives in `./en/`, one module per
 * surface, merged by `./en/index`. Import from `../i18n` in application code;
 * this file exists so `MessageKey` and existing imports keep resolving.
 */
export { en } from './en/index';
export type { EnglishMessages } from './en/index';
