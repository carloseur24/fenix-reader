/**
 * The planner is untrusted-model boundary number one.
 *
 * It receives only a goal, book metadata, short ref labels, the skill catalogue
 * and earlier task summaries — never the chat transcript — and it must turn any
 * reply into a runnable plan. These tests pin the valid path, every rejection
 * rule, the fallback, and a deterministic fuzz pass over malformed plans.
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlannerPrompt,
  fallbackPlan,
  parsePlan,
  planTask,
  validatePlan,
  type PlannerInput,
} from '../../src/lib/agent/planner';
import { getSkill } from '../../src/lib/agent/registry';
import { MAX_STEPS, type AgentCall, type PlannedStep } from '../../src/lib/agent/types';

const input: PlannerInput = {
  goal: 'Explain how the loop turns practice into learning.',
  book: { title: 'The Loop', author: 'Ada Example', kind: 'epub' },
  refs: [
    { id: 'bm_loop', label: 'Bookmark · ch 1 · §The Loop' },
    { id: 'note_loop', label: 'Note · ch 2 · §Attention' },
  ],
  history: [
    { goal: 'Summarise chapter one', summary: 'The loop repeats until recall is effortless.' },
  ],
};

function planJson(steps: unknown[]): string {
  return JSON.stringify({ steps });
}

function expectRunnable(plan: PlannedStep[] | null): void {
  if (!plan) return;
  expect(plan.length).toBeGreaterThanOrEqual(1);
  expect(plan.length).toBeLessThanOrEqual(MAX_STEPS);
  plan.forEach((step, index) => {
    expect(getSkill(step.skill)).toBeDefined();
    expect(typeof step.input).toBe('string');
    expect(step.input.trim().length).toBeGreaterThan(0);
    for (const dependency of step.dependsOn) {
      expect(Number.isInteger(dependency)).toBe(true);
      expect(dependency).toBeGreaterThanOrEqual(0);
      expect(dependency).toBeLessThan(index);
    }
  });
}

describe('buildPlannerPrompt', () => {
  it('contains the goal, book, short ref labels and the catalogue — not the transcript', () => {
    // The extra property models the mistake this boundary exists to prevent:
    // one caller passing the whole chat state through.
    const withTranscript = {
      ...input,
      messages: [
        { role: 'user', content: 'CHAT TRANSCRIPT SENTINEL: earlier private question' },
        { role: 'assistant', content: 'CHAT TRANSCRIPT SENTINEL: earlier private answer' },
      ],
    } as PlannerInput & { messages: unknown[] };

    const prompt = buildPlannerPrompt(withTranscript);

    expect(prompt).toContain(input.goal);
    expect(prompt).toContain('The Loop');
    expect(prompt).toContain('Ada Example');
    expect(prompt).toContain('Bookmark · ch 1 · §The Loop');
    expect(prompt).toContain('answer-from-book');
    expect(prompt).toContain('compose-note');
    expect(prompt).not.toContain('CHAT TRANSCRIPT SENTINEL');
    // Ref labels only: the planner never needs the raw artifact ids.
    expect(prompt).not.toContain('bm_loop');
    expect(prompt).not.toContain('note_loop');
  });
});

describe('validatePlan', () => {
  it('accepts a short plan with backward dependencies', () => {
    const plan = validatePlan({
      steps: [
        { skill: 'answer-from-book', input: 'Answer the goal', dependsOn: [] },
        { skill: 'summarize-section', input: 'Compress it', dependsOn: [0] },
        { skill: 'quiz', input: 'Test recall', dependsOn: [0, 1] },
      ],
    });

    expect(plan).toEqual([
      { skill: 'answer-from-book', input: 'Answer the goal', dependsOn: [] },
      { skill: 'summarize-section', input: 'Compress it', dependsOn: [0] },
      { skill: 'quiz', input: 'Test recall', dependsOn: [0, 1] },
    ]);
  });

  it('accepts a bare array and dedupes repeated dependencies', () => {
    const plan = validatePlan([
      { skill: 'answer-from-book', input: 'One', dependsOn: [] },
      { skill: 'quiz', input: 'Two', dependsOn: [0, 0, 0] },
    ]);

    expect(plan).toEqual([
      { skill: 'answer-from-book', input: 'One', dependsOn: [] },
      { skill: 'quiz', input: 'Two', dependsOn: [0] },
    ]);
  });

  it('rejects an unknown skill id', () => {
    expect(
      validatePlan({
        steps: [{ skill: 'write-my-essay', input: 'Do it', dependsOn: [] }],
      }),
    ).toBeNull();
  });

  it('rejects a forward dependency and a self dependency', () => {
    expect(
      validatePlan({
        steps: [
          { skill: 'answer-from-book', input: 'First', dependsOn: [1] },
          { skill: 'quiz', input: 'Second', dependsOn: [] },
        ],
      }),
    ).toBeNull();

    expect(
      validatePlan({
        steps: [{ skill: 'answer-from-book', input: 'First', dependsOn: [0] }],
      }),
    ).toBeNull();
  });

  it('rejects a plan over six steps and accepts exactly six', () => {
    const step = (index: number) => ({
      skill: 'quiz',
      input: `Step ${index}`,
      dependsOn: index === 0 ? [] : [index - 1],
    });

    expect(validatePlan({ steps: Array.from({ length: 7 }, (_, index) => step(index)) })).toBeNull();
    expect(validatePlan({ steps: Array.from({ length: 6 }, (_, index) => step(index)) })).toHaveLength(6);
  });

  it('rejects malformed shapes instead of partially executing them', () => {
    const malformed: unknown[] = [
      null,
      undefined,
      42,
      'plan',
      {},
      { steps: null },
      { steps: 'one' },
      { steps: [] },
      { steps: [null] },
      { steps: [{ skill: 'quiz', input: 'x', dependsOn: 'none' }] },
      { steps: [{ skill: 7, input: 'x', dependsOn: [] }] },
      { steps: [{ skill: 'quiz', input: 'x', dependsOn: [-1] }] },
      { steps: [{ skill: 'quiz', input: 'x', dependsOn: [0.5] }] },
    ];

    for (const value of malformed) {
      expect(() => validatePlan(value)).not.toThrow();
      expect(validatePlan(value)).toBeNull();
    }
  });

  it('keeps a missing input runnable with a neutral instruction', () => {
    const plan = validatePlan({ steps: [{ skill: 'quiz', dependsOn: [] }] });
    expect(plan).not.toBeNull();
    expect(plan![0]!.input.length).toBeGreaterThan(0);
    expect(plan![0]!.input).not.toContain('undefined');
  });
});

describe('parsePlan', () => {
  it('parses plain JSON', () => {
    expect(parsePlan(planJson([{ skill: 'answer-from-book', input: 'Answer', dependsOn: [] }]))).toEqual([
      { skill: 'answer-from-book', input: 'Answer', dependsOn: [] },
    ]);
  });

  it('parses JSON inside a code fence', () => {
    const raw = '```json\n' + planJson([{ skill: 'quiz', input: 'Quiz it', dependsOn: [] }]) + '\n```';
    expect(parsePlan(raw)).toEqual([{ skill: 'quiz', input: 'Quiz it', dependsOn: [] }]);
  });

  it('parses JSON wrapped in prose', () => {
    const raw =
      'Sure — here is the smallest plan.\n\n' +
      planJson([{ skill: 'explain-passage', input: 'Explain it', dependsOn: [] }]) +
      '\n\nTell me if you want more steps.';
    expect(parsePlan(raw)).toEqual([
      { skill: 'explain-passage', input: 'Explain it', dependsOn: [] },
    ]);
  });

  it('skips prose braces and finds the real plan object', () => {
    const raw = 'Use {curly braces} in prose, then: ' +
      planJson([{ skill: 'answer-from-book', input: 'Answer', dependsOn: [] }]);
    expect(parsePlan(raw)).toHaveLength(1);
  });

  it('returns null for garbage, empty output and invalid plans', () => {
    expect(parsePlan('')).toBeNull();
    expect(parsePlan('I cannot help with that.')).toBeNull();
    expect(parsePlan('{"steps":')).toBeNull();
    expect(parsePlan('{"steps":[{"skill":"unknown","input":"x","dependsOn":[]}]}')).toBeNull();
  });
});

describe('planTask', () => {
  it('uses the parsed plan and sends an isolated planner prompt', async () => {
    const request = viRequest();
    const call: AgentCall = async (value) => {
      request.push(value);
      return planJson([{ skill: 'quiz', input: 'Quiz the loop', dependsOn: [] }]);
    };

    const plan = await planTask(input, call);

    expect(plan).toEqual([{ skill: 'quiz', input: 'Quiz the loop', dependsOn: [] }]);
    expect(request).toHaveLength(1);
    expect(request[0]!.prompt).toContain(input.goal);
    expect(request[0]!.system).toContain('JSON');
  });

  it('falls back to one answer-from-book step when the reply is garbage', async () => {
    const plan = await planTask(input, async () => 'Sorry, here is a friendly paragraph instead.');

    expect(plan).toEqual([
      {
        skill: 'answer-from-book',
        input: input.goal,
        dependsOn: [],
      },
    ]);
    expect(plan).toEqual(fallbackPlan(input.goal));
  });

  it('falls back when the reply is an invalid plan', async () => {
    const plan = await planTask(input, async () =>
      planJson([{ skill: 'not-a-skill', input: 'x', dependsOn: [] }]),
    );

    expect(plan).toHaveLength(1);
    expect(plan[0]!.skill).toBe('answer-from-book');
  });

  it('lets a call failure propagate so the runner can pause or retry', async () => {
    const call: AgentCall = async () => {
      throw new Error('network down');
    };

    await expect(planTask(input, call)).rejects.toThrow('network down');
  });
});

function viRequest(): Array<{ system: string; prompt: string }> {
  return [];
}

/**
 * Deterministic fuzz gate (part): 500 generated plans must never throw and
 * must never yield a plan the runner cannot execute.
 */
