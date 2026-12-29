import { standIn } from './bank.ts';
import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['menu.read', 'files.read', 'bank.lines.files.add'] } }));
});

test('a line is coded by keyboard, and what was started is marked', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-20T12:00:00Z');
  await standIn(page);
  await page.goto('/bank/lines');
  await expect(page.getByRole('link', { name: 'Take in a bank file' })).toHaveAttribute('href', '/bank/imports');
  const rows = page.locator('tbody tr.line');
  await expect(rows).toHaveCount(3);
  await expect(page.getByText('2 lines to code, 1 held line waits for a decision')).toBeVisible();
  await expect(rows.nth(1)).toContainText('Held as a possible duplicate, not counted');
  await rows.first().focus();
  await page.keyboard.press('Enter');
  const pays = page.getByLabel('Account, invoice or bill');
  await expect(page.getByText('One invoice or bill fits this line:')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Match this invoice' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pays).toHaveValue(/INV-0042/);
  await expect(page.getByRole('button', { name: 'Show what will be booked' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Match this invoice' })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'What will be booked' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Split' }).press('Enter');
  await expect(pays.first()).toBeFocused();
  const first = page.getByLabel('Amount, or a share such as 70%');
  const whole = await first.inputValue();
  await first.fill('50');
  await first.press('Tab');
  await expect(page.getByRole('button', { name: 'Use as a share of the line' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(first).toHaveValue('1207.50');
  await expect(page.getByText('The rest')).toBeVisible();
  await page.getByRole('button', { name: 'Remove part 2' }).click();
  await expect(pays).toHaveCount(1);
  await page.getByLabel('Amount').fill(whole);
  await pays.clear();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach a file' }).click();
  await (await chooser).setFiles({ name: 'gate hinges.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') });
  await expect(page.getByRole('link', { name: 'gate hinges.pdf' })).toHaveAttribute('href', '/api/files/f');
  await page.getByRole('button', { name: 'Hide file' }).click();
  await expect(page.getByRole('button', { name: 'Show file' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'gate hinges.pdf' })).toBeVisible();
  await pays.pressSequentially('4000');
  await page.getByLabel('GST code').selectOption('standard_sale');
  await page.getByLabel('Received from').fill('Kowhai Cafe');
  await page.getByLabel('GST code').press('Enter');
  await expect(page.getByRole('table', { name: 'What will be booked' })).toContainText('2,100.00');
  await expect(page.getByText('tax on')).toContainText('315.00 tax on');
  await expect(page.getByRole('button', { name: 'Book', exact: true })).toBeFocused();
  const booked = page.waitForRequest('**/api/bank/lines/b/coding');
  await page.keyboard.press('Enter');
  expect((await booked).postDataJSON()).toEqual({ plan: 'seen', parts: [{ account: '4000', amount: '2415.00', tax: 'standard_sale' }], contact: { name: 'Kowhai Cafe' } });
  await expect(page.getByText('1 line to code, 1 held line waits for a decision')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'line' })).toContainText('1 line to code');
  await expect(rows).toHaveCount(2);
  await expect(pays).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(1)).not.toContainText('Started, not booked');
  await page.keyboard.press('Enter');
  await expect(pays).toBeFocused();
  await page.getByLabel('Note, if any').fill('ask about this');
  await page.keyboard.press('Escape');
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(1)).toContainText('Started, not booked');
  const said = page.getByText('Being booked:');
  await expect(said).toHaveText('Being booked: Kowhai Cafe, 2,415.00, to 4000 Sales.');
  await said.getByRole('link', { name: 'Kowhai Cafe' }).press('Enter');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toBeVisible();
  await expect(page.getByText('The line you followed')).toBeVisible();
  await expect(page.locator('tbody tr.entry')).toHaveCount(1);
});

