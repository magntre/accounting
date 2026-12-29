import { chartAccounts, standInBooks } from './books.ts';
import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('a chart file is checked, then imported', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  const imported = chartAccounts.filter(({ code }) => code !== 'OPENING');
  const accounts = chartAccounts.filter(({ code }) => code === 'OPENING');
  await standInBooks(page, accounts);
  const sent: (string | null)[] = [];
  await page.route('**/api/accounts/import**', (route) => {
    sent.push(route.request().postData());
    if (!route.request().url().includes('dryRun')) accounts.unshift(...imported);
    return route.fulfill({ json: { added: imported.length, renamed: 0, unchanged: 0 } });
  });
  const file = 'code,name,type\n1000,Everyday account,asset\n';
  await page.goto('/settings/chart');
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('Choose a file first.')).toBeVisible();
  await page.getByLabel('Chart file (CSV)').setInputFiles({ name: 'chart.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByText('Nothing is imported yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Import 4 accounts' }).press('Enter');
  await expect(page.getByText('Imported. 4 new accounts')).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(chartAccounts.length + 1);
  expect(sent).toEqual([file, file]);
  await page.getByLabel('Chart file (CSV)').setInputFiles({ name: 'corrected.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(page.getByRole('button', { name: 'Check file' })).toBeVisible();
  const own = 'Our chart,,\nAccount Code,Account Name,Account Type\n200,Sales,Revenue\n600,Owed to us,Receivable\n';
  await page.getByLabel('Chart file (CSV)').setInputFiles({ name: 'old.csv', mimeType: 'text/csv', buffer: Buffer.from(own) });
  await expect(page.getByRole('button', { name: 'Check file' })).toBeDisabled();
  await page.getByLabel('Row with the headings').selectOption({ index: 0 });
  await expect(page.getByLabel('Name column')).toHaveValue('');
  await page.getByLabel('Row with the headings').selectOption({ index: 1 });
  await expect(page.getByLabel('Name column')).toHaveValue('Account Name');
  await page.getByLabel('Name column').selectOption('');
  await expect(page.getByRole('region', { name: 'Accounts as read' })).toBeHidden();
  await page.getByLabel('Name column').selectOption('Account Name');
  await page.getByRole('combobox', { name: 'Receivable' }).selectOption('asset');
  await expect(page.getByRole('region', { name: 'Accounts as read' })).toContainText('Owed to us');
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('Nothing is imported yet.')).toBeVisible();
  expect(sent.at(-1)).toBe('code,name,type\n"200","Sales","income"\n"600","Owed to us","asset"\n');
  await page.getByLabel('Chart file (CSV)').setInputFiles({ name: 'huge.csv', mimeType: 'text/csv', buffer: Buffer.alloc(256 * 1024 + 1, 'a') });
  await expect(page.getByText('Nothing was sent.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check file' })).toBeDisabled();
});

test('a role choice that cannot be undone waits for a yes', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['accounts.roles.update'] } }));
  await standInBooks(page);
  const sent: unknown[] = [];
  await page.route('**/api/accounts/roles', (route) => {
    if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
    return route.fulfill({ json: route.request().method() === 'POST' ? { changed: true } : { roles: [{ role: 'tax', code: null }], used: ['2200'] } });
  });
  await page.goto('/settings/chart');
  await page.locator('app-chart-roles select').selectOption('2200');
  const save = page.getByRole('button', { name: 'Save GST' });
  await save.press('Enter');
  const no = page.getByRole('button', { name: 'No', exact: true });
  await expect(no).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(no).toBeHidden();
  await expect(save).toBeFocused();
  expect(sent).toEqual([]);
  await save.press('Enter');
  await page.getByRole('button', { name: 'Yes, choose it' }).press('Enter');
  await expect.poll(() => sent).toEqual([{ role: 'tax', code: '2200' }]);
});

test('moving a paid gateway code waits for a yes', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['gateways.read', 'gateways.update'] } }));
  const account = (code: string) => ({ code, name: `Clearing ${code}`, clearing: true, balances: [] });
  const sent: unknown[] = [];
  await page.route('**/api/gateways', (route) => {
    if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
    const books = { gateways: [{ gateway: 'card', currency: 'NZD', code: '610', paid: true }], accounts: [account('610'), account('620')] };
    return route.fulfill({ json: route.request().method() === 'POST' ? { changed: true } : books });
  });
  await page.goto('/settings/gateways?gateway=card&currency=NZD');
  await expect(page.getByLabel('Code the billing system sends')).toHaveValue('card');
  await page.getByLabel('Account').selectOption('620');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.press('Enter');
  const no = page.getByRole('button', { name: 'No', exact: true });
  await expect(no).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(no).toBeHidden();
  await expect(save).toBeFocused();
  expect(sent).toEqual([]);
  await save.press('Enter');
  await page.getByRole('button', { name: 'Yes, save it' }).press('Enter');
  await expect.poll(() => sent).toEqual([{ gateway: 'card', currency: 'NZD', code: '620' }]);
  await expect(page.getByRole('row', { name: /^card NZD/ })).toBeFocused();
});

test('an account meant for exchange is offered, and nothing is chosen until pressed', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['accounts.import', 'accounts.roles.update'] } }));
  await standInBooks(page, [...chartAccounts, { code: '6150', name: 'Exchange gains and losses', type: 'expense' }]);
  const sent: unknown[] = [];
  await page.route('**/api/accounts/roles', (route) => {
    if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
    const roles = [{ role: 'fx_clearing', code: null }, { role: 'fx_result', code: null }];
    return route.fulfill({ json: route.request().method() === 'POST' ? { changed: true } : { roles, used: ['6150'] } });
  });
  await page.goto('/settings/chart');
  await page.getByRole('button', { name: 'Add the accounts for other currencies' }).press('Enter');
  const use = page.getByRole('button', { name: 'Use 6150 Exchange gains and losses' });
  await expect(use).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a new one instead' })).toBeVisible();
  expect(sent).toEqual([]);
  await use.press('Enter');
  await expect(page.getByText('This cannot be changed later. 6150 Exchange gains and losses already has entries. Choose it?')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a new one instead' })).toBeHidden();
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'No', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Add a new one instead' })).toBeVisible();
  expect(sent).toEqual([]);
  await use.press('Enter');
  await page.getByRole('button', { name: 'Yes, choose it' }).press('Enter');
  await expect.poll(() => sent).toEqual([{ role: 'fx_result', code: '6150' }]);
});
