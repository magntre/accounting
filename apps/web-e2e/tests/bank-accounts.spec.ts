import { standInBooks } from './books.ts';
import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('the first bank account is added from the chart', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInBooks(page);
  const general = [{ code: '1000', name: 'Everyday account', type: 'asset', line: 'other_assets', chosen: true, general: true, given: false, suggested: null }];
  await page.route('**/api/reports/lines', (route) => route.fulfill({ json: { lines: [], banked: false, accounts: general } }));
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: null, sends: false } }));
  const added: object[] = [];
  await page.route('**/api/bank/balances', (route) => route.fulfill({ json: { date: '2026-03-13', balances: [] } }));
  await page.route('**/api/bank/accounts', (route) => {
    if (route.request().method() === 'POST') {
      added.push(route.request().postDataJSON() as object);
      return route.fulfill({ json: { id: 'b', firstDate: '2026-04-01' } });
    }
    const accounts = added.length ? [{ id: 'b', code: '1000', label: 'Everyday', currency: 'NZD', decimals: 2, firstDate: '2026-04-01', kind: null }] : [];
    return route.fulfill({ json: { accounts } });
  });
  await page.goto('/bank/accounts');
  const add = page.getByRole('button', { name: 'Add a bank account' });
  await add.click();
  await page.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(add).toBeFocused();
  await add.click();
  await expect(page.getByText('Give the first day of its lines: these books have no opening balances yet to take it from.')).toBeVisible();
  const taken = page.getByText('That choice is taken off');
  await expect(taken).toBeHidden();
  await page.getByLabel('Account in the chart').selectOption('1000');
  await expect(taken).toBeVisible();
  await page.getByLabel('Account in the chart').selectOption('2200');
  await expect(taken).toBeHidden();
  await page.getByLabel('Account in the chart').selectOption('1000');
  await page.getByLabel('Name').fill('Everyday');
  const csv = 'Account,Everyday\n\nDate,Payee,Memo,Amount\n2026-03-12,Kowhai Cafe,INV-0042,2415.00\n';
  const chooser = page.getByLabel('Pick the columns');
  const file = { name: 'bank.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) };
  await chooser.setInputFiles({ ...file, buffer: Buffer.alloc(3_000_000) });
  await expect(page.getByText('could not be read')).toBeVisible();
  await expect(chooser).toHaveValue('');
  await chooser.setInputFiles(file);
  await page.getByRole('button', { name: 'Write the headings instead' }).click();
  await expect(page.getByRole('region', { name: 'First rows of the file' })).toBeHidden();
  await expect(chooser).toHaveValue('');
  await chooser.setInputFiles(file);
  await expect(page.getByRole('region', { name: 'First rows of the file' })).toContainText('Kowhai Cafe');
  await expect(chooser).toHaveValue(/bank\.csv$/);
  await page.getByRole('checkbox', { name: 'Memo' }).check();
  await page.getByRole('checkbox', { name: 'Payee' }).check();
  await page.getByRole('radio', { name: 'Money in and money out in two columns' }).check();
  await page.getByLabel('Money in column').selectOption('Amount');
  await page.getByLabel('Money out column').selectOption('Memo');
  await page.getByRole('radio', { name: 'In one column' }).check();
  await expect(page.getByRole('table', { name: /How the first rows are read/ })).toContainText('+2415.00');
  await page.getByRole('radio', { name: 'Money in and money out in two columns' }).check();
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByRole('main').getByText('Added Everyday.')).toBeVisible();
  await expect(page.getByRole('cell', { name: /lines from 1 Apr/ })).toBeVisible();
  await page.route('**/api/bank/accounts/b/mapping', (route) => route.fulfill({ json: { mapping: { skip: 2, date: { column: 'Date', format: 'YYYY-MM-DD' }, amount: 'Amount', description: ['Payee'] } } }));
  const columns = page.getByRole('button', { name: 'File columns of Everyday' });
  await columns.click();
  await page.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(columns).toBeFocused();
  expect(added).toEqual([{ code: '1000', label: 'Everyday', mapping: { skip: 2, date: { column: 'Date', format: 'YYYY-MM-DD' }, amount: { in: 'Amount', out: 'Memo' }, description: ['Memo', 'Payee'] } }]);
});
