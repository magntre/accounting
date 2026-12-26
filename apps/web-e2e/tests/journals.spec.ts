import { standInBooks } from './books.ts';
import { accessibilityFaults, expect, test } from './fixtures.ts';
import { journalChoices, journalDetail, journalList, locked } from './journals.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('a journal is found in the list and undone by keyboard after unlocking', async ({ page }) => {
  await page.clock.setFixedTime('2026-03-31T01:00:00Z');
  const session = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['journals.read', 'journals.undo'] };
  await page.route('**/api/session', (route) => route.fulfill({ json: session }));
  await standInBooks(page);
  let until: string | null = null;
  const sent: unknown[] = [];
  let undone = false;
  const detail = () => ({ ...journalDetail, journal: { ...journalDetail.journal, undo: undone ? 'booked' : null } });
  await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: { ...locked, unlockedUntil: until } }));
  await page.route('**/api/session/unlock', (route) => {
    sent.push(route.request().postDataJSON());
    until = '2026-03-31T01:15:00Z';
    return route.fulfill({ json: { unlockedUntil: until } });
  });
  await page.route('**/api/journals', (route) => route.fulfill({ json: { journals: journalList, next: null } }));
  await page.route('**/api/journals/choices?**', (route) => route.fulfill({ json: journalChoices }));
  await page.route(`**/api/journals/${journalDetail.journal.id}`, (route) => route.fulfill({ json: detail() }));
  await page.route(`**/api/journals/${journalDetail.journal.id}/undo`, (route) => {
    sent.push('undo');
    undone = true;
    return route.fulfill({ json: { journal: detail().journal } });
  });

  await page.goto('/settings/journals');
  await expect(page.getByText('Refused: the period is locked, up to 31 Jan 2026').filter({ visible: true })).toBeVisible();
  await page.getByRole('link', { name: 'Year end accrual' }).press('Enter');
  await page.getByRole('button', { name: 'Undo this journal' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo journal' })).toHaveCount(0);
  await page.getByLabel('Code', { exact: true }).fill('123456');
  await page.getByLabel('Code', { exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Undo journal' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Undo journal' }).press('Enter');
  await expect(page.getByText('Undone.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo this journal' })).toHaveCount(0);
  expect(sent).toEqual([{ code: '123456' }, 'undo']);
});

test.describe('writing', () => {
  test.use({ expectedProblems: [/^console: Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/] });

  test('a journal is written by keyboard, and nothing typed is lost when journals lock', async ({ page }) => {
    await page.clock.setFixedTime('2026-03-31T01:00:00Z');
    const session = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['journals.read', 'journals.book', 'journals.undo'] };
    await page.route('**/api/session', (route) => route.fulfill({ json: session }));
    await standInBooks(page);
    let until: string | null = null;
    let refused = false;
    await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: { ...locked, unlockedUntil: until } }));
    await page.route('**/api/session/unlock', (route) => {
      until = '2026-03-31T01:15:00Z';
      return route.fulfill({ json: { unlockedUntil: until } });
    });
    await page.route('**/api/journals/choices?**', (route) => route.fulfill({ json: journalChoices }));
    await page.route(`**/api/journals/${journalDetail.journal.id}`, (route) => route.fulfill({ json: journalDetail }));
    await page.route('**/api/journals?dryRun=true', (route) => {
      if (refused) return route.fulfill({ json: { date: '2026-03-31', tax: [] } });
      refused = true;
      until = null;
      return route.fulfill({ status: 403, json: { error: { code: 'locked', requestId: 'r-1' } } });
    });
    let posted: unknown;
    await page.route('**/api/journals', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { journals: journalList, next: null } });
      posted = route.request().postDataJSON();
      return route.fulfill({ json: { journal: journalDetail.journal } });
    });

    await page.goto('/settings/journals');
    await expect(page.getByText('Refused: the period is locked, up to 31 Jan 2026').filter({ visible: true })).toBeVisible();
    await page.getByRole('link', { name: 'Write a journal' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Unlock for 15 minutes' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check journal' })).toHaveCount(0);
    await page.getByLabel('Code', { exact: true }).fill('123456');
    await page.getByRole('button', { name: 'Unlock for 15 minutes' }).press('Enter');
    await expect(page.getByText('Journals are unlocked until 2:15 pm.')).toBeVisible();
    await page.getByLabel('Reason', { exact: true }).fill('Year end accrual');
    const first = page.getByRole('group', { name: 'Line 1' });
    const second = page.getByRole('group', { name: 'Line 2' });
    await first.getByLabel('Account').selectOption('4000');
    await first.getByLabel('Account').press('Tab');
    await expect(first.getByLabel('GST code')).toBeFocused();
    await first.getByLabel('GST code').selectOption('outside');
    await first.getByLabel('GST code').press('Tab');
    await page.keyboard.type('2,300.00');
    await expect(page.getByText('Credits are 2,300.00 short.')).toBeVisible();
    await second.getByLabel('Account').selectOption('8200');
    await second.getByLabel('GST code').selectOption('outside');
    await expect(second.getByLabel('Credit')).toHaveValue('2,300.00');
    await page.getByRole('button', { name: 'Check journal' }).press('Enter');
    await expect(page.getByText('Nothing you typed is lost')).toBeVisible();
    await expect(page.getByLabel('Code', { exact: true })).toBeFocused();
    await expect(first.getByLabel('Debit')).toHaveValue('2,300.00');
    await page.getByLabel('Code', { exact: true }).fill('654321');
    await page.getByLabel('Code', { exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Check journal' }).press('Enter');
    await expect(page.getByText('Nothing is booked yet.')).toBeVisible();
    expect(await accessibilityFaults(page)).toEqual([]);
    await page.getByRole('button', { name: 'Write journal' }).press('Enter');
    await expect(page.getByRole('heading', { name: 'Year end accrual' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo this journal' })).toBeVisible();
    expect(posted).toMatchObject({
      date: '2026-03-31',
      reason: 'Year end accrual',
      lines: [
        { account: '4000', side: 'debit', amount: '2300.00', tax: 'outside' },
        { account: '8200', side: 'credit', amount: '2300.00', tax: 'outside' },
      ],
    });
  });
});
