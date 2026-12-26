import { expect, test } from './fixtures.ts';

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
  booking: { state: 'none', refusal: null },
};

test('an invoice opens from its row by keyboard, to its lines and payments', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/sales/invoices', (route) => route.fulfill({ json: { documents: [invoice], next: null } }));
  await page.route(`**/api/sales/invoices/${invoice.id}`, (route) => route.fulfill({ json: detail }));
  const asked: string[] = [];
  await page.route('**/api/sales/invoices?*', (route) => {
    const { search } = new URL(route.request().url());
    asked.push(search);
    return route.fulfill({ json: { documents: search.startsWith('?show=all') ? [invoice] : [], next: null } });
  });
  await page.clock.setFixedTime(new Date('2026-08-10T02:00:00Z'));
  await page.goto('/sales/invoices');

  await page.getByRole('link', { name: 'Paid' }).press('Enter');
  await expect(page.getByText('No paid invoices.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Number or customer' }).fill('1042');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL('/sales/invoices?show=paid&search=1042');
  await expect(page.getByText('No paid invoice with that in its number or customer name.')).toBeVisible();
  await page.getByRole('link', { name: 'Open' }).press('Enter');
  await expect(page).toHaveURL('/sales/invoices?search=1042');
  await expect(page.getByText('No open invoice with that in its number or customer name.')).toBeVisible();
  expect(asked).toEqual(['?show=paid', '?show=paid&search=1042', '?search=1042']);
  await page.getByRole('searchbox').fill('');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL('/sales/invoices');
  await expect(page.getByRole('cell', { name: '20 Jul 21 days overdue' })).toBeVisible();
  await page.getByRole('link', { name: 'All' }).press('Enter');
  await expect(page.getByRole('link', { name: 'All' })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('searchbox').fill('1042');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL('/sales/invoices?show=all&search=1042');
  await page.getByRole('link', { name: 'Harbour Cafe' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Invoice INV-1042 Harbour Cafe' })).toBeVisible();
  await expect(page.getByText('115.00 NZD still owed to you, of 230.00.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Lines' })).toContainText('Catering');
  await expect(page.getByRole('table', { name: 'Payments' })).toContainText('Bank line of 10 Jul');
  await expect(page.getByRole('link', { name: 'Bank line of 10 Jul' })).toHaveAttribute('href', '/bank/lines?account=1000&line=l&show=all');
  await expect(page).toHaveURL(`/sales/invoices/${invoice.id}?show=all&search=1042`);
  await page.getByRole('main').getByRole('link', { name: 'Invoices' }).press('Enter');
  await expect(page).toHaveURL('/sales/invoices?show=all&search=1042');
});

test('a draft bill asks before approving what looks entered twice, and before discarding', async ({ page }) => {
  const draft = {
    id: invoice.id,
    revision: 1,
    supplier: 'Harbour Supplies',
    number: 'HS-77',
    date: '2026-07-01',
    dueDate: null,
    currency: null,
    reference: null,
    note: null,
    lines: [{ description: 'Paper', account: '5000', amount: '11500', taxCode: 'standard_purchase', tax: null }],
  };
  const drafts = [draft];
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['purchases.drafts.approve', 'purchases.drafts.write'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/accounts', (route) => route.fulfill({ json: { accounts: [{ code: '5000', name: 'Purchases', type: 'expense' }] } }));
  await page.route('**/api/purchases/bills', (route) => route.fulfill({ json: { documents: [], next: null } }));
  await page.route('**/api/purchases/drafts', (route) => route.fulfill({ json: { drafts, next: null } }));
  await page.route(`**/api/purchases/drafts/${draft.id}`, (route) => route.fulfill({ json: draft }));
  await page.route(`**/api/purchases/drafts/${draft.id}/discard`, (route) => {
    drafts.length = 0;
    return route.fulfill({ json: {} });
  });
  await page.addInitScript((bill) => {
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/approve')) return send(input, init);
      const root = document.documentElement;
      root.dataset['approvals'] = String(Number(root.dataset['approvals'] ?? 0) + 1);
      const error = { code: 'refused', message: 'refused', requestId: 'r', details: [{ code: 'likely_bill', value: bill }] };
      return new Response(JSON.stringify({ error }), { status: 400, headers: { 'content-type': 'application/json' } });
    };
  }, '1f0c0000-0000-4000-8000-000000000002');
  await page.goto('/purchases/bills');

  await page.getByRole('link', { name: 'Drafts' }).press('Enter');
  await page.getByRole('link', { name: 'Harbour Supplies' }).press('Enter');
  await expect(page.getByRole('table', { name: 'Lines' })).toContainText('5000 Purchases, Purchase with GST');
  await page.getByRole('button', { name: 'Approve', exact: true }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Why this is not the same purchase' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Approve anyway' }).press('Enter');
  await expect(page.getByText('Write why this is not the same purchase.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open that bill' })).toHaveAttribute('href', '/purchases/bills/1f0c0000-0000-4000-8000-000000000002');
  await expect(page.locator('html')).toHaveAttribute('data-approvals', '1');
  await page.getByRole('button', { name: 'Discard draft' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Discard draft' })).toBeFocused();
  expect(drafts).toHaveLength(1);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Discard it' }).press('Enter');
  await expect(page.getByText('No draft bills.')).toBeVisible();
  await expect(page).toHaveURL('/purchases/bills?show=drafts');
});
