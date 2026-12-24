/**
 * Phase 8 — Ask as an agent workspace (desktop 1440 × 900).
 *
 * The provider is fully mocked: a planner call and one call per step hit the
 * same DeepSeek endpoint, distinguished by their system prompt. The test never
 * reaches the network.
 */
import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';
import {
  askPickerSection,
  BOOK,
  connectAskProvider,
  importViaHook,
  openReader,
  openStudyView,
} from './helpers';

test.use({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
});

const COMPLETIONS = 'https://api.deepseek.com/chat/completions';

interface CapturedRequest {
  system: string;
  prompt: string;
  raw: string;
}

/** The current goal line, never a goal quoted inside EARLIER TASKS. */
function plannerGoal(prompt: string): string {
  const match = /\nGOAL\n([^\n]*)/.exec(prompt);
  return match?.[1]?.trim() ?? '';
}

function captureRequest(rawBody: string | null): CapturedRequest {
  const raw = rawBody ?? '';
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const messages = Array.isArray(body.messages)
    ? (body.messages as Array<Record<string, unknown>>)
    : [];
  const system =
    messages.find((message) => message.role === 'system')?.content ??
    body.system ??
    '';
  const prompt = messages
    .filter((message) => message.role === 'user')
    .map((message) => (typeof message.content === 'string' ? message.content : ''))
    .join('\n');

  return { system: String(system), prompt: String(prompt), raw };
}

