/**
 * English messages — `notes` surface.
 * Keys keep their `notes.` prefix; merged by `./index`.
 */
export const notes = {
  'notes.title': 'Notes',

  'notes.newNote': 'New note',

  'notes.editNote': 'Edit note',

  'notes.searchLabel': 'Search notes',

  'notes.searchPlaceholder': 'Search notes',

  'notes.filterLabel': 'Filter notes',

  'notes.filterAll': 'All',

  'notes.filterLinked': 'Linked',

  'notes.filterStandalone': 'Standalone',

  'notes.filterChapter': 'This chapter',

  'notes.countZero': '0 notes',

  'notes.countOne': '1 note',

  'notes.countMany': '{count} notes',

  'notes.studyNotes': 'Study these notes',

  'notes.studyNoMatches': 'No notes to study in this view.',

  'notes.loading': 'Loading notes…',

  'notes.readError': 'Could not read notes.',

  'notes.noBook': 'Open a book to write a note.',

  'notes.empty': 'No notes yet. Start with a thought.',

  'notes.noMatches': 'No notes match “{query}”.',

  'notes.noFilter': 'No notes in this filter.',

  'notes.noteSaved': 'Note saved.',

  'notes.noteUpdated': 'Note updated.',

  'notes.noteDeleted': 'Note deleted.',

  'notes.savedWithDropsOne':
    'Note saved. 1 linked bookmark was unavailable and was left out.',

  'notes.savedWithDropsMany':
    'Note saved. {count} linked bookmarks were unavailable and were left out.',

  'notes.updatedWithDropsOne':
    'Note updated. 1 linked bookmark was unavailable and was left out.',

  'notes.updatedWithDropsMany':
    'Note updated. {count} linked bookmarks were unavailable and were left out.',

  'notes.linksUpdateFailed':
    'The note was saved, but its bookmark links could not be checked.',

  'notes.saveFailed': 'Could not save the note. Your text is still here.',

  'notes.updateFailed': 'Could not update the note. Your text is still here.',

  'notes.deleteFailed': 'Could not delete the note.',

  'notes.noteMissing': 'This note is no longer here.',

  'notes.bookmarkMissing': 'That bookmark is no longer available.',

  'notes.deleteConfirm': 'Delete this note?',

  'notes.askAbout': 'Ask about this note',

  'notes.fromAsk': 'From Ask',

  'notes.edited': 'edited',

  'notes.emptyNote': 'Empty note',

  'notes.noAnchor': 'No saved position',

  'notes.savedPlace': 'Saved place',

  'notes.pageLabel': 'Page {page}',

  'notes.currentPosition': 'your current position',

  'notes.atAnchor': 'At {anchor}',

  'notes.jumpToNote': 'Go to note at {anchor}',

  'notes.jumpToBookmark': 'Go to bookmark: {label}',

  'notes.bookmarkFallback': 'Bookmark',

  'notes.unavailableBookmark': 'Unavailable bookmark',

  'notes.noteInvalid': 'This note has no reachable page in this book.',

  'notes.bookmarkInvalid': 'This bookmark has no reachable page in this book.',

  'notes.bookOpening': 'The book is still opening. Try again in a moment.',

  'notes.back': 'Back to notes',

  'notes.selectedText': 'Selected text',

  'notes.removeQuote': 'Remove quote',

  'notes.bodyLabel': 'Note text',

  'notes.bodyPlaceholder': 'What do you want to remember?',

  'notes.saveNote': 'Save note',

  'notes.saveChanges': 'Save changes',

  'notes.linkBookmarks': 'Link bookmarks',

  'notes.linkBookmarksCount': 'Link bookmarks ({count})',

  'notes.linkLimit': 'A note can link up to 32 bookmarks.',

  'notes.selectedLinks': 'Linked bookmarks',

  'notes.pickerLabel': 'Bookmarks to link',

  'notes.pickerSearch': 'Search bookmarks',

  'notes.pickerHint': 'Choose any bookmarks this note belongs to.',

  'notes.pickerEmpty': 'No bookmarks yet.',

  'notes.pickerNoMatch': 'No bookmarks match “{query}”.',

  'notes.linkedNotesOne': '1 note',

  'notes.linkedNotesMany': '{count} notes',

  'notes.removeBookmarkLink': 'Remove {label}',
} as const;
