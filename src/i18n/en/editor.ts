/**
 * English messages — `editor` surface.
 * Keys keep their `editor.` prefix; merged by `./index`.
 */
export const editor = {
  'editor.kicker': 'Markdown editor',

  'editor.action': 'Edit Markdown',

  'editor.wordCount': 'Words: {count}',

  'editor.noChanges': 'No changes yet',

  'editor.unsaved': 'Unsaved changes',

  'editor.download': 'Download .md',

  'editor.viewLabel': 'Editor view',

  'editor.sourceTab': 'Source',

  'editor.previewTab': 'Preview',

  'editor.sourceLabel': 'Markdown source',

  'editor.previewLabel': 'Markdown preview',

  'editor.previewEmpty': 'Nothing to preview yet.',

  'editor.hint':
    'No autosave. Closing with unsaved changes asks before discarding them.',

  'editor.saveHint':
    'Cmd/Ctrl+S saves. Tab moves focus; type two spaces to indent.',

  'editor.savedReloading': 'Saved. Reopening the book…',

  'editor.unsavedTitle': 'Discard your changes?',

  'editor.unsavedBody':
    'Your edits have not been saved. Discarding closes the editor and keeps the last saved version of the book.',

  'editor.keepEditing': 'Keep editing',

  'editor.discard': 'Discard changes',

  'editor.error.empty': 'Write something before saving.',

  'editor.error.tooLarge':
    'This Markdown is larger than the 8 MiB editing limit.',

  'editor.error.tooManyHeadings':
    'This Markdown has too many headings to rebuild as a book.',

  'editor.error.invalid': 'This Markdown cannot be saved.',

  'editor.error.missingBook': 'This book is no longer in your library.',

  'editor.error.notMarkdown': 'Only Markdown books can be edited.',

  'editor.error.hashCollision':
    'Another book in your library already contains this Markdown: {title}.',

  'editor.error.rebuild':
    'The edited Markdown could not be rebuilt into a book.',

  'editor.error.save': 'The edited book could not be saved.',

  'editor.error.generic':
    'Something went wrong while saving. Your text is still here.',

  'editor.error.downloadUnavailable':
    'The original Markdown could not be recovered for download.',
} as const;
