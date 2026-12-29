import { openingEntry, standInBooks } from './books.ts';
import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('opening balances are checked, then booked', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInBooks(page);
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  const money = (amount: string) => ({ amount, currency: 'NZD' });
  let booked = false;
  const dollars = { code: '1020', side: 'debit', amount: { amount: '123456789', currency: 'USD' }, home: money('198765432') };
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: booked ? openingEntry : null, sends: false } }));
  await page.route('**/api/opening?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has('dryRun')) {
      return route.fulfill({ json: { date: openingEntry.date, lines: [...openingEntry.lines, dollars], debits: money('1250000'), credits: money('184050'), difference: money('1065950') } });
    }
    booked = query.get('difference') === '1065950';
    return route.fulfill({ json: { opening: openingEntry, sends: false } });
  });
  await page.goto('/settings/opening');
  await expect(page.getByText('saved and never sent to the ledger')).toBeVisible();
  await page.getByText('Type the balances here instead').click();
  await page.getByRole('group', { name: '1000' }).getByLabel('Debit').fill('12,500');
  await expect(page.getByText('Debits 12,500.00, credits 0.00, 12,500.00 more in debits.')).toBeVisible();
  let asked = '';
  page.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  await page.getByRole('link', { name: 'Overview' }).first().click();
  await expect.poll(() => asked).toBe('What you typed is not saved. Go on without it?');
  await expect(page).toHaveURL(/settings\/opening/);
  await page.getByRole('group', { name: '1000' }).getByLabel('Debit').fill('');
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('Give the day the balances are at first.')).toBeVisible();
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('Choose a file first.')).toBeVisible();
  await page.getByLabel('Balances file (CSV)').setInputFiles({ name: 'opening.csv', mimeType: 'text/csv', buffer: Buffer.from('code,debit,credit\n1000,12500.00,\n') });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByRole('main').getByText('10,659.50 credit')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('1,234,567.89 USD (1,987,654.32 NZD)')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.screenshot({ path: '/results/shots/opening-mixed-phone-light.png', fullPage: true, animations: 'disabled' });
  await page.getByLabel('Balances as at the end of').fill('2026-03-30');
  await expect(page.getByRole('button', { name: 'Book opening balances' })).toBeHidden();
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await page.getByRole('button', { name: 'Book opening balances' }).press('Enter');
  await expect(page.getByRole('main').getByText('Booked, as at the end of 31 Mar 2026.')).toBeVisible();
  await expect(page.locator('.entry')).toBeFocused();
});
