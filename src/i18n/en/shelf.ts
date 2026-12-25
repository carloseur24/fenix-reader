/**
 * English messages — `shelf` surface.
 * Keys keep their `shelf.` prefix; merged by `./index`.
 */
export const shelf = {
  'shelf.title': 'Library',

  'shelf.kicker': 'Your library',

  'shelf.emptyTitle': 'Nothing here yet.',

  'shelf.emptyBody':
    'Drop an EPUB, PDF or Markdown file anywhere on this page, or choose a file. Books stay in this browser — nothing is uploaded.',

  'shelf.chooseFiles': 'Choose files',

  'shelf.mdHint':
    'Markdown is converted to an EPUB, with its headings as the table of contents.',

  'shelf.mdNoTitle': 'No H1 heading was found, so the filename became the title.',

  'shelf.allBooks': 'All books',

  'shelf.titleCount': '{count} {titles}',

  'shelf.compare': 'Compare',

  'shelf.comparePickerLabel': 'Books to compare',

  'shelf.compareCount': '{count} of {max} selected',

  'shelf.compareHint': 'Pick two or three books to compare.',

  'shelf.compareNeedMore': 'Pick at least one more book.',

  'shelf.compareLimit': 'Three books is the maximum.',

  'shelf.compareOrderHint': 'The first book you pick opens as the main book.',

  'shelf.compareStart': 'Compare {count} books',

  'shelf.compareSelect': 'Select {title} for comparison',

  'shelf.compareDeselect':
    'Remove {title} from the comparison (selection {index} of {max})',

  'shelf.compareAdd': 'Add to compare',

  'shelf.compareAddTitle': 'Start a comparison with {title}',

  'shelf.compareRemove': 'Remove {title} from the comparison',

  'shelf.compareNeedsTwo': 'Add at least two books to compare them.',

  'shelf.bookCount': '{count} {books}',

  'shelf.bookCountSize': '{count} {books} · {size}',

  'shelf.opening': 'Opening your library…',

  'shelf.unavailable': 'Library unavailable',

  'shelf.unavailableTitle': 'Your books could not be opened',

  'shelf.addBooks': 'Add books',

  'shelf.importing': 'Importing…',

  'shelf.importingProgress': 'Importing {current} of {total} · {phase} — {name}…',

  'shelf.phaseReading': 'reading the file',

  'shelf.phaseParsing': 'preparing the book',

  'shelf.phaseSaving': 'saving to this browser',

  'shelf.dropToAdd': 'Drop to add to your library',

  'shelf.acceptedFormats': '.epub · .pdf · .md',

  'shelf.removeBook': 'Remove book',

  'shelf.removeConfirmTitle': 'Remove “{title}”?',

  'shelf.removeConfirmBody':
    'This deletes the book file, your progress, bookmarks, notes and chat for it. It cannot be undone.',

  'shelf.remove': 'Remove',

  'shelf.removing': 'Removing…',

  'shelf.noBooksYet': 'No books yet',

  'shelf.added': 'Added “{title}”{chapters}.',

  'shelf.addedChapters': ' · {count} {chapters}',

  'shelf.duplicate': '“{title}” was already in your library — moved to the top.',

  'shelf.conflictKicker': 'Duplicate title',

  'shelf.conflictTitle': 'This book is already in your library',

  'shelf.conflictBody':
    'You are importing “{file}”, which has the same title and author as a book you already have.',

  'shelf.conflictExisting': 'Already in your library',

  'shelf.conflictIncoming': 'You are importing',

  'shelf.conflictReplace': 'Replace the existing book',

  'shelf.conflictReplaceHint':
    'Uses the new file. Reading progress and the saved position are deleted. Notes, bookmarks and chat are kept, but their highlights may no longer line up with the new text.',

  'shelf.conflictRename': 'Import as a copy',

  'shelf.conflictRenameHint':
    'Keeps the existing book exactly as it is and adds the new file with a numbered title.',

  'shelf.replaced': 'Replaced “{title}”. Progress was reset; notes and bookmarks were kept.',

  'shelf.renamed': 'Imported as “{title}”. The existing book was left untouched.',

  'shelf.importCancelled': 'Import cancelled. “{name}” was not added.',

  'shelf.removed': 'Removed “{title}”.',

  'shelf.removedWithItems': 'Removed “{title}” and {count} saved {items}.',

  'shelf.importSkipped':
    '{count} {files} skipped: only .epub, .pdf and .md can be imported.',

  'shelf.importAlreadyRunning': 'An import is already running. Wait for it to finish.',

  'shelf.importMoreFailed': '{count} more files could not be imported.',

  'shelf.shareKicker': 'Shared with fenixReader',

  'shelf.openKicker': 'Opened with fenixReader',

  'shelf.sharePromptTitle': 'Import the shared file?',

  'shelf.sharePromptTitleMany': 'Import {count} shared files?',

  'shelf.sharePromptBody':
    'It stays in this browser — nothing is uploaded. Importing uses the same checks as the file picker.',

  'shelf.sharePromptImport': 'Import file',

  'shelf.sharePromptImportMany': 'Import {count} files',

  'shelf.sharePromptDismiss': 'Not now',

  'shelf.shareDismissed': 'Nothing was imported.',

  'shelf.shareReading': 'Reading the shared file…',

  'shelf.shareExpired':
    'That shared file is no longer available. Share it again, or choose it from your files.',

  'shelf.shareMissingSome': 'Some shared files were no longer available.',

  'shelf.shareUnreadable': 'The shared file could not be read. Try sharing it again.',

  'shelf.shareUnsupported':
    'That file type cannot be imported. Only EPUB, PDF and Markdown are accepted.',

  'shelf.shareTooLarge': 'That file is larger than 64 MB and was not imported.',

  'shelf.shareEmpty': 'No file arrived with that share. Try sharing it again.',

  'shelf.shareSomeSkipped':
    'Some shared files were skipped. Only EPUB, PDF and Markdown under 64 MB can be imported.',

  'shelf.twaBillingKicker': 'Android app',

  'shelf.twaBillingTitle': 'Billing is not available in the Android app yet',

  'shelf.twaBillingBody':
    'Plans and checkout stay on the web for now. Nothing is charged or purchased inside the app.',

  'shelf.removeFailed': 'Could not remove “{title}”: {reason}',

  'shelf.dragOverlay': 'Drop to add to your library',

  'shelf.continueReading': 'Continue reading',

  'shelf.startReading': 'Start reading',

  'shelf.readAgain': 'Read again',

  'shelf.finished': 'Finished',

  'shelf.progressRead': '{percent}% read',

  'shelf.progressLeft': '{percent}% · ~{duration} left',

  'shelf.progressAlmostDone': '{percent}% · almost done',

  'shelf.notStarted': 'Not started',

  'shelf.unknownAuthor': 'Unknown author',

  'shelf.pdfDocument': 'PDF document',

  'shelf.markdownDocument': 'Markdown document',

  'shelf.markdownBadge': 'MD',

  'shelf.webBadge': 'Web',

  'shelf.translatedBadge': 'Translated',

  'shelf.translationBadgeTitle': 'Machine translation · private copy · {language}',

  'shelf.webDocument': 'Web article',

  'shelf.details': 'Details',

  'shelf.sourcePage': 'Source page',

  'shelf.webFrom': 'From {domain}',

  'shelf.webImagesSkipped': 'Some images could not be included.',

  'shelf.removeFromLibrary': 'Remove from library',

  'shelf.downloadMarkdown': 'Download Markdown',

  'shelf.downloadEpub': 'Download EPUB',

  'shelf.downloadPdf': 'Download PDF',

  'shelf.downloadFailed': 'Could not download “{title}”.',

  'shelf.storageLabel': 'Browser storage',

  'shelf.storagePersistent': 'Storage is persistent on this device.',

  'shelf.storageBecamePersistent': 'Storage is now persistent on this device.',

  'shelf.storageUnsupported': 'This browser does not offer persistent storage.',

  'shelf.storageDeclined':
    'The browser declined. Installing the app to your home screen usually makes the request succeed.',

  'shelf.storageNeedsHttps':
    'Persistent storage needs HTTPS. This page runs over plain HTTP, so the browser cannot register a service worker — and without one it cannot install the app or keep storage persistent. Open the app over HTTPS or on localhost, then try again.',

  'shelf.storageChecking': 'Checking storage…',

  'shelf.storageMakePersistent': 'Make storage persistent',

  'shelf.storageAsking': 'Asking…',

  'shelf.storageInBrowser': '{books} in this browser',

  'shelf.storageUsedOf': '{books} · {used} of {quota} used',

  'shelf.storageUsed': '{books} · {used} used',

  'shelf.storageNoUsage': '{books} · this browser does not report storage usage',

  'shelf.storageUnavailable': '{books} · storage usage unavailable',

  'shelf.storageIosNote':
    'iOS Safari can clear a site’s storage after seven days without a visit — keeping the installed app in use is the reliable fix.',

  'shelf.exportArtifacts': 'Export notes & bookmarks',

  'shelf.exporting': 'Preparing export…',

  'shelf.exportHint': 'Download one Markdown file with every bookmark and note, across all books.',

  'shelf.exportDone': 'Exported {count} saved items.',

  'shelf.exportEmpty': 'There are no notes or bookmarks to export yet.',

  'shelf.exportFailed': 'Could not export your notes and bookmarks.',

  'shelf.exportMissingBook': 'Removed book',

  'shelf.exportedOn': 'Exported {date}',

  'shelf.bookSingular': 'book',

  'shelf.bookPlural': 'books',

  'shelf.titleSingular': 'title',

  'shelf.titlePlural': 'titles',

  'shelf.itemSingular': 'item',

  'shelf.itemPlural': 'items',

  'shelf.fileSingular': 'file was',

  'shelf.filePlural': 'files were',

  'shelf.bytes': '{value} {unit}',

  'shelf.bytesUnknown': 'unknown',

  'shelf.durationMinutes': '{minutes}m',

  'shelf.durationHours': '{hours}h',

  'shelf.durationHoursMinutes': '{hours}h {minutes}m',

  'shelf.chapterSingular': 'chapter',

  'shelf.chapterPlural': 'chapters',
} as const;
