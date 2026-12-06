/**
 * compose-note — draft one durable note, but never save it.
 *
 * The note is a proposal. Phase 6 shows it as a card and calls `saveNote` only
 * after the reader taps Save; nothing in this module or the runner writes it.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'Draft one durable note in the reader’s own register: two to four specific sentences, no headings and no filler.',
  'Put the draft in `answer`, and the same text in the first `proposedNotes` entry. Attach `bookmarkIds` only when the note is about a selected bookmark.',
  'The note is a proposal. Never say it was saved, and never invent a title, tag or location for it.',
  'If CONTEXT is too thin for a useful note, say what is missing instead of padding the draft.',
].join(' ');

export const composeNote: Skill = {
  id: 'compose-note',
  label: 'Compose a note',
  description: 'Draft one durable note from the book or the selected marks, as a proposal only.',
  whenToUse:
    'The reader wants a note written for them, or wants their selected marks turned into something they could keep.',
  inputHint: 'What the note should capture, and who it is for.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
