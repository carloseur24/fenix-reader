/**
 * The three chat verbs, as prompt builders.
 *
 * Each verb has exactly one prompt shape. The matching response contract lives
 * in `lib/study/artifacts-context.ts` (`verbDirective`) and is selected by the
 * one-shot turn state primed by the button — the model never picks the format.
 *
 * These functions are pure so Phase 13 can assert the prompt a click produces
 * without a DOM or a provider.
 */

import type { Bookmark, Note } from '../../../lib/contracts';
import { oneLine } from '../../../lib/study/text';

export interface LabelledNote {
  note: Note;
  label: string;
}

const PROMPT_QUOTE_CHARS = 240;
const PROMPT_NOTE_CHARS = 260;
const MAX_QUIZ_NOTES = 8;

/**
 * A bookmark row's verb. The label is the resolved chapter; the excerpt is the
 * page text Phase 9 stored. The digest supplies the tagged artifact; this
 * message names the exact passage so the model cannot explain the wrong one.
 */
export function explainBookmarkPrompt(bookmark: Bookmark, label: string): string {
  const cleanLabel = oneLine(label, 80);
  const excerpt = oneLine(bookmark.excerpt, PROMPT_QUOTE_CHARS);
  const where = cleanLabel && cleanLabel !== 'Saved place' ? ` from ${cleanLabel}` : '';
  const usable = excerpt && !/^Saved position$/i.test(excerpt) && excerpt !== cleanLabel;
  const passage = usable ? `: “${excerpt}”` : '';
  return `Explain this bookmark${where}${passage}. What is it doing in the chapter’s argument, and what should I notice when I reread it?`;
}

/**
 * The notes are repeated in the user turn on purpose: the system digest is
 * budgeted (the newest few), while a quiz may use the eight most recent notes.
 * Notes 1..n line up with the digest's `[N#]` codes for the same rows, so refs
 * still resolve.
 */
export function quizNotesPrompt(notes: readonly LabelledNote[]): string {
  const picked = notes.slice(0, MAX_QUIZ_NOTES);
  const lines = picked.map(({ note, label }, index) => {
    // A percentage or "Saved place" is not a chapter; leave it out rather than
    // feeding the model a label that reads like content.
    const cleanLabel = oneLine(label, 60);
    const where = /^\d+%$/.test(cleanLabel) || cleanLabel === 'Saved place' ? '' : cleanLabel;
    const body = oneLine(note.body, PROMPT_NOTE_CHARS);
    return `[N${index + 1}] ${where ? `${where} — ` : ''}${body}`;
  });

  return [
    'Quiz me on my notes. Five numbered questions, answers hidden.',
    'Use only these notes:',
    ...lines,
  ].join('\n');
}

/**
 * The reader's phrase, not their question. The local BM25 precheck decides
 * whether this prompt is sent at all, so a miss is answered without a model
 * call and this prompt only ever runs when a passage exists.
 */
export function findInBookPrompt(query: string): string {
  return `Find where “${oneLine(query, 160)}” is in this book. Name the chapter and the matching phrase; if it is not there, say so.`;
}
