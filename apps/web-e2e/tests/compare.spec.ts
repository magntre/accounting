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

const line = (code: string, name: string, theirs: string, ours: string, explained: string, open: { of: string; link: { to: 'invoice' | 'bill'; id: string }; paidOn?: string }[] = []) => ({ code, name, theirs, ours, explained, foreign: false, open });

const lines = { account: { code: '1100', name: 'Accounts receivable', type: 'asset' }, from: '2026-03-01', to: '2026-03-31', balanceBefore: [], balanceAtEnd: [], changedWhileReading: false, lines: [], next: null, final: false, lockedThrough: '', unsettled: { count: 0, postings: [] } };

const answer = {
  date: '2026-03-31',
  currency: 'NZD',
  decimals: 2,
  waiting: 2,
  monthColumn: false,
  causes: [
    { what: 'draft', found: [{ of: 'Rimu Supplies 17 of 2026-03-20', link: { to: 'draft', id: 'd1' } }], on: [{ code: '6100', amount: '10000' }], likely: null },
    { what: 'uncoded', found: [{ of: null, link: { to: 'lines' } }], on: [{ code: '1000', amount: '-2500' }], likely: { code: '6200', amount: '2500' } },
    { what: 'missing', found: [{ of: 'invoice INV-1043 of 2026-03-12', link: { to: 'invoice', id: 'i2' } }], on: [{ code: '4000', amount: '-40000' }], likely: null, perhaps: true },
  ],
  differences: [line('1100', 'Accounts receivable', '0', '23000', '0', [{ of: 'invoice INV-1042 of 2026-03-02', link: { to: 'invoice', id: 'i1' }, paidOn: '2026-04-03' }])],
  small: [line('2200', 'GST', '-150003', '-150000', '0')],
  unmatched: [{ code: 'R9', name: 'Old rent', theirs: '-9997' }],
  pairs: [],
};

