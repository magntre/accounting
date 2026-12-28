import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../tests/fixtures.ts';
import { inventedBusiness } from './data.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime('2026-03-20T12:00:00Z');
  await inventedBusiness(page);
});

async function picture(page: Page, name: string, lowest: Locator): Promise<void> {
  await expect(lowest).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const main = (await page.locator('main').boundingBox())!;
  const last = (await lowest.boundingBox())!;
  const clip = { x: main.x, y: main.y, width: main.width, height: last.y + last.height + 16 - main.y };
  await page.screenshot({ path: `/results/pictures/${name}.png`, clip, fullPage: true, animations: 'disabled' });
}

test('chart of accounts', async ({ page }) => {
  await page.goto('/settings/chart');
  await picture(page, 'chart-of-accounts', page.getByRole('row', { name: /Power/ }));
});

test('lines to code, and what will be booked', async ({ page }) => {
  await page.goto('/bank/lines');
  const rows = page.locator('tbody tr.line');
  await expect(rows).toHaveCount(4);
  await picture(page, 'lines-to-code', rows.last());
  await rows.nth(1).click();
  await page.getByLabel('Account, invoice or bill').pressSequentially('300');
  await page.getByLabel('GST code').selectOption('standard_sale');
  await page.getByLabel('GST code').press('Enter');
  await expect(page.getByRole('table', { name: 'What will be booked' })).toContainText('2,100.00');
  await picture(page, 'what-will-be-booked', page.getByRole('button', { name: 'Book', exact: true }));
});

test('GST return', async ({ page }) => {
  await page.goto('/tax/return');
  await picture(page, 'gst-return', page.getByText('GST to pay, or refund when below zero'));
});

test('profit and loss', async ({ page }) => {
  await page.goto('/reports/profit?from=2025-04-01&to=2026-03-31&compare=true');
  await picture(page, 'profit-and-loss', page.getByRole('row', { name: /^Net profit/ }).last());
});