describe('planner fuzz', () => {
  it('survives 500 malformed plans with runnable output or a clean null', () => {
    const rand = mulberry32(0x5eed_1234);
    const skillPool: unknown[] = [
      'answer-from-book',
      'explain-passage',
      'summarize-section',
      'quiz',
      'find-in-book',
      'connect-ideas',
      'plan-next',
      'compose-note',
      'not-a-skill',
      '',
      'constructor',
      7,
      null,
    ];

    for (let round = 0; round < 500; round += 1) {
      const mode = round % 5;

      if (mode === 0) {
        const raw = randomJsonish(rand, 1 + Math.floor(rand() * 400));
        expect(() => parsePlan(raw)).not.toThrow();
        expect(() => validatePlan(raw)).not.toThrow();
        expectRunnable(parsePlan(raw));
      }

      if (mode === 1) {
        const stepCount = 1 + Math.floor(rand() * 12);
        const steps = Array.from({ length: stepCount }, () => ({
          skill: skillPool[Math.floor(rand() * skillPool.length)],
          input: rand() < 0.5 ? 'work' : 42,
          dependsOn: Array.from({ length: Math.floor(rand() * 4) }, () =>
            Math.floor(rand() * 12) - 3,
          ),
        }));
        const plan = validatePlan({ steps });
        expectRunnable(plan);
      }

      if (mode === 2) {
        // A real cycle: both rows point at each other.
        const first: Record<string, unknown> = {
          skill: 'answer-from-book',
          input: 'First',
          dependsOn: [1],
        };
        const second: Record<string, unknown> = { skill: 'quiz', input: 'Second', dependsOn: [0] };
        expect(validatePlan({ steps: [first, second] })).toBeNull();
      }

      if (mode === 3) {
        const steps = Array.from({ length: 500 }, (_, index) => ({
          skill: 'quiz',
          input: `Step ${index}`,
          dependsOn: index === 0 ? [] : [index - 1],
        }));
        expect(validatePlan({ steps })).toBeNull();
      }

      if (mode === 4) {
        const stepCount = 1 + Math.floor(rand() * MAX_STEPS);
        const steps = Array.from({ length: stepCount }, (_, index) => ({
          skill: 'quiz',
          input: `Step ${index}`,
          dependsOn: index === 0 ? [] : [Math.floor(rand() * index)],
        }));
        const plan = validatePlan({ steps });
        expect(plan).not.toBeNull();
        expect(plan).toHaveLength(stepCount);
        expectRunnable(plan);
      }
    }
  });
});

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function randomJsonish(rand: () => number, length: number): string {
  const alphabet = '{}[]",:0123456789abc stepskill-\\\n';
  let out = '';
  for (let index = 0; index < length; index += 1) {
    out += alphabet[Math.floor(rand() * alphabet.length)];
  }
  return out;
}
