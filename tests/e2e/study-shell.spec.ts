/**
 * Phase 8 — desktop study shell (1440 × 900).
 *
 * Covers the four-tab contract, the one-scroll invariant, the Ask surface's
 * lack of the old artifacts/mode UI, the tablist's keyboard model, accessible
 * names for icon-only buttons, and contrast on the muted "unavailable" chips.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  BOOK,
  expectSingleScroll,
  idbPut,
  importViaHook,
  openReader,
  openStudyView,
  type StudyView,
} from './helpers';

test.use({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
});

const VIEWS: StudyView[] = ['ask', 'notes', 'bookmarks', 'listen'];

async function openBook(page: Page) {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));
  return String(imported.id);
}

test('four tabs render, Ask owns no notes/bookmark list or mode bar, each view has one scroll', async ({
  page,
}) => {
  await openBook(page);

  const tablist = page.getByRole('tablist', { name: 'Study views' });
  await expect(tablist).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(4);
  for (const view of VIEWS) {
    const tab = page.locator(`#study-tab-${view}`);
    await expect(tab).toBeVisible();
    await openStudyView(page, view);
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(`[data-study-view="${view}"]`)).toBeVisible();
    expect(
      await page.locator('.study-nav__tab[aria-selected="true"]').count(),
      `only one tab is selected in ${view}`,
    ).toBe(1);
    await expectSingleScroll(page);
  }

  // Ask is an agent workspace, not the old artifacts rail.
  await openStudyView(page, 'ask');
  const ask = page.locator('#study-panel-ask');
  await expect(ask).toBeVisible();
  await expect(ask.locator('.notes-surface')).toHaveCount(0);
  await expect(ask.locator('.notes-list')).toHaveCount(0);
  await expect(ask.locator('.bookmarks')).toHaveCount(0);
  await expect(ask.locator('.bookmarks__rows')).toHaveCount(0);
  await expect(ask.locator('.mode-bar')).toHaveCount(0);
  await expect(ask.locator('.study-dock')).toHaveCount(0);

  // The book scope is the route's book; the old All Books selector is gone.
  await expect(page.locator('[data-rail]')).toContainText('The Quiet Room');
  await expect(page.getByText('All Books')).toHaveCount(0);
});

test('tablist is a roving-tabindex tablist with wrap, Home and End', async ({ page }) => {
  await openBook(page);
  await openStudyView(page, 'ask');

  const selected = () => page.locator('.study-nav__tab[aria-selected="true"]');
  const activeId = () =>
    page.evaluate(() => document.activeElement?.getAttribute('id') ?? '');

  await page.locator('#study-tab-ask').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#study-tab-notes')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(activeId).toBe('study-tab-notes');

  await page.keyboard.press('End');
  await expect(page.locator('#study-tab-listen')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(activeId).toBe('study-tab-listen');

  // Wrapping forward from the last tab returns to the first.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#study-tab-ask')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(activeId).toBe('study-tab-ask');

  // And wrapping backwards from the first returns to the last.
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#study-tab-listen')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Home');
  await expect(page.locator('#study-tab-ask')).toHaveAttribute('aria-selected', 'true');

  // Roving tabindex: exactly one tab is in the page tab order.
  await expect(selected()).toHaveCount(1);
  await expect(page.locator('#study-tab-ask')).toHaveAttribute('tabindex', '0');
  for (const view of ['notes', 'bookmarks', 'listen'] as const) {
    await expect(page.locator(`#study-tab-${view}`)).toHaveAttribute('tabindex', '-1');
  }

  // A mouse switch keeps the keyboard in the rail.
  await page.locator('#study-tab-bookmarks').click();
  await expect(page.locator('#study-tab-bookmarks')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(activeId).toBe('study-tab-bookmarks');
});

test('every icon-only button has an accessible name in all four views', async ({ page }) => {
  await openBook(page);

  for (const view of VIEWS) {
    await openStudyView(page, view);
    const nameless = await page.locator('.study-shell').evaluate((shell) => {
      const out: string[] = [];
      for (const button of Array.from(shell.querySelectorAll('button'))) {
        if (button.offsetParent === null) continue;
        const text = (button.textContent ?? '').trim();
        const name =
          button.getAttribute('aria-label')?.trim() ||
          button.getAttribute('title')?.trim() ||
          button.getAttribute('aria-labelledby')?.trim() ||
          '';
        // Visible words make their own accessible name. A glyph, SVG or empty
        // button must carry an explicit name.
        if (!/[A-Za-z0-9]/.test(text) && !name) {
          out.push(button.outerHTML.slice(0, 180));
        }
      }
      return out;
    });
    expect(nameless, `nameless icon-only buttons in ${view}`).toEqual([]);
  }
});

test('muted and unavailable chips keep WCAG AA text contrast', async ({ page }) => {
  const bookId = await openBook(page);

  // A note whose stored link no longer resolves is the exact chip the product
  // promises will stay muted instead of throwing.
  await idbPut(page, 'notes', {
    id: 'note_a11y_missing',
    bookId,
    body: 'A note whose bookmark is gone.',
    source: 'typed',
    bookmarkIds: ['bm_no_longer_here'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const contrast = (selector: string) =>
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

  await openStudyView(page, 'notes');
  await expect(page.locator('[data-note-id="note_a11y_missing"]')).toBeVisible();
  const missingChip = page.locator(
    '[data-note-id="note_a11y_missing"] .notes-chip--missing',
  );
  await expect(missingChip).toBeVisible();
  expect(await contrast('[data-note-id="note_a11y_missing"] .notes-chip--missing')).toBeGreaterThanOrEqual(
    4.5,
  );

  await openStudyView(page, 'ask');
  const pageChip = page.locator('.ask-chip--page');
  await expect(pageChip).toBeVisible();
  expect(await contrast('.ask-chip--page')).toBeGreaterThanOrEqual(4.5);
});
