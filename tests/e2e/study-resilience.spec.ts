/**
 * Phase 8 — resilience (desktop 1440 × 900).
 *
 * Broken references, corrupt task rows and a legacy rail preference must all
 * degrade to a readable surface. None of these paths may throw, and the reader
 * must stay usable beside the rail.
 */
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  BOOK,
  connectAskProvider,
  idbDelete,
  idbPut,
  importViaHook,
  openReader,
  openStudyView,
  readerCfi,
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
    messages.find((message) => message.role === 'system')?.content ?? body.system ?? '';
  const prompt = messages
    .filter((message) => message.role === 'user')
    .map((message) => (typeof message.content === 'string' ? message.content : ''))
    .join('\n');
  return { system: String(system), prompt: String(prompt) };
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

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  });
}

async function fulfillSse(route: Route, content: string): Promise<void> {
  await route.fulfill({
    status: 200,
    contentType: 'text/event-stream',
    headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
    body: sse(content),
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

function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function mockOneAnswer(page: Page, requests: CapturedRequest[]): Promise<void> {
  await page.route(COMPLETIONS, async (route) => {
    const request = captureRequest(route.request().postData());
    requests.push(request);

    if (request.system.includes('You plan short study tasks')) {
      await fulfillSse(
        route,
        JSON.stringify({
          steps: [{ skill: 'answer-from-book', input: 'Answer the goal', dependsOn: [] }],
        }),
      );
      return;
    }

    await fulfillSse(
      route,
      JSON.stringify({
        summary: 'The surface recovered.',
        answer: 'The task completed despite the broken reference.',
        citations: [],
        proposedNotes: [],
      }),
    );
  });
}

async function dispatchArtifactsChanged(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('rr:artifacts-changed', { detail: {} }));
  });
}

const contrastOf = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((node) => {
    const rgb = (value: string): [number, number, number, number] => {
      const match = value.match(/rgba?\(([^)]+)\)/i);
      if (!match) return [0, 0, 0, 1];
      const parts = match[1]!.split(/[,/\s]+/).filter(Boolean).map(Number);
      return [
        parts[0] ?? 0,
        parts[1] ?? 0,
        parts[2] ?? 0,
        parts.length > 3 ? (parts[3] ?? 1) : 1,
      ];
    };
    const channel = (value: number) => {
      const unit = value / 255;
      return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    };
    const luminance = ([r, g, b]: [number, number, number, number]) =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

    let background: [number, number, number, number] = [255, 255, 255, 1];
    let parent: Element | null = node;
    while (parent) {
      const layer = rgb(getComputedStyle(parent).backgroundColor);
      if (layer[3] >= 0.99) {
        background = layer;
        break;
      }
      parent = parent.parentElement;
    }

    const foreground = rgb(getComputedStyle(node).color);
    const light = Math.max(luminance(foreground), luminance(background));
    const dark = Math.min(luminance(foreground), luminance(background));
    return (light + 0.05) / (dark + 0.05);
  });

