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
};

test('a held invoice is dismissed with a note, by keyboard', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/invoices/held', (route) => route.fulfill({ json: { invoices: [held], next: null } }));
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
  await expect(page.getByRole('status').filter({ hasText: 'INV-1042' })).toHaveText('Invoice INV-1042 is dismissed. It is not booked.');
  await expect(page.getByText('Nothing is held.')).toBeVisible();
});
