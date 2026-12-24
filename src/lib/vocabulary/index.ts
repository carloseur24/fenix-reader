/**
 * Public surface of the vocabulary feature.
 *
 * The selection panel imports `captureVocabulary` and the settings helpers;
 * the Notes panel imports the body parser and the review intents. Nothing
 * outside this folder should reach into the individual files.
 */

export {
  MAX_VOCABULARY_TRANSLATION,
  MAX_VOCABULARY_WORD,
  VOCABULARY_SEPARATOR,
  normalizeVocabularyTranslation,
  normalizeVocabularyWord,
  parseVocabularyBody,
  vocabularyBody,
  vocabularyWordKey,
  type ParsedVocabularyBody,
} from './body';
export {
  captureVocabulary,
  removeVocabularyCapture,
  type VocabularyCaptureInput,
  type VocabularyCaptureResult,
} from './capture';
export {
  VOCABULARY_REVIEW_INTENT,
  VOCABULARY_WORD_REVIEW_INTENT,
} from './review';
export {
  DEFAULT_VOCABULARY_SETTINGS,
  VOCABULARY_AUTO_CAPTURE_SETTING,
  VOCABULARY_SETTINGS_EVENT,
  loadVocabularySettings,
  onVocabularySettingsChanged,
  saveVocabularySettings,
  setVocabularyAutoCapture,
  type VocabularySettings,
} from './settings';
