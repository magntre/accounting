import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('an exchange rate is added by keyboard', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({
    json: { user: { name: 'Robin Vale' }, permissions: ['rates.read', 'rates.import'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' },
  }));
  const rates = [{ currency: 'USD', date: '2026-07-01', quote: 'home_per_foreign', rate: '1.62', source: 'Typed from the bank statement' }];
  const sent: string[] = [];
  await page.route('**/api/rates?*', (route) => route.fulfill({ json: { rates: sent.length ? [{ ...rates[0]!, date: '2026-07-03', rate: '1.9' }, ...rates] : rates, next: null } }));
  await page.route('**/api/rates/import*', (route) => {
    sent.push(route.request().postData()!);
    return route.fulfill({ json: { added: 1, corrected: 0, unchanged: 0 } });
  });

  await page.goto('/settings/rates?currency=USD&date=2026-07-03');
  await expect(page.getByRole('cell', { name: '1 USD = 1.62 NZD' })).toBeVisible();
  await expect(page.getByLabel('Day')).toHaveValue('2026-07-03');
  await page.getByLabel('Rate', { exact: true }).fill('1.9');
  await page.getByLabel('Where it is from').fill('Typed from the bank statement');
  await page.getByLabel('Where it is from').press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Added.' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '1 USD = 1.9 NZD' })).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  expect(sent).toEqual(['date,currency,quote,rate,source\n"2026-07-03","USD","home_per_foreign","1.9","Typed from the bank statement"\n']);
});
