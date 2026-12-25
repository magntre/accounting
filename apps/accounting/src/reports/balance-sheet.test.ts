import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalanceSheet } from '../../../../libs/api/src/routes.ts';
import { reportLines } from '../countries/nz/report-lines.ts';
import type { Database } from '../database/database.ts';
import { balanceSheet, buildBalanceSheet, type Balances } from './balance-sheet.ts';
import { balanceSheetCsv } from './export.ts';
import type { PlacedAccount } from './profit-and-loss.ts';
import type { Reads } from './trial-balance.ts';

const account = (code: string, type: string, role: string | null = null, reportLine: string | null = null) =>
  ({ id: code, code, name: `Account ${code}`, type, role, bank: false, reportLine, ledgerAccount: code }) as PlacedAccount;

const chart = [
  account('100', 'asset', 'bank'),
  account('200', 'asset', 'receivable'),
  account('300', 'asset', null, 'furniture'),
  account('800', 'liability', 'payable'),
  account('820', 'liability', 'tax'),
  account('825', 'liability', 'tax_pending'),
  account('900', 'equity'),
  account('970', 'equity'),
  account('400', 'income'),
  account('600', 'expense'),
];

const net = (balances: Record<string, bigint>, currency = 'NZD') =>
  new Map(Object.entries(balances).map(([code, amount]) => [`${code} ${currency}`, amount]));

const opening = {
  '100': 1000000n,
  '200': 230000n,
  '300': 300000n,
  '800': -57500n,
  '825': -22500n,
  '900': -10000n,
  '970': -1440000n,
};

const yearEnd = {
  '100': 4235500n,
  '200': 460000n,
  '300': 350000n,
  '800': -115000n,
  '820': -465500n,
  '825': -45000n,
  '900': -10000n,
  '970': -1440000n,
  '400': -8000000n,
  '600': 5030000n,
};

const sheet = (current: Balances, earlier: Balances | null = null) =>
  buildBalanceSheet(chart, reportLines, 'NZD', current, earlier);

const amounts = (report: Pick<BalanceSheet, 'sections'>) =>
  Object.fromEntries(report.sections.map(({ key, amount }) => [key, amount.amount]));

const lines = (report: Pick<BalanceSheet, 'sections'>) =>
  report.sections.flatMap((section) => section.lines.map((line) => [line.key, line.amount.amount]));

test("the plan's worked example to the cent, beside the year before", () => {
  const report = sheet({ at: net(yearEnd), yearBefore: net(opening) }, { at: net(opening), yearBefore: net({}) });
  assert.deepEqual(amounts(report), { assets: '5045500', liabilities: '625500', equity: '4420000' });
  assert.equal(report.difference.amount.amount, '0');
  assert.equal(report.difference.earlier?.amount, '0');
  assert.deepEqual(lines(report), [
    ['receivables', '460000'],
    ['bank', '4235500'],
    ['furniture', '350000'],
    ['payables', '115000'],
    ['tax_payable', '510500'],
    ['equity', '1450000'],
    ['year_earnings', '2970000'],
  ]);
  assert.deepEqual(
    report.sections.map(({ earlier }) => earlier?.amount),
    ['1530000', '80000', '1450000'],
  );
  assert.equal(report.sections[0].change?.amount, '3515500');
});

test("earlier years' profit is retained and this year's is its own line", () => {
  const before = { '400': -500000n, '600': 200000n };
  const report = sheet({ at: net({ '100': 450000n, '400': -900000n, '600': 450000n }), yearBefore: net(before) });
  assert.deepEqual(lines(report), [
    ['bank', '450000'],
    ['retained_earnings', '300000'],
    ['year_earnings', '150000'],
  ]);
  assert.equal(report.difference.amount.amount, '0');
});

test('with no balance date the earnings are one line', () => {
  const report = sheet({ at: net({ '100': 700n, '400': -900n, '600': 200n }), yearBefore: null });
  assert.deepEqual(lines(report), [
    ['bank', '700'],
    ['earnings', '700'],
  ]);
});

