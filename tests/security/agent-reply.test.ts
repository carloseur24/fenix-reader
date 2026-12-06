/**
 * Phase 8b Cluster A security regression.
 *
 * The agent card must never trust a persisted citation number, even if a row
 * was written before runner-side resolution existed. This renders the real
 * card against a real seeded outline and asserts the spoofed numbers neither
 * appear nor become a clickable jump.
 */
import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { put } from '../../src/lib/db';
import {
  citationTarget,
  resolveCitation,
} from '../../src/lib/study/citations';
import {
  forgetOutline,
  outlineKey,
  type StudyOutline,
} from '../../src/lib/study/outline';
import type { AgentStep, AgentTask } from '../../src/lib/agent/types';
import AgentTaskCard from '../../src/components/chat/AgentTaskCard';
import type { SaveProposalResult } from '../../src/components/chat/useAgent';

const BOOK = 'book_agent_reply_security';
const NOW = 1_700_000_000_000;

const outline: StudyOutline = {
  bookId: BOOK,
  kind: 'epub',
  chunked: true,
  chunkCount: 2,
  words: 40,
  generatedAt: NOW,
  entries: [
    { number: 1, label: 'The Quiet Room', href: 'ch-1.xhtml', depth: 0 },
    {
      number: 2,
      label: 'A Theory of Attention',
      href: 'ch-2.xhtml',
      depth: 0,
    },
  ],
};

function makeTask(): AgentTask {
  const step: AgentStep = {
    id: 'step_spoof',
    skill: 'answer-from-book',
    input: 'Answer the goal.',
    status: 'done',
    summary: 'Spoofed citations returned by the model.',
    answer: 'The loop is the unit of learning.',
    // A row that predates runner-side validation. Display must still refuse.
    citations: [
      { chapter: 9999, label: 'A Theory of Attention' },
      { chapter: 4242, label: 'No Such Page' },
    ],
    proposedNotes: [],
    dependsOn: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  return {
    id: 'task_spoof',
    bookId: BOOK,
    threadId: `thread:${BOOK}`,
    goal: 'What is attention?',
    refs: [],
    status: 'done',
    steps: [step],
    calls: 2,
    maxSteps: 6,
    maxCalls: 8,
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
  };
}

function card(): ReactElement {
  const task = makeTask();
  return createElement(AgentTaskCard, {
    task,
    streams: {},
    savedProposals: new Set<string>(),
    dismissedProposals: new Set<string>(),
    onCancel: () => undefined,
    onRetry: () => undefined,
    onContinue: () => undefined,
    onSaveProposed: async (): Promise<SaveProposalResult> => 'failed',
    onDismissProposed: () => undefined,
  });
}

beforeEach(async () => {
  forgetOutline(BOOK);
  await put('settings', { key: outlineKey(BOOK), value: outline, updatedAt: NOW });
});

afterEach(() => {
  forgetOutline(BOOK);
});

describe('agent citation display', () => {
  it('does not resolve, display or target spoofed 9999/4242 citations', () => {
    for (const chapter of [9999, 4242]) {
      const citation = { chapter, title: 'A Theory of Attention', raw: '' };
      expect(resolveCitation(outline, citation)).toBeNull();
      expect(citationTarget(BOOK, outline, citation)).toBeNull();
    }
  });

  it('renders no number and no active jump button before the outline loads', () => {
    const markup = renderToStaticMarkup(card());
    expect(markup).not.toContain('9999');
    expect(markup).not.toContain('4242');
    expect(markup).not.toContain('A Theory of Attention');
    // The pending chip is a button only so it is focusable; it is disabled and
    // has no click target derived from the model's number.
    expect(markup).toContain('aria-disabled="true"');
    expect(markup).not.toMatch(/<button(?![^>]*aria-disabled="true")[^>]*>/);
  });

  it('shows unresolved chips, never the spoofed number, once the outline is loaded', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(card());
    });
    // Let the card's `loadOutline` effect settle (the row is in fake IDB).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const sources = host.querySelector('.study-sources');
    expect(sources).not.toBeNull();
    expect(host.textContent).not.toContain('9999');
    expect(host.textContent).not.toContain('4242');
    expect(host.textContent).toContain('Unresolved citation');
    expect(sources?.querySelector('button')).toBeNull();

    await act(async () => root.unmount());
    host.remove();
  });
});
