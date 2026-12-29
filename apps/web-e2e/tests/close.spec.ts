import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const owner = { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland', permissions: ['books.closes.read', 'books.close'] };
const plan = {
  pending: 0,
  lines: [{ id: '1f0c0000-0000-4000-8000-000000000031', bankAccount: '1f0c0000-0000-4000-8000-000000000001', date: '2026-03-12', amount: '-4800', currency: 'NZD', description: 'HARBOUR HARDWARE 4471' }],
  lineCount: 1,
  drafts: [],
  draftCount: 0,
  unfiled: [],
};

test('the books are closed by keyboard after seeing what is left', async ({ page }) => {
  await page.clock.setFixedTime('2026-04-10T01:00:00Z');
  const session = { ...owner };
  await page.route('**/api/session', (route) => route.fulfill({ json: session }));
  let closed: string | null = null;
  const sent: unknown[] = [];
  const history = () => (closed ? [{ from: null, to: closed, by: 'Robin Vale', at: '2026-04-10T01:00:00Z' }] : []);
  await page.route('**/api/books/closes', (route) => {
    if (route.request().method() === 'POST') {
      sent.push(route.request().postDataJSON());
      closed = '2026-03-31';
      return route.fulfill({ json: { closedThrough: closed } });
    }
    return route.fulfill({ json: { closedThrough: closed, offer: closed ? null : '2026-02-28', history: history() } });
  });
  await page.route('**/api/books/closes/reopen', (route) => {
    sent.push(route.request().postDataJSON());
    closed = null;
    return route.fulfill({ json: { closedThrough: null } });
  });
  await page.route('**/api/books/closes/plan', (route) => route.fulfill({ json: plan }));

  await page.goto('/settings/close?through=2026-03-31');
  await expect(page.getByLabel('Close through')).toHaveValue('2026-03-31');
  await page.getByRole('button', { name: 'Look before closing' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Before closing through 31 Mar 2026' })).toBeFocused();
  await page.locator('summary').filter({ hasText: '1 bank line is not coded or left out' }).press('Enter');
  await expect(page.getByRole('link', { name: '12 Mar 2026 HARBOUR HARDWARE 4471' })).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByLabel('Code from your authenticator app').fill('123456');
  await page.getByLabel('Code from your authenticator app').press('Enter');
  await expect(page.getByText('The books are closed through 31 Mar 2026.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Closed through 31 Mar 2026' })).toBeVisible();
  await page.getByRole('button', { name: 'Reopen the books…' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Reopen the books' })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Reopen the books…' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByLabel('Code from your authenticator app').fill('654321');
  await page.getByLabel('Code from your authenticator app').press('Enter');
  await expect(page.getByRole('main').getByText('The books are open again, except for')).toBeVisible();
  expect(sent).toEqual([{ through: '2026-03-31', code: '123456' }, { through: null, code: '654321' }]);
  session.permissions = ['books.closes.read'];
  await page.reload();
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Look before closing|Reopen the books/ })).toHaveCount(0);
});

test('setting up an authenticator is offered only to someone who has none', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: owner }));
  await page.route('**/api/books/closes', (route) => route.fulfill({ json: { closedThrough: null, offer: '2026-02-28', history: [] } }));
  await page.goto('/settings/close');
  await expect(page.getByText('No authenticator yet?')).toBeVisible();
  await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: { setUp: true, enrolled: true, enrolWithoutCode: false, unlockedUntil: null, waitUntil: null, refusedCodes: null } }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Look before closing' })).toBeVisible();
  await expect(page.getByText('No authenticator yet?')).toHaveCount(0);
});
