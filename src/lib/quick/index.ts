/**
 * Public surface of the quick define/translate engine.
 *
 * The panel and the Ask fast path should import from here, never from a deep
 * file. Everything is browser-safe at module scope; only `runQuickAction`
 * touches IndexedDB (through the BYOK preferences) and the network.
 *
 *   const result = await runQuickAction({
 *     kind: 'define',
 *     text: quote.text,
 *     context: quote.context,
 *     targetLang: 'en',
 *     signal,
 *     onDelta: (delta) => setDraft((current) => current + delta),
 *   });
 *
 * A cache hit returns `cached: true` with no key decryption and no request.
 */

export {
  QUICK_CACHE_MAX_ENTRIES,
  QUICK_CACHE_TTL_MS,
  clearQuickCache,
  getCachedQuickResult,
  putCachedQuickResult,
  quickCacheKey,
  quickCacheSize,
  type QuickCacheInput,
} from './cache';
export { classifyQuickIntent } from './intent';
export {
  parseCompleteQuickReply,
  parseQuickReply,
  type ParsedQuickReply,
} from './parse';
export { buildQuickPrompt, languageName, type QuickPrompt } from './prompts';
export { runQuickAction } from './run';
export {
  QUICK_CONTEXT_LIMIT,
  QUICK_FIELD_LIMIT,
  QUICK_GOAL_MAX_CHARS,
  QUICK_GOAL_MAX_WORDS,
  QUICK_HARD_DEADLINE_MS,
  QUICK_MAX_EXAMPLES,
  QUICK_MAX_TOKENS,
  QUICK_PHRASE_MAX_CHARS,
  QUICK_PHRASE_MAX_WORDS,
  QUICK_SOFT_DEADLINE_MS,
  QUICK_TEMPERATURE,
  QUICK_TEXT_LIMIT,
  type QuickActionRequest,
  type QuickConnection,
  type QuickExample,
  type QuickIntent,
  type QuickKind,
  type QuickResult,
  type QuickRunOptions,
  type QuickStreamRequest,
} from './types';
