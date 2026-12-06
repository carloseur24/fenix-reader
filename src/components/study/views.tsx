/**
 * The one place that maps a rail view to its component.
 *
 * Phase 2 ships stubs for Ask/Notes/Bookmarks and mounts Listen as-is. Later
 * phases replace a component file without touching this map or the shell.
 */
import type { BookRecord } from '../../lib/contracts';
import type { RailFocus, RailView } from '../chrome/rail-store';
import AskPanel from '../chat/AskPanel';
import BookmarksPanel from '../artifacts/BookmarksPanel';
import NotesPanel from '../artifacts/NotesPanel';
import ListenPane from '../player/ListenPane';

export interface StudyViewProps {
  view: RailView;
  book: BookRecord;
  focus: RailFocus | null;
}

export default function StudyView({ view, book, focus }: StudyViewProps) {
  switch (view) {
    case 'ask':
      return <AskPanel book={book} focus={focus} />;
    case 'notes':
      return <NotesPanel book={book} focus={focus} />;
    case 'bookmarks':
      return <BookmarksPanel book={book} focus={focus} />;
    case 'listen':
      return <ListenPane bookId={book.id} />;
  }
}
