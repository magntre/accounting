import { accessibilityFaults, dismissedDialog, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const owner = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['opening.items.add', 'opening.items.read', 'opening.items.remove'] };
const item = { id: 'a1', kind: 'invoice', number: '7', party: 'Example Customer', date: '2026-03-12', gross: { amount: '11500', currency: 'NZD' }, kept: null };
const paid = { ...item, id: 'a2', kind: 'bill', number: '31', party: 'Example Supplier', kept: 'paid' };

test('a saved item is removed only after asking, and pressing Enter twice does not do it', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-13T01:00:00Z');
  await page.route('**/api/session', (route) => route.fulfill({ json: owner }));
  const removed: string[] = [];
  await page.route('**/api/opening/items', (route) => route.fulfill({ json: { items: removed.length ? [paid] : [item, paid] } }));
  await page.route('**/api/opening/items/*', (route) => {
    removed.push(new URL(route.request().url()).pathname);
    const money = { amount: '11500', currency: 'NZD' };
    const line = { account: '200', code: 'standard_sale', supplyInfo: null, gross: money, tax: { amount: '1500', currency: 'NZD' }, worth: null };
    return route.fulfill({ json: { kind: 'invoice', number: '7', party: 'Example Customer', date: '2026-03-12', dueDate: null, lines: [line] } });
  });
  await page.route('**/api/journals/choices*', (route) => route.fulfill({ json: choices }));

  await page.goto('/settings/unpaid');
  await expect(page.getByText('A payment is recorded on it. Undo that to remove it.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Bill 31 from Example Supplier' })).toHaveCount(0);
  const ask = page.getByRole('button', { name: 'Remove Invoice 7 to Example Customer' });
  await ask.press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(ask).toBeFocused();
  expect(removed).toEqual([]);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Remove it' }).press('Enter');
  await expect(page.getByText('Removed Invoice 7 to Example Customer. Nothing was posted to the ledger.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Saved already' })).toBeFocused();
  await expect(page.getByRole('row', { name: 'Invoice 7 to Example Customer' })).toHaveCount(0);
  expect(removed).toEqual(['/api/opening/items/a1']);
  await page.getByRole('button', { name: 'Enter it again' }).click();
  await expect(page.getByLabel('Its number')).toHaveValue('7');
  await expect(page.getByLabel('Account')).toHaveValue('200');
  await expect(page.getByLabel('Amount with GST')).toHaveValue('115.00');
  await expect(page.getByRole('heading', { name: 'Type one by hand' })).toBeFocused();
});

const choices = {
  registered: true,
  accounts: [{ code: '200', name: 'Sales', type: 'income', role: null }],
  taxCodes: [{ code: 'standard_sale', label: 'Sale with GST', direction: 'sale', supplyInfo: false, reasons: [] }],
};
const owed = (amount: string) => ({ amount, currency: 'NZD' });
const compared = { added: 1, known: 0, contacts: 1, sides: [{ side: 'receivable', file: owed('11500'), opening: owed('0'), difference: owed('11500') }], gstDiffers: false, gstToMove: false };

