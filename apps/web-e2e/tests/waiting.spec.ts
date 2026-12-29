import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const money = (amount: string) => ({ amount, currency: 'NZD' });
const coding = {
  plan: 'a'.repeat(64),
  date: '2026-07-01',
  amount: money('-11500'),
  rate: null,
  entry: [
    { code: '400', name: 'Office supplies', side: 'debit', amount: money('10000') },
    { code: '820', name: 'GST', side: 'debit', amount: money('1500') },
    { code: '090', name: 'Everyday account', side: 'credit', amount: money('11500') },
  ],
  tax: [{ row: 1, code: 'standard_purchase', net: money('10000'), tax: money('1500'), gross: money('11500') }],
  paid: [],
  contact: { id: null, name: 'Paper Shop' },
  note: 'July paper',
  warnings: [],
  hints: ['Money from the clearing account is a transfer, not a sale.'],
};
const proposal = (id: string, description: string, more: object = {}) => ({
  id,
  plan: coding.plan,
  assistant: 'https://assistant.example/client.json',
  expires: '2026-07-08T00:00:00.000Z',
  line: { id: `line-${id}`, account: 'Everyday account', date: '2026-07-01', amount: money('-11500'), decimals: 2, description },
  coding,
  problems: [],
  ...more,
});

test('one proposal is confirmed as shown, and one that no longer holds is only rejected', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  let proposals = [proposal('one', 'PAPER SHOP 114'), proposal('two', 'HARDWARE 9', { coding: null, problems: [{ code: 'coded' }] })];
  await page.route('**/api/proposals', (route) => route.fulfill({ json: { proposals } }));
  await page.route('**/api/proposals/*/*', (route) => {
    const url = route.request().url();
    proposals = proposals.filter(({ id }) => !url.includes(`/${id}/`));
    if (!url.endsWith('/reject')) return route.fulfill({ json: { coding: { key: 'k', state: 'pending' } } });
    const newer = { ...coding, plan: 'b'.repeat(64), note: 'August paper' };
    proposals = [proposal('one', 'PAPER SHOP 114', { plan: newer.plan, coding: newer })];
    return route.fulfill({ status: 204 });
  });

  await page.goto('/bank/waiting');
  const stale = page.getByRole('region', { name: /HARDWARE 9/ });
  await expect(stale.getByText('This line is coded already. To change it, take the coding back first.')).toBeVisible();
  await expect(stale.getByRole('button', { name: 'Confirm and book' })).toHaveCount(0);

  const rejected = page.waitForRequest('**/api/proposals/two/reject');
  await stale.getByRole('button', { name: 'Reject' }).press('Enter');
  await rejected;
  await expect(page.getByText('Note from the assistant: August paper')).toBeVisible();
  await expect(page.getByText('Paid to Paper Shop, who is added to contacts.')).toBeVisible();
  await expect(page.getByText('Money from the clearing account is a transfer, not a sale.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /PAPER SHOP 114/ })).toBeFocused();

  const confirmed = page.waitForRequest('**/api/proposals/one/confirm');
  await page.getByRole('button', { name: 'Confirm and book' }).press('Enter');
  expect((await confirmed).postDataJSON()).toEqual({ plan: 'b'.repeat(64) });
  await expect(page.getByText('Confirmed. The booking is on its way to the ledger.')).toBeVisible();
  await expect(page.getByRole('main').getByText('Nothing is waiting for you.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Confirmed.' })).toBeFocused();
});
