import { accessibilityFaults, expect, test } from './fixtures.ts';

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
    return route.fulfill({ status: 204 });
  });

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
});
