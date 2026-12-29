import { chartAccounts, openingEntry, standInBooks } from './books.ts';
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
  await expect(page.getByText('choose its account first under Settings, Payment gateways.')).toBeVisible();
  await page.getByLabel('Balances file (CSV)').setInputFiles({ name: 'opening.csv', mimeType: 'text/csv', buffer: Buffer.from('code,debit,credit\n1000,12500.00,\n') });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByText('10,659.50 credit')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('1,234,567.89 USD (1,987,654.32 NZD)')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.screenshot({ path: '/results/shots/opening-mixed-phone-light.png', fullPage: true, animations: 'disabled' });
  await page.getByLabel('Balances as at the end of').fill('2026-03-30');
  await expect(page.getByRole('button', { name: 'Book opening balances' })).toBeHidden();
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await page.getByRole('button', { name: 'Book opening balances' }).press('Enter');
  await expect(page.getByText('Booked, as at the end of 31 Mar 2026.')).toBeVisible();
  await expect(page.locator('.entry')).toBeFocused();
});

test('a trial balance is read by its own headings and shown before it is sent', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInBooks(page);
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: null, sends: true } }));
  let sent = '';
  await page.route('**/api/opening?**', (route) => {
    sent = route.request().postData() ?? '';
    const money = (amount: string) => ({ amount, currency: 'NZD' });
    const line = (code: string, side: 'debit' | 'credit', amount: string) => ({ code, side, amount: money(amount) });
    const lines = [line('1000', 'debit', '1250000'), line('2200', 'credit', '184050'), line('4000', 'credit', '1000000'), line('OPENING', 'credit', '65950')];
    return route.fulfill({ json: { date: openingEntry.date, lines, debits: money('1250000'), credits: money('1184050'), difference: money('65950') } });
  });
  await page.goto('/settings/opening');
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  const file = 'Trial balance\nAs at 31 March\nAccount Code,Account,Debit,Credit\n1000,Everyday account,"12,500.00",\n2200,Tax to pay,,"1,840.50"\n200,Sales,,"10,000.00"\n201,Other sales,,5.00\n6100,Rent,,\n,Total,"12,500.00","11,845.50"\n';
  await page.getByLabel('Balances file (CSV)').setInputFiles({ name: 'trial.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(page.getByText('Choose an account for each code that is not in the chart.')).toBeVisible();
  await page.getByRole('combobox', { name: '200 Sales', exact: true }).selectOption('4000');
  await page.getByRole('combobox', { name: '201 Other sales', exact: true }).selectOption('4000');
  await expect(page.getByText(/Rows 6 and 7 are added together in 4000/)).toBeVisible();
  await expect(page.getByText('Same code, another name: check these')).toBeVisible();
  await expect(page.getByText('Total row: row 9.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Balances as read' })).toContainText('12,500.00');
  expect(sent).toBe('');
  await expect(page.getByRole('region', { name: 'Balances as read' }).getByRole('columnheader', { name: 'Goes to' })).toBeVisible();
  await page.screenshot({ path: '/results/shots/trial-balance-laptop.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '/results/shots/trial-balance-phone.png', fullPage: true, animations: 'disabled' });
  await expect(page.getByRole('region', { name: 'Balances as read' }).getByRole('columnheader', { name: 'Goes to' })).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Book opening balances' })).toBeVisible();
  expect(sent).toBe('code,debit,credit\n"1000","12500.00",""\n"2200","","1840.50"\n"4000","","10005.00"\n');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test('an old account in another currency is asked how much of that money it held', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInBooks(page);
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [{ id: 'usd', label: 'Dollars', code: '1000', currency: 'USD', decimals: 2 }] } }));
  await page.route('**/api/rates?**', (route) => route.fulfill({ json: { rates: [{ currency: 'USD', date: '2026-03-31', quote: 'home_per_foreign', rate: '1.62', source: 'typed' }], next: null } }));
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: null, sends: true } }));
  let sent = '';
  await page.route('**/api/opening?**', (route) => {
    sent = route.request().postData() ?? '';
    const money = (amount: string) => ({ amount, currency: 'NZD' });
    const lines = [{ code: '1000', side: 'debit', amount: { amount: '100000', currency: 'USD' }, home: money('162340') }, { code: '4000', side: 'credit', amount: money('162340') }];
    return route.fulfill({ json: { date: openingEntry.date, lines, debits: money('162340'), credits: money('162340'), difference: money('0') } });
  });
  await page.goto('/settings/opening');
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  const file = 'Account Code,Account,Debit,Credit\n1000,US dollar account,"1,623.40",\n4000,Sales,,"1,623.40"\n';
  await page.getByLabel('Balances file (CSV)').setInputFiles({ name: 'trial.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  const held = page.getByLabel(/How much USD was in it on/);
  await held.fill('100');
  await expect(page.getByText(/That is more than 10% from 1.6200/)).toBeVisible();
  await held.fill('1,000');
  await expect(page.getByText('1 USD = 1.6234 NZD')).toBeVisible();
  await expect(page.getByText(/more than 10%/)).toHaveCount(0);
  await page.screenshot({ path: '/results/shots/foreign-laptop.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '/results/shots/foreign-phone.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Book opening balances' })).toBeVisible();
  expect(sent).toBe('code,debit,credit,currency,home_value\n"1000","1000.00","","USD","1623.40"\n"4000","","1623.40","",""\n');
});

test('money a payment gateway held in another currency is asked about before the file is checked', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInBooks(page, [...chartAccounts, { code: '1150', name: 'Card gateway', type: 'asset' }]);
  await page.route('**/api/gateways', (route) => route.fulfill({ json: { gateways: [], accounts: [{ code: '1150', name: 'Card gateway', clearing: true, balances: [] }] } }));
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  await page.route('**/api/rates?**', (route) => {
    const currency = new URL(route.request().url()).searchParams.get('currency')!;
    return route.fulfill({ json: { rates: [{ currency, date: '2026-03-31', quote: 'home_per_foreign', rate: currency === 'USD' ? '1.66' : '1.90', source: 'typed' }], next: null } });
  });
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: null, sends: true } }));
  let sent = '';
  await page.route('**/api/opening?**', (route) => {
    sent = route.request().postData() ?? '';
    const money = (amount: string) => ({ amount, currency: 'NZD' });
    const lines = [{ code: '1150', side: 'debit', amount: money('28600') }, { code: '4000', side: 'credit', amount: money('28600') }];
    return route.fulfill({ json: { date: openingEntry.date, lines, debits: money('28600'), credits: money('28600'), difference: money('0') } });
  });
  await page.goto('/settings/opening');
  await page.getByLabel('Balances as at the end of').fill(openingEntry.date);
  const file = 'Account Code,Account,Debit,Credit\n1150,Card gateway,286.00,\n4000,Sales,,286.00\n';
  await page.getByLabel('Balances file (CSV)').setInputFiles({ name: 'trial.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  const question = page.getByRole('group', { name: 'Did 1150 Card gateway hold US dollars or euros on 31 Mar 2026?' });
  await expect(question.getByRole('radio', { name: 'No' })).not.toBeChecked();
  await expect(question.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByText('Say whether 1150 Card gateway held US dollars or euros on 31 Mar 2026.')).toBeVisible();
  expect(sent).toBe('');
  await question.getByRole('radio', { name: 'Yes' }).check();
  await question.getByLabel('US dollars held').fill('100');
  await expect(question.getByLabel('What the US dollars were worth in NZD')).toHaveValue('286.00');
  await expect(question.getByText(/more than 10%/)).toBeVisible();
  await question.getByLabel('What the US dollars were worth in NZD').fill('166.00');
  await expect(question.getByText('1 USD = 1.6600 NZD.')).toBeVisible();
  await expect(question.getByText('Left in NZD: 120.00')).toBeVisible();
  await expect(question.getByText(/more than 10%/)).toHaveCount(0);
  await page.screenshot({ path: '/results/shots/gateway-laptop.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.screenshot({ path: '/results/shots/gateway-phone.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Book opening balances' })).toBeVisible();
  expect(sent).toBe('code,debit,credit,currency,home_value\n"1150","120.00","","",""\n"1150","100.00","","USD","166.00"\n"4000","","286.00","",""\n');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByLabel('Balances file (CSV)').setInputFiles({ name: 'again.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(question.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  await page.getByText('Type the balances here instead').click();
  await page.getByRole('group', { name: '1150 Card gateway', exact: true }).getByLabel('Debit').fill('50');
  await page.getByRole('button', { name: 'Check balances' }).press('Enter');
  await expect(page.getByText('Say whether 1150 Card gateway held US dollars or euros on 31 Mar 2026.').last()).toBeVisible();
  const typed = page.locator('app-opening-typed');
  await typed.getByRole('radio', { name: 'Yes' }).check();
  await typed.getByLabel('US dollars held').fill('20');
  await typed.getByLabel('What the US dollars were worth in NZD').fill('33');
  await page.getByRole('button', { name: 'Check balances' }).press('Enter');
  await expect.poll(() => sent).toBe('code,debit,credit,currency,home_value\n"1150","17.00","","",""\n"1150","20.00","","USD","33.00"\n');
});

test('a balances file too large, or read after a later one was chosen, is not taken', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInBooks(page);
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: null, sends: true } }));
  await page.goto('/settings/opening');
  const chosen = page.getByLabel('Balances file (CSV)');
  const file = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
  await chosen.setInputFiles(file('large.csv', 'x'.repeat(256 * 1024 + 1)));
  await expect(page.getByText('The file is over 256 KB')).toBeVisible();
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'slow.csv') return read.call(this);
      return new Promise((done) =>
        addEventListener(
          'finish-slow-file',
          async () => {
            done(await read.call(this));
            setTimeout(() => dispatchEvent(new Event('slow-file-read')));
          },
          { once: true },
        ),
      );
    };
  });
  await chosen.setInputFiles(file('slow.csv', 'Code,Debit,Credit\nSLOW,1.00,\n'));
  await chosen.setInputFiles(file('later.csv', 'Code,Debit,Credit\nLATER,1.00,\n'));
  await expect(page.getByRole('combobox', { name: 'LATER', exact: true })).toBeVisible();
  await page.evaluate(
    () =>
      new Promise((read) => {
        addEventListener('slow-file-read', read, { once: true });
        dispatchEvent(new Event('finish-slow-file'));
      }),
  );
  await expect(page.getByRole('combobox', { name: 'SLOW', exact: true })).toBeHidden();
  await expect(page.getByRole('combobox', { name: 'LATER', exact: true })).toBeVisible();
});