test('a deleted bookmark becomes an unavailable chip and its task still runs', async ({
  page,
}) => {
  const errors = watchPageErrors(page);
  await openBook(page);
  await mockModels(page);

  // A bookmark with a linked note, created through the product.
  await openStudyView(page, 'bookmarks');
  await page.getByRole('button', { name: 'Bookmark this page' }).click();
  await expect(page.locator('[data-bookmark-id]')).toHaveCount(1);
  const row = page.locator('[data-bookmark-id]').first();
  const bookmarkId = await row.getAttribute('data-bookmark-id');
  const noteBody = 'A linked note that must stay readable.';
  await row.locator('.quick-note__field').fill(noteBody);
  await row.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row.locator('.bookmark-row__notes')).toContainText(noteBody);
  if (!bookmarkId) throw new Error('bookmark id missing');

  await openStudyView(page, 'ask');
  await page.getByRole('button', { name: 'Add context' }).click();
  const picker = page.locator('.ask-picker');
  await picker.locator('.ask-picker__section').nth(0).locator('input[type="checkbox"]').first().check();
  await picker.locator('.ask-picker__section').nth(1).locator('input[type="checkbox"]').first().check();
  await picker.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.ask-chip--ref')).toHaveCount(2);

  // The deletion happens on another surface; Ask stays mounted and refreshes.
  await idbDelete(page, 'bookmarks', bookmarkId);
  await dispatchArtifactsChanged(page);

  const missing = page.locator('.ask-chip--ref.is-missing');
  await expect(missing).toHaveCount(1);
  await expect(missing).toContainText('Unavailable');
  expect(await contrastOf(page, '.ask-chip--ref.is-missing')).toBeGreaterThanOrEqual(4.5);

  const requests: CapturedRequest[] = [];
  await mockOneAnswer(page, requests);
  await connectAskProvider(page);

  await page.getByRole('textbox', { name: 'Ask the agent' }).fill('Explain the selected mark.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const task = page.locator('.ask-task').first();
  await expect(task).toHaveAttribute('data-task-status', 'done', { timeout: 30_000 });
  await expect(task.locator('.ask-task__final')).toContainText(
    'The task completed despite the broken reference.',
  );
  // The missing bookmark was dropped; the surviving note was sent.
  expect(requests.filter((request) => request.system.includes('You plan short study tasks'))).toHaveLength(1);

  await openStudyView(page, 'notes');
  await expect(page.locator('.notes-card__body').filter({ hasText: noteBody })).toBeVisible();
  // The note kept its own anchor and is readable even though the link is stale.
  await expect(page.locator('.notes-chip--missing')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a deleted note becomes an unavailable chip and its task still runs', async ({ page }) => {
  const errors = watchPageErrors(page);
  await openBook(page);
  await mockModels(page);

  await openStudyView(page, 'notes');
  await page.getByRole('button', { name: 'New note' }).first().click();
  const noteBody = 'A note that will be referenced and then deleted.';
  await page.locator('.notes-composer__textarea').fill(noteBody);
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.locator('[data-note-id]')).toHaveCount(1);
  const noteId = await page.locator('[data-note-id]').first().getAttribute('data-note-id');
  if (!noteId) throw new Error('note id missing');

  await openStudyView(page, 'ask');
  await page.getByRole('button', { name: 'Add context' }).click();
  const picker = page.locator('.ask-picker');
  await picker.locator('.ask-picker__section').nth(0).locator('input[type="checkbox"]').first().check();
  await picker.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.ask-chip--ref')).toHaveCount(1);

  await idbDelete(page, 'notes', noteId);
  await dispatchArtifactsChanged(page);

  await expect(page.locator('.ask-chip--ref.is-missing')).toContainText('Unavailable');

  const requests: CapturedRequest[] = [];
  await mockOneAnswer(page, requests);
  await connectAskProvider(page);

  await page.getByRole('textbox', { name: 'Ask the agent' }).fill('Use the note I selected.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const task = page.locator('.ask-task').first();
  await expect(task).toHaveAttribute('data-task-status', 'done', { timeout: 30_000 });
  await expect(task.locator('.ask-task__final')).toContainText(
    'The task completed despite the broken reference.',
  );

  // The dead note never reached the planner prompt.
  const planners = requests.filter((request) =>
    request.system.includes('You plan short study tasks'),
  );
  expect(planners).toHaveLength(1);
  expect(planners[0]!.prompt).not.toContain(noteBody);

  await openStudyView(page, 'notes');
  await expect(page.getByText('No notes yet. Start with a thought.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a corrupt task row renders without crashing and the reader stays usable', async ({
  page,
}) => {
  const errors = watchPageErrors(page);
  const bookId = await openBook(page);

  await idbPut(page, 'tasks', {
    id: 'task_corrupt_phase8',
    bookId,
    threadId: `thread:${bookId}`,
    goal: 'A malformed task row still renders',
    status: 'done',
    steps: 'not-an-array',
    refs: { not: 'a list' },
    calls: 'many',
    createdAt: 'not-a-date',
    updatedAt: Date.now(),
  });

  await openReader(page, bookId);
  await openStudyView(page, 'ask');

  const card = page.locator('[data-task-status="done"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('A malformed task row still renders');

  // The reader beside the rail still turns pages.
  const before = await readerCfi(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(before);
  expect(errors).toEqual([]);
});

test('an old rr:rail "chat" value migrates to Ask and a corrupt value falls back', async ({
  page,
}) => {
  const errors = watchPageErrors(page);
  const imported = await importViaHook(page, BOOK);
  const bookId = String(imported.id);

  await page.goto('/?e2e=1');
  await page.evaluate(() =>
    localStorage.setItem('rr:rail', JSON.stringify({ tab: 'chat' })),
  );
  await openReader(page, bookId);
  await openStudyView(page, 'ask');
  await expect(page.locator('#study-tab-ask')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#study-panel-ask')).toBeVisible();

  // A garbage stored value is not a trap either.
  await page.evaluate(() => localStorage.setItem('rr:rail', '{not-json'));
  await page.reload();
  await page.waitForFunction(() => Boolean(window.__rrReader));
  await expect(page.locator('.rr-epub__loading')).toHaveCount(0, { timeout: 30_000 });
  await openStudyView(page, 'ask');
  await expect(page.locator('#study-tab-ask')).toHaveAttribute('aria-selected', 'true');

  const before = await readerCfi(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(before);
  expect(errors).toEqual([]);
});
