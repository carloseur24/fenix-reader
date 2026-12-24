/**
 * Rail focus intents for vocabulary review.
 *
 * Phase 3 publishes the intent and the id; Phase 4 owns the Ask-side handler
 * that turns them into the `@vocabulary` goal. Keeping the strings here means
 * the Notes panel and the agent read the same contract.
 *
 * `VOCABULARY_REVIEW_INTENT`: `id` is the vocabulary group slug (`vocabulary`).
 * `VOCABULARY_WORD_REVIEW_INTENT`: `id` is the captured note id.
 */
export const VOCABULARY_REVIEW_INTENT = 'review-vocabulary';
export const VOCABULARY_WORD_REVIEW_INTENT = 'review-vocabulary-word';
