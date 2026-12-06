/**
 * Public surface of the appearance module.
 *
 * Phase 3 may import `readTheme`, `onThemeChange`, `applyThemeToDocument` and
 * `resolveAppearance` to paint the rendition consistently with the chrome.
 * Phase 13 can drive the same helpers from tests.
 */
export * from './resolve';
export * from './settings';
export * from './theme';
export * from './fonts';
export * from './reader-handle';
export * from './use-appearance';
