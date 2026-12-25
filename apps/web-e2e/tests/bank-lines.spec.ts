import { standIn } from './bank.ts';
import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
});

test('lines are walked by keyboard and older ones asked for', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-20T12:00:00Z');
  await standIn(page);
  await page.goto('/bank/lines');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('13 Mar');
  await expect(rows.first()).toContainText('−184.30');
  await expect(rows.nth(2)).toContainText('Held as a possible duplicate, not counted');
  await expect(rows.nth(2).locator('.amount')).toHaveClass(/muted/);
  await expect(rows.nth(3)).toContainText('Left out: entered twice');
  await expect(rows.first()).toContainText('Coded');
  await expect(page.getByText(/\d+ lines? to code/)).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Only lines still to code' }).press('Space');
  await expect(page.getByText('2 lines to code')).toBeVisible();
  await expect(rows).toHaveCount(2);
  await page.getByRole('checkbox', { name: 'Only lines still to code' }).press('Space');
  await expect(rows).toHaveCount(5);
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(rows.nth(4)).toBeFocused();
  await expect(rows.nth(4)).toHaveAttribute('tabindex', '0');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Show older lines' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(rows.nth(4)).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(rows.nth(5)).toBeFocused();
  await expect(rows.nth(5)).toContainText('30 Dec 2025');
  await expect(page.getByRole('button', { name: 'Show older lines' })).toHaveCount(0);
});
