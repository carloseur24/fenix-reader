/**
 * English messages — `errors` surface.
 * Keys keep their `errors.` prefix; merged by `./index`.
 */
export const errors = {
  'errors.generic': 'Something went wrong. Please try again.',

  'errors.libraryTimeout':
    'The library database is taking too long to open. Close any other fenixReader tabs and try again.',

  'errors.deleteTimeout':
    'The library database is not responding. Close any other fenixReader tabs and try again.',

  'errors.bookmarkSaveFailed': 'Could not save the bookmark. Try again.',

  'errors.noteSaveFailed': 'Could not save the note. Try again.',

  'errors.noteUpdateFailed': 'Could not update the note. Try again.',

  'errors.bookmarkDeleteFailed': 'Could not delete the bookmark. Try again.',

  'errors.noteDeleteFailed': 'Could not delete the note. Try again.',

  'errors.bookmarkInvalid': 'This bookmark’s position is no longer valid.',

  'errors.noteInvalid': 'This note’s position is no longer valid.',

  'errors.pdfTooLargeTitle': 'This PDF is too large for this device',

  'errors.pdfTooLargeBody':
    'The file is {size}. fenixReader rasterises every page to a canvas, and files over {limit} are refused before they exhaust memory. Convert it to a reflowable EPUB with ./forge pdf2epub, or import a smaller copy.',

  'errors.pdfNotPdfTitle': 'This file isn’t a readable PDF',

  'errors.pdfNotPdfBody':
    'The stored file does not contain a PDF header. It may have been renamed, or the download may have stopped early. Re-import the original PDF from your device.',

  'errors.pdfEncryptedTitle': 'This PDF is encrypted',

  'errors.pdfEncryptedBody':
    'fenixReader can’t unlock password-protected PDFs yet. Open the file in your PDF app and export an unlocked copy — Print → Save as PDF works — then import it again.',

  'errors.pdfCorruptedTitle': 'This PDF can’t be read',

  'errors.pdfCorruptedBody':
    'The file looks damaged or incomplete. Re-import the original; if it opens in another reader, save a fresh copy from there (Print → Save as PDF) and try that instead.',

  'errors.pdfMissingTitle': 'The file is missing',

  'errors.pdfMissingBody':
    'The library record exists, but its stored bytes could not be read. Re-import the PDF; the shelf entry can be deleted first.',

  'errors.pdfWorkerTitle': 'The PDF engine didn’t start',

  'errors.pdfWorkerBody':
    'Reload the page. If it keeps failing, the pdf.js worker file did not load — the deployment may be missing the .mjs asset or serving it without a JavaScript MIME type.',

  'errors.pdfEngineTitle': 'The PDF engine didn’t load',

  'errors.pdfEngineBody':
    'The renderer could not be fetched. Reload while online; after the first visit the app caches the engine for offline reading.',

  'errors.pdfMemoryTitle': 'This page ran out of memory',

  'errors.pdfMemoryBody':
    'Close other tabs and try again. Very large or very complex pages may not fit on this device; converting the document with ./forge pdf2epub makes it much lighter to read.',

  'errors.pdfPageTooLargeTitle': 'This page is too large to render',

  'errors.pdfPageTooLargeBody':
    'At this size the page needs more pixels than this device can handle. Try again at fit width, rotate the page, or zoom out with −.',

  'errors.pdfCancelledTitle': 'The PDF stopped loading',

  'errors.pdfCancelledBody':
    'The load was interrupted before the first page was ready. Try again; if it repeats, reload the page.',

  'errors.pdfEmptyTitle': 'This PDF has no pages',

  'errors.pdfEmptyBody':
    'The file opened but contains no renderable pages. It may be a placeholder or a damaged export. Re-import the original file.',

  'errors.pdfGenericTitle': 'This PDF didn’t open',

  'errors.pdfGenericBody':
    'The renderer hit an unexpected error. Try again, reload the page, or re-import the file. If it opens in another reader, save a fresh copy and import that.',

  'errors.pdfCanvasRefused': 'The browser refused a 2D canvas for this page.',

  'errors.dictationPermission':
    'Allow microphone access for this site in the address-bar settings, then tap the mic again.',

  'errors.dictationNoMic':
    'No microphone was found — connect one or check the system input, then tap the mic again.',

  'errors.dictationNetwork':
    'This browser’s speech service needs a connection — check the network, then tap the mic again.',

  'errors.dictationLanguage':
    'This browser cannot dictate in the selected language — choose another language and tap the mic again.',

  'errors.dictationStopped': 'Dictation stopped unexpectedly — tap the mic to try again.',

  'errors.dictationStart': 'Dictation could not start — tap the mic to try again.',

  'errors.ingestUnsupported': 'Only EPUB and PDF files can be imported.',

  'errors.ingestEmptyFile': 'This file is empty, so there is nothing to read.',

  'errors.ingestTooLarge':
    'This file is larger than 64 MiB. Books are stored in the browser, so it cannot be imported here.',

  'errors.ingestTooSmall': 'This file is too small to be an EPUB.',

  'errors.ingestNotZip':
    'This file is not a ZIP archive, so it cannot be an EPUB. Check that it is not a PDF or a web page renamed to .epub.',

  'errors.ingestZipBomb':
    'This EPUB contains a zip entry that expands far beyond the file size (a zip bomb). It was not opened.',

  'errors.ingestNoPdfHeader':
    'This file has no PDF header. It may be damaged or renamed from another format.',

  'errors.ingestSaveTimeout':
    'Saving took too long. The browser database may be blocked by another tab.',

  'errors.ingestQuota':
    'There is not enough space on this device to store “{title}”. Remove a book or free up disk space, then try again.',

  'errors.ingestSaveFailed': 'Could not save “{title}” to the library: {detail}',

  'errors.ingestEngineLoad': 'The EPUB engine did not load. Reload the page and try again.',

  'errors.ingestEngineStart': 'The EPUB engine could not start. Reload the page and try again.',

  'errors.ingestOpenTimeout': 'Opening this EPUB took too long. The file may be damaged.',

  'errors.ingestOpenFailed':
    'This EPUB could not be opened. It may be damaged, DRM-protected, or not really an EPUB.',

  'errors.ingestEmptySpine':
    'This EPUB has no reading order (empty spine), so there is nothing to read.',

  'errors.ingestNoMetadata':
    'The title and author could not be read, so the filename is used instead.',

  'errors.ingestNoNavigation':
    'The table of contents could not be read. The book can still be opened.',

  'errors.ingestNoCover': 'The cover image could not be read.',

  'errors.ingestStatsWarning':
    'The book was saved, but its reading-time estimate could not be stored.',

  'errors.mdEmpty': 'This Markdown file is empty, so there is nothing to read.',

  'errors.mdTooLarge':
    'This Markdown file is larger than 8 MiB. Books are stored in the browser, so it cannot be imported here.',

  'errors.mdTooManyChapters':
    'This Markdown file has more than 500 chapters, which is too many to import.',

  'errors.mdTooManyHeadings':
    'This Markdown file has more than 5,000 headings, which is too many to import.',

  'errors.mdEpubTooLarge':
    'This Markdown file would produce an EPUB larger than 64 MiB, so it cannot be imported here.',

  'errors.mdConvertFailed':
    'This Markdown file could not be converted into an EPUB. Check that it is valid Markdown and try again.',

  'errors.mdUnsupported':
    'This file is not Markdown. Only .md and .markdown files can be imported this way.',

  'errors.byokAborted': 'Stopped before the reply finished.',

  'errors.byokTimeout':
    '{provider} stopped sending data for over a minute. The connection may have dropped; try again.',

  'errors.byokParse':
    '{provider} replied with something that is not a chat stream. Check the base URL and model in Settings.',

  'errors.byokAuth':
    '{provider} rejected the API key (401). Open Chat settings and replace the key.',

  'errors.byokPayment':
    '{provider} says this key is out of credit (402). Top up the account or choose another provider.',

  'errors.byokForbiddenModel':
    '{provider} blocked the request (403). The key may not have access to “{model}”, or this region is restricted.',

  'errors.byokForbidden':
    '{provider} blocked the request (403). The key may not have access to this model, or this region is restricted.',

  'errors.byokNotFoundModel':
    '{provider} did not find model “{model}” (404). Pick another model or check the base URL in Settings.',

  'errors.byokNotFound':
    '{provider} did not find the endpoint (404). Pick another model or check the base URL in Settings.',

  'errors.byokRateLimit':
    '{provider} rate-limited this key (429). Try again in {wait}, or switch models in Settings.',

  'errors.byokRateLimitNoWait':
    '{provider} rate-limited this key (429). Wait a moment, then retry, or switch models in Settings.',

  'errors.byokTooLarge':
    '{provider} says the request is too large (413). Clear this chat so the history is shorter.',

  'errors.byokTimedOut':
    '{provider} timed out the request ({status}). Try again, or pick a faster model in Settings.',

  'errors.byokBadRequestDetail': '{provider} rejected the request ({status}).',

  'errors.byokBadRequest':
    '{provider} rejected the request ({status}). Check the model name and that the conversation is not too long.',

  'errors.byokServer':
    '{provider} had a server error ({status}). Try again in a moment; if it persists, choose another model.',

  'errors.byokHttp':
    '{provider} returned HTTP {status}. Check the base URL and model in Settings.',

  'errors.byokNetwork':
    '{provider} could not be reached from this page; the browser request was blocked by CORS or the network is down. Check the connection and retry.',

  'errors.byokNetworkOllama':
    '{provider} could not be reached from this page; the browser request was blocked by CORS or the network is down. Check the connection and retry. Ollama also needs OLLAMA_ORIGINS set to this app origin before a browser request is allowed.',

  'errors.byokUnknown':
    '{provider} request failed. Try again; if it keeps failing, check Settings.',

  'errors.byokWaitMoment': 'a moment',

  'errors.byokWaitSeconds': '{count} s',

  'errors.byokWaitMinutes': '{count} min',

  'errors.dictationInsecure':
    'Dictation needs HTTPS — this page is served over plain HTTP, so the browser blocks the microphone. Type instead, or open the app over HTTPS.',

  'errors.dictationUnsupported':
    'Type instead — this browser has no built-in dictation. Chrome, Edge and Android Chrome support it; on iPhone, use the microphone key on the keyboard.',

  'errors.dictationPrivacy':
    'Chrome sends your voice to Google to transcribe; this app stores only the text. Dictation stops when the tab is hidden or when Listen starts reading.',

  'errors.dictationHidden':
    'Dictation stopped when the tab was hidden — tap the mic to continue.',

  'errors.dictationTts':
    'Dictation stopped because Listen started reading — tap the mic to continue.',

  'errors.speechBlocked': 'The browser blocked speech. Press Play to try again.',

  'errors.speechAudioBusy':
    'Another app is using the audio output. Close it and press Play.',

  'errors.speechAudioHardware':
    'No audio output was found. Check the device volume.',

  'errors.speechNetwork':
    'This voice needs a network connection. Choose an offline voice or reconnect.',

  'errors.speechVoiceUnavailable':
    'That voice is no longer available. Choose another voice.',

  'errors.speechLanguageUnavailable':
    'That voice cannot read this language. Choose another voice.',

  'errors.speechSynthesisUnavailable':
    'Speech synthesis is not available on this device.',

  'errors.speechSynthesisFailed':
    'Speech synthesis failed. Press Play to retry.',

  'errors.speechTextTooLong':
    'That passage is too long for the browser.',

  'errors.speechUnknown':
    'The browser could not read this passage. Press Play to retry.',

  'errors.speechNoSynthesis': 'This browser has no speech synthesis.',

  'errors.speechNoText': 'There is no text to read in this chapter.',

  'errors.speechStartFailed':
    'The browser could not start speech. Press Play to retry.',
} as const;
