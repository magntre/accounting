import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://payroll:8443', signsIn: true });

test('hours are entered and approved, and a pay run of them is calculated', async ({ page }) => {
  const served = await page.goto('/signin');
  expect(served?.headers()['content-security-policy']).not.toContain('frame-src');
  await page.getByRole('button', { name: 'Sign in with Test provider' }).click();
  await expect(page.getByRole('heading', { name: 'Hours' })).toBeVisible();

  await page.goto('/?day=2026-08-03');
  await page.getByRole('button', { name: 'Enter Aroha Example, 3 Aug' }).click();
  await page.getByLabel('Ordinary hours').fill('8');
  await page.getByRole('button', { name: 'Save' }).click();
  const change = page.getByRole('button', { name: 'Change Aroha Example, 3 Aug' });
  await expect(change).toBeFocused();
  await change.click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(change).toBeFocused();
  await page.getByRole('link', { name: 'Leave' }).click();
  const add = page.getByRole('button', { name: 'Add leave' });
  await add.click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(add).toBeFocused();
  await page.goto('/?day=2026-08-03');
  await page.getByRole('button', { name: 'Approve 1 waiting' }).click();
  await expect(page.getByRole('cell', { name: /^8(\.00)? Approved/i }).first()).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);

  await page.getByRole('link', { name: 'Pay runs' }).click();
  await page.getByRole('button', { name: 'Calculate a run' }).click();
  await page.getByLabel('First day of the period').fill('2026-08-03');
  await page.getByLabel('Pay date').fill('2026-08-12');
  await page.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Aroha Example' })).toBeVisible();
  await expect(page.getByRole('row', { name: 'Gross pay' }).getByRole('cell')).toHaveText('$240.00');
  await expect(page.getByText('pay date 12 Aug').first()).toBeVisible();
  await expect(page.getByText('Not final: do not give this out. This run is not approved.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Calculate again' })).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);

  await page.getByRole('checkbox', { name: /^Aroha Example .* did not work on / }).check();
  await page.getByRole('button', { name: 'Approve this run' }).click();
  await page.getByRole('button', { name: 'Calculate a correction' }).click();
  await expect(page.getByRole('dialog')).toContainText('The approved run stands until you approve the correction.');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Calculate a correction' })).toBeVisible();
  await page.getByRole('link', { name: 'All pay runs' }).click();
  await expect(page.getByRole('cell', { name: 'Approved' })).toBeVisible();

  await page.getByRole('link', { name: 'People' }).click();
  await page.getByRole('link', { name: 'Aroha Example' }).click();
  await expect(page.getByRole('heading', { name: 'Aroha Example' })).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
});
