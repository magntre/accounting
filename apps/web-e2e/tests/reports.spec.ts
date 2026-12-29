import { expect, test } from './fixtures.ts';
import { standInReports } from './reports.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('a row of the trial balance opens the lines of its account for that day', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInReports(page);
  await page.goto('/reports/trial-balance');
  await expect(page.getByRole('link', { name: 'Everyday account' })).toBeVisible();
  await expect(page.locator('#main').getByText('Kowhai Joinery')).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#main').getByText('Kowhai Joinery')).toBeVisible();
  await page.screenshot({ path: '/results/shots/printed-trial-balance.png', fullPage: true });
  await page.emulateMedia({ media: null });
  await page.locator('input[type=date]').fill('2026-03-31');
  await page.locator('input[type=date]').press('Enter');
  await expect(page.getByText('The books are closed through 31 Mar 2026. They can be opened again in Settings, Close the books.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Everyday account' })).toHaveAttribute('href', /to=2026-03-31/);
  await page.getByRole('link', { name: 'Everyday account' }).press('Enter');
  await expect(page.getByRole('row', { name: 'Balance before 1 Apr 2025 4,250.00' })).toBeVisible();
  await expect(page.getByText('Bill B-204, Rimu Supplies')).toBeVisible();
  await expect(page).toHaveURL(/account-lines\?account=1000&to=2026-03-31&asOf=2026-03-31$/);
  await page.getByRole('main').getByRole('link', { name: 'Trial balance' }).press('Enter');
  await expect(page).toHaveURL(/trial-balance\?date=2026-03-31$/);
  await expect(page.locator('input[type=date]')).toHaveValue('2026-03-31');
});

test('an account of the profit and loss opens its lines for the same period, and leads back', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInReports(page);
  await page.route('**/export?**', (route) => route.fulfill({ contentType: 'text/csv', body: 'date\r\n' }));
  await page.goto('/reports/profit?from=2025-04-01&to=2026-03-31&compare=true');
  await expect(page.getByRole('link', { name: 'Lines to code' })).toBeVisible();
  const saved = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download general ledger (CSV)' }).press('Enter');
  expect((await saved).suggestedFilename()).toBe('general-ledger.csv');
  await page.getByRole('link', { name: 'Consulting fees' }).press('Enter');
  await expect(page).toHaveURL(/account-lines\?account=4000&from=2025-04-01&to=2026-03-31&since=2025-04-01&asOf=2026-03-31&compare=true$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await page.getByRole('main').getByRole('link', { name: 'Profit and loss' }).press('Enter');
  await expect(page).toHaveURL(/profit\?from=2025-04-01&to=2026-03-31&compare=true$/);
  await expect(page.getByRole('link', { name: 'Consulting fees' })).toBeVisible();
});

test('an account of the balance sheet opens its lines up to that day, and leads back', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInReports(page);
  await page.goto('/reports/balance-sheet?date=2026-03-31&compare=true');
  await expect(page.getByRole('link', { name: 'Lines to code' })).toBeVisible();
  await page.getByRole('link', { name: 'Everyday account' }).press('Enter');
  await expect(page).toHaveURL(/account-lines\?account=1000&to=2026-03-31&asOf=2026-03-31&back=balance-sheet&compare=true$/);
  await expect(page.getByRole('navigation', { name: 'Reports' }).getByRole('link', { name: 'Balance sheet' })).toHaveClass(/marked/);
  await page.getByRole('main').getByRole('link', { name: 'Balance sheet' }).press('Enter');
  await expect(page).toHaveURL(/balance-sheet\?date=2026-03-31&compare=true$/);
  await expect(page.getByRole('link', { name: 'Everyday account' })).toBeVisible();
});