test('all lines are walked, decided on and older ones asked for, by keyboard', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-20T12:00:00Z');
  await standIn(page);
  await page.goto('/bank/lines');
  const rows = page.locator('tbody tr.line');
  await expect(rows).toHaveCount(3);
  const pays = page.getByLabel('Account, invoice or bill');
  await page.getByRole('checkbox', { name: 'Only lines still to code' }).press('Space');
  await expect(page).toHaveURL(/\/bank\/lines\?show=all$/);
  await expect(rows).toHaveCount(5);
  await expect(page.getByRole('status').filter({ hasText: 'lines' })).toContainText('The first 5 lines');
  await expect(rows.first()).toContainText('13 Mar');
  await expect(rows.first()).toContainText('−184.30');
  await expect(rows.nth(2)).toContainText('Held as a possible duplicate, not counted');
  await expect(rows.nth(2).locator('.amount')).toHaveClass(/muted/);
  await expect(rows.nth(3)).toContainText('Left out: entered twice');
  await expect(rows.first()).toContainText('Coded');
  await expect(rows.first()).toContainText('Dated before money already taken out of the foreign currency account');
  await expect(page.getByText(/\d+ lines? to code/)).toHaveCount(0);
  let decisions = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/held') && request.method() === 'POST') decisions += 1;
  });
  await rows.nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Close' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Same as this' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(rows.nth(2)).toBeFocused();
  await expect(page.getByRole('button', { name: 'Same as this' })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Close' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Same as this' })).toBeVisible();
  expect(decisions).toBe(0);
  const decided = page.waitForRequest((request) => request.url().endsWith('/api/bank/lines/c/held') && request.method() === 'POST');
  await page.getByRole('button', { name: 'It is a different line' }).press('Enter');
  expect((await decided).postDataJSON()).toEqual({ same: null });
  await expect(page.getByText('Counted as a different line.')).toBeVisible();
  await expect(rows.nth(2)).toBeFocused();
  await expect(rows.nth(2)).not.toContainText('Held');
  await rows.nth(3).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Put it back' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows.nth(3)).toBeFocused();
  await expect(rows.nth(3)).not.toContainText('Left out');
  await page.keyboard.press('Enter');
  await expect(pays).toBeFocused();
  await page.getByText('Leave this line out instead').press('Enter');
  await page.getByLabel('Why leave it out?').fill('entered twice');
  await page.getByLabel('Why leave it out?').press('Enter');
  await expect(rows.nth(3)).toBeFocused();
  await expect(rows.nth(3)).toContainText('Left out: entered twice');
  await rows.first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Close' })).toBeFocused();
  await expect(page.getByRole('table', { name: 'What was booked' })).toContainText('160.26');
  await expect(page.getByText('Paid to Harbour Hardware.')).toBeVisible();
  await expect(page.getByText('Note: Gate hinges')).toBeVisible();
  await page.getByRole('button', { name: 'Take back' }).press('Enter');
  await expect(pays).toBeFocused();
  await expect(rows.first()).not.toContainText('Coded');
  await page.keyboard.press('Escape');
  await expect(rows.first()).toBeFocused();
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
  await expect(rows.nth(5)).toContainText('Coded');
  await expect(rows.nth(5)).not.toContainText('Dated before money');
  await expect(page.getByRole('button', { name: 'Show older lines' })).toHaveCount(0);
});

test('a receipt added earlier is put on a line', async ({ page }) => {
  await standIn(page);
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['menu.read', 'files.read', 'bank.lines.files.add', 'bank.lines.files.remove', 'purchases.drafts.write'] } }));
  await page.route('**/api/purchases/receipts', (route) => route.fulfill({ json: { receipts: [{ draft: 'd1', file: 'f', name: 'gate hinges.pdf', type: 'application/pdf', addedAt: '2026-03-12T02:00:00Z' }], more: false } }));
  await page.route('**/api/bank/lines/*/receipts', (route) => route.fulfill({ json: {} }));
  let used = false;
  const held = { id: 'f', name: 'gate hinges.pdf', type: 'application/pdf', bytes: 2400, addedAt: '2026-03-12T02:00:00Z' };
  await page.route('**/api/bank/lines/*/files', (route) => route.fulfill({ json: { files: used ? [held] : [], storage: { usedBytes: 2400, quotaBytes: 1_000_000, nearlyFull: false } } }));
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().press('Enter');
  await page.getByRole('button', { name: 'Use a waiting receipt' }).press('Enter');
  const receipt = page.getByRole('list', { name: 'Waiting receipts' }).getByRole('button', { name: 'gate hinges.pdf' });
  await expect(receipt).toContainText('added 12 Mar');
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.route('**/api/files/f', (route) => route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4' }));
  await receipt.press('Enter');
  await expect(page.getByRole('button', { name: 'Use this one' })).toBeVisible();
  used = true;
  const sent = page.waitForRequest('**/api/bank/lines/b/receipts');
  await receipt.press('Enter');
  expect((await sent).postDataJSON()).toEqual({ draft: 'd1' });
  await expect(page.getByRole('button', { name: 'Remove this file' })).toBeVisible();
  await page.route('**/api/bank/lines/*/files/f/remove', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/bank/lines/*/files/f/keep', (route) => route.fulfill({ json: {} }));
  used = false;
  await page.getByRole('button', { name: 'Remove this file' }).press('Enter');
  await page.getByRole('button', { name: 'Remove it' }).press('Enter');
  const kept = page.waitForRequest('**/api/bank/lines/b/files/f/keep');
  await page.getByRole('button', { name: 'Keep it as a waiting receipt' }).press('Enter');
  await kept;
  await expect(page.getByText('Kept as a waiting receipt.')).toBeVisible();
});

