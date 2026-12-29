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

test('assets brought over from a file are checked before they are added', async ({ page }) => {
  const sent: { dryRun: boolean; body: string }[] = [];
  const money = (amount: string) => ({ amount, currency: 'NZD' });
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['settings.read', 'accounts.read', 'assets.read', 'assets.update'] } }));
  await page.route('**/api/accounts', (route) => route.fulfill({ json: { accounts: [{ code: '1500', name: 'Vehicles', type: 'asset' }] } }));
  const van = { id: '00000000-0000-4000-8000-000000000001', name: 'Delivery van', account: { code: '1500', name: 'Vehicles' }, building: false, bought: '2024-06-02', available: '2024-06-02', cost: money('4200000'), method: 'diminishing_value', rate: '30', start: { at: '2026-03-31', taxValue: money('2058000'), boostToDate: money('0') } };
  await page.route('**/api/assets', (route) => route.fulfill({ json: { assets: sent.some(({ dryRun }) => !dryRun) ? [van] : [] } }));
  await page.route('**/api/opening', (route) => route.fulfill({ json: { sends: true, opening: { date: '2026-03-31', state: 'booked', lines: [{ code: '1500', side: 'debit', amount: money('4200000') }] } } }));
  await page.route('**/api/assets/import*', (route) => {
    sent.push({ dryRun: route.request().url().endsWith('?dryRun=true'), body: route.request().postData() ?? '' });
    return route.fulfill({ json: { added: 1 } });
  });
  await page.goto('/settings/assets');
  const file = 'Asset,Asset account,Purchase date,Cost,Method,Rate,Tax value\nDelivery van,1500,02/06/2024,42000,DV,30,20580';
  await page.getByLabel('Depreciation schedule, CSV').setInputFiles({ name: 'schedule.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await page.getByLabel('Tax values are at').fill('2026-03-31');
  await expect(page.getByLabel('02/06/2024 is 2 Jun 2024')).not.toBeChecked();
  await expect(page.getByLabel('02/06/2024 is 6 Feb 2024')).not.toBeChecked();
  await page.getByLabel('02/06/2024 is 2 Jun 2024').check();
  await page.getByRole('button', { name: 'Check the file' }).click();
  await expect(page.getByRole('row', { name: '1500 Vehicles 20,580.00 42,000.00' })).toBeVisible();
  await page.getByRole('button', { name: 'Add 1 asset' }).click();
  await expect(page.getByText('1 asset added from the file.').first()).toBeFocused();
  await expect(page.getByRole('row', { name: /Delivery van/ })).toBeVisible();
  expect(sent.map(({ dryRun }) => dryRun)).toEqual([true, false]);
  expect(sent[1]!.body).toContain('Delivery van,1500,,no,2024-06-02,2024-06-02,42000,diminishing_value,30,2026-03-31,20580,');
});
