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

test('an open invoice shows its payments under it, by keyboard', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/sales/invoices', (route) => route.fulfill({ json: { documents: [invoice], next: null } }));
  await page.route(`**/api/sales/invoices/${invoice.id}`, (route) => route.fulfill({ json: { ...invoice, payments: [{ date: '2026-07-10', amount: money('11500'), from: 'bank', booked: 'booked' }] } }));
  await page.clock.setFixedTime(new Date('2026-08-10T02:00:00Z'));
  await page.goto('/sales/invoices');

  await expect(page.getByText('Due 20 Jul, 21 days overdue')).toBeVisible();
  const opener = page.getByRole('button', { name: 'Harbour Cafe' });
  await opener.press('Enter');
  await expect(page.getByRole('list', { name: 'Payments on INV-1042' })).toContainText('Bank line');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: 'Payments on INV-1042' })).toHaveCount(0);
  await expect(opener).toBeFocused();
});