test('a balance that turns shows on the other side, each column by its own sign', () => {
  const turned = { '100': -5000n, '820': 3000n, '900': 2000n };
  const report = sheet({ at: net(turned), yearBefore: net({}) }, { at: net({ '100': 8000n, '900': -8000n }), yearBefore: net({}) });
  assert.deepEqual(
    report.sections.map(({ lines: held }) => held.map(({ key, amount, earlier }) => [key, amount.amount, earlier?.amount])),
    [
      [
        ['bank', '0', '8000'],
        ['tax_refundable', '3000', '0'],
      ],
      [['current_loans', '5000', '0']],
      [['equity', '-2000', '8000']],
    ],
  );
  assert.equal(report.difference.amount.amount, '0');
});

test('a difference is shown, and a foreign balance is listed and left out', () => {
  const at = new Map([...net({ '100': 1000n, '900': -600n }), ...net({ '200': 250n }, 'USD')]);
  const report = sheet({ at, yearBefore: null });
  assert.equal(report.difference.amount.amount, '400');
  assert.deepEqual(
    report.unconverted.map(({ code, currency, debit }) => [code, currency, debit?.amount]),
    [['200', 'USD', '250']],
  );
  const csv = balanceSheetCsv({
    ...report,
    date: '2028-03-31',
    comparedWith: null,
    currency: 'NZD',
    decimals: 2,
    oneMoment: true,
    final: false,
    changedWhileReading: false,
    unsettled: { count: 0, postings: [] },
  });
  assert.match(csv, /^section,line,box,code,name,currency,amount,previous balance date,change,note\r\n/);
  assert.match(csv, /\r\n,,,,Assets less liabilities and equity,NZD,4\.00,,,not final: the period is not locked\r\n/);
  assert.match(csv, /\r\nnot converted,,,200,Account 200,USD,2\.50,/);
});

const march = { startsOn: '2000-01-01', balanceMonth: 3 };

function books(history: object[], opened?: string) {
  const answers: [RegExp, object[]][] = [
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, history],
    [/^SELECT r\.id/, []],
    [/^SELECT p\.posting_date/, opened ? [{ date: opened, profit: false }] : []],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT a\.id, a\.code/, chart],
    [/^SELECT external_id/, []],
  ];
  const query = async (text: string) => ({ rows: answers.find(([asked]) => asked.test(text))![1] });
  return { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
}

const ledger = (rows: (date: string) => [string, string][], locked: string) =>
  ({
    getTrialBalance: async (_: string, __: string, date: string) => ({
      rows: rows(date).map(([code, debits]) => ({ account_id: code, external_id: code, currency: 'NZD', debits, credits: '0' })),
      final: date <= locked,
      locked_through: locked,
    }),
  }) as unknown as Reads;

async function asked(date: string, { compare = true, history = [march] as object[], opened = '', locked = '' } = {}) {
  const read = ledger((day) => [['100', day.replaceAll('-', '')]], locked);
  const found = await balanceSheet(books(history, opened || undefined), read, 'tenant', { date, compare });
  assert.ok(!('refused' in found), JSON.stringify(found));
  return found;
}

test('the comparison is the balance date before the year, when asked for and within the books', async () => {
  const beside = await asked('2027-05-31');
  assert.equal(beside.comparedWith, '2027-03-31');
  assert.equal(beside.sections[0].amount.amount, '20270531');
  assert.equal(beside.sections[0].earlier?.amount, '20270331');
  assert.equal((await asked('2027-05-31', { opened: '2027-03-31' })).comparedWith, '2027-03-31');
  for (const without of [{ compare: false }, { opened: '2027-04-01' }, { history: [] }]) {
    const alone = await asked('2027-05-31', without);
    assert.deepEqual([alone.comparedWith, alone.sections[0].earlier], [null, null]);
  }
});

test('a date before the opening date is refused', async () => {
  const found = await balanceSheet(books([march], '2027-04-01'), ledger(() => [], ''), 'tenant', {
    date: '2027-03-31',
    compare: false,
  });
  assert.equal('refused' in found && found.refused[0].code, 'before_opening');
});

test('the sheet is final when its date is locked, and says when the books changed under it', async () => {
  assert.equal((await asked('2027-05-31', { locked: '2027-05-31' })).final, true);
  const open = await asked('2027-05-31', { locked: '2027-03-31' });
  assert.deepEqual([open.final, open.changedWhileReading, open.oneMoment], [false, false, true]);

  let reads = 0;
  const moving = ledger(() => [['400', String((reads += 1))]], '');
  const changed = await balanceSheet(books([march]), moving, 'tenant', { date: '2027-05-31', compare: false });
  assert.equal('changedWhileReading' in changed && changed.changedWhileReading, true);
});
