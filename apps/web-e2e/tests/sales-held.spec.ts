import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const held = {
  invoiceId: 'inv-1',
  content: 'a'.repeat(64),
  number: 'INV-1042',
  customer: 'Example Ltd',
  date: '2026-07-01',
  total: { amount: '23000', currency: 'NZD' },
  decimals: 2,
  reason: 'LINES_TOTAL',
  alike: [],
  dismissable: true,
  leftBefore: [],
  leavesOut: 0,
  gateways: [],
  booked: false,
  leavable: false,
};

test('a held invoice is dismissed with a note, by keyboard', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/invoices/held', (route) => route.fulfill({ json: { invoices: [held], next: null, openDay: null, startDay: null, leftOut: { count: 0, invoices: [] } } }));
  await page.route('**/api/invoices/held/dismiss', (route) => route.fulfill({ json: { dismissed: true } }));
  await page.goto('/sales/held');

  await expect(page.getByText('Its lines do not add up to its total.')).toBeVisible();
  await expect(page.getByText('Example Ltd')).toBeVisible();
  await page.getByRole('button', { name: 'Decide on INV-1042' }).press('Enter');
  await expect(page.getByRole('form', { name: 'Decide on INV-1042' }).getByLabel('Note')).toBeFocused();
  await page.keyboard.type('Sent again by the till');
  const sent = page.waitForRequest('**/api/invoices/held/dismiss');
  await page.getByRole('button', { name: 'Dismiss' }).press('Enter');

  expect((await sent).postDataJSON()).toEqual({ invoice: 'inv-1', content: held.content, note: 'Sent again by the till' });
  await expect(page.getByRole('status').filter({ hasText: 'INV-1042' })).toContainText('Invoice INV-1042 is dismissed. It is not booked.');
  await expect(page.getByText('Nothing is held.')).toBeVisible();
});

test('invoices dated in a closed period are booked together, each named', async ({ page }) => {
  const closed = (invoiceId: string, number: string) => ({ ...held, invoiceId, number, reason: 'PERIOD_CLOSED' });
  const invoices = [{ ...closed('inv-2', 'INV-1043'), dismissable: false }, held, closed('inv-3', 'INV-1044'), { ...held, invoiceId: 'inv-4', number: 'INV-1045', reason: 'UNKNOWN_GATEWAY', gateways: [{ gateway: 'wire', currency: 'NZD' }] }];
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/invoices/held', (route) => route.fulfill({ json: { invoices, next: null, openDay: '2026-07-11', startDay: null, leftOut: { count: 0, invoices: [] } } }));
  await page.route('**/api/invoices/held/release', (route) => route.fulfill({ json: { outcome: 'released', reason: null } }));
  await page.goto('/sales/held');

  await expect(page.getByRole('link', { name: 'Give wire an account in NZD' })).toHaveAttribute('href', '/settings/gateways?gateway=wire&currency=NZD');
  const form = page.getByRole('form', { name: 'Book all dated in a closed period' });
  await expect(form.getByLabel('Note')).toHaveValue('Arrived late, dated in a closed period');
  await expect(form.getByLabel('Note')).toBeEditable();
  for (const [number, note, dismissals] of [['INV-1042', '', 1], ['INV-1043', 'Arrived late, dated in a closed period', 0]] as const) {
    await page.getByRole('button', { name: `Decide on ${number}` }).click();
    const one = page.getByRole('form', { name: `Decide on ${number}` });
    await expect(one.getByLabel('Note')).toHaveValue(note);
    await expect(one.getByRole('button', { name: 'Dismiss' })).toHaveCount(dismissals);
    await one.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: `Decide on ${number}` })).toBeFocused();
  }
  const sent = page.waitForRequest('**/api/invoices/held/release');
  await form.getByRole('button', { name: /^Book all 2 on 11 Jul/ }).press('Enter');
  expect((await sent).postDataJSON()).toMatchObject({ invoice: 'inv-2', note: 'Arrived late, dated in a closed period' });

  await expect(page.getByRole('status').filter({ hasText: 'INV-1043' })).toContainText('INV-1043, INV-1044.');
  await expect(page.getByRole('button', { name: 'Decide on INV-1042' })).toBeVisible();
});
