import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const owner = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['tax.registration.read', 'tax.registration.record', 'tax.registration.decline'] };
const none = { history: [], declined: false, unpaidAccount: null, takeBack: false };
const change = { ends: ['2026-05-31'], usual: '2026-05-31', fromRegistration: { booked: 0 }, last: null };
const registered = { ...none, takeBack: true, history: [{ from: '2026-04-01', basis: 'payments', filingMonths: 2, cycleEndMonth: 3 }] };

test('GST is registered by keyboard, and pressing Enter twice does not do it', async ({ page }) => {
  await page.clock.setFixedTime('2026-04-10T01:00:00Z');
  await page.route('**/api/session', (route) => route.fulfill({ json: owner }));
  await page.route('**/api/tax/filing-period', (route) => route.fulfill({ json: change }));
  const sent: unknown[] = [];
  await page.route('**/api/tax/registration', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: sent.length ? registered : none });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: registered });
  });

  await page.goto('/settings/gst');
  await page.getByRole('button', { name: 'Registered for GST…' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Your GST registration' })).toBeFocused();
  await page.getByLabel('Registered from').fill('2026-04-01');
  await page.getByLabel('How often you file').selectOption('2');
  await page.getByLabel('A month a period ends in').selectOption('3');
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Record that you are registered for GST from 1 Apr 2026?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Registered from')).toHaveValue('2026-04-01');
  await expect(page.getByLabel('A month a period ends in')).toHaveValue('3');
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'Continue' }).press('Enter');
  await page.getByRole('button', { name: 'Record', exact: true }).press('Enter');
  await expect(page.getByText('The business is registered for GST.')).toBeVisible();
  expect(sent).toEqual([{ from: '2026-04-01', filingMonths: '2', cycleEndMonth: '3' }]);
});

test('taking the registration back is asked first, and pressing Enter twice does not do it', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: owner }));
  let recorded = 0;
  await page.route('**/api/tax/filing-period', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: change });
    recorded += 1;
    return route.fulfill({ json: registered });
  });
  let sent = 0;
  const periods = [{ start: '2026-06-01', end: '2026-06-30' }, { start: '2026-07-01', end: '2026-07-31' }];
  await page.route('**/api/tax/filing-period/next', (route) => route.fulfill({ json: { periods, due: '2026-07-28' } }));
  await page.route('**/api/tax/registration', (route) => route.fulfill({ json: registered }));
  await page.route('**/api/tax/registration/take-back', (route) => {
    sent += 1;
    return route.fulfill({ json: none });
  });

  await page.goto('/settings/gst');
  await page.getByRole('button', { name: 'Change how often you file…' }).press('Enter');
  await expect(page.getByLabel('Inland Revenue has confirmed this change.')).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('combobox', { name: 'How often you file' }).selectOption('1');
  await page.getByLabel('Inland Revenue has confirmed this change.').check();
  await page.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(page.getByText('The first return is due 28 Jul 2026.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.getByRole('button', { name: 'Record', exact: true }).press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Filing period change recorded.' })).toBeAttached();
  expect(recorded).toBe(1);
  await page.getByRole('button', { name: 'Take back the registration…' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Take back the registration…' })).toBeFocused();
  expect(sent).toBe(0);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Take back', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Registered for GST…' })).toBeVisible();
  expect(sent).toBe(1);
});
