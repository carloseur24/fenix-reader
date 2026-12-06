/**
 * find-in-book — locate a phrase and answer honestly when it is absent.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'This is a lookup, not an explanation.',
  'Locate the phrase or idea in CONTEXT. Quote at most one short phrase, exactly as it appears, and name its chapter. Cite the location at the end of the sentence.',
  'If no passage matches, answer exactly “Not in this book.” Do not offer a similar passage as if it were the match.',
  'Do not summarise the chapter, give an action or ask a calibration question. The location and the matching words are the whole answer.',
].join(' ');

export const findInBook: Skill = {
  id: 'find-in-book',
  label: 'Find in the book',
  description: 'Locate a phrase or idea in the book and report the chapter, or say it is absent.',
  whenToUse:
    'The reader wants a specific phrase, name or idea located in the book rather than explained.',
  inputHint: 'The exact phrase or idea to find.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
