import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('journals are unlocked with a code by keyboard, and locked again', async ({ page }) => {
  let unlockedUntil: string | null = null;
  let refusedCodes: { count: number; last: string } | null = { count: 2, last: '2026-07-01T02:30:00Z' };
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/session/authenticator', (route) =>
    route.fulfill({ json: { setUp: true, enrolled: true, enrolWithoutCode: false, unlockedUntil, waitUntil: null, refusedCodes } }),
  );
  await page.route('**/api/session/authenticator/seen', (route) => {
    refusedCodes = null;
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/session/unlock', (route) => {
    unlockedUntil = route.request().method() === 'DELETE' ? null : new Date(Date.now() + 15 * 60_000).toISOString();
    return route.fulfill(unlockedUntil ? { json: { unlockedUntil } } : { status: 204 });
  });
  await page.goto('/settings/authenticator');
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole('link', { name: 'Robin Vale' })).toHaveAttribute('aria-current', 'page');

  const seen = page.waitForRequest('**/api/session/authenticator/seen');
  await page.getByRole('button', { name: 'Dismiss' }).press('Enter');
  expect((await seen).postDataJSON()).toEqual({ through: '2026-07-01T02:30:00Z' });
  await expect(page.getByText('2 wrong codes')).toBeHidden();
  await page.getByLabel('Code from the app').fill('123456');
  await page.getByLabel('Code from the app').press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'unlocked until' })).toBeVisible();
  await page.getByRole('button', { name: 'Lock now' }).press('Enter');
  await expect(page.getByText('Journals are locked.').first()).toBeVisible();
});