test('booked opening balances are typed over, checked, and corrected with a code', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['opening.book'] } }));
  await standInBooks(page);
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  const money = (amount: string, currency = 'NZD') => ({ amount, currency });
  const beside = (before: string, after: string, currency = 'NZD') => ({ before: money(before, currency), after: money(after, currency), difference: money(String(Number(after) - Number(before)), currency) });
  let sent: Record<string, string> = {};
  await page.route(/api\/opening\/correction/, (route) => {
    if (route.request().method() === 'GET') {
      const rows = [
        { code: '1000', side: 'debit', amount: money('1250000') },
        { code: '1000', side: 'debit', amount: money('30000', 'USD'), home: money('50000') },
        { code: '2200', side: 'credit', amount: money('184050') },
      ];
      return route.fulfill({ json: { date: openingEntry.date, replaces: 'first', rows } });
    }
    sent = route.request().postDataJSON() as Record<string, string>;
    if (!route.request().url().includes('dryRun')) {
      return route.fulfill({ json: { key: 'second' } });
    }
    const changes = [
      { code: '1000', ...beside('1250000', '1290000') },
      { code: '1000', ...beside('30000', '0', 'USD'), home: beside('50000', '0') },
      { code: 'OPENING', ...beside('-1115950', '-1105950') },
    ];
    return route.fulfill({ json: { date: openingEntry.date, replaces: 'first', changes, unbalanced: true, reconciled: [{ code: '1000', date: '2026-04-30' }] } });
  });
  await page.goto('/settings/opening');
  await page.getByRole('link', { name: 'Correct the opening balances' }).click();
  await page.getByRole('button', { name: 'Add line' }).press('Enter');
  await expect(page.getByText('Choose an account.')).toBeVisible();
  await page.getByRole('group', { name: '1000 Everyday account', exact: true }).getByLabel('Debit').fill('12,900');
  const dollars = page.getByRole('group', { name: '1000 Everyday account, in USD' });
  await dollars.getByLabel('Debit').fill('');
  await dollars.getByLabel('Worth in NZD').fill('');
  await page.getByRole('button', { name: 'Check changes' }).press('Enter');
  await expect(page.getByText('held 300.00 USD as booked and holds none now')).toBeVisible();
  await expect(page.getByText('the difference is on Opening balances')).toBeVisible();
  await expect(page.locator('.outcome')).toBeFocused();
  const why = page.getByLabel('Why are they being corrected?');
  const code = page.getByLabel('Code from your authenticator app');
  await why.fill('The old system’s final figures');
  await code.fill('111111');
  if (!process.env['CI']) await page.evaluate(() => window.scrollTo(0, 0));
  if (!process.env['CI']) await page.screenshot({ path: '/results/shots/correct-laptop.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  if (!process.env['CI']) await page.evaluate(() => window.scrollTo(0, 0));
  if (!process.env['CI']) await page.screenshot({ path: '/results/shots/correct-phone.png', fullPage: true, animations: 'disabled' });
  await code.fill('123456');
  await code.press('Enter');
  await expect(page.getByText('Saved. The entry that cancels')).toBeFocused();
  expect(sent).toEqual({ date: openingEntry.date, csv: 'code,debit,credit,currency,home_value\n"1000","12900","","",""\n"2200","","1840.50","",""\n', replaces: 'first', reason: 'The old system’s final figures', code: '123456' });
});

test('a file with its own headings is not read while the bank accounts are unread', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['opening.book'] } }));
  await standInBooks(page);
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: {} }));
  const rows = [{ code: '1000', side: 'debit', amount: { amount: '1250000', currency: 'NZD' } }];
  await page.route('**/api/opening/correction', (route) => route.fulfill({ json: { date: openingEntry.date, replaces: 'first', rows } }));
  await page.goto('/settings/opening/correct');
  const debit = page.getByRole('group', { name: '1000 Everyday account' }).getByLabel('Debit');
  await expect(debit).toHaveValue('12500.00');
  await expect(page.getByText('a file with its own headings is not read')).toBeVisible();
  const file = 'Account Code,Account,Debit,Credit\n1000,Everyday account,9.00,\n';
  const chosen = page.getByLabel('Read a balances file (CSV) into the lines below');
  await chosen.setInputFiles({ name: 'old.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(chosen).toHaveValue('');
  await expect(page.locator('app-opening-columns')).toHaveCount(0);
  await expect(debit).toHaveValue('12500.00');
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  await page.reload();
  await expect(debit).toHaveValue('12500.00');
  await chosen.setInputFiles({ name: 'old.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(page.locator('app-opening-columns')).toHaveCount(1);
});
