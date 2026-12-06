/**
 * summarize-section — compress a chapter or section into its main claims.
 */

import { composeSkillPrompt } from '../context';
import { parseSkillReply } from '../json';
import type { Skill } from '../registry';
import type { SkillPrompt, StepContext } from '../types';

const BODY = [
  'Summarise only the material present in CONTEXT.',
  'Write three to six sentences that carry the section’s main claims in reading order, then three short bullets naming what matters and why.',
  'Cite each claim’s chapter at the end of its sentence. Use the book’s own terms for its concepts.',
  'If the requested section is not in CONTEXT, name the section that is missing and stop. Do not summarise a different chapter as if it were the requested one.',
].join(' ');

export const summarizeSection: Skill = {
  id: 'summarize-section',
  label: 'Summarise a section',
  description: 'Compress a chapter or section into its main claims and three takeaways.',
  whenToUse:
    'The reader wants a chapter, section or long passage compressed before deciding what to read or remember.',
  inputHint: 'The chapter or section to summarise, named as it appears in the book.',
  buildPrompt(ctx: StepContext): SkillPrompt {
    return composeSkillPrompt(ctx, BODY);
  },
  parse: parseSkillReply,
};
