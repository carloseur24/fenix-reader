/**
 * English messages — `web` import surface.
 * Keys keep their `web.` prefix; merged by `./index`.
 */
export const web = {
  'web.importTitle': 'Import from the web',

  'web.importSubtitle':
    'Paste a public article URL. The page becomes a clean book; its HTML never reaches the reader.',

  'web.importFromUrl': 'Import from URL',

  'web.urlLabel': 'Article URL',

  'web.urlPlaceholder': 'https://example.com/article',

  'web.fetch': 'Fetch page',

  'web.fetching': 'Fetching…',

  'web.preview': 'Preview',

  'web.byline': 'By {author}',

  'web.site': 'Site',

  'web.unknownAuthor': 'Unknown author',

  'web.words': '{count} words',

  'web.images': '{count} images',

  'web.mode': 'Format',

  'web.modeText': 'Text',

  'web.modeTextHint': 'Markdown → EPUB, no images.',

  'web.modeRich': 'Rich',

  'web.modeRichHint': 'EPUB with up to {count} validated images.',

  'web.estimatedCost': 'Estimated AI cost: {cost}',

  'web.estimatedSize': 'Estimated download: {size}',

  'web.firstWords':
    'The AI cleans the first {count} words; the rest is kept as readable text.',

  'web.useAi': 'Clean up with AI',

  'web.useAiHint': 'One call sends the extracted text, never the page itself.',

  'web.aiChecking': 'Checking the AI…',

  'web.aiUnavailable': 'The AI cleanup is unavailable.',

  'web.importWithoutAi': 'Import without AI',

  'web.import': 'Import',

  'web.cancel': 'Cancel',

  'web.importing': 'Importing…',

  'web.importingProgress': 'Importing {current} of {total} — {phase}…',

  'web.phaseReading': 'reading the page',

  'web.phaseCleaning': 'cleaning the text',

  'web.phaseImages': 'downloading images',

  'web.phaseBuilding': 'building the book',

  'web.phaseSaving': 'saving the book',

  'web.legalNotice':
    'Import only public pages you are allowed to read. Personal use; do not redistribute.',

  'web.robotsNotice': 'robots.txt is a best-effort courtesy check, not a legal guarantee.',

  'web.robotsRefused':
    "Import a page you are allowed to read; this site's robots.txt asks not to import this one.",

  'web.remaining': '{count} web imports left',

  'web.remainingUnlimited': 'Web imports available',

  'web.errorInvalidUrl':
    'Enter a public http or https URL without a username or password.',

  'web.errorBlocked': 'That address is private or reserved and cannot be imported.',

  'web.errorRobots':
    "Import a page you are allowed to read; this site's robots.txt asks not to import this one.",

  'web.errorEmpty':
    'This page has too little text to import. It may be a paywall or a login wall.',

  'web.errorTooLarge': 'That page is too large to import.',

  'web.errorUnsupported': 'That address did not return a readable HTML page.',

  'web.errorNetwork': 'The page could not be reached. Try again.',

  'web.errorTimeout': 'The page took too long to answer. Try again.',

  'web.errorRateLimited': 'Too many page fetches. Wait a minute, then try again.',

  'web.errorCost': 'The estimate is over the web-import cap. Import without AI.',

  'web.errorBuild': 'The article could not be imported. Try again.',

  'web.errorAi': 'The AI cleanup failed, so the heuristic import was used.',

  'web.errorImages': 'Some images could not be imported; the text was kept.',

  'web.imported': 'Imported “{title}”.',
} as const;
