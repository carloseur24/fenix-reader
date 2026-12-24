import { expect, test } from '@playwright/test';
import {
  BOOK,
  bookFrame,
  bookText,
  closeReaderSettings,
  importViaHook,
  openReader,
  openReaderSettings,
} from './helpers';

test('after a first load, the shell and the open book render offline', async ({
  page,
  context,
}) => {
  const imported = await importViaHook(page, BOOK);
  const bookId = String(imported.id);
  await openReader(page, bookId);
  const textOnline = await bookText(page);

  // The service worker precaches the shell and assets. Wait until it is active
  // AND controlling this page; then one online reload guarantees the offline
  // navigation has a controller from the first byte.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        });
      });
    }
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await openReader(page, bookId);

  try {
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });

    // App shell: the reading chrome, not the host's 404 page.
    await expect(page.locator('.pane__head')).toBeVisible();
    await openReaderSettings(page);
    // The 390 px viewport is below the 640 px breakpoint where reader.css
    // deliberately hides the top-bar title, so the contract here is the
    // hidden title, not a rendered one.
    await expect(page.locator('.rr-epub__title')).toBeHidden();
    await closeReaderSettings(page);
    await expect(bookFrame(page).locator('body')).not.toBeEmpty({ timeout: 30_000 });
    expect(await bookText(page)).toBe(textOnline);
  } finally {
    await context.setOffline(false);
  }
});
