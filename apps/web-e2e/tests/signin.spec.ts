import { expect, test } from './fixtures.ts';
import { standInReports } from './reports.ts';

test.use({ baseURL: 'https://accounting:8443', signsIn: true });

test('the test provider signs a user in and the user signs out', async ({ page }) => {
  await page.route('**/api/tax/returns', (route) => route.fulfill({ json: { returns: [], next: null } }));
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  await page.route('**/api/bank/balances', (route) => route.fulfill({ json: { date: '2026-03-13', balances: [] } }));
  await standInReports(page);
  await page.goto('/signin');
  await page.getByLabel('One-time code (first time only)').press('Enter');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByText('Robin Vale')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto('/overview/summary');
  await expect(page).toHaveURL('/signin');
  await page.getByRole('button', { name: 'Sign in with Test provider' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});
