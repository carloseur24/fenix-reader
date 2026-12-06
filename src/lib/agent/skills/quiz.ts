/**
 * quiz — test recall with answers withheld.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'Write exactly five numbered questions, easiest first. Withhold every answer, hint and answer key.',
  'Each question must be answerable from CONTEXT as written. Cite the source chapter on the question line.',
  'If the goal says to quiz the reader’s notes, build the questions from the selected notes only; use the book just to keep a question fair.',
  'Do not add an action, a calibration question or a summary of the chapter. One short line may tell the reader to answer before revealing anything.',
].join(' ');

export const quiz: Skill = {
  id: 'quiz',
  label: 'Quiz',
  description:
    'Write five recall questions from the book or the reader’s marks, with answers withheld.',
  whenToUse:
    'The reader wants to test recall of a chapter, a passage or their own notes, rather than read another explanation.',
  inputHint: 'What to quiz (chapter, passage or notes) and any constraint on the questions.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
