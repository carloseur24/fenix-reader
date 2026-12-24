/**
 * The study agent's durable data model.
 *
 * One task is one goal the reader stated. The planner turns it into one to six
 * steps; each step runs one skill with a fresh, distilled context. Only
 * `summary` crosses a step boundary; `answer`, `citations` and `proposedNotes`
 * belong to the step that produced them and are never replayed into a later
 * prompt. The task's selected passage is the one explicit exception: it is
 * re-bounded and re-supplied to each step as evidence.
 *
 * The only import is the frozen `SelectionQuote` type: it is erased at build
 * time and `contracts` imports nothing, so `db/schema.ts` importing `AgentTask`
 * from here cannot create a runtime cycle.
 *
 * No browser API at module scope.
 */

import type { SelectionQuote } from '../contracts';

/** The most steps a plan may contain. The planner enforces it; the runner too. */
export const MAX_STEPS = 6;

/** Planner call plus step calls. A retry spends the same budget. */
export const MAX_CALLS = 8;

/** The most note groups one goal may mention with `@slug`. */
export const MAX_TASK_GROUPS = 3;

export type AgentTaskStatus =
  | 'planning'
  | 'running'
  | 'paused'
  | 'done'
  | 'error'
  | 'cancelled';

export type AgentStepStatus = 'pending' | 'running' | 'done' | 'error' | 'skipped';

/**
 * One chapter or page a skill leaned on. The number and label mirror the
 * `[ch N · §Title]` form the study prompts already teach the model to cite.
 */
export interface AgentCitation {
  /** 1-based chapter number (or PDF page) when the model knows it. */
  chapter?: number;
  /** Chapter or page label; always present, with a neutral fallback. */
  label: string;
  /** A short exact phrase from the context, when the skill quoted one. */
  quote?: string;
}

/**
 * A note the skill drafted but did not save. The runner never writes these;
 * Phase 6's UI calls `saveNote` only after the reader taps Save.
 */
export interface AgentProposedNote {
  /** Stable within the step, so the UI can key a card across re-renders. */
  id: string;
  body: string;
  /** Selected bookmark ids the draft refers to; unknown ids are the UI's job. */
  bookmarkIds?: string[];
}

export interface AgentStep {
  id: string;
  /** Skill id from the registry. Kept as a string so a stale row still loads. */
  skill: string;
  /** What the planner asked this step to do. */
  input: string;
  status: AgentStepStatus;
  /**
   * One sentence describing what this step established. This is the ONLY field
   * a later step may read, which is what keeps the context isolated.
   */
  summary: string;
  /** The reader-facing answer. Never replayed into a later step's prompt. */
  answer: string;
  citations: AgentCitation[];
  proposedNotes: AgentProposedNote[];
  /** Zero-based indices of earlier steps that must finish first. */
  dependsOn: number[];
  /**
   * Round-trip time of this step's model call, in milliseconds. Recorded for
   * every successful call and shown only when the reader turns timings on.
   */
  latencyMs?: number;
  createdAt: number;
  updatedAt: number;
  /** One actionable sentence when `status === 'error'`. */
  error?: string;
}

export interface AgentTask {
  id: string;
  bookId: string;
  /** Deterministic `thread:<bookId>` the chat view reads. */
  threadId: string;
  /** The reader's original goal, verbatim. */
  goal: string;
  /** Artifact ids (`bm_…` / `note_…`) selected for the whole task. */
  refs: string[];
  /**
   * Note groups the goal mentioned with `@slug`, resolved against the book
   * when the task was created. At most `MAX_TASK_GROUPS`; unknown slugs are
   * ignored here and only surface as a muted chip in the composer.
   */
  groupIds?: string[];
  /**
   * The passage the reader had selected when they asked, if any. It is copied
   * out of the transient reader store at `start` and crosses step boundaries
   * only through this explicit field.
   */
  selection?: SelectionQuote;
  status: AgentTaskStatus;
  steps: AgentStep[];
  /** LLM calls spent so far, planner included. */
  calls: number;
  /** Budget exposed to the UI. New tasks use MAX_STEPS / MAX_CALLS. */
  maxSteps: number;
  maxCalls: number;
  /** One actionable sentence for `paused` or `error`. */
  error?: string;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
}

/** The skill metadata a prompt needs; avoids importing the registry in context. */
export interface SkillBrief {
  id: string;
  label: string;
  description: string;
}

/** One earlier step's distilled outcome. Raw answers never appear here. */
export interface PriorStepSummary {
  skill: string;
  summary: string;
}

/**
 * The selected passage as one step may see it: bounded, one explicit field,
 * and never sourced from the chat transcript. `label` is a chapter/page hint,
 * not an anchor to resolve.
 */
export interface StepSelection {
  text: string;
  context?: string;
  label?: string;
}

/**
 * One note inside a mentioned group, reduced to the three fields recall
 * needs. Never the full note body: a group can hold an unlimited number of
 * notes, and only a bounded digest crosses a step boundary.
 */
export interface StepGroupNote {
  /** The vocabulary word, or the leading text of an ordinary note. */
  word: string;
  /** The gloss, when the note was captured by the vocabulary flow. */
  translation?: string;
  /** The exact sentence from the book, when the note kept one. */
  quote?: string;
}

/** One note group the reader mentioned, already bounded for this step. */
export interface StepGroup {
  id: string;
  /** Display name, sanitized as untrusted text and flattened to one line. */
  name: string;
  /** Stable `@slug` handle used by the goal. */
  slug: string;
  /** Total notes in the group, even when only a few fit the digest. */
  noteCount: number;
  /** The notes that fit the per-step group budget. */
  notes: StepGroupNote[];
}

/**
 * A fresh, budgeted context for exactly one step. Built from the task, the
 * selected marks and the book; never from the raw chat transcript.
 */
export interface StepContext {
  taskId: string;
  bookId: string;
  goal: string;
  /** The reader's latest instruction; usually equal to `goal`. */
  instruction: string;
  step: { id: string; skill: string; input: string };
  skill: SkillBrief;
  book: { title: string; author: string; kind: 'epub' | 'pdf' };
  /** The selected passage, bounded; evidence for this step only. */
  selection?: StepSelection;
  refs: {
    selected: string[];
    /** Selected refs that no longer resolve; omitted from `digest`. */
    missing: string[];
    /** The selected-marks block, or '' when nothing resolved. */
    digest: string;
  };
  /** Mentioned note groups, bounded; absent when the goal named none. */
  groups?: StepGroup[];
  prior: PriorStepSummary[];
  /** Retrieval output (outline, current chapter, BM25 passages), already trimmed. */
  passages: string;
  /** The hard budget this context was built against. */
  budgetChars: number;
  /** Size of the context plus reserved prompt scaffolding. */
  chars: number;
}

export interface SkillPrompt {
  system: string;
  prompt: string;
}

/** What every skill returns after parsing the model's reply. */
export interface SkillReply {
  summary: string;
  answer: string;
  citations: AgentCitation[];
  proposedNotes: AgentProposedNote[];
  /** True when the model ignored the JSON envelope and returned prose. */
  plainText: boolean;
}

/** The one LLM call surface the planner and runner share. */
export interface AgentCallRequest {
  system: string;
  prompt: string;
  signal?: AbortSignal;
}

export type AgentCall = (request: AgentCallRequest) => Promise<string>;

/** One planner step before the runner gives it an id and timestamps. */
export interface PlannedStep {
  skill: string;
  input: string;
  /** Zero-based indices of earlier steps only. */
  dependsOn: number[];
}
