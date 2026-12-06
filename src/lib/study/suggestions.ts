/**
 * Three "Try asking" prompts derived from the outline and the current location.
 *
 * They are deliberately answerable *from this book*: one recall, one
 * explanation, one action. When the book has no outline yet (or none at all)
 * the fallbacks still work because they name the book, not a chapter.
 *
 * Pure module: the dock re-derives on a 5 s location poll, so this must stay
 * allocation-cheap.
 */

import type { MessageKey, Vars } from '../../i18n';
import type { OutlineEntry, StudyOutline } from './outline';
import { oneLine } from './text';

/** A prompt is an i18n key plus its `{token}` values; the dock translates it. */
export interface StudySuggestion {
  key: MessageKey;
  vars?: Vars;
}

function label(entry: OutlineEntry | null): string {
  return entry ? oneLine(entry.label, 64) : '';
}

function nextEntry(outline: StudyOutline | null, current: OutlineEntry | null): OutlineEntry | null {
  if (!outline || outline.entries.length === 0) return null;
  if (!current) return outline.entries[0] ?? null;
  const index = outline.entries.findIndex((entry) => entry.number === current.number);
  if (index < 0) return null;
  return outline.entries[index + 1] ?? null;
}

export function deriveSuggestions(
  outline: StudyOutline | null,
  current: OutlineEntry | null,
  bookTitle?: string,
): StudySuggestion[] {
  const title = bookTitle?.trim();

  if (!outline || outline.entries.length === 0) {
    return [
      title
        ? { key: 'chat.promptArgue', vars: { title: oneLine(title, 48) } }
        : { key: 'chat.promptReadNext' },
      { key: 'chat.promptExplainChapter' },
      { key: 'chat.promptQuiz' },
    ];
  }

  if (outline.kind === 'pdf') {
    const page = current?.page ?? 1;
    const total = outline.entries.length;
    const end = Math.min(total, page + 9);
    return [
      { key: 'chat.promptQuizPages', vars: { start: page, end } },
      { key: 'chat.promptArguePages', vars: { start: page, end } },
      page < total
        ? { key: 'chat.promptLookForPage', vars: { page: page + 1 } }
        : { key: 'chat.promptLastPageAction' },
    ];
  }

  const here = label(current) || label(outline.entries[0] ?? null);
  const next = label(nextEntry(outline, current));

  return [
    here
      ? { key: 'chat.promptQuizChapter', vars: { chapter: here } }
      : { key: 'chat.promptQuiz' },
    next && here
      ? { key: 'chat.promptChapterRelation', vars: { next, here } }
      : next
        ? { key: 'chat.promptExplainChapterNamed', vars: { chapter: next } }
        : here
          ? { key: 'chat.promptExplainChapterNamed', vars: { chapter: here } }
          : { key: 'chat.promptExplainChapter' },
    here
      ? { key: 'chat.promptActionChapter', vars: { chapter: here } }
      : { key: 'chat.promptAction' },
  ];
}
