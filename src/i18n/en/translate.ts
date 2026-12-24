/**
 * English messages — `translate` surface.
 * Keys keep their `translate.` prefix; merged by `./index`.
 */
export const translate = {
  'translate.action': 'Translate this book…',

  'translate.menuFor': 'More actions for {title}',

  'translate.title': 'Translation studio',

  'translate.subtitle':
    'Translate a book you own into your language, chapter by chapter. The translation stays in this browser.',

  'translate.close': 'Close translation studio',

  'translate.closeHint': 'Close the studio — a running translation keeps going.',

  'translate.sourceLanguage': 'Source language',

  'translate.targetLanguage': 'Translate into',

  'translate.sameLanguage': 'Choose two different languages.',

  'translate.pdfNote':
    'PDF pages are translated from their text layer; images and the original layout are not preserved.',

  'translate.preparingTitle': 'Reading this book…',

  'translate.preparingBody': 'Finding chapters and paragraphs on this device.',

  'translate.prepareFailed': 'This book could not be prepared for translation.',

  'translate.retryPrepare': 'Try again',

  'translate.bookMissing': 'This book is no longer on your shelf.',

  'translate.chapterCountLabel': 'Chapters',

  'translate.wordCountLabel': 'Words',

  'translate.estimatedCost': 'Estimated cost',

  'translate.estimatedTime': 'Estimated time',

  'translate.timeEstimate': '~{minutes} min',

  'translate.costNote':
    'Estimate only. Your provider bills the tokens it actually uses.',

  'translate.costOverCap':
    'The estimate is above the {limit} cap for one book. Choose a shorter book.',

  'translate.styleTitle': 'Voice and glossary',

  'translate.styleHint':
    'The studio samples the opening to keep the tone, register and recurring terms consistent across every chapter.',

  'translate.styleAnalyze': 'Preview the voice',

  'translate.styleAnalyzing': 'Reading the voice…',

  'translate.styleDegraded':
    'The voice preview could not be read. Translation can still continue.',

  'translate.styleFailed': 'The voice preview failed. Translation can still continue.',

  'translate.tone': 'Tone',

  'translate.register': 'Register',

  'translate.sentenceLength': 'Sentences',

  'translate.regionalVariant': 'Regional variant',

  'translate.catchphrases': 'Recurring phrases',

  'translate.glossary': 'Glossary',

  'translate.glossaryMore': '+{count} more terms',

  'translate.legalTitle': 'Before you start',

  'translate.legalPersonal':
    'Personal use only. The translated book stays in this browser.',

  'translate.legalNoDistribution': 'Do not distribute or sell the translated book.',

  'translate.legalNoCatalog':
    'The app does not supply copyrighted translations or a public translation catalog.',

  'translate.gateSampleLabel': 'Free sample',

  'translate.gateSample':
    'The free sample translates the first chapter; translate the whole book with Pro.',

  'translate.gateUpgrade': 'Translate the whole book with Pro.',

  'translate.gateUpgradeCta': 'See plans',

  'translate.gateDev': 'Pro preview: the whole book is unlocked in development.',

  'translate.start': 'Start translation',

  'translate.startSample': 'Translate the first chapter',

  'translate.starting': 'Starting…',

  'translate.resume': 'Resume translation',

  'translate.retry': 'Retry translation',

  'translate.startOver': 'Translate again',

  'translate.statusPreparing': 'Preparing',

  'translate.statusReady': 'Ready',

  'translate.statusRunning': 'Translating',

  'translate.statusPaused': 'Paused',

  'translate.statusDone': 'Translation finished',

  'translate.statusError': 'Translation stopped',

  'translate.statusCancelled': 'Translation cancelled',

  'translate.progress': 'Translation progress',

  'translate.progressOf': '{done} of {total} chapters',

  'translate.chaptersLabel': 'Chapters to translate',

  'translate.chapterFallback': 'Chapter {number}',

  'translate.chapterWaiting': 'Waiting',

  'translate.chapterRunning': 'Translating…',

  'translate.chapterDone': 'Done',

  'translate.chapterError': 'Needs retry',

  'translate.pause': 'Pause',

  'translate.pausing': 'Pausing…',

  'translate.cancel': 'Cancel translation',

  'translate.cancelling': 'Cancelling…',

  'translate.cancelHint':
    'Finished chapters are kept. The chapter in progress is not saved.',

  'translate.errorStopped':
    'The translation paused. Retry to continue from the last finished chapter.',

  'translate.pausedHint': 'Translation paused. Resume when you are ready.',

  'translate.errorConfig':
    'The translation provider is not configured. Add a key or use the hosted app first.',

  'translate.errorBusy': 'Another translation is already running for this book.',

  'translate.errorStorage':
    'The library could not be read. Try again when storage is available.',

  'translate.errorEmptyBook': 'No readable text was found in this book.',

  'translate.errorMissingJob': 'This translation job no longer exists.',

  'translate.errorUnexpected': 'Something went wrong. Try again.',

  'translate.errorDetails': 'Technical detail',

  'translate.building': 'Building the translated book…',

  'translate.buildError': 'The translated book could not be built. Try again.',

  'translate.buildRetry': 'Build the book again',

  'translate.buildBook': 'Build the translated book',

  'translate.doneTitle': 'Your translated book is ready',

  'translate.doneBody':
    'It is on your shelf as a separate book. The source book is untouched.',

  'translate.sampleDoneTitle': 'Your sample chapter is ready',

  'translate.sampleDoneBody':
    'The first chapter is on your shelf as a sample. Unlock the rest with Pro.',

  'translate.openBook': 'Open translated book',

  'translate.sampleSuffix': ' (sample)',

  'translate.untitled': 'Untitled',

  'translate.cancelledBody':
    'Translation was cancelled. The finished chapters are kept in this job.',

  'translate.escapeTitle': 'Translation is still running',

  'translate.escapeBody': 'Close the studio without stopping it, or pause it first?',

  'translate.escapePause': 'Pause and close',

  'translate.escapeKeep': 'Keep translating',

  'translate.escapeClose': 'Close without stopping',
} as const;
