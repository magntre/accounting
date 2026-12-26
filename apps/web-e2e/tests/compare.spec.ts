import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const accounts = [
  ['1000', 'Everyday account'],
  ['1100', 'Accounts receivable'],
  ['2200', 'GST'],
  ['4000', 'Sales'],
  ['6100', 'Rent'],
  ['6200', 'Power'],
].map(([code, name]) => ({ code, name }));

const file = [
  'Trial balance',
  'Account Code,Account,Debit,Credit',
  '1000,Everyday account,11500.00,',
  '2200,GST,,1500.03',
  '4000,Sales,,10000.00',
  '6100,Rent,100.00,',
  'R9,Old rent,,99.97',
].join('\n');

const line = (code: string, name: string, theirs: string, ours: string, explained: string, open: { of: string; link: { to: 'invoice' | 'bill'; id: string } }[] = []) => ({ code, name, theirs, ours, explained, foreign: false, open });

const answer = {
  date: '2026-03-31',
  currency: 'NZD',
  decimals: 2,
  waiting: 2,
  monthColumn: false,
  causes: [
    { what: 'draft', found: [{ of: 'Rimu Supplies 17 of 2026-03-20', link: { to: 'draft', id: 'd1' } }], on: [{ code: '6100', amount: '10000' }], likely: null },
    { what: 'uncoded', found: [{ of: null, link: { to: 'lines' } }], on: [{ code: '1000', amount: '-2500' }], likely: { code: '6200', amount: '2500' } },
  ],
  differences: [line('1100', 'Accounts receivable', '0', '23000', '0', [{ of: 'invoice INV-1042 of 2026-03-02', link: { to: 'invoice', id: 'i1' } }])],
  small: [line('2200', 'GST', '-150003', '-150000', '0')],
  unmatched: [{ code: 'R9', name: 'Old rent', theirs: '-9997' }],
  pairs: [],
};

test('a trial balance of the old system is compared and its causes lead to their pages', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/reports/compare', (route) => route.fulfill({ json: { matching: null, accounts } }));
  await page.route('**/api/reports/compare/matching', (route) => route.fulfill({ json: route.request().postDataJSON() }));
  await page.route('**/api/reports/compare?*', (route) => route.fulfill({ json: answer }));
  await page.goto('/reports/compare');
  await page.getByLabel('Trial balance to the end of').fill('2026-03-31');
  await page.getByLabel('Their trial balance').setInputFiles({ name: 'trial-balance.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  const chooser = page.getByLabel('R9 Old rent');
  await expect(chooser.locator('option')).toHaveCount(1);
  await page.getByLabel('Show every account of the file').focus();
  await page.keyboard.press('Tab');
  await expect(chooser).toBeFocused();
  await expect(chooser.locator('option')).toHaveCount(accounts.length + 1);
  await chooser.selectOption(accounts[0]!.code);
  const another = page.getByLabel('Our account for earlier years’ profit');
  await another.click();
  await expect(another.locator('option')).toHaveCount(accounts.length + 1);
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveValue(accounts[0]!.code);
  await expect(chooser.locator('option')).toHaveCount(2);
  await chooser.focus();
  await chooser.selectOption('');
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', '/purchases/bills/drafts/d1');
  await expect(page.getByRole('row', { name: /1100 Accounts receivable/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'invoice INV-1042 of 2 Mar 2026' })).toHaveAttribute('href', '/sales/invoices/i1');
  await expect(page.getByLabel('Account code column')).toBeHidden();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByLabel('Their trial balance').setInputFiles({ name: 'next-month.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(page.getByText('Read with the remembered matching.')).toBeVisible();
  await page.getByRole('button', { name: 'Change it' }).click();
  await expect(page.getByLabel('Account code column')).toBeVisible();
  await page.getByLabel('Their trial balance').setInputFiles({ name: 'new-account.csv', mimeType: 'text/csv', buffer: Buffer.from(`${file}\nZ1,New thing,1.00,`) });
  await expect(page.getByText('New in this file, with no account here: Z1 New thing.')).toBeVisible();
  await expect(page.getByLabel('Account code column')).toBeVisible();
});