function sse(content: string): string {
  return [
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`,
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n');
}

async function fulfillSse(route: Route, content: string): Promise<void> {
  await route.fulfill({
    status: 200,
    contentType: 'text/event-stream',
    headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
    body: sse(content),
  });
}

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  });
}

function planJson(steps: Array<{ skill: string; input: string; dependsOn: number[] }>): string {
  return JSON.stringify({ steps });
}

function skillJson(
  summary: string,
  answer: string,
  citations: Array<{ chapter?: number; label: string }> = [],
): string {
  return JSON.stringify({
    summary,
    answer,
    citations,
    proposedNotes: [],
  });
}

async function mockModels(page: Page): Promise<void> {
  await page.route(
    /https:\/\/api\.(openai|deepseek)\.com\/(v1\/)?models/,
    async (route) => {
      await fulfillJson(route, 200, {
        object: 'list',
        data: [{ id: 'deepseek-chat' }],
      });
    },
  );
}

async function openBook(page: Page): Promise<string> {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));
  return String(imported.id);
}

async function addBookmarkWithNote(page: Page): Promise<{ bookmarkId: string; noteBody: string }> {
  await openStudyView(page, 'bookmarks');
  await page.getByRole('button', { name: 'Bookmark this page' }).click();
  await expect(page.locator('[data-bookmark-id]')).toHaveCount(1);
  const row = page.locator('[data-bookmark-id]').first();
  const bookmarkId = await row.getAttribute('data-bookmark-id');
  if (!bookmarkId) throw new Error('bookmark id missing');

  const noteBody = 'My attention mark: a loop, not a line.';
  await row.locator('.quick-note__field').fill(noteBody);
  await row.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row.locator('.bookmark-row__notes')).toContainText(noteBody);

  return { bookmarkId, noteBody };
}

async function selectContext(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add context' }).click();
  const picker = page.locator('.ask-picker');
  await expect(picker).toBeVisible();
  await askPickerSection(page, 'Notes').locator('input[type="checkbox"]').first().check();
  await askPickerSection(page, 'Bookmarks').locator('input[type="checkbox"]').first().check();
  await picker.getByRole('button', { name: 'Done' }).click();
  await expect(picker).toBeHidden();
  await expect(page.locator('.ask-chip--ref')).toHaveCount(2);
}

function composerInput(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Ask the agent' });
}

test('a mocked task moves through plan → steps → the final answer', async ({ page }) => {
  await openBook(page);
  await openStudyView(page, 'ask');
  await mockModels(page);

  let releaseFirstStep!: () => void;
  const firstStepGate = new Promise<void>((resolve) => {
    releaseFirstStep = resolve;
  });
  const requests: CapturedRequest[] = [];

  await page.route(COMPLETIONS, async (route) => {
    const request = captureRequest(route.request().postData());
    requests.push(request);

    if (request.system.includes('You plan short study tasks')) {
      await fulfillSse(
        route,
        planJson([
          { skill: 'summarize-section', input: 'Summarize the chapter', dependsOn: [] },
          { skill: 'answer-from-book', input: 'Answer the goal', dependsOn: [0] },
        ]),
      );
      return;
    }

    if (request.prompt.includes('Summarize the chapter')) {
      // Hold one step so the plan and its running status are observable.
      await firstStepGate;
      await fulfillSse(
        route,
        skillJson('The chapter frames attention as a loop.', 'An intermediate answer.'),
      );
      return;
    }

    await fulfillSse(
      route,
      skillJson(
        'The second step answered the goal.',
        'The final answer names the loop. [ch 2 · §A first movement]',
        [{ chapter: 2, label: 'A first movement' }],
      ),
    );
  });

  await connectAskProvider(page);

  await composerInput(page).fill('What is the core idea of this chapter?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const task = page.locator('.ask-task');
  await expect(task).toHaveCount(1);
  await expect(task.locator('.ask-plan__list > li')).toHaveCount(2);
  await expect(task.locator('.ask-step[data-step-status="running"]')).toHaveCount(1);
  await expect(task.locator('.ask-step[data-step-status="pending"]')).toHaveCount(1);
  await expect(task.getByText('Step 1 of 2')).toBeVisible();
  await expect(task.locator('.ask-task__status')).toHaveText('Working');

  releaseFirstStep();

  await expect(task).toHaveAttribute('data-task-status', 'done', { timeout: 30_000 });
  await expect(task.locator('.ask-step[data-step-status="done"]')).toHaveCount(2);
  await expect(task.locator('.ask-step[data-step-status="pending"]')).toHaveCount(0);

  const final = task.locator('.ask-task__final');
  await expect(final).toBeVisible();
  await expect(final).toContainText('The final answer names the loop.');
  const finalText = await final.innerText();
  expect(finalText).not.toContain('[ch 2');
  expect(finalText).not.toContain('§A first movement');
  // Entry 1 is "The Quiet Room"; the first section, "A first movement", is entry 2.
  await expect(final.locator('.study-cite')).toHaveText('ch 2 · A first movement');

  // Two step calls, both real requests to the mocked provider.
  expect(requests.filter((request) => !request.system.includes('You plan short study tasks'))).toHaveLength(2);

  // No old Ask chrome survived the rewrite.
  await expect(page.locator('.mode-bar')).toHaveCount(0);
  await expect(page.locator('#study-panel-ask .notes-list')).toHaveCount(0);
  await expect(page.locator('#study-panel-ask .bookmarks__rows')).toHaveCount(0);
});

test('cancel stops a running task and retry recovers a failed step', async ({ page }) => {
  await openBook(page);
  await openStudyView(page, 'ask');
  await mockModels(page);

  let releaseCancelledStep!: () => void;
  const cancelledGate = new Promise<void>((resolve) => {
    releaseCancelledStep = resolve;
  });
  let retryAttempts = 0;

  await page.route(COMPLETIONS, async (route) => {
    const request = captureRequest(route.request().postData());

    if (request.system.includes('You plan short study tasks')) {
      await fulfillSse(
        route,
        planJson([
          {
            skill: 'answer-from-book',
            input: 'Answer the goal',
            dependsOn: [],
          },
        ]),
      );
      return;
    }

    if (request.prompt.includes('Cancel this task')) {
      try {
        await cancelledGate;
        await fulfillSse(route, skillJson('Cancelled step.', 'This answer should not appear.'));
      } catch {
        // The client aborted the fetch; fulfilling afterwards is harmless.
      }
      return;
    }

    retryAttempts += 1;
    if (retryAttempts === 1) {
      await fulfillJson(route, 500, { error: { message: 'mock provider failure' } });
      return;
    }

    await fulfillSse(
      route,
      skillJson('The retry succeeded.', 'Recovered after retry.'),
    );
  });

  await connectAskProvider(page);

  // 1. Cancel a task while its step is in flight.
  await composerInput(page).fill('Cancel this task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const cancelledTask = page.locator('.ask-task').first();
  await expect(cancelledTask.locator('.ask-step[data-step-status="running"]')).toBeVisible();
  await cancelledTask.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(cancelledTask).toHaveAttribute('data-task-status', 'cancelled');
  await expect(page.getByText('This task was cancelled. Ask again to start over.')).toBeVisible();
  releaseCancelledStep();

  // 2. A failed step exposes Retry; the same step then completes.
  await composerInput(page).fill('Retry this task');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const retryTask = page.locator('.ask-task').last();
  await expect(retryTask.locator('.ask-step[data-step-status="error"]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(retryTask).toHaveAttribute('data-task-status', 'error');
  await expect(retryTask.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();

  await retryTask.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(retryTask).toHaveAttribute('data-task-status', 'done', { timeout: 30_000 });
  await expect(retryTask.locator('.ask-task__final')).toContainText('Recovered after retry.');
  expect(retryAttempts).toBe(2);
});

test('planner and step prompts receive distilled context, never the raw history', async ({
  page,
}) => {
  await openBook(page);
  const { noteBody } = await addBookmarkWithNote(page);
  await openStudyView(page, 'ask');
  await mockModels(page);

  const RAW_HISTORY = 'RAW-HISTORY-TOKEN-9f4c2a';
  const RAW_STEP = 'RAW-STEP-TOKEN-71bd08';
  const requests: CapturedRequest[] = [];

  await page.route(COMPLETIONS, async (route) => {
    const request = captureRequest(route.request().postData());
    requests.push(request);

    if (request.system.includes('You plan short study tasks')) {
      if (plannerGoal(request.prompt).startsWith('First goal')) {
        await fulfillSse(
          route,
          planJson([
            {
              skill: 'answer-from-book',
              input: 'List the core claim for the first task',
              dependsOn: [],
            },
          ]),
        );
      } else {
        await fulfillSse(
          route,
          planJson([
            {
              skill: 'summarize-section',
              input: 'Summarize the chapter for the second task',
              dependsOn: [],
            },
            {
              skill: 'answer-from-book',
              input: 'Answer the second goal',
              dependsOn: [0],
            },
          ]),
        );
      }
      return;
    }

    if (request.prompt.includes('List the core claim for the first task')) {
      await fulfillSse(
        route,
        skillJson(
          'The first task found the attention loop.',
          `${RAW_HISTORY} The full first answer that must never cross a step boundary.`,
        ),
      );
      return;
    }

    if (request.prompt.includes('Summarize the chapter for the second task')) {
      await fulfillSse(
        route,
        skillJson(
          'The chapter frames attention as a loop.',
          `${RAW_STEP} The intermediate answer that must never be replayed.`,
        ),
      );
      return;
    }

    await fulfillSse(
      route,
      skillJson('The second task answered the goal.', 'The distilled final answer.'),
    );
  });

  await connectAskProvider(page);

  // Task 1: leaves a persisted summary and a long raw answer in the thread.
  await composerInput(page).fill('First goal: what is the core claim?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.ask-task').first()).toHaveAttribute(
    'data-task-status',
    'done',
    { timeout: 30_000 },
  );
  await expect(page.locator('.ask-task').first().locator('.ask-task__final')).toContainText(
    RAW_HISTORY,
  );

  // Task 2: selected marks plus the earlier task summary.
  await selectContext(page);
  await expect(page.locator('.ask-chip--ref').filter({ hasText: noteBody })).toHaveCount(1);
  await composerInput(page).fill('Second goal: use my marks.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const secondTask = page.locator('.ask-task').last();
  await expect(secondTask).toHaveAttribute('data-task-status', 'done', { timeout: 30_000 });
  await expect(secondTask.locator('.ask-task__final')).toContainText('The distilled final answer.');

  const planners = requests.filter((request) =>
    request.system.includes('You plan short study tasks'),
  );
  expect(planners).toHaveLength(2);
  const secondPlanner = planners[1]!;

  // The planner receives the goal, the marks' short labels and earlier task
  // summaries — never the earlier task's raw answer / transcript.
  expect(secondPlanner.prompt).toContain('Second goal: use my marks.');
  expect(secondPlanner.prompt).toContain(noteBody);
  expect(secondPlanner.prompt).toContain('The Quiet Room');
  expect(secondPlanner.prompt).toContain('The first task found the attention loop.');
  expect(secondPlanner.prompt).not.toContain(RAW_HISTORY);
  expect(secondPlanner.prompt).not.toContain(RAW_STEP);

  const steps = requests.filter(
    (request) => !request.system.includes('You plan short study tasks'),
  );
  const firstStep = steps.find((request) =>
    request.prompt.includes('Summarize the chapter for the second task'),
  );
  const secondStep = steps.find((request) =>
    request.prompt.includes('Answer the second goal'),
  );
  expect(firstStep).toBeTruthy();
  expect(secondStep).toBeTruthy();

  // Step context: goal, step instruction and selected marks.
  expect(firstStep!.prompt).toContain('Second goal: use my marks.');
  expect(firstStep!.prompt).toContain(noteBody);
  expect(firstStep!.prompt).toContain('The Quiet Room');
  expect(firstStep!.prompt).not.toContain(RAW_HISTORY);

  // Later step: prior summaries only, never prior raw answers.
  expect(secondStep!.prompt).toContain('EARLIER STEPS');
  expect(secondStep!.prompt).toContain('The chapter frames attention as a loop.');
  expect(secondStep!.prompt).not.toContain(RAW_STEP);
  expect(secondStep!.prompt).not.toContain(RAW_HISTORY);
});

test('a malformed plan degrades to one answer instead of blocking the reader', async ({
  page,
}) => {
  await openBook(page);
  await openStudyView(page, 'ask');
  await mockModels(page);

  const requests: CapturedRequest[] = [];

  await page.route(COMPLETIONS, async (route) => {
    const request = captureRequest(route.request().postData());
    requests.push(request);

    if (request.system.includes('You plan short study tasks')) {
      // Prose-wrapped, invalid JSON. The planner must fall back, not throw.
      await fulfillSse(route, 'Here is a plan: {"steps": not-json and no closing brace');
      return;
    }

    await fulfillSse(
      route,
      skillJson('One answer survived.', 'One answer survives a malformed plan.'),
    );
  });

  await connectAskProvider(page);
  await composerInput(page).fill('Answer even if planning breaks.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const task = page.locator('.ask-task').first();
  await expect(task).toHaveAttribute('data-task-status', 'done', { timeout: 30_000 });
  await expect(task.locator('.ask-plan__list > li')).toHaveCount(1);
  await expect(task.locator('.ask-step__name')).toHaveText('Answer from the book');
  await expect(task.locator('.ask-task__final')).toContainText(
    'One answer survives a malformed plan.',
  );

  expect(requests.filter((request) => request.system.includes('You plan short study tasks'))).toHaveLength(1);
  expect(requests.filter((request) => !request.system.includes('You plan short study tasks'))).toHaveLength(1);
});
