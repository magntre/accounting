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
