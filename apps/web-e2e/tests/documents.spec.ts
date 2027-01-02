import { draft, draftBill, plan } from './drafts.ts';
import { journalChoices } from './journals.ts';
import { accessibilityFaults, dismissedDialog, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const money = (amount: string) => ({ amount, currency: 'NZD' });
const invoice = {
  id: '1f0c0000-0000-4000-8000-000000000001',
  number: 'INV-1042',
  party: 'Harbour Cafe',
  date: '2026-07-01',
  dueDate: '2026-07-20',
  sent: false,
  currency: 'NZD',
  decimals: 2,
  total: money('23000'),
  paid: money('11500'),
  credited: money('0'),
  owing: money('11500'),
  notBooked: money('0'),
};

const detail = {
  ...invoice,
  contact: null,
  reference: null,
  note: null,
  net: money('20000'),
  tax: money('3000'),
  lines: [{ description: 'Catering', quantity: null, unitPrice: null, account: { code: '4000', name: 'Sales' }, taxCode: 'standard_sale', net: money('20000'), tax: money('3000'), gross: money('23000') }],
  payments: [{ date: '2026-07-10', amount: money('11500'), from: 'bank', booked: 'booked', bankLine: { id: 'l', account: '1000', date: '2026-07-10' }, refusal: null }],
  credits: [],
  booking: { state: 'none', refusal: null },
  voided: null,
  history: [{ at: '2026-07-02T00:00:00.000Z', what: 'approved', by: 'Sam Reed', name: null, amount: null }],
  actions: [],
};

test('an invoice opens from its row by keyboard, to its lines and payments', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/sales/invoices', (route) => route.fulfill({ json: { documents: [invoice], next: null } }));
  await page.route(`**/api/sales/invoices/${invoice.id}`, (route) => route.fulfill({ json: detail }));
  const asked: string[] = [];
  await page.route('**/api/sales/invoices?*', (route) => {
    const { search } = new URL(route.request().url());
    asked.push(search);
    const other = { ...invoice, id: '1f0c0000-0000-4000-8000-000000000002', number: 'INV-1043', party: 'Bay Timber' };
    const listed = search === '?show=all' ? [invoice, other] : search === '?show=all&search=1042' ? [invoice] : [];
    return route.fulfill({ json: { documents: listed, next: null } });
  });
  await page.clock.setFixedTime(new Date('2026-08-10T02:00:00Z'));
  await page.goto('/sales/invoices');

  await page.getByRole('link', { name: 'Settled' }).press('Enter');
  await expect(page.getByText('No settled invoices.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Number or customer' }).fill('1042');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL('/sales/invoices?show=paid&search=1042');
  await expect(page.getByText('No settled invoice with that in its number or customer name.')).toBeVisible();
  await page.getByRole('link', { name: 'Open' }).press('Enter');
  await expect(page).toHaveURL('/sales/invoices?search=1042');
  await expect(page.getByText('No open invoice with that in its number or customer name.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'No open invoice with that' })).toBeAttached();
  expect(asked).toEqual(['?show=paid', '?show=paid&search=1042', '?search=1042']);
  await page.getByRole('searchbox').fill('');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL('/sales/invoices');
  await expect(page.getByRole('cell', { name: '20 Jul 21 days overdue' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '1 invoice' })).toContainText(/\b1 invoice\b/);
  await page.getByRole('link', { name: 'All' }).press('Enter');
  await expect(page.getByRole('link', { name: 'All' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('table').getByRole('link')).toHaveText(['Harbour Cafe', 'Bay Timber']);
  await expect(page.getByRole('status').filter({ hasText: '2 invoices' })).toContainText(/\b2 invoices\b/);
  await page.getByRole('searchbox').fill('1042');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL('/sales/invoices?show=all&search=1042');
  await expect(page.getByRole('searchbox')).toBeFocused();
  await expect(page.getByRole('table').getByRole('link')).toHaveText(['Harbour Cafe']);
  await expect(page.getByRole('status').filter({ hasText: '1 invoice' })).toContainText(/\b1 invoice\b/);
  await page.getByRole('link', { name: 'Harbour Cafe' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Invoice INV-1042 Harbour Cafe' })).toBeVisible();
  await expect(page.getByText('115.00 NZD still owed to you, of 230.00.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Lines' })).toContainText('Catering');
  await expect(page.getByRole('table', { name: 'Payments' })).toContainText('Bank line of 10 Jul');
  await expect(page.getByRole('list', { name: 'History' })).toContainText('Approved by Sam Reed');
  await expect(page.getByRole('link', { name: 'Bank line of 10 Jul' })).toHaveAttribute('href', '/bank/lines?account=1000&line=l&show=all');
  await expect(page).toHaveURL(`/sales/invoices/${invoice.id}?show=all&search=1042`);
  await page.getByRole('main').getByRole('link', { name: 'Invoices' }).press('Enter');
  await expect(page).toHaveURL('/sales/invoices?show=all&search=1042');
});

test('a bill in US dollars is entered by keyboard and saved as a draft', async ({ page }) => {
  await draftBill(page);
  const saved: Record<string, unknown>[] = [];
  await page.route('**/api/journals/choices*', (route) => route.fulfill({ json: journalChoices }));
  await page.route('**/api/contacts?*', (route) => route.fulfill({ json: { contacts: [], next: null } }));
  await page.route('**/api/purchases/bills?*', (route) => route.fulfill({ json: { documents: [], next: null } }));
  await page.route('**/api/purchases/bills', (route) => route.fulfill({ json: { documents: [], next: null } }));
  await page.route('**/api/purchases/drafts', (route) => {
    saved.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ json: { ...saved[0], revision: 1 } });
  });
  await page.route(/\/api\/purchases\/drafts\/[0-9a-f-]+$/, (route) => route.fulfill({ json: { ...saved[0], revision: 1, repeated: false } }));
  await page.route(/\/api\/purchases\/drafts\/[0-9a-f-]+\/approve\/plan$/, (route) => route.fulfill({ json: plan }));
  await page.goto('/purchases/bills');

  await page.getByRole('link', { name: 'New bill' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'New bill' })).toBeFocused();
  await page.getByLabel('Supplier', { exact: true }).pressSequentially('Cloud Tools');
  await page.getByLabel('Bill number').fill('CT-7');
  await page.getByLabel('Bill date').fill('2026-07-03');
  await page.getByLabel('Currency').selectOption('USD');
  await page.getByLabel('Account').selectOption('4000');
  await page.getByLabel('GST code').selectOption('outside');
  await page.getByLabel('Amount').fill('1,200.50');
  await expect(page.getByText('Total USD 1,200.50')).toBeVisible();
  await page.getByLabel('Amount').press('Enter');

  await expect(page.getByRole('heading', { name: 'Draft bill CT-7 Cloud Tools' })).toBeVisible();
  expect(saved).toMatchObject([{ currency: 'USD', supplier: 'Cloud Tools', lines: [{ account: '4000', amount: '120050', taxCode: 'outside' }] }]);
});

test('a saved draft is changed by keyboard', async ({ page }) => {
  await draftBill(page);
  const changes: unknown[] = [];
  const accounts = journalChoices.accounts.map((each) => ({ ...each, name: `${each.name} and everything else that is kept with it for the whole year` }));
  await page.route('**/api/journals/choices*', (route) => route.fulfill({ json: { ...journalChoices, accounts } }));
  await page.route(`**/api/purchases/drafts/${draft.id}`, (route) => {
    if (route.request().method() === 'POST') changes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...draft, repeated: false } });
  });
  await page.goto(`/purchases/bills/drafts/${draft.id}`);

  await page.getByRole('link', { name: 'Change it' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Change a draft bill' })).toBeFocused();
  const sticking = () => page.locator('fieldset label').evaluateAll((labels) => labels.filter((label) => label.querySelector('input, select')!.getBoundingClientRect().right > label.getBoundingClientRect().right + 1).length);
  await expect(page.getByLabel('Account')).toBeVisible();
  expect(await sticking()).toBe(0);
  await page.getByLabel('Note').fill('Paid by card');
  const asked = dismissedDialog(page);
  await page.getByRole('link', { name: 'Cancel' }).press('Enter');
  await expect.poll(asked).toBe('What you typed is not saved. Go on without it?');
  await expect(page.getByLabel('Note')).toHaveValue('Paid by card');
  await page.getByLabel('Note').press('Enter');

  await expect(page).toHaveURL(`/purchases/bills/drafts/${draft.id}`);
  expect(changes).toMatchObject([{ revision: draft.revision, supplier: draft.supplier, note: 'Paid by card' }]);
});

async function chooseTwoReceipts(page: Parameters<typeof draftBill>[0], held?: Promise<void>): Promise<void> {
  await draftBill(page);
  await page.route('**/api/purchases/bills', (route) => route.fulfill({ json: { documents: [], next: null } }));
  await page.route('**/api/purchases/drafts', (route) => route.fulfill({ json: draft }));
  let sent = 0;
  await page.route('**/api/purchases/drafts/*/files', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { files: [] } });
    await held;
    return route.fulfill({ json: ++sent === 1 ? { id: 'f', added: true } : { id: 'f', added: false, on: { kind: 'bill', id: 'b' } } });
  });
  await page.route('**/api/journals/choices*', (route) => route.fulfill({ json: journalChoices }));
  await page.route('**/api/contacts?*', (route) => route.fulfill({ json: { contacts: [], next: null } }));
  await page.route(/\/api\/purchases\/drafts\/[0-9a-f-]+$/, (route) => route.fulfill({ json: { ...draft, repeated: false } }));
  await page.route('**/api/purchases/drafts/*/discard', (route) => route.fulfill({ json: {} }));
  await page.goto('/purchases/bills');

  await page.getByRole('link', { name: 'Add receipts or bills' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Add receipts or bills' })).toBeFocused();
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose files' }).press('Enter');
  const pdf = { mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') };
  await (await choosing).setFiles([{ ...pdf, name: 'fuel.pdf' }, { ...pdf, name: 'fuel-again.pdf' }]);
}

test('receipts are added from their files, each as a draft', async ({ page }) => {
  const arrived = Promise.withResolvers<void>();
  await chooseTwoReceipts(page, arrived.promise);
  await expect(page.getByText('Adding 1 of 2.')).toBeVisible();
  const asked = dismissedDialog(page);
  await page.getByRole('main').getByRole('link', { name: 'Bills' }).press('Enter');
  await expect.poll(asked).toBe('Files are still being added. If you leave, you will not see which were added. Leave this page?');
  await expect(page).toHaveURL('/purchases/bills/add');
  arrived.resolve();
  await expect(page.getByText('2 added.')).toBeVisible();
  await expect(page.getByText('This file is already on a bill.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Write them up (2)' })).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Remove the new draft' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Write them up (1)' })).toBeVisible();
});