test('asked about a later day, Enter again takes nothing back', async ({ page }) => {
  await standIn(page);
  await page.route(/\/coding\/undo\?dryRun=true$/, (route) => route.fulfill({ json: { moved: { bookedOn: '2026-04-01' } } }));
  await page.goto('/bank/lines');
  const rows = page.locator('tbody tr.line');
  await expect(rows).toHaveCount(3);
  await page.getByLabel('Only lines still to code').uncheck();
  await expect(rows).toHaveCount(5);
  const first = rows.first();
  await first.press('Enter');
  await page.getByRole('button', { name: 'Take back' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Take back, booked on 1 Apr 2026' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(first).toBeFocused();
  await expect(first).toContainText('Coded');
});

test('an earlier line that reads nearly the same is offered, and one press fills the form', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-20T12:00:00Z');
  await standIn(page);
  const alike = { account: '4000', date: '2026-02-12', text: 'Card sales FEB 0212' };
  const accounts = [{ code: '4000', name: 'Sales', type: 'income', role: null }];
  await page.route('**/api/bank/lines/b/choices', (route) => route.fulfill({ json: { registered: false, taxCodes: [], accounts, documents: [], last: null, alike } }));
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().press('Enter');
  const pays = page.getByLabel('Account, invoice or bill');
  await expect(pays).toHaveValue('');
  const offer = page.getByRole('button', { name: 'Code it as on 12 Feb: Card sales FEB 0212, 4000 Sales' });
  await offer.press('Enter');
  await expect(pays).toHaveValue('4000 Sales');
  await expect(offer).toHaveCount(0);
  await expect(page.getByText('Filled in as coded last time, on 12 Feb: Card sales FEB 0212.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show what will be booked' })).toBeFocused();
});

test('a held Enter key neither shows nor books a line filled from last time', async ({ page }) => {
  await standIn(page);
  const again = { account: '4000', date: '2026-02-12', text: 'CARD SALES' };
  const accounts = [{ code: '4000', name: 'Sales', type: 'income', role: null, bank: false }];
  await page.route('**/api/bank/lines/b/choices', (route) => route.fulfill({ json: { registered: false, taxCodes: [], accounts, documents: [], foreignDocuments: [], last: null, again } }));
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') sent.push(new URL(request.url()).pathname);
  });
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().focus();
  await page.keyboard.down('Enter');
  await expect(page.getByRole('button', { name: 'Show what will be booked' })).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(sent).toEqual([]);
  await page.keyboard.down('Enter');
  await expect(page.getByRole('button', { name: 'Book', exact: true })).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(sent).toEqual(['/api/bank/lines/b/coding/plan']);
  await page.keyboard.press('Enter');
  await expect(page.locator('tbody tr.line')).toHaveCount(2);
  expect(sent).toEqual(['/api/bank/lines/b/coding/plan', '/api/bank/lines/b/coding']);
});

const money = (amount: string, currency = 'NZD') => ({ amount, currency });

test('a coding taken back opens at what is missing, or else at what no longer adds up', async ({ page }) => {
  await standIn(page);
  const accounts = [{ code: '4000', name: 'Sales', type: 'income', role: null, bank: false }];
  let second = { account: '4200', name: 'Freight', amount: '50000' };
  await page.route('**/api/bank/lines/b/choices', (route) => {
    const earlier = { payee: null, note: null, parts: [{ account: '4000', name: 'Sales', amount: '141500' }, second] };
    return route.fulfill({ json: { registered: false, taxCodes: [], accounts, documents: [], foreignDocuments: [], last: null, earlier } });
  });
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().click();
  await expect(page.getByText('cannot be chosen now: account 4200 Freight.')).toBeVisible();
  await expect(page.getByLabel('Account, invoice or bill').nth(1)).toBeFocused();
  second = { account: '4000', name: 'Sales', amount: '50000' };
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().click();
  await expect(page.getByText('500.00 is left.')).toBeVisible();
  await expect(page.locator('[data-part="0"] .shared input')).toBeFocused();
});

