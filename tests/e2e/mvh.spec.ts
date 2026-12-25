/**
 * Local-first MVH: first-run profile, persistence across reload and the first
 * floor milestone while reading. No account or network is involved.
 */
import { expect, test } from '@playwright/test';
import {
  BOOK,
  closeReaderSettings,
  importViaHook,
  openReader,
  openReaderSettings,
} from './helpers';

test('MVH onboarding persists and a first page turn protects the floor', async ({ page }) => {
  await page.goto('/library');

  const dialog = page.getByRole('dialog', { name: 'Protect your reading chain' });
  await expect(dialog).toBeVisible();
  await page.getByLabel('Daily floor').fill('1');
  await page.getByLabel('Standard target').fill('2');
  await page.getByRole('button', { name: 'Save habit' }).click();
  await expect(dialog).toHaveCount(0);

  const status = page.locator('[data-mvh-status]');
  await expect(status).toBeVisible();
  await expect(status).toContainText('0 / 1 pages today');

  // The profile lives in IndexedDB: a reload on the shelf does not ask again.
  await page.reload();
  await expect(status).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Protect your reading chain' })).toHaveCount(0);

  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));
  await openReaderSettings(page);
  await expect(page.locator('[data-mvh-status]')).toBeVisible();
  await closeReaderSettings(page);

  for (let turn = 0; turn < 8; turn += 1) {
    if ((await page.locator('[data-mvh-milestone="floor"]').count()) > 0) break;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(350);
  }

  const toast = page.locator('[data-mvh-milestone="floor"]');
  await expect(toast).toBeVisible({ timeout: 10_000 });
  await expect(toast).toContainText('Chain protected today');

  const stored = await page.evaluate(
    () =>
      new Promise<Record<string, unknown> | null>((resolve, reject) => {
        const request = indexedDB.open('reading-room');
        request.onerror = () => reject(new Error(String(request.error?.message)));
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('settings', 'readonly');
          const get = tx.objectStore('settings').get('mvh:state');
          get.onerror = () => {
            db.close();
            reject(new Error(String(get.error?.message)));
          };
          get.onsuccess = () => {
            db.close();
            const row = get.result as { value?: Record<string, unknown> } | undefined;
            resolve(row?.value ?? null);
          };
        };
      }),
  );
  expect(stored).not.toBeNull();
  expect((stored as { profile?: unknown }).profile).toMatchObject({
    floorPages: 1,
    targetPages: 2,
    onboarded: true,
  });
});