test('added and dropped receipts are written up one after another', async ({ page }) => {
  await chooseTwoReceipts(page);
  await page.route('**/api/purchases/bills?*', (route) => route.fulfill({ json: { documents: [], next: null } }));
  await expect(page.getByText('2 added.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove the new draft' }).press('Enter');
  await expect(page.getByRole('listitem').filter({ hasText: 'fuel-again.pdf' })).toContainText('Removed');
  await page.evaluate(() => {
    const dropped = new DataTransfer();
    dropped.items.add(new File(['%PDF-1.7'], 'dropped.pdf', { type: 'application/pdf' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dropped, cancelable: true }));
  });
  await expect(page.getByRole('listitem').filter({ hasText: 'dropped.pdf' }).getByRole('link', { name: 'Open draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Write them up (2)' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Receipt 1 of 2' })).toBeVisible();
  await expect(page.getByLabel('Supplier', { exact: true })).toBeFocused();
  await page.getByLabel('Supplier', { exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Receipt 2 of 2' })).toBeVisible();
  await page.getByLabel('Supplier', { exact: true }).fill('Harbour Hardware');
  const asked = dismissedDialog(page);
  await page.getByRole('button', { name: 'Skip this one' }).press('Enter');
  await expect.poll(asked).toBe('What you typed is not saved. Go on without it?');
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveValue('Harbour Hardware');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Stop writing up' }).press('Enter');
  await expect(page.getByText('1 saved, none ready to approve.')).toBeVisible();
});

test('a draft bill is approved and then voided by keyboard', async ({ page }) => {
  await draftBill(page);
  const bill = '1f0c0000-0000-4000-8000-000000000002';
  const approvals: unknown[] = [];
  await page.route('**/api/purchases/bills', (route) => route.fulfill({ json: { documents: [], next: null } }));
  await page.route('**/api/purchases/drafts', (route) => route.fulfill({ json: { drafts: [{ ...draft, file: 'receipt.pdf' }], next: null } }));
  await page.route(`**/api/purchases/drafts/${draft.id}/approve`, (route) => {
    approvals.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: bill } });
  });
  const voids: unknown[] = [];
  const voided = { at: '2026-07-11T02:00:00.000Z', reason: 'Entered twice', booking: { state: 'pending', refusal: null } };
  await page.route(`**/api/purchases/bills/${bill}`, (route) => route.fulfill({
    json: { ...detail, id: bill, number: draft.number, party: draft.supplier, payments: [], voided: voids.length ? voided : null, actions: voids.length ? [] : ['void'] },
  }));
  await page.route(`**/api/purchases/bills/${bill}/void`, (route) => {
    voids.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto('/purchases/bills');

  await page.getByRole('link', { name: 'Drafts' }).press('Enter');
  await expect(page.getByText('File: receipt.pdf')).toBeVisible();
  await page.getByRole('link', { name: 'Harbour Supplies' }).press('Enter');
  await expect(page.getByRole('table', { name: 'Lines' })).toContainText('5000 Purchases, Purchase with GST');
  await expect(page.getByRole('table', { name: 'What will be booked' })).toContainText('2100 Bills to pay');
  await expect(page.getByRole('link', { name: 'Repeating bills' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Approve', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Bill HS-77 Harbour Supplies', exact: true })).toBeVisible();
  await expect(page).toHaveURL(`/purchases/bills/${bill}`);
  expect(approvals).toEqual([{ revision: 1 }]);

  await page.getByRole('button', { name: 'Void this bill' }).press('Enter');
  await expect(page.getByLabel('Why is it void?')).toBeFocused();
  await page.keyboard.type('Entered twice');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Why it is void: Entered twice')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bill HS-77 Harbour Supplies', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Void this bill' })).toHaveCount(0);
  expect(voids).toEqual([{ reason: 'Entered twice' }]);
});

const owedBill = '1f0c0000-0000-4000-8000-000000000002';
const otherPlan = { date: '2026-07-10', dueDay: '2026-07-10', tax: [], entry: [{ code: '900', name: 'Director loan', side: 'credit', amount: { amount: '11500', currency: 'NZD' } }] };

async function paidAnotherWay(page: Parameters<typeof draftBill>[0]) {
  await draftBill(page);
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['purchases.bills.pay'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  const payments: { id: string; date: string; amount: { amount: string; currency: string }; from: 'other'; booked: 'booked' | 'pending'; bankLine: null; refusal: null }[] = [];
  await page.route(`**/api/purchases/bills/${owedBill}`, (route) => route.fulfill({
    json: { ...detail, id: owedBill, number: draft.number, party: draft.supplier, payments, voided: null, actions: payments.length ? ['undo_payment'] : [] },
  }));
  await page.route('**/api/journals/choices', (route) => route.fulfill({
    json: { registered: true, taxCodes: [], accounts: [{ code: '900', name: 'Director loan', type: 'liability', role: null }] },
  }));
  await page.route(`**/api/purchases/bills/${owedBill}/paid-other`, (route) => {
    const { id, date, amount } = route.request().postDataJSON() as { id: string; date: string; amount: string };
    payments.push({ id, date, amount: { amount, currency: detail.owing.currency }, from: 'other', booked: 'booked', bankLine: null, refusal: null });
    return route.fulfill({ json: { id } });
  });
  await page.route(`**/api/purchases/bills/${owedBill}/paid-other/*/undo`, (route) => {
    const id = route.request().url().split('/').at(-2);
    payments.splice(0, payments.length, ...payments.filter((payment) => payment.id !== id));
    return route.fulfill({ json: { id } });
  });
  await page.route(`**/api/purchases/bills/${owedBill}/paid-other?dryRun=true`, (route) => route.fulfill({ json: otherPlan }));
}

test('a bill is paid from other money and taken back by keyboard', async ({ page }) => {
  await paidAnotherWay(page);
  await page.goto(`/purchases/bills/${owedBill}`);

  await page.getByRole('button', { name: 'Paid another way' }).press('Enter');
  await expect(page.getByLabel('From which account?')).toBeFocused();
  await page.getByLabel('From which account?').selectOption('900');
  await expect(page.getByRole('table', { name: 'What will be booked' })).toContainText('900 Director loan');
  await expect(page.getByRole('table', { name: 'What will be booked' })).toContainText('115.00');
  await page.getByRole('button', { name: 'Record the payment' }).press('Enter');
  await expect(page.getByRole('table', { name: 'Payments' })).toContainText('Paid another way');

  await page.getByRole('button', { name: 'Take back' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.getByRole('button', { name: 'Take it back' }).press('Enter');
  await expect(page.getByText('No payments yet.')).toBeVisible();
});

test('a payment left out is booked after all by keyboard', async ({ page }) => {
  let left = [{ payment: 'p1', amount: money('5000'), date: '2026-07-03', by: 'Robin Vale', at: '2026-07-05T01:00:00Z', note: 'paid twice' }];
  let asked = 0;
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(`**/api/sales/invoices/${invoice.id}`, (route) => route.fulfill({ json: { ...detail, paymentsLeftOut: left, actions: ['book_left_out'] } }));
  await page.route(`**/api/sales/invoices/${invoice.id}/left-out/book`, (route) => {
    asked += 1;
    left = [];
    return route.fulfill({ json: { booked: true } });
  });
  await page.goto(`/sales/invoices/${invoice.id}`);

  await expect(page.getByText('was left out by')).toBeVisible();
  await page.getByRole('button', { name: 'Book it after all' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Leave it out' })).toBeFocused();
  await page.getByRole('button', { name: 'Leave it out' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Book it after all' })).toBeFocused();
  await page.getByRole('button', { name: 'Book it after all' }).press('Enter');
  const sent = page.waitForRequest('**/left-out/book');
  await page.getByRole('button', { name: 'Book it', exact: true }).press('Enter');
  expect((await sent).postDataJSON()).toEqual({ payment: 'p1' });
  await expect(page.getByText('was left out by')).toHaveCount(0);
  expect(asked).toBe(1);
});

test('a supplier’s credit is set off against another bill by keyboard', async ({ page }) => {
  const other = '1f0c0000-0000-4000-8000-000000000031';
  let used = false;
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['purchases.bills.pay', 'bank.coding.undo'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(`**/api/purchases/bills/${invoice.id}`, (route) => route.fulfill({
    json: {
      ...detail,
      owing: money(used ? '0' : '-23000'),
      actions: ['undo_payment'],
      payments: used ? [{ date: '2026-07-15', amount: money('-23000'), from: 'other', id: other, booked: 'booked', bankLine: null, refusal: null, setOff: { bill: other, number: 'S-88' } }] : [],
    },
  }));
  await page.route('**/api/purchases/bills?*', (route) => route.fulfill({ json: { documents: [{ ...invoice, id: other, number: 'S-88', owing: money('57500') }], next: null } }));
  await page.route(`**/api/purchases/bills/${other}/set-offs**`, (route) => {
    used = !route.request().url().includes('dryRun');
    const line = (code: string, name: string, side: string) => ({ code, name, side, amount: money('23000') });
    return route.fulfill({ json: used ? {} : { date: '2026-07-15', entry: [line('800', 'Accounts payable', 'debit'), line('800', 'Accounts payable', 'credit')], tax: [] } });
  });
  await page.route(`**/api/purchases/bills/${invoice.id}/paid-other/${other}/undo`, (route) => {
    used = false;
    return route.fulfill({ json: {} });
  });
  await page.goto(`/purchases/bills/${invoice.id}`);

  await page.getByRole('button', { name: 'Use it on another bill' }).press('Enter');
  await expect(page.getByLabel('Which bill?')).toBeFocused();
  await page.getByLabel('Which bill?').selectOption(other);
  await expect(page.getByLabel('Amount to use')).toHaveValue('230.00');
  await expect(page.getByRole('table', { name: 'What will be booked' })).toContainText('Accounts payable');
  await page.getByRole('button', { name: 'Record the set-off' }).press('Enter');
  await expect(page.getByRole('link', { name: 'bill S-88' })).toBeVisible();
  await page.getByRole('button', { name: 'Take back' }).press('Enter');
  await expect(page.getByText('It is undone on both bills')).toBeVisible();
  await page.getByRole('button', { name: 'Take it back' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Use it on another bill' })).toBeVisible();
});

test('a refund of money owed back is recorded on the invoice and taken back', async ({ page }) => {
  await draftBill(page);
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['sales.credits.write', 'bank.coding.undo'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  const payments: unknown[] = [];
  await page.route(`**/api/sales/invoices/${owedBill}`, (route) => route.fulfill({
    json: { ...detail, id: owedBill, payments, voided: null, owing: { amount: payments.length ? '0' : '-5000', currency: 'NZD' }, actions: payments.length ? ['undo_payment'] : ['refund'] },
  }));
  await page.route('**/api/journals/choices', (route) => route.fulfill({
    json: { registered: true, taxCodes: [], accounts: [{ code: '620', name: 'Card clearing', type: 'asset', role: 'gateway_clearing' }] },
  }));
  await page.route(`**/api/sales/invoices/${owedBill}/refunds?dryRun=true`, (route) => route.fulfill({ json: otherPlan }));
  await page.route(`**/api/sales/invoices/${owedBill}/refunds`, (route) => {
    const { id, date } = route.request().postDataJSON() as { id: string; date: string };
    payments.push({ id, date, amount: { amount: '-5000', currency: 'NZD' }, from: 'other', booked: 'booked', bankLine: null, refusal: null });
    return route.fulfill({ json: { id } });
  });
  await page.route(`**/api/sales/invoices/${owedBill}/refunds/*/undo`, (route) => {
    payments.length = 0;
    return route.fulfill({ json: { id: owedBill } });
  });
  await page.goto(`/sales/invoices/${owedBill}`);

  await page.getByRole('button', { name: 'Record a refund' }).press('Enter');
  await page.getByLabel('Out of which account?').selectOption('620');
  await expect(page.getByLabel('Amount paid back')).toHaveValue('50.00');
  await expect(page.getByRole('table', { name: 'What will be booked' })).toBeVisible();
  await page.getByRole('button', { name: 'Record the refund' }).press('Enter');
  await expect(page.getByRole('table', { name: 'Payments' })).toContainText('Refund paid out');

  await page.getByRole('button', { name: 'Take back' }).press('Enter');
  await expect(page.getByText('Take back this refund of 50.00?')).toBeVisible();
  await page.getByRole('button', { name: 'Take it back' }).press('Enter');
  await expect(page.getByText('No payments yet.')).toBeVisible();
});

test('a locked day first seen as Record is pressed moves to Cancel, so Enter again records nothing', async ({ page }) => {
  await paidAnotherWay(page);
  const pressed = Promise.withResolvers<void>();
  await page.route(`**/api/purchases/bills/${owedBill}/paid-other?dryRun=true`, async (route) => {
    await pressed.promise;
    await route.fulfill({ json: { ...otherPlan, moved: { bookedOn: '2026-08-01' } } });
  });
  await page.goto(`/purchases/bills/${owedBill}`);

  await page.getByRole('button', { name: 'Paid another way' }).press('Enter');
  await page.getByLabel('From which account?').selectOption('900');
  await expect(page.getByRole('button', { name: 'Record the payment' })).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Record the payment' }).press('Enter');
  pressed.resolve();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Paid another way' })).toBeFocused();
  await expect(page.getByText('No payments yet.')).toBeVisible();
});

test('a payment on its way to the ledger is looked at again, a few times, until Take back is offered', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-08-10T02:00:00Z') });
  await paidAnotherWay(page);
  let looks = 0;
  let asked = 0;
  page.on('request', (request) => {
    if (request.url().endsWith(`/api/purchases/bills/${owedBill}`)) asked += 1;
  });
  let booked = 'pending';
  await page.route(`**/api/purchases/bills/${owedBill}`, (route) => {
    looks += 1;
    const paid = { id: owedBill, date: `2026-07-${10 + looks}`, amount: detail.owing, from: 'other', booked, bankLine: null, refusal: null };
    return route.fulfill({ json: { ...detail, id: owedBill, payments: [paid], voided: null, actions: booked === 'booked' ? ['undo_payment'] : [] } });
  });
  await page.goto(`/purchases/bills/${owedBill}`);
  const payments = page.getByRole('table', { name: 'Payments' });

  for (const [seen, wait] of [1000, 2000, 4000, 8000, 16000].entries()) {
    await expect(payments).toContainText(`${seen + 11} Jul`);
    await page.clock.runFor(wait);
  }
  await expect(payments).toContainText('16 Jul');
  await expect(payments).toContainText('On its way to the ledger');
  await page.clock.runFor(60_000);
  await page.evaluate(() => 0);
  expect(asked).toBe(6);

  booked = 'booked';
  await page.reload();
  await expect(page.getByRole('button', { name: 'Take back' })).toBeVisible();
});

test('a draft bill asks before it is discarded', async ({ page }) => {
  const drafts = [draft];
  await draftBill(page, true);
  await page.route('**/api/purchases/drafts', (route) => route.fulfill({ json: { drafts: drafts.map((each) => ({ ...each, file: null })), next: null } }));
  await page.route(`**/api/purchases/drafts/${draft.id}/discard`, (route) => {
    drafts.length = 0;
    return route.fulfill({ json: {} });
  });
  await page.goto(`/purchases/bills/drafts/${draft.id}`);
  await expect(page.getByRole('link', { name: 'Repeating bills' })).toBeVisible();

  await page.getByRole('button', { name: 'Discard draft' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Discard draft' })).toBeFocused();
  expect(drafts).toHaveLength(1);
  await page.getByRole('button', { name: 'Discard draft' }).press('Enter');
  await page.getByRole('button', { name: 'Discard it' }).press('Enter');
  await expect(page.getByText('No draft bills.')).toBeVisible();
  await expect(page).toHaveURL('/purchases/bills?show=drafts');
});

test('a repeating bill is stopped by keyboard, after being asked', async ({ page }) => {
  const rent = {
    id: '1f0c0000-0000-4000-8000-000000000009',
    revision: 1,
    stopped: false,
    supplier: 'Harbour Property',
    currency: 'NZD',
    reference: null,
    note: null,
    lines: [{ description: 'Rent', account: '6100', amount: '230000', taxCode: 'standard_purchase', tax: null }],
    day: 1,
    everyMonths: 1,
    first: '2026-07-01',
    last: null,
    dueDays: 14,
  };
  const stops: unknown[] = [];
  await draftBill(page);
  await page.route('**/api/purchases/repeats', (route) => route.fulfill({ json: { repeats: [rent] } }));
  await page.route(`**/api/purchases/repeats/${rent.id}/stop`, (route) => {
    stops.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto('/purchases/bills?show=repeats');
  await expect(page.getByText('Monthly on the 1st')).toBeVisible();

  const stop = page.getByRole('button', { name: 'Stop Harbour Property, Monthly on the 1st' });
  await stop.press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(stop).toBeFocused();
  await stop.press('Enter');
  await page.getByRole('button', { name: 'Stop it' }).press('Enter');
  await expect(page.getByText('Stopped', { exact: true })).toBeFocused();
  expect(stops).toEqual([{}]);
});

test('a repeating bill is made by keyboard', async ({ page }) => {
  const sent: unknown[] = [];
  await draftBill(page);
  await page.route('**/api/journals/choices', (route) =>
    route.fulfill({ json: { registered: true, accounts: [{ code: '6100', name: 'Rent', type: 'expense', role: null }], taxCodes: [{ code: 'standard_purchase', label: 'GST 15%', direction: 'purchase', supplyInfo: false, reasons: [] }] } }),
  );
  await page.route('**/api/purchases/repeats', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { repeats: [] } });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto('/purchases/bills?show=repeats');
  await page.getByRole('link', { name: 'New repeating bill' }).press('Enter');
  await page.getByLabel('Supplier').fill('Harbour Property');
  await page.getByLabel('First date').fill('2030-01-01');
  await page.getByLabel('First date').press('Tab');
  await expect(page.getByLabel('Day of the month')).toHaveValue('1');
  await page.getByLabel('Account').selectOption('6100');
  await page.getByLabel('GST code').selectOption('standard_purchase');
  await page.getByLabel('Amount', { exact: true }).fill('2,300.00');
  await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await expect(page).toHaveURL('/purchases/bills?show=repeats');
  expect(sent).toEqual([expect.objectContaining({ supplier: 'Harbour Property', first: '2030-01-01', day: 1, lines: [expect.objectContaining({ amount: '230000' })] })]);
});

test('a credit note is shown, asked about and booked by keyboard', async ({ page }) => {
  const booked: unknown[] = [];
  const note = { id: 'n', number: 'CN-7', date: '2026-08-10', reason: 'Two trays returned', amount: money('2300'), tax: money('300'), booked: 'pending' };
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(`**/api/sales/invoices/${invoice.id}`, (route) => route.fulfill({ json: { ...detail, actions: ['credit'], credits: booked.length ? [note] : [] } }));
  await page.route(`**/api/sales/invoices/${invoice.id}/credits/plan`, (route) =>
    route.fulfill({ json: { entries: [{ account: { code: '4000', name: 'Sales' }, side: 'debit', amount: money('2000') }], gross: money('2300'), tax: money('300'), warnings: [{ code: 'likely_credit', value: 'CN-6', message: '' }] } }),
  );
  await page.route(`**/api/sales/invoices/${invoice.id}/credits`, (route) => {
    booked.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.clock.setFixedTime(new Date('2026-08-10T02:00:00Z'));
  await page.goto(`/sales/invoices/${invoice.id}`);

  await page.getByRole('link', { name: 'Enter a credit note' }).press('Enter');
  await page.getByRole('textbox', { name: 'Credit note number' }).fill(note.number);
  await page.getByRole('textbox', { name: 'Why is the credit given?' }).fill(note.reason);
  await page.getByRole('textbox', { name: 'Credit on line 1' }).fill('23');
  await page.getByRole('textbox', { name: 'Credit on line 1' }).press('Enter');
  const keep = page.getByRole('button', { name: 'Keep editing' });
  await expect(keep).toBeFocused();
  await expect(page.getByRole('table', { name: 'What will be booked' })).toContainText('4000 Sales');
  await expect(page.getByText('Credit note CN-6 of this invoice has the same lines and amounts.')).toBeVisible();
  await keep.press('Enter');
  await expect(page.getByRole('button', { name: 'Book the credit note' })).toBeFocused();
  expect(booked).toEqual([]);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Book it' }).press('Enter');
  await expect(page.getByRole('table', { name: 'Credit notes' })).toContainText('On its way to the ledger');
  await expect(page).toHaveURL(`/sales/invoices/${invoice.id}`);
  expect(booked).toMatchObject([{ number: note.number, reason: note.reason, date: note.date, lines: [{ line: 1, gross: '2300' }] }]);
});

test('a bad debt is written off and taken back only after being asked, by keyboard', async ({ page }) => {
  const sent: string[] = [];
  const debt = { id: 'd', number: 'bad debt', kind: 'bad_debt', date: '2026-08-10', reason: 'Customer closed down', amount: money('11500'), tax: money('1500'), booked: 'booked' };
  const off = () => sent.includes('written') && !sent.includes('undone');
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/accounts', (route) => route.fulfill({ json: { accounts: [{ code: '5710', name: 'Money customers will never pay', type: 'expense' }] } }));
  await page.route(`**/api/sales/invoices/${invoice.id}`, (route) => route.fulfill({ json: { ...detail, actions: off() ? ['undo_credit'] : ['write_off_debt'], credits: off() ? [debt] : [] } }));
  await page.route(`**/api/sales/invoices/${invoice.id}/bad-debts/plan`, (route) =>
    route.fulfill({ json: { most: money('11500'), entries: [{ account: { code: '5710', name: 'Money customers will never pay' }, side: 'debit', amount: money('10000') }, { account: { code: 'GSTUNPAID', name: 'GST on unpaid invoices and bills' }, side: 'debit', amount: money('1500') }, { account: { code: '610', name: 'Accounts receivable' }, side: 'credit', amount: money('11500') }], gross: money('11500'), tax: money('1500'), gstClaimed: money('0') } }),
  );
  await page.route(`**/api/sales/invoices/${invoice.id}/bad-debts`, (route) => {
    sent.push('written');
    return route.fulfill({ json: {} });
  });
  await page.route(`**/api/sales/invoices/${invoice.id}/credits/d/undo`, (route) => {
    sent.push('undone');
    return route.fulfill({ json: {} });
  });
  await page.clock.setFixedTime(new Date('2026-08-10T02:00:00Z'));
  await page.goto(`/sales/invoices/${invoice.id}`);

  await page.getByRole('link', { name: 'Write off as a bad debt' }).press('Enter');
  await page.getByRole('combobox', { name: 'Expense account' }).selectOption('5710');
  await page.getByRole('textbox', { name: 'Why will it not be paid?' }).fill(debt.reason);
  await page.getByRole('textbox', { name: 'Why will it not be paid?' }).press('Enter');
  const keep = page.getByRole('button', { name: 'Keep editing' });
  await expect(keep).toBeFocused();
  await expect(page.getByText('No GST comes back')).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  await keep.press('Enter');
  await expect(page.getByRole('button', { name: 'Write off as a bad debt' })).toBeFocused();
  expect(sent).toEqual([]);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Write it off' }).press('Enter');
  await expect(page.getByRole('table', { name: 'Credit notes and write-offs' })).toContainText('Written off as a bad debt');
  await page.getByRole('button', { name: 'Take back the write-off' }).press('Enter');
  const kept = page.getByRole('button', { name: 'Keep it' });
  await expect(kept).toBeFocused();
  await kept.press('Enter');
  expect(sent).toEqual(['written']);
  await page.getByRole('button', { name: 'Take back the write-off' }).press('Enter');
  await page.getByRole('button', { name: 'Take it back' }).press('Enter');
  await expect(page.getByRole('link', { name: 'Write off as a bad debt' })).toBeVisible();
  expect(sent).toEqual(['written', 'undone']);
});

test('a supplier’s credit note of money paid is booked on the bill', async ({ page }) => {
  const booked: unknown[] = [];
  const paid = { ...detail, paid: money('115000'), owing: money('0'), actions: ['credit'] };
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(`**/api/purchases/bills/${invoice.id}`, (route) => route.fulfill({ json: paid }));
  await page.route(`**/api/purchases/bills/${invoice.id}/credits/plan`, (route) =>
    route.fulfill({ json: { entries: [{ account: { code: '800', name: 'Accounts payable' }, side: 'debit', amount: money('2300') }], gross: money('2300'), tax: money('300'), warnings: [] } }),
  );
  await page.route(`**/api/purchases/bills/${invoice.id}/credits`, (route) => {
    booked.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto(`/purchases/bills/${invoice.id}`);

  await page.getByRole('link', { name: 'Enter a credit note' }).click();
  await page.getByRole('textbox', { name: 'Supplier’s credit note number' }).fill('S-7');
  await page.getByRole('textbox', { name: 'Why is the credit given?' }).fill('Two trays returned');
  await page.getByRole('textbox', { name: 'Credit on line 1' }).fill('23');
  await page.getByRole('button', { name: 'Book the credit note' }).click({ delay: 200 });
  await expect(page.getByText('The supplier will then owe you 23.00 NZD.')).toBeVisible();
  await page.getByRole('button', { name: 'Book it' }).click();
  await expect(page).toHaveURL(`/purchases/bills/${invoice.id}`);
  expect(booked).toMatchObject([{ number: 'S-7', lines: [{ line: 1, gross: '2300' }] }]);
});

test('an attached file stands beside the bill, another can be picked, and hiding it is remembered', async ({ page }) => {
  const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const file = (id: string, name: string, type: string) => ({ id, name, type, bytes: 1200, addedAt: '2026-07-01T00:00:00.000Z' });
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['files.read'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(`**/api/purchases/bills/${invoice.id}`, (route) => route.fulfill({ json: detail }));
  await page.route(`**/api/purchases/bills/${invoice.id}/files`, (route) =>
    route.fulfill({ json: { files: [file('one', 'receipt.png', 'image/png'), file('two', 'terms.pdf', 'application/pdf'), file('three', 'torn.jpg', 'image/jpeg')], storage: { usedBytes: 2400, quotaBytes: 100_000, nearlyFull: false } } }),
  );
  await page.route('**/api/files/one', (route) => route.fulfill({ body: Buffer.from(picture, 'base64'), contentType: 'image/png', headers: { 'content-disposition': 'attachment' } }));
  await page.route('**/api/files/two', (route) => route.fulfill({ body: '%PDF-1.4\n%%EOF\n', contentType: 'application/pdf' }));
  await page.route('**/api/files/three', (route) => route.fulfill({ body: 'not a picture', contentType: 'image/jpeg' }));
  await page.addInitScript(() => {
    const held = new Set<string>();
    const make = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const address = make(blob);
      held.add(address);
      return address;
    };
    URL.revokeObjectURL = (address) => {
      held.delete(address);
      revoke(address);
    };
    Object.assign(window, { held });
  });
  const held = () => page.evaluate(() => (window as unknown as { held: Set<string> }).held.size);
  await page.goto(`/purchases/bills/${invoice.id}`);

  const hide = page.getByRole('button', { name: 'Hide files (3)' });
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: /Attach a file|Remove/ })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'receipt.png' })).toHaveJSProperty('naturalWidth', 1);
  await page.getByRole('combobox', { name: 'File shown' }).selectOption('three');
  await expect(page.getByText('This picture cannot be previewed.')).toBeVisible();
  await page.getByRole('combobox', { name: 'File shown' }).selectOption('two');
  await expect(page.getByText('A PDF is not previewed here.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'terms.pdf' })).toHaveAttribute('download', 'terms.pdf');
  await expect(page.locator('iframe')).toHaveCount(0);

  await page.evaluate(() => Object.defineProperty(navigator, 'pdfViewerEnabled', { get: () => true }));
  const pick = async (id: string) => page.getByRole('combobox', { name: 'File shown' }).selectOption(id);
  await pick('one');
  await pick('two');
  await expect(page.locator('iframe[title="terms.pdf"]')).toHaveAttribute('src', /^blob:/);
  expect(await held()).toBe(1);
  await pick('one');
  await expect.poll(held).toBe(0);
  await pick('two');
  await expect.poll(held).toBe(1);
  await hide.press('Enter');
  await expect.poll(held).toBe(0);
  await page.getByRole('button', { name: 'Show files (3)' }).press('Enter');
  await expect.poll(held).toBe(1);
  await hide.press('Enter');
  await expect(page.getByRole('link', { name: 'terms.pdf' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Show files (3)' })).toBeFocused();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Show files (3)' })).toHaveAttribute('aria-expanded', 'false');

  await page.evaluate(() => Object.defineProperty(navigator, 'pdfViewerEnabled', { get: () => true }));
  await page.getByRole('button', { name: 'Show files (3)' }).click();
  await page.getByRole('combobox', { name: 'File shown' }).selectOption('two');
  await expect.poll(held).toBe(1);
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect.poll(held).toBe(0);
});

test('a draft takes its first file and gives it up again only after being asked', async ({ page }) => {
  const listed: object[] = [];
  const files = `**/api/purchases/drafts/${draft.id}/files`;
  await draftBill(page);
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['files.read', 'purchases.drafts.write'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(files, (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { files: listed, storage: { usedBytes: 0, quotaBytes: 100_000, nearlyFull: false } } });
    listed.push({ id: 'one', name: 'receipt.pdf', type: 'application/pdf', bytes: 1200, addedAt: '2026-07-01T00:00:00.000Z' });
    return route.fulfill({ json: { id: 'one' } });
  });
  let removals = 0;
  await page.route(`${files}/one/remove`, (route) => {
    removals++;
    listed.pop();
    return route.fulfill({ json: {} });
  });
  await page.goto(`/purchases/bills/drafts/${draft.id}`);

  const attach = page.getByRole('button', { name: 'Attach a file' });
  const chooser = page.waitForEvent('filechooser');
  await attach.press('Enter');
  await (await chooser).setFiles({ name: 'receipt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await expect(page.getByRole('heading', { name: 'Files' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Attached: receipt.pdf.' })).toBeVisible();

  await page.getByRole('button', { name: 'Remove this file' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove this file' })).toBeFocused();
  expect(removals).toBe(0);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Remove it' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Files' })).toBeHidden();
  await expect(attach).toBeFocused();
});

test('GST of a paid bill is written off, undone and then claimed by keyboard', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-10T02:00:00Z'));
  const due = '1f0c0000-0000-4000-8000-000000000021';
  const tax = { line: 1, amount: money('1500'), decimals: 2 };
  let written: { id: string; reason: string } | undefined;
  let held = false;
  let waiting = false;
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['purchases.bills.pay', 'bank.coding.undo'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(`**/api/purchases/bills/${invoice.id}`, (route) => route.fulfill({
    json: {
      ...detail,
      actions: held ? ['withdraw_supply_information'] : ['supply_information'],
      ...(held && { taxInvoice: { heldOn: null } }),
      payments: [{
        date: '2026-07-10', amount: money('11500'), from: 'other', booked: 'booked', bankLine: null, refusal: null,
        writeOffs: written
          ? { writable: [], written: [{ ...tax, ...written, day: '2026-07-31', booked: waiting ? 'pending' : 'booked', refusal: null, undoable: true }] }
          : { writable: held ? [] : [{ ...tax, due }], written: [] },
      }],
    },
  }));
  await page.route(`**/api/purchases/bills/${invoice.id}/write-off`, (route) => {
    written = route.request().postDataJSON() as { id: string; reason: string };
    waiting = true;
    return route.fulfill({ json: { id: written.id } });
  });
  await page.route(`**/api/purchases/bills/${invoice.id}/write-off/*/undo`, (route) => {
    written = undefined;
    return route.fulfill({ json: {} });
  });
  await page.route(`**/api/bills/${invoice.id}/supply-info`, (route) => {
    held = true;
    return route.fulfill({ json: { documentId: invoice.id, ...(route.request().postDataJSON() as { heldOn: string }) } });
  });
  await page.route(`**/api/bills/${invoice.id}/supply-info/withdraw`, (route) => {
    held = false;
    return route.fulfill({ json: { documentId: invoice.id } });
  });
  await page.goto(`/purchases/bills/${invoice.id}`);

  await page.getByRole('button', { name: 'Write off GST' }).press('Enter');
  const reason = page.getByRole('textbox', { name: 'Why will it not be claimed?' });
  await expect(reason).toBeFocused();
  await reason.fill('The supplier has closed');
  await reason.press('Enter');
  await expect(page.getByText('written off on 31 Jul, on its way to the ledger')).toBeVisible();
  waiting = false;
  await expect(page.getByText('written off on 31 Jul: The supplier has closed')).toBeVisible();

  await expect(page.getByText('This cannot be taken back while GST it counts is written off')).toBeVisible();
  await page.getByRole('button', { name: 'Undo write-off' }).press('Enter');
  await page.getByRole('button', { name: 'Undo it' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Write off GST' })).toBeVisible();

  await page.getByRole('link', { name: 'Record it' }).press('Enter');
  await expect(page.getByRole('button', { name: 'I have the tax invoice for this bill' })).toBeFocused();
  await expect(page.locator('#tax-invoice')).toContainText('Not held');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('The day you got the tax invoice')).toBeFocused();
  await page.getByRole('button', { name: 'Record it' }).press('Enter');
  await expect(page.getByText('Tax invoice recorded. The GST is claimed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'I have the tax invoice for this bill' })).toHaveCount(0);

  const without = page.getByRole('button', { name: 'I do not have the tax invoice for this bill' });
  await without.press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it held' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(without).toBeFocused();
  expect(held).toBe(true);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Set to not held' }).press('Enter');
  await expect(page.getByRole('button', { name: 'I have the tax invoice for this bill' })).toBeVisible();
  await expect(page.getByText('Tax invoice recorded. The GST is claimed')).toBeHidden();
});

test('a draft invoice is written and discarded by keyboard, after being asked', async ({ page }) => {
  const saved: Record<string, unknown>[] = [];
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['sales.drafts.write'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(/\/api\/journals\/choices/, (route) =>
    route.fulfill({ json: { ...journalChoices, accounts: [{ code: '4100', name: 'Sales', type: 'income', role: 'sales' }], taxCodes: [{ code: 'standard_sale', label: 'GST on income', direction: 'sale', reasons: [], supplyInfo: false }] } }),
  );
  await page.route('**/api/sales/invoice-settings', (route) => route.fulfill({ json: { addressLines: [], email: '', phone: '', website: '', prefix: 'INV-', dueDays: 14 } }));
  await page.route(/\/api\/contacts/, (route) => route.fulfill({ json: { contacts: [], next: null } }));
  await page.route('**/api/sales/drafts', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { drafts: saved, next: null } });
    saved.push({ ...route.request().postDataJSON(), revision: 1 });
    return route.fulfill({ json: saved[0] });
  });
  await page.route(/\/api\/sales\/drafts\/[0-9a-f-]+$/, (route) => route.fulfill({ json: saved[0] }));
  await page.route(/\/api\/sales\/drafts\/[0-9a-f-]+\/discard$/, (route) => {
    saved.length = 0;
    return route.fulfill({ json: {} });
  });

  await page.goto('/sales/invoices/new');
  await page.getByLabel('Customer').fill('Harbour Cafe');
  await page.getByLabel('Description').fill('Painting');
  await page.getByLabel('Account').selectOption('4100');
  await page.getByLabel('GST code').selectOption('standard_sale');
  await page.getByLabel('Amount', { exact: true }).fill('115.00');
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Save draft' }).press('Enter');

  await page.getByRole('link', { name: 'Harbour Cafe' }).press('Enter');
  await page.getByRole('button', { name: 'Discard draft' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Discard draft' })).toBeFocused();
  expect(saved).toMatchObject([{ customer: 'Harbour Cafe', lines: [{ amount: '11500' }] }]);
  await page.getByRole('button', { name: 'Discard draft' }).press('Enter');
  await page.getByRole('button', { name: 'Discard it' }).press('Enter');
  await expect(page.getByText('No draft invoices.')).toBeVisible();
  await expect(page).toHaveURL('/sales/invoices?show=drafts');
});

test('the invoice settings ask before they are left with something not saved', async ({ page }) => {
  await draftBill(page);
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['sales.invoices.settings.read', 'sales.invoices.settings.update'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/sales/invoice-settings', (route) => route.fulfill({ json: { addressLines: [], email: '', phone: '', website: '', prefix: 'INV-', dueDays: 14 } }));
  await page.route('**/api/sales/invoices', (route) => route.fulfill({ json: { documents: [], next: null } }));
  await page.goto('/settings/invoices');
  const phone = page.getByLabel('Phone');
  await phone.fill('00 000 0000');
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);

  const asked = dismissedDialog(page);
  await page.getByRole('link', { name: 'Sales', exact: true }).press('Enter');
  await expect.poll(asked).toBe('What you typed is not saved. Go on without it?');
  await expect(page).toHaveURL('/settings/invoices');
  await expect(phone).toHaveValue('00 000 0000');

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('link', { name: 'Sales', exact: true }).press('Enter');
  await expect(page).toHaveURL('/sales/invoices');
});
