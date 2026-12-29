import type { DocumentRow } from '../../../libs/api/src/routes.ts';
import { newest, standIn } from './bank.ts';
import { standInBooks } from './books.ts';
import { standInReports } from './reports.ts';
import { standInTax } from './tax.ts';
import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery and Cabinet Makers Limited', country: 'NZ', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standIn(page);
  await standInBooks(page);
  await standInReports(page);
  await standInTax(page);
  const van = { id: 'v', name: 'Delivery van', account: { code: '1500', name: 'Vehicles' }, accumulated: { code: '1510', name: 'Vehicle depreciation' }, building: false, bought: '2023-06-02', available: '2023-06-05', cost: { amount: '4200000', currency: 'NZD' }, method: 'diminishing_value', rate: '30', start: { at: '2025-03-31', taxValue: { amount: '2058000', currency: 'NZD' }, boostToDate: { amount: '0', currency: 'NZD' } } };
  await page.route('**/api/assets', (route) => route.fulfill({ json: { assets: [van] } }));
  const enrolled = { setUp: true, enrolled: true, enrolWithoutCode: false, unlockedUntil: null, waitUntil: null, refusedCodes: null };
  const refused = { posting: 'p', step: 'journal', key: 'invoice:1', date: '2026-02-20', what: 'Journal: Move bond to prepayments', amounts: [{ total: { amount: '23000', currency: 'NZD' }, decimals: 2 }], state: 'refused', reason: 'The period is closed through 28 Feb 2026.', action: 'Book it again, or mark it as dealt with if it is already entered.', canDeal: true };
  const unpaid = { posting: 'q', step: 'payment', key: 'payment:1', date: '2026-02-21', what: 'Payment for invoice INV-1042, Harbour Cafe', amounts: [{ total: { amount: '34500', currency: 'NZD' }, decimals: 2 }], state: 'refused', reason: 'The period is closed through 28 Feb 2026.', action: 'Try to book it.' };
  const refusedBill = { posting: 'r', step: 'bill', bill: 'b', key: 'bill:1', date: '2026-02-22', what: 'Bill S-88, Harbour Hardware', amounts: [{ total: { amount: '57500', currency: 'NZD' }, decimals: 2 }], state: 'refused', reason: 'The period is closed through 28 Feb 2026.', action: 'Book it again, or void the bill if it should not be in the books.' };
  const rounding = { posting: 's', step: 'rounding', key: 'return:1', date: '2026-02-28', what: 'GST return, 1 Aug 2025 to 31 Jan 2026', amounts: [{ total: { amount: '1', currency: 'NZD' }, decimals: 2 }], state: 'refused', reason: 'The period is closed through 28 Feb 2026.', action: 'Book it again.' };
  const payRun = { posting: 't', step: 'pay_run', key: 'pay_run:1', date: '2026-02-27', what: 'Pay run paid 27 Feb 2026, for 9 Feb 2026 to 22 Feb 2026, correction', payRun: '2026-09', amounts: [{ total: { amount: '412000', currency: 'NZD' }, decimals: 2 }], state: 'refused', reason: 'The period is closed through 28 Feb 2026.', action: 'Book it again.' };
  const paidOther = { posting: 'u', key: 'acc:paid/b/1', date: '2026-02-19', what: 'Payment of bill HH-204, Harbour Hardware', amounts: [{ total: { amount: '23000', currency: 'NZD' }, decimals: 2 }], state: 'refused', reason: 'The period is closed through 28 Feb 2026.', action: 'Record the payment on the bill again if it is still missing. Then mark this line as dealt with.', canDeal: true };
  await page.route('**/api/postings/refused', (route) => route.fulfill({ json: { total: 6, bookings: [paidOther, refused, unpaid, refusedBill, rounding, payRun] } }));
  const paid = (amount: string) => ({ amount, currency: 'NZD' });
  const run = { id: '2026-09', payDate: '2026-02-27', period: { from: '2026-02-09', to: '2026-02-22' }, correction: true, tellingTotal: null, state: 'booked', cost: paid('1242000'), decimals: 2 };
  const earlier = { id: '2026-09-draft', payDate: '2026-02-27', period: run.period, correction: false, tellingTotal: null };
  await page.route('**/api/payroll/runs', (route) => route.fulfill({ json: { total: 2, runs: [run, { ...run, ...earlier, state: 'reversed' }] } }));
  const total = (role: string, amount: string, dueDate: string | null = null) => ({ role, amount: paid(amount), dueDate });
  const totals = [total('wages', '1200000'), total('employer_retirement', '42000'), total('tax_payable', '231000', '2026-03-20'), total('employer_contribution_tax_payable', '7350', '2026-03-20'), total('retirement_payable', '70650', '2026-03-20'), total('net_pay_payable', '933000', '2026-02-27')];
  const side = (code: string, name: string, on: 'debit' | 'credit', amount: string) => ({ code, name, side: on, amount: paid(amount) });
  const entry = [side('5300', 'Wages and salaries', 'debit', '1200000'), side('5310', 'KiwiSaver employer contributions', 'debit', '42000'), side('2300', 'PAYE owed to Inland Revenue', 'credit', '238350'), side('2310', 'KiwiSaver owed', 'credit', '70650'), side('2320', 'Wages owed', 'credit', '933000')];
  await page.route('**/api/payroll/runs/2026-09', (route) => route.fulfill({ json: { ...run, bookedDate: '2026-02-27', reversedDate: null, lines: totals, entry, replaces: earlier, replacedBy: [] } }));
  await page.route('**/api/session/authenticator', (route) => route.fulfill({ json: enrolled }));
  const words = { approved: 'Inland Revenue has approved this balance date.', ask: 'Ask Inland Revenue before you file with it.', joined: 'Inland Revenue may join two years in one return, so you may need the figures of both.' };
  await page.route('**/api/balance-date', (route) => route.fulfill({ json: { month: 3, first: false, ends: ['2026-03-31', '2027-03-31'], lastEnd: '2026-03-31', usual: 3, words, last: { from: '2025-04-01', was: 6, withPeriods: false }, unapproved: true } }));
  await page.route('**/api/balance-date/plan', (route) => route.fulfill({ json: { from: '2026-04-01', year: { from: '2026-04-01', to: '2026-06-30' } } }));
  const money = (amount: string) => ({ amount, currency: 'NZD' });
  const owed: DocumentRow = { id: 'a', number: 'INV-1042', party: 'Harbour Cafe', date: '2026-07-01', dueDate: '2026-07-20', sent: false, currency: 'NZD', decimals: 2, total: money('23000'), paid: money('0'), credited: money('0'), owing: money('23000'), notBooked: money('11500') };
  const contact = { id: 'a', name: 'Harbour Cafe', email: 'accounts@harbour.example', fromSender: false };
  const long = { id: 'b', name: 'The Northern Waterfront Refrigeration and Commercial Kitchen Fitting Company of Aotearoa Limited', email: '', fromSender: true };
  await page.route('**/api/contacts', (route) => route.fulfill({ json: { contacts: [contact, long], next: 'b' } }));
  const open = { id: 'i', number: 'INV-0042', party: contact.name, date: '2026-01-05', dueDate: '2026-02-20', currency: 'NZD', decimals: 2, sent: false, total: { amount: '138000', currency: 'NZD' }, credited: { amount: '0', currency: 'NZD' }, paid: { amount: '0', currency: 'NZD' }, owing: { amount: '138000', currency: 'NZD' }, notBooked: { amount: '0', currency: 'NZD' } };
  const detail = { ...contact, name: 'HarbourCafeAndWaterfrontCateringCompanyOfAotearoa', country: 'NZ', addressLines: ['12 Wharf Road', 'Napier 4110'], taxNumber: 'TAX-0001', changedAt: '2026-01-02T03:04:05.000Z', sales: [open], purchases: [], more: false };
  await page.route('**/api/contacts/a', (route) => route.fulfill({ json: detail }));
  await page.route('**/api/sales/invoices', (route) => route.fulfill({ json: { documents: [owed], next: null } }));
  const lines = [{ description: 'Catering for the winter opening, and the glassware that was hired with it', quantity: null, unitPrice: null, account: { code: '4000', name: 'Sales' }, taxCode: 'standard_sale', net: money('20000'), tax: money('3000'), gross: money('23000') }];
  const payments = [{ date: '2026-07-22', amount: money('11500'), from: 'bank', booked: 'not_booked', bankLine: { id: 'l', account: '1000', date: '2026-07-21' }, refusal: 'The period is closed' }];
  const reached = { email: 'accounts@harbour.example', country: 'NZ', addressLines: ['1 Quay Street', 'Harbourtown'], taxNumber: '' };
  await page.route('**/api/sales/invoices/a', (route) => route.fulfill({ json: { ...owed, contact: reached, reference: null, note: null, net: money('20000'), tax: money('3000'), lines, payments, credits: [], booking: { state: 'none', refusal: null }, voided: null, history: [], actions: [] } }));
});

