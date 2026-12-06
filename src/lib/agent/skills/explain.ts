/**
 * explain-passage — explain what a selected passage is doing in its chapter.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'The selected marks identify the passage (or passages) the reader saved.',
  'Explain what the passage is doing in its chapter’s argument: the move it makes, what it is responding to, and why the author put it there.',
  'Then say what to notice on a reread, in one or two sentences.',
  'Quote at most eight words at a time, exactly as they appear in CONTEXT. Cite the chapter at the end of each claim.',
  'Do not summarise the whole book and do not invent context that is not in CONTEXT.',
].join(' ');

export const explainPassage: Skill = {
  id: 'explain-passage',
  label: 'Explain a passage',
  description: 'Explain what a selected passage or bookmark is doing in its chapter.',
  whenToUse:
    'The reader selected a bookmark, note or passage and wants to understand it well enough to use it.',
  inputHint: 'Which passage to explain, and what the reader wants to understand about it.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
