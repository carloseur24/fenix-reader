/**
 * The Ask surface end-to-end: a mocked provider, one planned step, a streamed
 * answer, and citation chips — with none of the old chat/mode/artifacts UI.
 *
 * This is the mobile default viewport (390 × 844), so it also proves the sheet
 * path still reaches the agent workspace.
 */
import { expect, test } from '@playwright/test';
import {
  BOOK,
  connectAskProvider,
  importViaHook,
  openReader,
  openStudyView,
} from './helpers';

const COMPLETIONS = 'https://api.deepseek.com/chat/completions';

function sse(content: string): string {
  return [
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`,
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n');
}

function requestSystem(postData: string | null): string {
  try {
    const body = JSON.parse(postData ?? '{}') as {
      messages?: Array<{ role?: string; content?: string }>;
      system?: string;
    };
    return (
      body.messages?.find((message) => message.role === 'system')?.content ??
      body.system ??
      ''
    );
  } catch {
    return '';
  }
}

test('a mocked agent answer renders with citation chips and no old chat chrome', async ({
  page,
}) => {
  await page.route(
    /https:\/\/api\.(openai|deepseek)\.com\/(v1\/)?models/,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ object: 'list', data: [{ id: 'deepseek-chat' }] }),
      });
    },
  );

  await page.route(COMPLETIONS, async (route) => {
    const system = requestSystem(route.request().postData());

    if (system.includes('You plan short study tasks')) {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: { 'access-control-allow-origin': '*' },
        body: sse(
          JSON.stringify({
            steps: [
              {
                skill: 'answer-from-book',
                input: 'Answer the goal',
                dependsOn: [],
              },
            ],
          }),
        ),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: sse(
        JSON.stringify({
          summary: 'The loop is the unit of learning.',
          answer:
            'The loop is the unit of learning. [ch 4 · §A Theory of Attention] Start with one paragraph.',
          citations: [{ chapter: 4, label: 'A Theory of Attention' }],
          proposedNotes: [],
        }),
      ),
    });
  });

  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  await openStudyView(page, 'ask');
  await connectAskProvider(page);

  await page
    .getByRole('textbox', { name: 'Ask the agent' })
    .fill('What is the unit of learning?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const task = page.locator('.ask-task').first();
  await expect(task).toHaveAttribute('data-task-status', 'done', { timeout: 30_000 });
  await expect(task.locator('.ask-task__goal')).toHaveText('What is the unit of learning?');
  await expect(task.locator('.ask-plan__list > li')).toHaveCount(1);
  await expect(task.locator('.ask-step[data-step-status="done"]')).toHaveCount(1);

  const final = task.locator('.ask-task__final');
  await expect(final).toContainText('The loop is the unit of learning.');
  const visible = await final.innerText();
  expect(visible).not.toContain('[ch');
  expect(visible).not.toContain('§A Theory');
  // The fixture outline numbers every nav entry in reading order: chapter 1
  // is "The Quiet Room", so "A Theory of Attention" is entry 4.
  await expect(final.locator('.study-cite')).toHaveText('ch 4 · A Theory of Attention');

  // The old Ask internals are gone: no mode bar, no artifacts panel, no notes
  // list and no duplicate chat bubble for the task's own answer.
  await expect(page.locator('.mode-bar')).toHaveCount(0);
  await expect(page.locator('.artifacts__body')).toHaveCount(0);
  await expect(page.locator('#study-panel-ask .notes-list')).toHaveCount(0);
  await expect(page.locator('#study-panel-ask .bookmarks__rows')).toHaveCount(0);
  await expect(page.locator('.chat-msg--assistant')).toHaveCount(0);

  // The composer remains the primary action after the answer.
  await expect(page.getByRole('textbox', { name: 'Ask the agent' })).toBeVisible();
});