test.beforeEach(async ({ page }) => {
  const connection = { id: 'ab'.repeat(32), client: 'https://assistant.example/oauth/client.json', user: 'Robin Vale', yours: true, levels: {}, scopes: ['books.reports', 'books.bank', 'books.prepare'], allowed: '2026-07-01T02:30:00Z', ends: '2026-09-29T02:30:00Z' };
  await page.route('**/api/assistants/connections', (route) => route.fulfill({ json: { address: 'https://books.example/api/mcp', connections: [connection] } }));
  const wanted = { client: connection.client, name: 'Kitchen Table Assistant', redirectHost: 'localhost:8765', local: true, scopes: ['books.reports', 'books.bank', 'books.prepare'] };
  await page.route('**/api/assistants/requests/abc/details', (route) => route.fulfill({ json: wanted }));
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const line = { id: 'l', account: 'Everyday account', date: '2026-07-14', amount: nzd('-48920'), decimals: 2, description: 'HARBOUR HARDWARE 4471' };
  const coding = {
    ...{ plan: 'a'.repeat(64), date: line.date, amount: line.amount, rate: null, paid: [], warnings: [], hints: [], note: 'Timber for the winter job' },
    contact: { id: null, name: 'Harbour Hardware' },
    entry: [
      { code: '5100', name: 'Materials', side: 'debit', amount: nzd('42539') },
      { code: '2200', name: 'GST', side: 'debit', amount: nzd('6381') },
      { code: '1000', name: 'Everyday account', side: 'credit', amount: nzd('48920') },
    ],
    tax: [{ row: 1, code: 'standard_purchase', net: nzd('42539'), tax: nzd('6381'), gross: nzd('48920') }],
  };
  const waiting = { id: 'p', plan: coding.plan, assistant: connection.client, expires: '2026-07-21T00:00:00.000Z', line, coding, problems: [] };
  const overtaken = { ...waiting, id: 'q', line: { ...line, description: 'Paper shop 114', amount: nzd('-11500') }, coding: null, problems: [{ code: 'coded' }] };
  const usd = { amount: '-10000', currency: 'USD' };
  const other = { ...line, id: 'm', date: '2026-07-15', amount: nzd('16500'), description: 'FROM DOLLARS' };
  const plan = { plan: 'c'.repeat(64), date: other.date, home: 'NZD', sold: { ...usd, amount: '10000' }, bought: other.amount, rate: null, entry: coding.entry };
  const moving = { ...waiting, id: 'r', coding: null, conversion: { other, plan }, line: { ...line, id: 'n', account: 'US dollar account', amount: usd, description: 'TO EVERYDAY' } };
  await page.route('**/api/proposals', (route) => route.fulfill({ json: { proposals: [waiting, overtaken, moving] } }));
  const opened = [{ code: '1000', side: 'debit', amount: { amount: '1250000', currency: 'NZD' } }];
  await page.route('**/api/opening/correction', (route) => route.fulfill({ json: { date: '2026-03-31', replaces: 'first', rows: opened } }));
});

