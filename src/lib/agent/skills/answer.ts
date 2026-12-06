/**
 * answer-from-book — the default skill and the planner's fallback.
 *
 * A direct question that one response can settle. It is also the single step
 * used when the planner's output cannot be trusted, so it must work with the
 * thinnest possible context.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'Answer the goal’s question directly, from CONTEXT.',
  'The first two sentences are the answer. Then give the book’s own mechanism, example or distinction that makes it true.',
  'Cite every claim taken from the book at the end of its sentence, in the form [ch N · §Title]. Use only chapters that appear in CONTEXT.',
  'If CONTEXT does not cover the question, say exactly “not in this book” and stop. Do not fill the gap from general knowledge.',
  'Stay under 220 words unless the goal explicitly asks for more.',
].join(' ');

export const answerFromBook: Skill = {
  id: 'answer-from-book',
  label: 'Answer from the book',
  description: 'Answer the reader’s question directly, using the indexed book text as evidence.',
  whenToUse:
    'The reader asked a direct question that one response can settle, or the goal needs a baseline answer before anything else.',
  inputHint: 'The question, narrowed to one sentence.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
