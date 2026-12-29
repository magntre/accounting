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
  let tries = 0;
  const detail = () => {
    const undoRefusal = tries === 1 ? 'PERIOD_LOCKED through 2026-03-31' : null;
    return { ...journalDetail, journal: { ...journalDetail.journal, undo: tries > 1 ? 'booked' : null, undoRefusal } };
  };
  await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: { ...locked, unlockedUntil: until } }));
  await page.route('**/api/session/unlock', (route) => {
    sent.push(route.request().postDataJSON());
    until = '2026-03-31T01:15:00Z';
    return route.fulfill({ json: { unlockedUntil: until } });
  });
  await page.route('**/api/journals', (route) => route.fulfill({ json: { journals: journalList, next: null } }));
  await page.route('**/api/journals/choices?**', (route) => route.fulfill({ json: journalChoices }));
  await page.route(`**/api/journals/${journalDetail.journal.id}`, (route) => route.fulfill({ json: detail() }));
  await page.route(/\/undo(\?.*)?$/, (route) => {
    if (route.request().url().endsWith('?dryRun=true')) return route.fulfill({ json: {} });
    sent.push('undo');
    tries += 1;
    return route.fulfill({ json: { journal: detail().journal } });
  });

  await page.goto('/settings/journals');
  await expect(page.getByText('Refused: the period is closed, up to 31 Jan 2026').filter({ visible: true })).toBeVisible();
  await page.getByRole('link', { name: 'Year end accrual' }).press('Enter');
  await page.getByRole('button', { name: 'Undo this journal' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo journal' })).toHaveCount(0);
  await page.getByLabel('Code', { exact: true }).fill('123456');
  await page.getByLabel('Code', { exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Undo journal' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Undo journal' }).press('Enter');
  await expect(page.getByText('The books did not take the reversal (the period is closed, up to 31 Mar 2026)')).toBeVisible();
  await page.getByRole('button', { name: 'Undo this journal' }).press('Enter');
  await page.getByRole('button', { name: 'Undo journal' }).press('Enter');
  await expect(page.getByText('Undone.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo this journal' })).toHaveCount(0);
  expect(sent).toEqual([{ code: '123456' }, 'undo', 'undo']);
});


test('a journal is written by keyboard, and nothing typed is lost when journals lock', async ({ page }) => {
  await page.clock.install({ time: '2026-03-31T01:00:00Z' });
  const session = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['journals.read', 'journals.book', 'journals.undo'] };
  await page.route('**/api/session', (route) => route.fulfill({ json: session }));
  await standInBooks(page);
  let until: string | null = null;
  await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: { ...locked, unlockedUntil: until } }));
  await page.route('**/api/session/unlock', (route) => {
    until = '2026-03-31T01:15:00Z';
    return route.fulfill({ json: { unlockedUntil: until } });
  });
  await page.route('**/api/journals/choices?**', (route) => route.fulfill({ json: journalChoices }));
  await page.route(`**/api/journals/${journalDetail.journal.id}`, (route) => route.fulfill({ json: journalDetail }));
  await page.route('**/api/journals?dryRun=true', (route) => route.fulfill({ json: { date: '2026-03-31', tax: [] } }));
  let posted: unknown;
  await page.route('**/api/journals', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { journals: journalList, next: null } });
    posted = route.request().postDataJSON();
    return route.fulfill({ json: { journal: journalDetail.journal } });
  });

  await page.goto('/settings/journals');
  await expect(page.getByText('Refused: the period is closed, up to 31 Jan 2026').filter({ visible: true })).toBeVisible();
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
  until = null;
  await page.clock.fastForward('16:00');
  await expect(page.getByText('Journals are locked.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check journal' })).toHaveCount(0);
  await expect(page.getByLabel('Reason', { exact: true })).toHaveValue('Year end accrual');
  await expect(first.getByLabel('Debit')).toHaveValue('2,300.00');
  await page.getByLabel('Code', { exact: true }).fill('654321');
  await page.getByLabel('Code', { exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Check journal' }).press('Enter');
  await expect(page.getByRole('main').getByText('Nothing is booked yet.')).toBeVisible();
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

test('a journal for a locked day is written and undone on the first open day, named on the button', async ({ page }) => {
  await page.clock.setFixedTime('2026-04-20T01:00:00Z');
  const session = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['journals.read', 'journals.book', 'journals.undo'] };
  await page.route('**/api/session', (route) => route.fulfill({ json: session }));
  await standInBooks(page);
  await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: { ...locked, unlockedUntil: '2026-04-20T01:15:00Z' } }));
  await page.route('**/api/journals/choices?**', (route) => route.fulfill({ json: journalChoices }));
  await page.route(`**/api/journals/${journalDetail.journal.id}`, (route) => route.fulfill({ json: journalDetail }));
  const sent: string[] = [];
  const moved = {
    bookedOn: '2026-04-01',
    years: { counts: '2027-03-31', not: '2026-03-31' },
    gst: { periodEnd: '2026-03-31', filed: true },
  };
  const saved = { journal: journalDetail.journal };
  const undone = { bookedOn: moved.bookedOn, years: moved.years };
  const late = (address: string, plan: object) => {
    const { search } = new URL(address);
    sent.push(search);
    return { json: search.startsWith('?dryRun') ? plan : saved };
  };
  await page.route(/\/api\/journals(\?.*)?$/, (route) => route.fulfill(late(route.request().url(), { date: '2026-03-28', tax: [], moved })));
  await page.route(/\/undo(\?.*)?$/, (route) => route.fulfill(late(route.request().url(), { moved: undone })));

  await page.goto('/settings/journals/new');
  await page.getByLabel('Date', { exact: true }).fill('2026-03-28');
  await page.getByLabel('Reason', { exact: true }).fill('Found after the lock');
  const first = page.getByRole('group', { name: 'Line 1' });
  const second = page.getByRole('group', { name: 'Line 2' });
  await first.getByLabel('Account').selectOption('4000');
  await first.getByLabel('GST code').selectOption('standard_purchase');
  await first.getByLabel('Debit').fill('2,300.00');
  await second.getByLabel('Account').selectOption('8200');
  await second.getByLabel('GST code').selectOption('outside');
  await page.getByRole('button', { name: 'Check journal' }).press('Enter');
  await expect(page.getByText('it is booked on 1 Apr 2026, the first day that is open.')).toBeVisible();
  await expect(page.getByRole('main').getByText('not in the year to 31 Mar 2026')).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.screenshot({ path: '/results/pictures/1-write-late.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Book on 1 Apr 2026' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Year end accrual' })).toBeVisible();

  await page.getByRole('button', { name: 'Undo this journal' }).press('Enter');
  await page.getByRole('button', { name: 'Undo journal' }).press('Enter');
  await expect(page.getByText('so the undo is booked on 1 Apr 2026')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.screenshot({ path: '/results/pictures/2-undo-late.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '/results/pictures/3-undo-late-phone.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Undo, booked on 1 Apr 2026' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Undo this journal' })).toBeVisible();
  expect(sent).toEqual([
    '?dryRun=true',
    '?bookOn=2026-04-01',
    '?dryRun=true',
    '?bookOn=2026-04-01',
  ]);
});
