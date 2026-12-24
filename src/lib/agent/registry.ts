/**
 * The skill registry: one agent, nine harness-selected skills.
 *
 * A skill is a prompt builder plus a parser, never a tool. The planner chooses
 * an id from this table; the runner instantiates it. The model never sees a
 * tool list and never chooses what to run.
 *
 * Every skill obeys the same contract:
 *   - it reads only its `StepContext`;
 *   - it returns the JSON envelope parsed by `json.ts` (`summary`, `answer`,
 *     `citations`, `proposedNotes`);
 *   - it may propose notes but never writes them.
 *
 * No browser API at module scope.
 */

import { parseSkillReply } from './json';
import type { SkillBrief, SkillPrompt, SkillReply, StepContext } from './types';

import { answerFromBook } from './skills/answer';
import { composeNote } from './skills/compose';
import { connectIdeas } from './skills/connect';
import { explainPassage } from './skills/explain';
import { findInBook } from './skills/find';
import { planNext } from './skills/plan';
import { quiz } from './skills/quiz';
import { recallGroup } from './skills/recall';
import { summarizeSection } from './skills/summarize';

export const SKILL_IDS = [
  'answer-from-book',
  'explain-passage',
  'summarize-section',
  'quiz',
  'find-in-book',
  'connect-ideas',
  'plan-next',
  'compose-note',
  'recall-group',
] as const;

export type SkillId = (typeof SKILL_IDS)[number];

export interface Skill {
  id: SkillId;
  /** Short human label; also shown in the plan card. */
  label: string;
  /** One sentence describing the job. */
  description: string;
  /** The planner-facing "choose me when…" sentence. */
  whenToUse: string;
  /** What the planner should put in `input`. */
  inputHint: string;
  /** Build the system/user prompt from this step's isolated context. */
  buildPrompt(ctx: StepContext): SkillPrompt;
  /** Parse the streamed reply. Must degrade, never throw. */
  parse(raw: string): SkillReply;
}

export const AGENT_SKILLS: readonly Skill[] = [
  answerFromBook,
  explainPassage,
  summarizeSection,
  quiz,
  findInBook,
  connectIdeas,
  planNext,
  composeNote,
  recallGroup,
];

const BY_ID = new Map<string, Skill>(
  AGENT_SKILLS.map((skill): [string, Skill] => [skill.id, skill]),
);

export const DEFAULT_SKILL_ID: SkillId = 'answer-from-book';

export function getSkill(id: string): Skill | undefined {
  return BY_ID.get(id);
}

/** Resolve a stored id; an unknown id falls back instead of breaking a run. */
export function requireSkill(id: string): Skill {
  const skill = BY_ID.get(id) ?? BY_ID.get(DEFAULT_SKILL_ID);
  if (!skill) throw new Error('The answer skill is not registered.');
  return skill;
}

export function isSkillId(value: unknown): value is SkillId {
  return typeof value === 'string' && BY_ID.has(value);
}

/** The compact metadata a step context carries without importing this module. */
export function briefFor(skill: Skill): SkillBrief {
  return { id: skill.id, label: skill.label, description: skill.description };
}

/**
 * The planner's catalogue. It is deliberately behavioural ("use when…") rather
 * than a list of adjectives, so a small model can pick by job.
 */
export function skillCatalogText(): string {
  return AGENT_SKILLS.map(
    (skill) =>
      `- ${skill.id} — ${skill.description} Use when: ${skill.whenToUse} Input: ${skill.inputHint}`,
  ).join('\n');
}

/** Re-exported so tests and callers have one import for the envelope parser. */
export { parseSkillReply };
