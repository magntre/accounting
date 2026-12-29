import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
});

test('an assistant is allowed by keyboard with only what is ticked, and ended from its list', async ({ page }) => {
  const wanted = { client: 'https://assistant.example/client.json', name: 'Helper', redirectHost: 'assistant.example', local: false, scopes: ['books.reports', 'books.bank', 'books.prepare'] };
  await page.route('**/api/assistants/requests/abc/details', (route) => route.fulfill({ json: wanted }));
  await page.route('**/api/assistants/requests/abc/allow', (route) => route.fulfill({ json: { redirect: 'https://accounting:8443/settings/assistants' } }));
  let connections = [{ id: 'cd'.repeat(32), client: wanted.client, user: 'Robin Vale', yours: true, levels: {}, scopes: ['books.reports'], allowed: '2026-07-01T02:30:00Z', ends: '2026-09-29T02:30:00Z' }];
  await page.route('**/api/assistants/connections', (route) => route.fulfill({ json: { address: null, connections } }));
  await page.route(`**/api/assistants/connections/${'cd'.repeat(32)}`, (route) => {
    connections = [];
    return route.fulfill({ status: 204 });
  });

  await page.goto('/assistants/allow/abc');
  await expect(page.getByLabel('Reports and the chart of accounts')).toBeChecked();
  await expect(page.getByLabel('Bank lines and the text on invoices and bills')).not.toBeChecked();
  await expect(page.getByLabel('Prepare bookings for you to confirm')).not.toBeChecked();
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  const allowed = page.waitForRequest('**/api/assistants/requests/abc/allow');
  await page.getByLabel('Code from your authenticator app').fill('123456');
  await page.getByLabel('Code from your authenticator app').press('Enter');
  expect((await allowed).postDataJSON()).toEqual({ code: '123456', ticked: ['books.reports'], levels: { 'books.reports': 1 } });

  await expect(page).toHaveURL('/settings/assistants');
  await page.getByRole('button', { name: 'End what assistant.example may read' }).press('Enter');
  await expect(page.getByText('No assistant is connected.')).toBeVisible();
  await expect(page.getByText('This server does not take new assistants.')).toBeVisible();
});

test('nothing ticked keeps the page, and Cancel leaves it', async ({ page }) => {
  const wanted = { client: 'https://assistant.example/client.json', name: 'Helper', redirectHost: 'assistant.example', local: false, scopes: ['books.reports'] };
  await page.route('**/api/assistants/requests/abc/details', (route) => route.fulfill({ json: wanted }));
  await page.route('**/api/assistants/requests/abc/cancel', (route) => route.fulfill({ json: { redirect: 'https://accounting:8443/settings/assistants' } }));
  await page.route('**/api/assistants/connections', (route) => route.fulfill({ json: { address: null, connections: [] } }));

  await page.goto('/assistants/allow/abc');
  await page.getByLabel('Reports and the chart of accounts').uncheck();
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByText('Tick what it may do, or press Cancel.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL('/settings/assistants');
});

test('the window for allowing more says when there is nothing more to allow', async ({ page }) => {
  const connection = { id: 'cd'.repeat(32), client: 'https://assistant.example/client.json', user: 'Robin Vale', yours: true, levels: {}, scopes: ['books.reports'], allowed: '2026-07-01T02:30:00Z', ends: '2026-09-29T02:30:00Z' };
  await page.route('**/api/assistants/connections', (route) => route.fulfill({ json: { address: null, connections: [connection] } }));

  await page.goto(`/assistants/more/${connection.id}`);
  await expect(page.getByText('There is nothing more to allow for this connection.')).toBeVisible();
});

test.describe('signed out', () => {
  test.use({ signsIn: true });

  test('sign-in is asked to come back to the request', async ({ page }) => {
    await page.route('**/api/session', (route) => route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } }));
    await page.route('**/api/signin', (route) => route.fulfill({ json: { redirect: 'https://accounting:8443/signin' } }));
    await page.goto('/assistants/allow/abc');
    await expect(page).toHaveURL('/signin?page=%2Fassistants%2Fallow%2Fabc');
    const begun = page.waitForRequest('**/api/signin');
    await page.getByRole('button', { name: 'Sign in with Test provider' }).click();
    expect((await begun).postDataJSON()).toEqual({ provider: 'test', page: '/assistants/allow/abc' });
  });
});
