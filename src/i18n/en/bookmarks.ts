/**
 * English messages — `bookmarks` surface.
 * Keys keep their `bookmarks.` prefix; merged by `./index`.
 */
export const bookmarks = {
  'bookmarks.title': 'Bookmarks',

  'bookmarks.countOne': '1 bookmark',

  'bookmarks.countMany': '{count} bookmarks',

  'bookmarks.listLabel': 'Bookmarks',

  'bookmarks.add': 'Bookmark this page',

  'bookmarks.adding': 'Saving bookmark…',

  'bookmarks.search': 'Search bookmarks',

  'bookmarks.loading': 'Loading bookmarks…',

  'bookmarks.loadError': 'Could not read bookmarks.',

  'bookmarks.bookMissing':
    'This book is no longer in your library, so bookmarks cannot be added.',

  'bookmarks.empty': 'No bookmarks yet.',

  'bookmarks.emptySearch': 'No bookmarks match “{query}”.',

  'bookmarks.otherPlaces': 'Other places',

  'bookmarks.page': 'Page {page}',

  'bookmarks.percent': '{percent}%',

  'bookmarks.noteCountOne': '1 note',

  'bookmarks.noteCountMany': '{count} notes',

  'bookmarks.saved': 'Bookmark saved · {label}',

  'bookmarks.savedNoPreview': 'The bookmark was saved, but its preview could not be filled in.',

  'bookmarks.deleted': 'Bookmark removed. Its notes are still in Notes.',

  'bookmarks.deleteConfirm': 'Delete this bookmark?',

  'bookmarks.more': 'More actions for this bookmark',

  'bookmarks.menuLabel': 'Bookmark actions',

  'bookmarks.showNotes': 'Show notes',

  'bookmarks.hideNotes': 'Hide notes',

  'bookmarks.notesOn': 'Notes on this bookmark',

  'bookmarks.noLinkedNotes': 'No notes on this bookmark yet.',

  'bookmarks.openInNotes': 'Open in Notes',

  'bookmarks.askAbout': 'Ask about this place',

  'bookmarks.quickNoteTitle': 'Write a note about this place',

  'bookmarks.quickNotePlaceholder': 'A thought, a question, a link…',

  'bookmarks.quickNoteSaved': 'Note added to this bookmark.',

  'bookmarks.quickNoteError': 'Could not save this note. Your text is still here.',

  'bookmarks.bookStillOpening': 'The book is still opening. Try again in a moment.',

  'bookmarks.pdfPageNotReady': 'The PDF page is not ready yet. Try again in a moment.',

  'bookmarks.savedPosition': 'Saved position',

  'bookmarks.noteFallback': 'Note',

  'bookmarks.goTo': 'Go to bookmark: {label}',
} as const;
