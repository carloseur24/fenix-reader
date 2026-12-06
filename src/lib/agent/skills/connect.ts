/**
 * connect-ideas — build a defensible bridge between two or more ideas.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'Name the shared thread between the ideas in one sentence.',
  'Then show how each idea participates in that thread, and finish with one tension, limit or cost the book itself acknowledges.',
  'Cite each chapter you use at the end of the sentence. Keep the connection inside what CONTEXT supports; if the book does not connect them, say so plainly.',
  'Do not invent a synthesis the book never makes. An honest “these are adjacent, not connected” is a valid answer.',
].join(' ');

export const connectIdeas: Skill = {
  id: 'connect-ideas',
  label: 'Connect ideas',
  description: 'Show a defensible connection between two chapters, marks or ideas.',
  whenToUse:
    'The reader wants two or more ideas, chapters or notes related, compared or reconciled.',
  inputHint: 'The two or more ideas to connect, named as they appear in the book.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