for (const [name, path, heading, value] of [
  ['overview', '/overview/summary', 'Summary', 'Bank lines to code'],
  ['overview-refused', '/overview/refused', 'Refused bookings', 'The period is closed'],
  ['pay-runs', '/purchases/pay-runs', 'Pay runs', 'For 9 Feb 2026 to 22 Feb 2026, correction'],
  ['pay-run', '/purchases/pay-runs/2026-09', 'Pay run paid 27 Feb 2026, for 9 Feb 2026 to 22 Feb 2026, correction', 'The entry in the books'],
  ['bank-lines', '/bank/lines?show=all', 'Lines to code', 'HARBOUR HARDWARE 4471'],
  ['sales-invoices', '/sales/invoices', 'Invoices', 'Harbour Cafe'],
  ['sales-invoice', '/sales/invoices/a', 'Invoice INV-1042 Harbour Cafe', 'Still owed to you'],
  ['contacts', '/sales/contacts', 'Contacts', 'Harbour Cafe'],
  ['contact', '/sales/contacts/a', 'HarbourCafeAndWaterfrontCateringCompanyOfAotearoa', 'INV-0042'],
  ['bank-waiting', '/bank/waiting', 'Waiting for you', 'Prepared by assistant.example'],
  ['bank-accounts', '/bank/accounts', 'Bank accounts', 'Everyday account'],
  ['settings-business', '/settings/business', 'Your business', 'Time zone'],
  ['settings-chart', '/settings/chart', 'Chart of accounts', 'Everyday account'],
  ['account', '/account', 'Your account', 'Journals are'],
  ['settings-assets', '/settings/assets', 'Fixed assets', 'Delivery van'],
  ['settings-opening', '/settings/opening', 'Opening balances', 'Everyday account'],
  ['settings-opening-correct', '/settings/opening/correct', 'Correct the opening balances', 'Everyday account'],
  ['settings-gst', '/settings/gst', 'GST', 'If you are registered and do not say so here, GST is missing from every return.'],
  ['settings-assistants', '/settings/assistants', 'Assistants', 'assistant.example'],
  ['assistant-allow', '/assistants/allow/abc', 'Allow an assistant?', 'Kitchen Table Assistant'],
  ['reports-trial-balance', '/reports/trial-balance', 'Trial balance', 'Everyday account'],
  ['reports-balance-sheet', '/reports/balance-sheet?date=2026-03-31&compare=true', 'Balance sheet', 'Everyday account'],
  ['reports-profit', '/reports/profit?from=2025-04-01&to=2026-03-31&compare=true', 'Profit and loss', 'Consulting fees'],
  ['reports-bank-reconciliation', '/reports/bank-reconciliation?date=2026-03-31&statement=125300', 'Bank reconciliation', 'TRANSFER TO SAVINGS'],
  ['reports-currency-position', '/reports/currency-position?date=2026-03-31', 'Currency position', 'US dollar account'],
  ['reports-account-lines', '/reports/account-lines?account=1000&to=2026-03-31', 'Account lines', 'Opening balances'],
  ['reports-compare', '/reports/compare', 'Compare with your old system', 'Trial balance to the end of'],
  ['tax-return', '/tax/return', 'GST return', 'To pay: 1,475.96 NZD'],
  ['tax-account', '/tax/account?date=2026-03-31', 'GST account check', '125.00 NZD to pay to Inland Revenue.'],
  ['not-found', '/nowhere', 'Page not found', 'Go to the overview'],
] as const) {
  test(`${name} passes axe and fits the window in every look`, async ({ page }) => {
    await page.goto(path);
    const shown = async () => {
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await expect(page.getByText(value).first()).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
    };
    await shown();
    if (name === 'settings-business') {
      await page.getByRole('combobox', { name: 'Year ends on' }).selectOption('6');
      await expect(page.getByText('The year after that is short')).toBeVisible();
    }
    if (name === 'overview-refused') await expect(page.getByRole('button', { name: 'Mark as dealt with' })).toHaveCount(2);
    if (name === 'overview-refused') await expect(page.getByRole('listitem').filter({ has: page.getByRole('form', { name: 'Unlock journals' }) })).toContainText('Move bond to prepayments');
    if (name === 'overview-refused') await expect(page.getByRole('link', { name: 'Open the pay run' })).toHaveAttribute('href', '/purchases/pay-runs/2026-09');
    await page.evaluate(() => document.fonts.ready);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const picture = async (look: string) => {
      if (!process.env['CI']) await page.screenshot({ path: `/results/shots/${name}-${look}.png`, animations: 'disabled' });
    };

    const faults: Record<string, string[]> = {};
    const check = async (look: string) => {
      await shown();
      const wider = await overflow();
      faults[look] = [...(await accessibilityFaults(page)), ...(wider ? [`${wider} px wider than the window`] : [])];
      await picture(look);
    };

    await check('laptop-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await check('laptop-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 800, height: 800 });
    await check('narrow-light');
    await page.setViewportSize({ width: 390, height: 844 });
    await check('phone-light');
    expect(faults).toEqual({ 'laptop-light': [], 'laptop-dark': [], 'narrow-light': [], 'phone-light': [] });
  });
}

