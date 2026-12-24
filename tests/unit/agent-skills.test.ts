/**
 * The skill registry is the agent's only execution vocabulary.
 *
 * Nine skills, one prompt contract, one reply envelope. Every skill must read
 * only its `StepContext`, return the same shape, degrade malformed model output
 * to plain text, and never write storage. Proposal-only notes are checked here
 * at the parser level; the UI owns Save.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { all, clear, STORE_NAMES } from '../../src/lib/db';
import {
  AGENT_SKILLS,
  DEFAULT_SKILL_ID,
  SKILL_IDS,
  briefFor,
  getSkill,
  isSkillId,
  requireSkill,
  skillCatalogText,
  type Skill,
} from '../../src/lib/agent/registry';
import { MAX_STEP_CONTEXT_CHARS } from '../../src/lib/agent/context';
import {
  parseSkillReply,
  readSkillReply,
  summarizeForStep,
} from '../../src/lib/agent/json';
import type { StepContext } from '../../src/lib/agent/types';

const CTX: StepContext = {
  taskId: 'task_skills',
  bookId: 'book_skills',
  goal: 'Explain how the loop turns practice into learning.',
  instruction: 'Focus on the selected bookmark.',
  step: {
    id: 'step_skills',
    skill: 'answer-from-book',
    input: 'Explain the selected passage in one paragraph.',
  },
  skill: {
    id: 'answer-from-book',
    label: 'Answer from the book',
    description: 'Answer the reader’s question from the indexed book text.',
  },
  book: { title: 'The Loop', author: 'Ada Example', kind: 'epub' },
  refs: {
    selected: ['bm_loop'],
    missing: [],
    digest: 'SELECTED MARK DIGEST: the loop is the unit of learning.',
  },
  prior: [{ skill: 'summarize-section', summary: 'PRIOR SUMMARY SENTINEL' }],
  passages: 'PASSAGE SENTINEL: practice repeats until recall is effortless.',
  budgetChars: MAX_STEP_CONTEXT_CHARS,
  chars: 1_200,
};

function contextFor(skill: Skill): StepContext {
  return {
    ...CTX,
    skill: briefFor(skill),
    step: { ...CTX.step, skill: skill.id },
  };
}

beforeEach(async () => {
  for (const store of STORE_NAMES) await clear(store);
});

describe('skill registry', () => {
  it('registers exactly the nine planned ids', () => {
    expect([...SKILL_IDS]).toEqual([
      'answer-from-book',
      'explain-passage',
      'summarize-section',
      'quiz',
      'find-in-book',
      'connect-ideas',
      'plan-next',
      'compose-note',
      'recall-group',
    ]);
    expect(AGENT_SKILLS).toHaveLength(9);
    expect(new Set(AGENT_SKILLS.map((skill) => skill.id)).size).toBe(9);
    expect(AGENT_SKILLS.map((skill) => skill.id)).toEqual([...SKILL_IDS]);
    expect(DEFAULT_SKILL_ID).toBe('answer-from-book');
  });

  it('gives every skill non-empty planner metadata and a catalogue line', () => {
    const catalogue = skillCatalogText();
    for (const skill of AGENT_SKILLS) {
      expect(skill.label.trim()).not.toBe('');
      expect(skill.description.trim()).not.toBe('');
      expect(skill.whenToUse.trim()).not.toBe('');
      expect(skill.inputHint.trim()).not.toBe('');
      expect(catalogue).toContain(skill.id);
      expect(catalogue).toContain('Use when:');
      expect(getSkill(skill.id)).toBe(skill);
      expect(isSkillId(skill.id)).toBe(true);
    }
    expect(isSkillId('not-a-skill')).toBe(false);
    expect(getSkill('not-a-skill')).toBeUndefined();
  });

  it('falls back to the answer skill for a stale id instead of breaking a run', () => {
    expect(requireSkill('not-a-skill').id).toBe(DEFAULT_SKILL_ID);
    expect(requireSkill('answer-from-book').id).toBe('answer-from-book');
  });
});

describe('skill prompt isolation', () => {
  it('every buildPrompt includes the step context and the JSON envelope', () => {
    for (const skill of AGENT_SKILLS) {
      const prompt = skill.buildPrompt(contextFor(skill));
      expect(prompt.system.trim().length).toBeGreaterThan(0);
      expect(prompt.prompt).toContain(CTX.goal);
      expect(prompt.prompt).toContain(CTX.step.input);
      expect(prompt.prompt).toContain(CTX.refs.digest);
      expect(prompt.prompt).toContain(CTX.prior[0]!.summary);
      expect(prompt.prompt).toContain(CTX.passages);
      expect(prompt.prompt).toContain(skill.label);
      expect(prompt.prompt).toContain('"summary"');
      expect(prompt.prompt).toContain('"proposedNotes"');
      expect(prompt.prompt).not.toContain('CHAT TRANSCRIPT SENTINEL');
    }
  });

  it('building and parsing a reply writes nothing to storage', async () => {
    const before = await Promise.all(STORE_NAMES.map((store) => all(store)));

    for (const skill of AGENT_SKILLS) {
      const prompt = skill.buildPrompt(contextFor(skill));
      expect(prompt.prompt.length).toBeGreaterThan(0);
      const reply = skill.parse(
        JSON.stringify({
          summary: 'A summary.',
          answer: 'An answer.',
          citations: [],
          proposedNotes: [{ body: 'A proposed note.', bookmarkIds: ['bm_loop'] }],
        }),
      );
      expect(reply.proposedNotes).toHaveLength(1);
    }

    const after = await Promise.all(STORE_NAMES.map((store) => all(store)));
    expect(after).toEqual(before);
  });
});

describe('skill reply parsing', () => {
  it('every parse degrades malformed output to a plain answer', () => {
    for (const skill of AGENT_SKILLS) {
      const reply = skill.parse('This is just a helpful paragraph, with no JSON at all.');
      expect(reply.answer).toBe('This is just a helpful paragraph, with no JSON at all.');
      expect(reply.plainText).toBe(true);
      expect(reply.citations).toEqual([]);
      expect(reply.proposedNotes).toEqual([]);
      expect(reply.summary.length).toBeGreaterThan(0);
    }
  });

  it('parses a valid envelope', () => {
    const reply = parseSkillReply(
      JSON.stringify({
        summary: 'The loop is repetition with rest.',
        answer: 'The loop works because **rest** consolidates recall.',
        citations: [{ chapter: 1, label: 'The Loop', quote: 'rest is part of the loop' }],
        proposedNotes: [{ body: 'Rest is part of the loop.', bookmarkIds: ['bm_loop'] }],
      }),
    );

    expect(reply.plainText).toBe(false);
    expect(reply.summary).toBe('The loop is repetition with rest.');
    expect(reply.answer).toContain('consolidates recall');
    expect(reply.citations).toEqual([
      { chapter: 1, label: 'The Loop', quote: 'rest is part of the loop' },
    ]);
    expect(reply.proposedNotes).toHaveLength(1);
    expect(reply.proposedNotes[0]!.body).toBe('Rest is part of the loop.');
    expect(reply.proposedNotes[0]!.bookmarkIds).toEqual(['bm_loop']);
    expect(reply.proposedNotes[0]!.id).toMatch(/^pn_/);
  });

  it('parses a fenced envelope and a prose-wrapped envelope', () => {
    const body = JSON.stringify({ summary: 'S', answer: 'A', citations: [], proposedNotes: [] });
    const fenced = parseSkillReply('```json\n' + body + '\n```');
    expect(fenced.plainText).toBe(false);
    expect(fenced.answer).toBe('A');

    const wrapped = parseSkillReply('Here is your answer:\n\n' + body + '\n\nAnything else?');
    expect(wrapped.plainText).toBe(false);
    expect(wrapped.answer).toBe('A');
  });

  it('returns an empty plain reply for empty output', () => {
    expect(parseSkillReply('')).toEqual({
      summary: '',
      answer: '',
      citations: [],
      proposedNotes: [],
      plainText: true,
    });
    expect(parseSkillReply('   \n\t ')).toMatchObject({ answer: '', plainText: true });
  });

  it('degrades a JSON object with no usable text to a plain answer', () => {
    const reply = parseSkillReply('{"answer":42,"summary":null}');
    expect(reply.plainText).toBe(true);
    expect(() => parseSkillReply('{"answer":42}')).not.toThrow();
  });

  it('caps oversized citations and proposed-note arrays', () => {
    const reply = parseSkillReply(
      JSON.stringify({
        summary: 'S',
        answer: 'A',
        citations: Array.from({ length: 80 }, (_, index) => ({
          chapter: index + 1,
          label: `Chapter ${index + 1}`,
        })),
        proposedNotes: Array.from({ length: 40 }, (_, index) => ({
          body: `Proposed note ${index + 1}`,
          bookmarkIds: ['bm_1', 7, null, '  ', 'bm_1'],
        })),
      }),
    );

    expect(reply.citations).toHaveLength(12);
    expect(reply.proposedNotes).toHaveLength(5);
    expect(reply.proposedNotes[0]!.bookmarkIds).toEqual(['bm_1']);
  });

  it('accepts string citations and string notes without inventing storage', () => {
    const reply = parseSkillReply(
      JSON.stringify({
        summary: 'S',
        answer: 'A',
        citations: ['The Loop', { chapter: '3', title: 'Attention' }],
        proposedNotes: ['A short proposed note.'],
      }),
    );

    expect(reply.citations).toEqual([
      { label: 'The Loop' },
      { chapter: 3, label: 'Attention' },
    ]);
    expect(reply.proposedNotes).toHaveLength(1);
    expect(reply.proposedNotes[0]!.body).toBe('A short proposed note.');
  });

  it('repairs partial envelopes instead of rejecting them', () => {
    expect(readSkillReply({ summary: 'Only a summary.' })).toMatchObject({
      summary: 'Only a summary.',
      answer: 'Only a summary.',
      plainText: false,
    });
    expect(readSkillReply({})).toBeNull();
    expect(readSkillReply(null)).toBeNull();
    expect(summarizeForStep('# Heading\n\nFirst sentence. Second sentence.')).toBe(
      'Heading First sentence.',
    );
  });
});

/**
 * Deterministic fuzz gate (part): 500 arbitrary reply strings must parse to a
 * well-shaped reply and never throw.
 */
describe('skill reply fuzz', () => {
  it('survives 500 malformed replies with a usable envelope', () => {
    const rand = mulberry32(0xf00d_5678);
    const fragments = [
      '```',
      '```json',
      '{',
      '}',
      '[',
      ']',
      '"answer":',
      '"summary":',
      '"citations":',
      '"proposedNotes":',
      'null',
      '42',
      'true',
      '\\',
      'plain prose.',
      '\n',
    ];

    for (let round = 0; round < 500; round += 1) {
      let raw = '';
      const length = 1 + Math.floor(rand() * 30);
      for (let part = 0; part < length; part += 1) {
        raw += fragments[Math.floor(rand() * fragments.length)];
        if (rand() < 0.5) raw += ' ';
      }

      let reply;
      expect(() => {
        reply = parseSkillReply(raw);
      }).not.toThrow();

      expect(typeof reply!.summary).toBe('string');
      expect(typeof reply!.answer).toBe('string');
      expect(Array.isArray(reply!.citations)).toBe(true);
      expect(Array.isArray(reply!.proposedNotes)).toBe(true);
      expect(reply!.citations.length).toBeLessThanOrEqual(12);
      expect(reply!.proposedNotes.length).toBeLessThanOrEqual(5);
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
