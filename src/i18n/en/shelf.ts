/**
 * English messages — `shelf` surface.
 * Keys keep their `shelf.` prefix; merged by `./index`.
 */
export const shelf = {
  'shelf.title': 'Library',

  'shelf.kicker': 'Your library',

  'shelf.emptyTitle': 'Nothing here yet.',

  'shelf.emptyBody':
    'Drop an EPUB or PDF anywhere on this page, or choose a file. Books stay in this browser — nothing is uploaded.',

  'shelf.chooseFiles': 'Choose files',

  'shelf.allBooks': 'All books',

  'shelf.titleCount': '{count} {titles}',

  'shelf.bookCount': '{count} {books}',

  'shelf.bookCountSize': '{count} {books} · {size}',

  'shelf.opening': 'Opening your library…',

  'shelf.unavailable': 'Library unavailable',

  'shelf.unavailableTitle': 'Your books could not be opened',

  'shelf.addBooks': 'Add books',

  'shelf.importing': 'Importing…',

  'shelf.importingProgress': 'Importing {current} of {total} · {phase} — {name}…',

  'shelf.phaseReading': 'reading the file',

  'shelf.phaseParsing': 'parsing the EPUB',

  'shelf.phaseSaving': 'saving to this browser',

  'shelf.dropToAdd': 'Drop to add to your library',

  'shelf.acceptedFormats': '.epub · .pdf',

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

  'shelf.removed': 'Removed “{title}”.',

  'shelf.removedWithItems': 'Removed “{title}” and {count} saved {items}.',

  'shelf.importSkipped':
    '{count} {files} skipped: only .epub and .pdf can be imported.',

  'shelf.importAlreadyRunning': 'An import is already running. Wait for it to finish.',

  'shelf.importMoreFailed': '{count} more files could not be imported.',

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

  'shelf.removeFromLibrary': 'Remove from library',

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
