import { openingEntry, standInBooks } from './books.ts';
import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('opening balances are checked, then booked', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInBooks(page);
  const money = (amount: string) => ({ amount, currency: 'NZD' });
  let booked = false;
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: booked ? openingEntry : null, sends: false } }));
  await page.route('**/api/opening?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has('dryRun')) {
      return route.fulfill({ json: { date: openingEntry.date, lines: openingEntry.lines, debits: money('1250000'), credits: money('184050'), difference: money('1065950') } });
    }
    booked = query.get('difference') === '1065950';
    return route.fulfill({ json: { opening: openingEntry, sends: false } });
  });
  await page.goto('/settings/opening');
  await expect(page.getByText('saved and never sent to the ledger')).toBeVisible();
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  await page.getByLabel('Balances file (CSV)').setInputFiles({ name: 'opening.csv', mimeType: 'text/csv', buffer: Buffer.from('code,debit,credit\n1000,12500.00,\n') });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByText('10,659.50 credit')).toBeVisible();
  await page.getByLabel('Balances as at the end of').fill('2026-03-30');
  await expect(page.getByRole('button', { name: 'Book opening balances' })).toBeHidden();
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await page.getByRole('button', { name: 'Book opening balances' }).press('Enter');
  await expect(page.getByText('Booked, as at the end of 31 Mar 2026.')).toBeVisible();
  await expect(page.locator('.entry')).toBeFocused();
});
