/**
 * plan-next — turn the current position into a short, concrete study plan.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'Give a three-step plan. Each step must be doable in ten minutes and tied to a chapter or passage named in CONTEXT.',
  'One sentence per step: the action, the chapter, and what to look for while doing it.',
  'End with one sentence on how the reader will know the plan worked.',
  'Cite the chapters you name. Do not pad the plan with generic study advice that could apply to any book.',
].join(' ');

export const planNext: Skill = {
  id: 'plan-next',
  label: 'Plan the next step',
  description: 'Turn the reader’s current position into a three-step, ten-minute study plan.',
  whenToUse:
    'The reader asks what to read, practise or review next, or wants a goal turned into concrete sessions.',
  inputHint: 'The outcome the reader wants, plus any time limit or constraint.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
