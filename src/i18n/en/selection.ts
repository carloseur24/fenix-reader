/**
 * English messages — `selection` surface.
 * Keys keep their `selection.` prefix; merged by `./index`.
 */
export const selection = {
  'selection.selectedText': 'Selected text',

  'selection.announce': 'Selected text: {text}',

  'selection.note': 'Note',

  'selection.bookmark': 'Bookmark',

  'selection.bookmarking': 'Saving…',

  'selection.ask': 'Ask',

  'selection.translate': 'Translate',

  'selection.define': 'Define',

  'selection.copy': 'Copy',

  'selection.copied': 'Copied',

  'selection.bookmarkSaved': 'Bookmark saved',

  'selection.bookmarkFailed': 'Could not save the bookmark.',

  'selection.bookmarkNoPage': 'The page is still loading. Try again in a moment.',

  'selection.bookmarkNoPlace': 'The reader is still opening. Try again in a moment.',

  'selection.highlight': 'Highlight',

  'selection.highlightSaving': 'Saving…',

  'selection.highlightColor': 'Highlight colour',

  'selection.colorAccent': 'Accent',

  'selection.colorAmber': 'Amber',

  'selection.colorTeal': 'Teal',

  'selection.highlightSaved': 'Highlight saved',

  'selection.highlightAlready': 'Already highlighted',

  'selection.highlightUndo': 'Undo',

  'selection.highlightSaveFailed': 'Could not save the highlight.',

  'selection.highlightCrossPage': 'Highlight only works within a single page.',

  'selection.highlightNoTextLayer':
    'This page has no selectable text, so it cannot be highlighted.',

  'selection.highlightPageLoading':
    'The page is still loading. Try again in a moment.',

  'selection.highlightUnavailable': 'This selection cannot be highlighted.',

  'selection.translateResult': 'Translation',

  'selection.defineResult': 'Meaning',

  'selection.resultPending': 'The fast answer will appear here.',

  'selection.providerSetup': 'Add an AI provider in Chat settings to translate and define.',

  'selection.quickLoading': 'Looking it up…',

  'selection.quickFailed': 'The fast answer failed. Retry, or ask in Chat.',

  'selection.retry': 'Retry',

  'selection.fast': 'Fast',

  'selection.fastTitle': 'Answered by one quick model call, without the agent',

  'selection.cached': 'Cached',

  'selection.latencyTitle': 'Time this answer took',

  'selection.examples': 'Examples',

  'selection.registerNote': 'Usage',

  'selection.uncertain': 'The model is not certain about this answer.',

  'selection.emptyAnswer': 'The model returned no answer.',

  'selection.saveAsNote': 'Save as note',

  'selection.savedToNotes': 'Saved to Notes',

  'selection.saveNoteFailed': 'Could not save this note. Try again.',

  'selection.saveVocabulary': 'Save to vocabulary',

  'selection.vocabSaving': 'Saving…',

  'selection.vocabSaved': 'Saved to vocabulary',

  'selection.vocabAlready': 'Already in vocabulary',

  'selection.vocabSaveFailed': 'Could not save this word. The answer is still here.',

  'selection.vocabUndo': 'Undo',

  'selection.openInAsk': 'Open in Ask',

  'selection.targetLanguage': 'Answer language',

  'selection.langEnglish': 'EN',

  'selection.langSpanish': 'ES',
} as const;
