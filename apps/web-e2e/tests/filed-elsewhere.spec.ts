import { accessibilityFaults, expect, test } from './fixtures.ts';
import { standInTax } from './tax.ts';

test.use({ baseURL: 'https://accounting:8443' });

const owner = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['tax.returns.read', 'tax.returns.file'] };
const period = (start: string, end: string) => ({ start, end, due: end, entries: 4, gst: { amount: '31250', currency: 'NZD' } });
const recorded = [{ start: '2025-12-01', end: '2026-01-31' }, { start: '2025-10-01', end: '2025-11-30' }];
const choices = { recorded: [], periods: [period('2025-10-01', '2025-11-30'), period('2025-12-01', '2026-01-31')], next: { start: '2026-02-01', end: '2026-03-31', due: '2026-05-07' } };

test('periods filed elsewhere are recorded by keyboard, and pressing Enter twice does not do it', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-13T01:00:00Z');
  await page.route('**/api/session', (route) => route.fulfill({ json: owner }));
  await standInTax(page);
  const sent: unknown[] = [];
  await page.route('**/api/tax/filed-elsewhere', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: sent.length ? { periods: [], next: choices.next, recorded: [] } : choices });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { returns: [], next: choices.next } });
  });

  await page.goto('/tax/return');
  await expect(page.getByRole('button', { name: 'Record as filed there…' })).toBeDisabled();
  await page.getByLabel('Filed in the old system up to and including').selectOption('2026-01-31');
  await page.getByRole('button', { name: 'Record as filed there…' }).press('Enter');
  await expect(page.getByText('4 entries in these books, GST 312.50, fall in these periods.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Record as filed there…' })).toBeFocused();
  expect(sent).toEqual([]);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Record', exact: true }).press('Enter');
  await expect(page.getByText('Recorded: 2 returns filed in the old system')).toBeFocused();
  expect(sent).toEqual([{ through: '2026-01-31' }]);
});

test('taking recorded periods back is asked first, and pressing Enter twice does not do it', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-13T01:00:00Z');
  await page.route('**/api/session', (route) => route.fulfill({ json: owner }));
  await standInTax(page);
  const sent: unknown[] = [];
  await page.route('**/api/tax/filed-elsewhere', (route) => route.fulfill({ json: sent.length ? choices : { periods: [], next: choices.next, recorded } }));
  await page.route('**/api/tax/filed-elsewhere/take-back', (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { returns: [], next: choices.next } });
  });

  await page.goto('/tax/return');
  await page.getByLabel('Take back what was recorded, from the latest back to').selectOption('2025-11-30');
  await page.getByRole('button', { name: 'Take back…' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Take back…' })).toBeFocused();
  expect(sent).toEqual([]);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Take back', exact: true }).press('Enter');
  await expect(page.getByText('Taken back: 2 returns.')).toBeFocused();
  expect(sent).toEqual([{ from: '2025-11-30' }]);
});
