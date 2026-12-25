import { expect, test } from './fixtures.ts';
import { standInReports } from './reports.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('a row of the trial balance opens the lines of its account for that day', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInReports(page);
  await page.goto('/reports/trial-balance');
  await page.locator('input[type=date]').fill('2026-03-31');
  await page.locator('input[type=date]').press('Enter');
  await expect(page.getByRole('link', { name: 'Everyday account' })).toHaveAttribute('href', /to=2026-03-31/);
  await page.getByRole('link', { name: 'Everyday account' }).press('Enter');
  await expect(page.getByText('Lines before 1 Apr 2025 are not shown here.')).toBeVisible();
  await expect(page).toHaveURL(/account-lines\?account=1000&to=2026-03-31&asOf=2026-03-31$/);
  await page.getByRole('link', { name: 'Back to the trial balance' }).press('Enter');
  await expect(page).toHaveURL(/trial-balance\?date=2026-03-31$/);
  await expect(page.locator('input[type=date]')).toHaveValue('2026-03-31');
});
