/**
 * recall-group — turn a note group into practice that reuses its words.
 *
 * The skill reads only the `groups` block of the step context: a bounded list
 * of group name + word/translation/quote entries. It never asks for the full
 * note bodies, never reaches into BOOK CONTEXT for extra vocabulary, and never
 * saves anything. A missing or empty group is one sentence, not invention.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'Work only from the NOTE GROUPS evidence in CONTEXT. The group named in THIS STEP is the only vocabulary you may use.',
  'Ignore BOOK CONTEXT, the selected marks and earlier steps for vocabulary; they may only tell you which language the reader uses.',
  'If that group is missing or has no notes, answer with exactly one sentence saying there are no words to review yet. Do not invent words, translations, quotes or a group name.',
  'Otherwise turn the group into what the reader asked for: a short story, a dialogue or a quiz. Reuse the group’s words in context, keep their spelling and language, and make the meaning recoverable from the sentence.',
  'When a note has a translation or a sentence from the book, treat both as evidence and stay faithful to them. Do not add vocabulary the group does not contain.',
  'You may propose up to three notes with a useful example sentence. They are proposals the reader may save later; never say one was saved.',
].join(' ');

export const recallGroup: Skill = {
  id: 'recall-group',
  label: 'Review a note group',
  description:
    'Turn a note group into a short story, dialogue or quiz that reuses the group’s words in context.',
  whenToUse:
    'The goal mentions an @group or asks to review, practise or reuse the words in a note group.',
  inputHint: 'The group slug and the reader’s request for a story, dialogue or quiz.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
