/**
 * English messages — `compare` surface.
 * Keys keep their `compare.` prefix; merged by `./index`.
 */
export const compare = {
  'compare.kicker': 'Compare',

  'compare.title': 'Sources side by side',

  'compare.paneCount': '{count} of 3 books',

  'compare.linkMovement': 'Link movement',

  'compare.linkHint':
    'When linked, every following pane keeps the same relative progress. Turn it off to move each book on its own.',

  'compare.paneListLabel': 'Books in this comparison',

  'compare.kindEpub': 'EPUB',

  'compare.kindPdf': 'PDF',

  'compare.mainBook': 'Main book',

  'compare.source': 'Source',

  'compare.sourceAnnounce': 'Linked movement now follows {title}.',

  'compare.follow': 'Follow',

  'compare.followPane': 'Follow movement in {title}',

  'compare.removePane': 'Remove {title}',

  'compare.addPane': 'Add a book',

  'compare.addHint': 'Choose another book from your shelf.',

  'compare.paneLimit': 'Three books is the maximum.',

  'compare.close': 'Back to single book',

  'compare.details': 'Manage books',

  'compare.detailsHide': 'Hide books',

  'compare.tabsLabel': 'Books in this comparison',

  'compare.tabLoading': 'Opening…',

  'compare.tabError': 'Unavailable',

  'compare.tabEmpty': 'Not available',

  'compare.progress': '{percent}% read',

  'compare.paneRegion': 'Reading pane: {title}',

  'compare.loading': 'Opening {title}…',

  'compare.paneErrorTitle': '{title} could not be opened',

  'compare.paneMissingTitle': 'This book could not be opened',

  'compare.paneErrorBody':
    'It may have been deleted from this device, or the file may be damaged.',

  'compare.retry': 'Try again',

  'compare.paneEmptyTitle': 'This book is not available',

  'compare.paneEmptyBody': 'It may have been deleted from this device.',

  'compare.openSingle': 'Open single book',

  'compare.backToLibrary': 'Back to library',

  'compare.emptyTitle': 'Nothing to compare',

  'compare.emptyBody':
    'This compare link does not name two or three books on this device.',

  'compare.onlyPrimaryBody':
    'Only one book in this link is available on this device, so there is nothing to compare.',

  'compare.invalidTitle': 'That compare link is not valid',

  'compare.invalidBody':
    'Compare needs two or three books. The reader opened the single book instead.',
} as const;
