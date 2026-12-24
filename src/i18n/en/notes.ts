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

  'notes.filterHighlights': 'Highlights',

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

  'notes.highlightsEmpty':
    'No highlights yet. Select a passage in a PDF and choose Highlight.',

  'notes.noMatches': 'No notes match “{query}”.',

  'notes.noFilter': 'No notes in this filter.',

  'notes.noteSaved': 'Note saved.',

  'notes.noteUpdated': 'Note updated.',

  'notes.highlightUpdated': 'Highlight updated.',

  'notes.noteDeleted': 'Note deleted.',

  'notes.highlightDeleted': 'Highlight deleted.',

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

  'notes.highlightUpdateFailed': 'Could not update the highlight.',

  'notes.deleteFailed': 'Could not delete the note.',

  'notes.highlightDeleteFailed': 'Could not delete the highlight.',

  'notes.noteMissing': 'This note is no longer here.',

  'notes.highlightMissing': 'This highlight is no longer here.',

  'notes.bookmarkMissing': 'That bookmark is no longer available.',

  'notes.deleteConfirm': 'Delete this note?',

  'notes.highlightDeleteConfirm': 'Delete this highlight?',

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

  'notes.editHighlight': 'Edit colour and note',

  'notes.highlightColor': 'Highlight colour',

  'notes.highlightColorAccent': 'Accent',

  'notes.highlightColorAmber': 'Amber',

  'notes.highlightColorTeal': 'Teal',

  'notes.highlightBodyLabel': 'Note on this highlight',

  'notes.highlightBodyPlaceholder': 'Add a note (optional)',

  'notes.goToPage': 'Go to page',

  'notes.goToPageAt': 'Go to page {page}',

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

  'notes.groupFilterLabel': 'Filter by group',

  'notes.groupAll': 'All',

  'notes.groupUngrouped': 'Ungrouped',

  'notes.vocabularyGroup': 'Vocabulary',

  'notes.groupOptionLabel': '{name}: {count}',

  'notes.groupsEmpty':
    'Groups belong to this book. Create one to collect related notes.',

  'notes.groupCreate': 'New group',

  'notes.groupRenameTitle': 'Rename group',

  'notes.groupNameLabel': 'Group name',

  'notes.groupNamePlaceholder': 'e.g. Arguments to revisit',

  'notes.groupNameRequired': 'Enter a group name.',

  'notes.groupSlugHint': 'Handle: @{slug}',

  'notes.groupSlugTaken':
    'Another group already uses this handle. A number will be added to keep it distinct.',

  'notes.groupColorLabel': 'Colour',

  'notes.groupColorDefault': 'Default',

  'notes.groupSubmitCreate': 'Create group',

  'notes.groupSubmitRename': 'Save name',

  'notes.groupCreateHint':
    'Groups belong to this book. Notes can move between groups at any time.',

  'notes.groupCreateFailed': 'Could not create the group.',

  'notes.groupRenameFailed': 'Could not rename the group.',

  'notes.groupLimit': 'This book already has the maximum number of groups.',

  'notes.groupCreated': 'Group created.',

  'notes.groupRenamed': 'Group renamed.',

  'notes.groupMenuLabel': 'Group actions',

  'notes.groupRename': 'Rename',

  'notes.groupDelete': 'Delete group',

  'notes.groupDeleteWarning':
    'Delete “{name}”? Its notes are kept and become ungrouped.',

  'notes.groupDeleteConfirm': 'Delete group',

  'notes.groupDeleteFailed': 'Could not delete the group.',

  'notes.groupDeleted': 'Group deleted. Its notes are now ungrouped.',

  'notes.groupReview': 'Review group',

  'notes.reviewVocabulary': 'Review vocabulary',

  'notes.reviewWord': 'Review',

  'notes.reviewWordAria': 'Review “{word}”',

  'notes.vocabularyReviewGoal':
    '@vocabulary Turn these words into a short story that uses each one in context.',

  'notes.vocabularyWordReviewGoal':
    '@vocabulary Review “{word}” and use it in a new sentence.',

  'notes.vocabAutoCapture': 'Save words automatically',

  'notes.vocabAutoCaptureHint':
    'Each translation saves the word and the sentence around it — never audio or page images.',

  'notes.vocabAutoCaptureFailed': 'Could not save this preference.',

  'notes.groupReviewNoNotes': 'This group has no notes to review yet.',

  'notes.groupEmpty': 'No notes in this group yet.',

  'notes.ungroupedEmpty': 'No ungrouped notes.',

  'notes.groupPickerLabel': 'Group',

  'notes.groupPickerEmpty': 'No groups yet. Create one in Notes.',

  'notes.groupMove': 'Move',

  'notes.groupMoveTo': 'Move to group',

  'notes.groupMoveNone': 'No group',

  'notes.groupMoved': 'Note moved to “{name}”.',

  'notes.groupMovedOut': 'Note removed from its group.',

  'notes.groupMoveFailed': 'Could not move the note.',

  'notes.moving': 'Moving…',
} as const;