test('a row of what waits opens the lines of its account', async ({ page }) => {
  const interest = { ...newest[1], description: 'Interest paid' };
  const bankAccounts = [{ id: '1010', label: 'Savings account', toCode: 1, held: 0 }];
  await page.route('**/api/menu/figures', (route) => route.fulfill({ json: { bankAccounts, draftBills: 2 } }));
  await page.route(/\/api\/bank\/accounts\/1010\/lines\?open=true$/, (route) => route.fulfill({ json: { lines: [interest], next: null, open: 1, held: 0, newer: false } }));
  const side = (owing: string, overdue: string) => ({ totals: [{ currency: 'NZD', decimals: 2, owing: { amount: owing, currency: 'NZD' }, count: 2, overdue: { amount: overdue, currency: 'NZD' }, overdueCount: 1 }] });
  await page.route('**/api/reports/owed/summary', (route) => route.fulfill({ json: { date: '2026-09-12', receivable: side('1478500', '322000'), payable: side('126500', '11500') } }));
  await page.goto('/overview/summary');
  await expect(page.getByRole('banner')).toContainText('Kowhai Joinery and Cabinet Makers Limited');
  await expect(page.getByRole('region', { name: 'In the bank' })).toContainText(/Savings account\s*5,000\.00/);
  await expect(page.getByRole('region', { name: 'Profit and loss' })).toContainText(/Net profit\s*1,260,300\.00/);
  await expect(page.getByRole('region', { name: 'Owed to you' })).toContainText(/3,220\.00 overdue on 1 invoice\s*14,785\.00/);
  await expect(page.getByRole('region', { name: 'Owed by you' })).toContainText(/115\.00 overdue on 1 bill\s*1,265\.00/);
  await expect(page.getByRole('link', { name: 'Draft bills to approve' })).toHaveAttribute('href', '/purchases/bills?show=drafts');
  await page.getByRole('link', { name: 'Bank line to code' }).click();
  await expect(page.getByText('Interest paid')).toBeVisible();
});
