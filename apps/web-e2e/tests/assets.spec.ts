import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('removing an asset asks first, with the focus on the answer that changes nothing', async ({ page }) => {
  const asset = { id: 'a', name: 'Delivery van', account: { code: '1500', name: 'Vehicles' }, building: false, bought: '2025-06-02', available: '2025-06-05', cost: { amount: '4200000', currency: 'NZD' }, method: 'straight_line', rate: '21', start: { claimBoost: false } };
  const removed: unknown[] = [];
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['settings.read', 'accounts.read', 'assets.read', 'assets.update'] } }));
  await page.route('**/api/accounts', (route) => route.fulfill({ json: { accounts: [] } }));
  await page.route('**/api/assets', (route) => route.fulfill({ json: { assets: removed.length ? [] : [asset] } }));
  await page.route('**/api/assets/remove', (route) => {
    removed.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto('/settings/assets');
  const remove = page.getByRole('button', { name: 'Remove Delivery van' });
  await remove.press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(remove).toBeFocused();
  expect(removed).toEqual([]);
  await remove.press('Enter');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Delivery van removed.').first()).toBeFocused();
  expect(removed).toMatchObject([{ id: 'a' }]);
});