test('one typed by hand is checked, saved and the form cleared, and typed text is not dropped unasked', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { ...owner, permissions: [...owner.permissions, 'journals.read'] } }));
  await page.route('**/api/opening/items', (route) => route.fulfill({ json: route.request().method() === 'GET' ? { items: [] } : compared }));
  await page.route('**/api/journals/choices*', (route) => route.fulfill({ json: choices }));
  const sent: string[] = [];
  await page.route('**/api/opening/items?dryRun=true', (route) => {
    sent.push(route.request().postData() ?? '');
    return route.fulfill({ json: compared });
  });

  await page.goto('/settings/unpaid');
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('Choose a file first.')).toBeVisible();
  await page.getByRole('button', { name: 'Type one by hand' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Type one' })).toBeFocused();
  const form = page.getByRole('form', { name: 'Type one' });
  await form.getByLabel('Its number').fill('7');
  await form.getByLabel('Customer').fill('Example Customer');
  await form.getByLabel('Its date').fill('2026-03-12');
  await form.getByLabel('Account').selectOption('200');
  await form.getByLabel('GST code').selectOption('standard_sale');
  await form.getByLabel('Amount with GST').fill('115');
  await form.getByLabel('GST in it').fill('15');
  expect(await accessibilityFaults(page)).toEqual([]);

  const asked = dismissedDialog(page);
  await form.getByRole('button', { name: 'Back to the file' }).click();
  await expect.poll(asked).toBe('What you typed is not saved. Go on without it?');
  await expect(form.getByLabel('Its number')).toHaveValue('7');
  const askedAgain = dismissedDialog(page);
  await page.getByRole('link', { name: 'Opening balances', exact: true }).click();
  await expect.poll(askedAgain).toBe('What you typed is not saved. Go on without it?');
  await expect(form.getByLabel('Its number')).toHaveValue('7');

  await form.getByRole('button', { name: 'Check it' }).click();
  await expect(page.getByText('1 invoice or bill new. 1 new contact. Nothing is saved yet.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Nothing is saved yet.' })).toContainText('1 invoice or bill new. 1 new contact. Nothing is saved yet.');
  expect(sent[0]).toContain('"invoice","7","Example Customer","2026-03-12","200","standard_sale","115.00","15.00"');
  await expect(page.getByText(/than the opening balances have\. You can still save\./)).toBeVisible();
  await page.getByRole('button', { name: 'Save 1 invoice or bill' }).click();
  await expect(page.getByText('Saved 1 invoice or bill. Nothing was posted to the ledger.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Nothing was posted to the ledger.' })).toContainText('Saved 1 invoice or bill. Nothing was posted to the ledger.');
  await expect(form.getByLabel('Its number')).toHaveValue('');
});

test('an old system list is read by columns, asking what it cannot tell', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { ...owner, permissions: [...owner.permissions, 'journals.read'] } }));
  await page.route('**/api/opening/items', (route) => route.fulfill({ json: { items: [] } }));
  const bills = { ...choices, accounts: [{ code: '400', name: 'Purchases', type: 'expense', role: null }], taxCodes: [{ code: 'standard_purchase', label: 'Purchase with GST', direction: 'purchase', supplyInfo: true, reasons: [] }, { code: 'zero_purchase', label: 'Purchase without GST', direction: 'purchase', supplyInfo: false, reasons: [] }] };
  await page.route('**/api/journals/choices*', (route) => route.fulfill({ json: bills }));
  const sent: string[] = [];
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const sides = [{ side: 'payable', file: nzd('33500'), opening: nzd('30000'), difference: nzd('3500') }];
  await page.route('**/api/opening/items?dryRun=true', (route) => {
    sent.push(route.request().postData() ?? '');
    return route.fulfill({ json: { ...compared, added: 2, sides } });
  });

  await page.goto('/settings/unpaid');
  const file = 'Bill Number,Supplier,Date,Due Date,GST,Amount Due\n31,Example Supplier,03/04/2026,,15.00,115.00\n32,Sample Ltd,05/04/2026,,0,220.00\n';
  await page.getByLabel('Invoices and bills file (CSV)').setInputFiles({ name: 'bills.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await page.getByLabel('It lists').selectOption('bill');
  await expect(page.getByText('Say how the dates are written: 03/04/2026 can be read two ways.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check file' })).toBeDisabled();
  const shot = async (name: string) => {
    if (process.env['CI']) return;
    for (const [width, height] of [[1280, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `/results/shots/unpaid-theirs-${name}-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  };
  await shot('asking');
  await page.getByRole('radio', { name: /is 3 Apr 2026/ }).check();
  await page.getByLabel('Expense account for all of them').selectOption('400');
  await page.getByLabel('GST code to start each with').selectOption('standard_purchase');
  await page.getByLabel('GST code for 32 (Sample Ltd)').selectOption('zero_purchase');
  await expect(page.getByText('Say whether you hold the tax invoice for 31 (Example Supplier).')).toBeVisible();
  await expect(page.getByLabel('Tax invoice held for 31 (Example Supplier)')).toHaveValue('');
  await page.getByRole('button', { name: 'Yes, for all of these' }).click();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('For what you owe, this is 35.00 more than the opening balances have. If you left a credit out of the file, it is in this: the opening balance already counts it. You can still save.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save 2 invoices and bills' })).toBeEnabled();
  expect(sent[0]).toContain('"bill","31","Example Supplier","2026-04-03","400","standard_purchase","115.00","15.00","held",""');
  expect(sent[0]).toContain('"bill","32","Sample Ltd","2026-04-05","400","zero_purchase","220.00","","",""');
  await shot('checked');
});
