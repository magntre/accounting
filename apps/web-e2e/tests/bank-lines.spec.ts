import { standIn } from './bank.ts';
import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' } } }));
});

test('lines are walked by keyboard and older ones asked for', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-20T12:00:00Z');
  await standIn(page);
  await page.goto('/bank/lines');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('13 Mar');
  await expect(rows.first()).toContainText('−184.30');
  await expect(rows.nth(3)).toContainText('Left out: entered twice');
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(rows.nth(4)).toBeFocused();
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

test('another account is chosen, and one without lines says what to do', async ({ page }) => {
  await standIn(page);
  await page.goto('/bank/lines');
  await page.getByRole('combobox', { name: 'Bank account' }).selectOption({ label: 'Savings account' });
  await expect(page.getByText('No lines in Savings account yet.')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Bank account' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
});

test('lines that do not load can be asked for again', async ({ page }) => {
  let failures = 1;
  await standIn(page);
  await page.route('**/api/bank/accounts', (route) => (failures-- > 0 ? route.fulfill({ json: {} }) : route.fallback()));
  await page.goto('/bank/lines');
  await expect(page.getByRole('alert')).toContainText('The lines could not be loaded.');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(5);
});