test('a trial balance of the old system is compared and its causes lead to their pages', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/reports/compare', (route) => route.fulfill({ json: { matching: null, accounts, gst: [] } }));
  await page.route('**/api/reports/compare/matching', (route) => route.fulfill({ json: route.request().postDataJSON() }));
  let compared = 0;
  await page.route('**/api/reports/compare?*', (route) => route.fulfill({ json: compared++ ? corrected : answer }));
  await page.route('**/api/reports/compare/gst-return', (route) => route.fulfill({ json: { periods: [] } }));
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
  await expect(page.getByRole('listitem').filter({ hasText: 'Draft bill' }).getByRole('link', { name: 'Open it' })).toHaveAttribute('href', '/purchases/bills/drafts/d1');
  await expect(page.getByRole('row', { name: /1100 Accounts receivable/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'invoice INV-1042 of 2 Mar 2026' })).toHaveAttribute('href', '/sales/invoices/i1');
  await expect(page.getByLabel('Account code column')).toBeHidden();
  await expect(page.getByText('Invoice INV-1043 of 12 Mar 2026 may not be in the other system')).toBeVisible();
  await expect(page.getByText(', with a payment on 3 Apr 2026, after this day')).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.route('**/api/reports/compare/entries?*', (route) => route.fulfill({ json: entries }));
  await page.getByRole('button', { name: 'Find the entries' }).click();
  await expect(page.getByText('Choose a file first.')).toBeVisible();
  await page.getByLabel('Their entries of the month').setInputFiles({ name: 'entries.csv', mimeType: 'text/csv', buffer: Buffer.from(theirEntries) });
  await expect(page.getByText('Read as: Date (day first), Account Code, Debit and Credit, Description, Reference.')).toBeVisible();
  await expect(page.getByText('Choose a file first.')).toBeHidden();
  await page.getByRole('button', { name: 'Find the entries' }).click();
  await expect(page.getByText('These explain 200.00 of 230.00.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Invoice INV-1042', exact: true })).toHaveAttribute('href', '/sales/invoices/i1');
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(page.getByLabel('Account code column of the entries')).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.route('**/api/reports/account-lines?*', (route) => route.fulfill({ json: lines }));
  await page.getByRole('link', { name: '1100 Accounts receivable' }).click();
  await expect(page.getByLabel('From')).toHaveValue('2026-03-01');
  await page.getByRole('main').getByRole('link', { name: 'Compare with old system' }).click();
  await expect(page.getByText('Compared again with trial-balance.csv, chosen before.')).toBeVisible();
  await expect(page.getByRole('row', { name: /1100 Accounts receivable/ })).toContainText('229.00');
  await expect(page.getByText('These explain 200.00 of 229.00.')).toBeVisible();
  await page.getByLabel('Their trial balance').setInputFiles({ name: 'next-month.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(page.getByText('Read with the remembered matching.')).toBeVisible();
  await expect(page.getByText(/^Compared again/)).toBeHidden();
  await page.getByRole('button', { name: 'Change it' }).click();
  await expect(page.getByLabel('Account code column')).toBeVisible();
  await page.getByLabel('Their trial balance').setInputFiles({ name: 'new-account.csv', mimeType: 'text/csv', buffer: Buffer.from(`${file}\nZ1,New thing,1.00,`) });
  await expect(page.getByText('New in this file, with no account here: Z1 New thing.')).toBeVisible();
  await expect(page.getByLabel('Account code column')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Account lines' })).toBeVisible();
  const loaded = page.waitForResponse('**/api/reports/compare');
  await page.goForward();
  await loaded;
  await expect(page.getByLabel('Their trial balance')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change it' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeHidden();
  expect(compared).toBe(2);
});

const side = (code: string, day: string, amount: string, description: string) => ({ code, day, amount, description });
const entries = {
  from: '2026-03-01',
  to: '2026-03-31',
  currency: 'NZD',
  decimals: 2,
  daysSummed: 3,
  waiting: 2,
  outside: 0,
  unmatched: [],
  foreign: [],
  accounts: [
    {
      code: '1100',
      explained: '20000',
      items: [
        { kind: 'not_there', ours: { ...side('1100', '2026-03-02', '11500', 'Harbour Cafe'), entryId: 'e1', documents: [{ id: 'i1', kind: 'invoice', number: 'INV-1042' }] } },
        { kind: 'not_there', ours: { ...side('1100', '2026-03-12', '8500', 'Rent received'), entryId: 'e2', documents: [] } },
        { kind: 'other_day', theirs: { ...side('1100', '2026-03-19', '-4600', 'Totara Builders'), row: 14, reference: 'INV-1038' }, ours: { ...side('1100', '2026-03-21', '-4600', 'Totara Builders'), entryId: 'e3', documents: [{ id: 'i3', kind: 'invoice', number: 'INV-1038' }] } },
      ],
    },
  ],
};

const theirEntries = ['Date,Account Code,Description,Reference,Debit,Credit', '19 Mar 2026,1100,Totara Builders,INV-1038,,46.00'].join('\n');

const corrected = { ...answer, differences: [line('1100', 'Accounts receivable', '100', '23000', '0')] };

const money = (amount: string) => ({ amount, currency: 'NZD' });
const period = (start: string, end: string, due: string) => ({ start, end, due });
const ended = period('2025-10-01', '2026-03-31', '2026-05-07');

const gst = {
  period: ended,
  currency: 'NZD',
  decimals: 2,
  differences: [
    { box: '5', theirs: '1150000', ours: '1161500', small: false },
    { box: '15', theirs: '142500', ours: '142502', small: true },
  ],
  items: [{ id: 's1', date: '2026-03-02', code: 'standard_sale', net: money('10000'), tax: money('1500'), gross: money('11500'), bankLineId: null, document: { id: 'i1', kind: 'invoice', number: 'INV-1042', party: 'Harbour Cafe' }, description: null }],
  leftOut: [],
  unclaimed: [],
  unfiled: 0,
  uncoded: 2,
  waiting: 0,
};

test('the boxes of the old GST return are compared over a period that has ended', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/reports/compare', (route) => route.fulfill({ json: { matching: null, accounts, gst: [] } }));
  const asked: unknown[] = [];
  await page.route('**/api/reports/compare/gst-return', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { periods: [period('2099-04-01', '2099-09-30', '2099-10-28'), ended] } });
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: gst });
  });
  await page.goto('/reports/compare');
  await expect(page.getByLabel('GST period')).toHaveValue(ended.end);
  await page.getByLabel(/Box 5:/).fill('11,500.00');
  await page.getByLabel(/Box 11:/).fill('575');
  await page.getByLabel(/Box 15:/).fill('1425.00');
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Compare the return' }).click();
  await expect(page.getByRole('row', { name: /^5 Sales and income/ })).toContainText('115.00');
  await expect(page.getByText('invoice INV-1042, Harbour Cafe')).toBeVisible();
  await expect(page.getByText('2 bank lines up to 31 Mar 2026 not coded')).toBeVisible();
  expect(asked).toEqual([{ periodEnd: ended.end, boxes: '5=11500.00,11=575,15=1425.00' }]);
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByLabel(/Box 5:/).fill('11,000.00');
  await expect(page.getByRole('heading', { name: 'Boxes that differ' })).toBeHidden();
});