async function takingBack(page: Parameters<typeof standIn>[0]) {
  await standIn(page);
  const ledger = { waiting: true, reads: 0 };
  let taken = false;
  await page.route('**/api/bank/lines/a/coding/undo**', (route) => {
    taken ||= !route.request().url().includes('dryRun');
    return route.fulfill({ json: taken ? { undo: { state: 'pending' } } : {} });
  });
  await page.route('**/api/bank/lines/a/coding', (route) => {
    ledger.reads += 1;
    const coding = { key: 'bank:a:1', state: 'booked', refusal: null, contact: null, note: null, entry: [], undo: taken ? { state: 'pending', refusal: null } : null };
    return route.fulfill({ json: { coding: ledger.waiting ? coding : null } });
  });
  await page.clock.install();
  await page.goto('/bank/lines?show=all');
  await page.locator('tbody tr.line').first().click();
  await page.getByRole('button', { name: 'Take back' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Check again' })).toBeEnabled();
  return ledger;
}

test('a line being taken back is asked about by itself, then left on Check again', async ({ page }) => {
  const ledger = await takingBack(page);
  const again = page.getByRole('button', { name: 'Check again' });
  await expect
    .poll(
      async () => {
        await page.clock.runFor(1000);
        return ledger.reads;
      },
      { intervals: [50], timeout: 10_000 },
    )
    .toBe(7);
  await expect(again).toBeFocused();
  ledger.waiting = false;
  await again.press('Enter');
  await expect(page.getByLabel('Account, invoice or bill')).toBeFocused();
});

test('a line that reopens while the person is elsewhere does not take the focus', async ({ page }) => {
  const ledger = await takingBack(page);
  const elsewhere = page.getByLabel('Only lines still to code');
  await elsewhere.focus();
  ledger.waiting = false;
  await expect
    .poll(
      async () => {
        await page.clock.runFor(1000);
        return page.getByLabel('Account, invoice or bill').isVisible();
      },
      { intervals: [50], timeout: 10_000 },
    )
    .toBe(true);
  await expect(elsewhere).toBeFocused();
});

test('an account with nothing left points at the one that has, and a lone offer has the focus', async ({ page }) => {
  await standIn(page);
  const choices = { registered: false, taxCodes: [], accounts: [{ code: '4000', name: 'Sales', type: 'income', role: null }], documents: [], foreignDocuments: [], last: null, alike: { account: '4000', date: '2026-02-12', text: 'Kowhai Cafe FEB' } };
  await page.route('**/api/bank/lines/b/choices', (route) => route.fulfill({ json: choices }));
  await page.goto('/bank/lines?account=1010');
  await expect(page.getByText('Nothing left to code in Savings account.')).toContainText('Everyday account has 2 lines to code.');
  await page.getByRole('main').getByRole('link', { name: 'Everyday account' }).press('Enter');
  await page.locator('tbody tr.line').first().press('Enter');
  const offer = page.getByRole('button', { name: /^Code it as on/ });
  await expect(offer).toBeFocused();
  await offer.press('Enter');
  await expect(page.getByRole('button', { name: 'Show what will be booked' })).toBeFocused();
  const transfers = { accounts: [{ code: '1010', name: 'Savings account', currency: 'NZD' }], waiting: [{ line: 'w', account: '1010', date: '2026-03-12' }], coded: [] };
  await page.route('**/api/bank/lines/b/choices', (route) => route.fulfill({ json: { ...choices, alike: undefined, transfers } }));
  await page.reload();
  await page.locator('tbody tr.line').first().press('Enter');
  await expect(page.getByRole('button', { name: 'Use this transfer' })).toBeFocused();
});

test('an invoice in US dollars is received into the NZ dollar account with both amounts', async ({ page }) => {
  await standIn(page);
  const invoice = { id: 'u', kind: 'invoice', number: 'INV-0051', party: 'Tern Studio', date: '2026-03-01', outstanding: money('146000', 'USD') };
  await page.route('**/api/bank/lines/b/choices', (route) => route.fulfill({ json: { registered: true, taxCodes: [], accounts: [], documents: [], foreignDocuments: [invoice], last: null } }));
  await page.route('**/api/bank/lines/b/coding/plan', (route) =>
    route.fulfill({
      json: {
        plan: 'seen',
        date: '2026-03-12',
        amount: money('241500'),
        rate: null,
        entry: [
          { code: '1000', name: 'Everyday account', side: 'debit', amount: money('241500') },
          { code: '1150', name: 'Exchange clearing', side: 'credit', amount: money('240000') },
          { code: '4900', name: 'Exchange gains and losses', side: 'credit', amount: money('1500') },
          { code: '1150', name: 'Exchange clearing', side: 'debit', amount: money('146000', 'USD') },
          { code: '1100', name: 'Receivable', side: 'credit', amount: money('146000', 'USD') },
        ],
        tax: [],
        paid: [{ row: 1, kind: 'invoice', number: 'INV-0051', amount: money('146000', 'USD'), tax: money('0'), exchange: money('1500') }],
        contact: null,
        note: null,
        warnings: [],
        hints: [],
      },
    }),
  );
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().focus();
  await page.keyboard.press('Enter');
  await page.getByLabel('Account, invoice or bill').fill('INV-0051');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Amount in NZD')).toHaveValue('2415.00');
  await expect(page.getByLabel('Pays in USD, 1,460.00 open')).toHaveValue('1460.00');
  const planned = page.waitForRequest('**/api/bank/lines/b/coding/plan');
  await page.getByLabel('Pays in USD, 1,460.00 open').press('Enter');
  expect((await planned).postDataJSON().parts).toEqual([{ document: 'u', amount: '2415.00', settles: '1460.00' }]);
  await expect(page.getByText('Pays 1,460.00 USD of invoice INV-0051 with 2,415.00 NZD: 1 USD = 1.6541 NZD. Exchange gain of 15.00 NZD.')).toBeVisible();
});

test('a gateway payout of US dollars into the NZ dollar account is planned with what was taken and the fee', async ({ page }) => {
  await standIn(page);
  const accounts = [
    { code: '620', name: 'Card clearing', type: 'asset', role: 'gateway_clearing', holds: ['USD'] },
    { code: '404', name: 'Gateway fees', type: 'expense', role: null },
  ];
  const taxCodes = [{ code: 'exempt', label: 'Exempt purchase', direction: 'purchase', supplyInfo: false, reasons: [] }];
  await page.route('**/api/bank/lines/b/choices', (route) => route.fulfill({ json: { registered: true, taxCodes, accounts, documents: [], last: null } }));
  await page.route('**/api/bank/lines/b/coding/plan', (route) => route.fulfill({ json: { plan: 'seen', date: '2026-03-12', amount: money('241500'), rate: null, entry: [], tax: [], paid: [], warnings: [], hints: [], contact: null, note: null } }));
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().press('Enter');
  await page.getByLabel('Account, invoice or bill').fill('620');
  await page.getByLabel('Account, invoice or bill').blur();
  await page.getByLabel('What did the gateway pay out?').selectOption('USD');
  await page.getByLabel('Taken out of the gateway, USD, fee included').fill('1,500.00');
  await page.getByLabel('Fee kept, USD, if any').fill('45');
  await page.getByLabel('Account for the fee').selectOption('404');
  await page.getByLabel('GST code of the fee').selectOption('exempt');
  const planned = page.waitForRequest('**/api/bank/lines/b/coding/plan');
  await page.getByRole('button', { name: 'Show what will be booked' }).click();
  expect((await planned).postDataJSON().parts).toEqual([{ account: '620', amount: '2415.00', currency: 'USD', taken: '1500.00', fee: '45.00', feeAccount: '404', tax: 'exempt' }]);
});

test('a transfer is previewed with no GST line', async ({ page }) => {
  await standIn(page);
  const money = { amount: '241500', currency: 'NZD' };
  const choices = { registered: true, taxCodes: [{ code: 'outside', label: 'Outside GST', direction: 'both', reasons: [], supplyInfo: false }], accounts: [], documents: [], last: null };
  const transfers = { accounts: [{ code: '1010', name: 'Savings account', currency: 'NZD' }], waiting: [], coded: [] };
  const entry = [
    { code: '1000', name: 'Everyday account', side: 'debit', amount: money },
    { code: '1010', name: 'Savings account', side: 'credit', amount: money },
  ];
  const tax = [{ row: 1, code: 'outside', net: money, tax: { ...money, amount: '0' }, gross: money }];
  await page.route('**/api/bank/lines/b/choices', (route) => route.fulfill({ json: { ...choices, transfers } }));
  await page.route('**/api/bank/lines/b/coding/plan', (route) =>
    route.fulfill({ json: { plan: 'seen', date: '2026-03-12', amount: money, rate: null, entry, tax, transfer: { code: '1010', name: 'Savings account' }, paid: [], contact: null, note: null, warnings: [], hints: [] } }),
  );
  await page.goto('/bank/lines');
  await page.locator('tbody tr.line').first().focus();
  await page.keyboard.press('Enter');
  const pays = page.getByLabel('Account, invoice or bill');
  await pays.fill('From my other account: 1010 Savings account');
  await pays.press('Tab');
  await page.getByRole('button', { name: 'Show what will be booked' }).click();
  await expect(page.getByRole('table', { name: 'What will be booked' })).toBeVisible();
  await expect(page.getByText('tax on')).toHaveCount(0);
});
