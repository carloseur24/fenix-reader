/**
 * The legacy system-prompt seam for the pre-agent chat runtime.
 *
 * The current Ask surface uses `lib/agent/*`: the planner selects a skill and
 * each step builds an isolated prompt. This module remains as the fallback
 * used by tests and by any caller that still wants the old study contract; its
 * `buildStudyPrompt` path reads the chunk table, outline, reader location and
 * the selected artifacts.
 *
 * `buildFallbackPrompt` deliberately stays the baseline: it is the last resort
 * when the study path throws, and it is honest that it cannot see the book
 * rather than pretending to cite it.
 */

import type { StudyMode } from './prefs';
import { buildStudyPrompt, type StudyPromptRequest, type StudyPromptPreview } from '../study/prompt';
import { sanitizeUntrustedLabel } from '../study/retrieval';

export type { StudyPromptRequest, StudyPromptPreview };

/** Structurally the same as the transport `ChatTurn`; kept local to avoid a
 *  prompt → stream dependency. */
export interface PromptTurn {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface PromptContext {
  /** The open book, or undefined for the library scope. Phase 6 retrieves by this. */
  bookId?: string;
  bookTitle?: string;
  bookAuthor?: string;
  mode: StudyMode;
  /** The latest user turn; the retrieval query for Phase 6. */
  question: string;
  /** Ordered history including `question`, oldest first. */
  history: readonly PromptTurn[];
}

const MODE_LINE: Record<StudyMode, string> = {
  explain: 'Explain plainly, in the reader’s language, using the book’s own vocabulary.',
  socratic: 'Open with one or two questions that make the reader think, then help them answer.',
  quiz: 'Ask five short questions and hold the answers until the reader replies.',
  apply: 'Turn the idea into one concrete action the reader can finish in ten minutes.',
};

function baselinePrompt(context: PromptContext): string {
  const title = context.bookTitle ? sanitizeUntrustedLabel(context.bookTitle, 200) : '';
  const author = context.bookAuthor ? sanitizeUntrustedLabel(context.bookAuthor, 120) : '';
  const book = title
    ? `“${title}”${author ? ` by ${author}` : ''}`
    : 'the book open in the reader';

  return [
    'You are the reading companion inside fenixReader, a private, offline-first reader.',
    `The reader is reading ${book}.`,
    MODE_LINE[context.mode],
    'Reply in the language the reader writes in. Be concise: aim for 150 words unless asked to expand.',
    'You can see this conversation and the book’s title, not its full text. When an answer depends on a passage you do not have, ask the reader to select it or say which chapter to open — do not guess at the book’s contents.',
    'Never invent quotations, page numbers, names or figures. If something is outside the book, say so in one line.',
  ].join('\n');
}

/**
 * The plain prompt, without retrieval. Exported so the chat can fall back to it
 * if Phase 6's builder throws — a retrieval failure must degrade to a working
 * chat, not a dead send.
 */
export function buildFallbackPrompt(context: PromptContext): string {
  return baselinePrompt(context);
}

/**
 * The study prompt. Retrieval inside `buildStudyPrompt` is total: a slow
 * database, a missing outline or a null ReaderHandle produces a lower-context
 * prompt, not a throw, so this resolves even when the book is not indexed yet.
 *
 * The result keeps the system role free of book text: the caller must send
 * `system` as the system message and `context` as a separate user message.
 */
export async function buildSystemPrompt(context: PromptContext): Promise<StudyPromptRequest> {
  return buildStudyPrompt(context);
}
