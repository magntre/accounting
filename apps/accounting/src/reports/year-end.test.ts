import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalanceSheet, ProfitAndLoss, YearEnd } from '../../../../libs/api/src/routes.ts';
import { ir10 } from '../countries/nz/ir10.ts';
import { reportLines } from '../countries/nz/report-lines.ts';
import type { Database } from '../database/database.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';
import { buildBalanceSheet } from './balance-sheet.ts';
import { atCarried } from './carried.ts';
import { yearEndCsv } from './export.ts';
import type { Held } from './fx-position.ts';
import { buildProfitAndLoss, type PlacedAccount } from './profit-and-loss.ts';
import type { Reads } from './trial-balance.ts';
import { buildYearEnd, yearEndPack } from './year-end.ts';

const account = (code: string, type: string, role: string | null = null, reportLine: string | null = null) =>
  ({ id: code, code, name: `Account ${code}`, type, role, bank: role === 'bank', reportLine, ledgerAccount: `l${code}` }) as PlacedAccount;

const chart = [
  account('100', 'asset', 'bank'),
  account('110', 'asset', 'receivable'),
  account('120', 'asset'),
  account('150', 'asset', null, 'vehicles'),
  account('200', 'liability', 'tax'),
  account('210', 'liability', 'payable'),
  account('300', 'equity'),
  account('310', 'equity', null, 'drawings'),
  account('400', 'income'),
  account('500', 'expense', null, 'purchases'),
  account('510', 'expense', null, 'closing_stock'),
  account('610', 'expense', null, 'salaries'),
  account('640', 'expense', null, 'income_tax'),
  account('900', 'asset', 'fx_clearing'),
];

const net = (balances: Record<string, bigint>, currency = 'NZD') =>
  new Map(Object.entries(balances).map(([code, amount]) => [`l${code} ${currency}`, amount]));

const atYearEnd = {
  '100': 11_250_000n,
  '110': 11_500_000n,
  '120': 800_000n,
  '150': 3_000_000n,
  '200': -2_250_000n,
  '210': -3_100_000n,
  '300': -10_000_000n,
  '310': 500_000n,
  '400': -20_000_000n,
  '500': 5_000_000n,
  '510': -800_000n,
  '610': 4_000_000n,
  '640': 100_000n,
};

const unsettled = { count: 0, postings: [] };
const read = { oneMoment: true, changedWhileReading: false, unsettled, closedThrough: null };

const pack = (at = net(atYearEnd)): YearEnd => {
  const profit: ProfitAndLoss = {
    from: '2026-04-01',
    to: '2027-03-31',
    comparedWith: null,
    months: [],
    currency: 'NZD',
    decimals: 2,
    final: true,
    ...read,
    ...buildProfitAndLoss(chart, reportLines, 'NZD', at, null),
  };
  const sheet: BalanceSheet = {
    date: '2027-03-31',
    comparedWith: null,
    currency: 'NZD',
    decimals: 2,
    final: true,
    ...read,
    ...buildBalanceSheet(chart, reportLines, 'NZD', { at, yearBefore: new Map() }, null),
  };
  return buildYearEnd(ir10, reportLines, profit, sheet);
};

const boxes = (report: YearEnd) => Object.fromEntries(report.boxes.map(({ box, amount }) => [box, amount?.amount ?? null]));
const differences = (report: YearEnd) => report.checks.map(({ key, difference }) => [key, difference.amount]);

test('the form has every box from 2 to 60 once', () => {
  assert.deepEqual(
    ir10.boxes.map(({ box }) => box),
    Array.from({ length: 59 }, (_, at) => String(at + 2)),
  );
});

test('a worked year fills the boxes of the books, to the cent, and both checks agree', () => {
  const report = pack();
  const filled = Object.fromEntries(Object.entries(boxes(report)).filter(([, amount]) => amount !== null && amount !== '0'));
  assert.deepEqual(filled, {
    2: '20000000',
    4: '5000000',
    5: '800000',
    6: '15800000',
    11: '15800000',
    22: '4000000',
    25: '4000000',
    27: '11800000',
    30: '11500000',
    31: '11250000',
    32: '800000',
    33: '3000000',
    43: '26550000',
    45: '3100000',
    47: '2250000',
    48: '5350000',
    50: '5350000',
    51: '21200000',
  });
  assert.deepEqual(differences(report), [
    ['profit', '0'],
    ['balance', '0'],
  ]);
});

test('a box the books cannot fill has no amount, never zero', () => {
  const empty = Object.entries(boxes(pack())).filter(([, amount]) => amount === null);
  assert.deepEqual(empty.map(([box]) => box), ['26', '28', '29', '52', '53', '54', '55', '56', '57', '58', '59', '60']);
});

test('equity lists its accounts and the profit, and closing stock is shown as a positive amount', () => {
  const listed = (number: string) => pack().boxes.find(({ box }) => box === number)!.accounts.map(({ code, name, amount }) => [code, name, amount.amount]);
  assert.deepEqual(listed('51'), [
    ['300', 'Account 300', '10000000'],
    ['310', 'Account 310', '-500000'],
    ['', 'Profit this year', '11700000'],
  ]);
  assert.deepEqual(listed('5'), [['510', 'Account 510', '800000']]);
});

test('books that do not balance are shown with the difference, not plugged, in the file too', () => {
  const report = pack(net({ ...atYearEnd, '120': 800_100n }));
  assert.deepEqual(differences(report)[1], ['balance', '100']);
  const csv = yearEndCsv(report);
  assert.match(csv, /^form,box,name,code,account,currency,amount,note\r\n/);
  assert.match(csv, /\r\nIR10,26,Exceptional items,,Box total,NZD,,not filled from the books: not zero\r\n/);
  assert.match(csv, /\r\nIR10,31,Cash and deposits,,Box total,NZD,112500\.00,total assets less total liabilities differs from owners' equity by 1\.00\r\n/);
});

test('a foreign balance takes what was booked for it: money in, money owed, and the exchange account is netted away', () => {
  const at = new Map([
    ...net({ '900': 850n }),
    ...net({ '100': 1000n, '210': -500n, '900': -500n }, 'USD'),
  ]);
  const held: Held[] = [
    { kind: 'account', code: '100', name: '', currency: 'USD', balance: 1000n, carried: 1650n },
    { kind: 'payable', code: '210', name: '', currency: 'USD', balance: 500n, carried: 800n },
  ];
  assert.deepEqual(atCarried(chart, 'NZD', at, held), net({ '100': 1650n, '210': -800n }));
});

test('a foreign balance that what was booked does not explain stays in its currency, and its home side is not left in to hide it', () => {
  const at = new Map([...net({ '900': 1500n }), ...net({ '100': 1000n, '900': -1000n }, 'USD')]);
  const held: Held[] = [{ kind: 'account', code: '100', name: '', currency: 'USD', balance: 900n, carried: 1500n }];
  assert.deepEqual(atCarried(chart, 'NZD', at, held), net({ '100': 1000n }, 'USD'));
});

test('a year read from the books takes the year for the profit and carried values at its end', async () => {
  const chartRows = [account('100', 'asset', 'bank'), account('300', 'equity'), account('400', 'income')];
  const movement = { code: '100', name: 'Account 100', currency: 'USD', balance: '1000', carried: '1700' };
  const answers: [RegExp, object[]][] = [
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, [{ startsOn: '2000-01-01', balanceMonth: 3 }]],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT a\.id, a\.code/, chartRows],
    [/^SELECT a\.code, a\.name, m\.currency/, [movement]],
  ];
  const query = async (text: string) => ({ rows: answers.find(([asked]) => asked.test(text))?.[1] ?? [] });
  const database = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
  const row = (code: string, currency: string, debits: string, credits = '0') => ({ account_id: `l${code}`, external_id: code, currency, debits, credits });
  const ledger = asTheLedger({
    getTrialBalance: async (_: string, __: string, date: string) => ({
      rows:
        date === '2027-03-31'
          ? [row('100', 'USD', '1000'), row('300', 'NZD', '0', '1000'), row('400', 'NZD', '0', '700')]
          : [row('400', 'NZD', '0', '200')],
      final: true,
      locked_through: '2027-03-31',
    }),
  }) as unknown as Reads;
  const found = await yearEndPack(database, ledger, 'tenant', { to: '2027-03-31', maxAgeDays: 7, now: new Date() });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.from, found.to], ['2026-04-01', '2027-03-31']);
  assert.deepEqual([boxes(found)['2'], boxes(found)['31'], boxes(found)['51']], ['500', '1700', '1700']);
  assert.deepEqual(differences(found), [
    ['profit', '0'],
    ['balance', '0'],
  ]);
});

test('what is not converted is listed once, with its balance at the end of the year, and in the file', () => {
  const plain = pack();
  const usd = (debit: string) => ({ code: '100', name: 'Account 100', currency: 'USD', decimals: 2, debit: { amount: debit, currency: 'USD' }, credit: null });
  const { boxes: _, checks: __, form: ___, ...read } = plain;
  const profit = { ...read, sections: [], netProfit: { amount: { amount: '0', currency: 'NZD' } }, unconverted: [usd('100')] };
  const sheet = { ...read, date: '2027-03-31', sections: [], unconverted: [usd('250')], imported: { amount: true, earlier: true, notAdded: false } };
  const found = buildYearEnd(ir10, reportLines, profit as unknown as ProfitAndLoss, sheet as unknown as BalanceSheet);
  assert.deepEqual(found.unconverted, [usd('250')]);
  assert.deepEqual(found.imported, { amount: true, earlier: false, notAdded: false });
  assert.match(yearEndCsv(found), /\r\nnot converted,,,100,Account 100,USD,2\.50,"debit, not in the boxes"\r\n/);
});

function books(history: object[]) {
  const query = async (text: string) => ({
    rows: /^SELECT country/.test(text) ? [{ country: 'NZ' }] : /^SELECT starts_on/.test(text) ? history : [],
  });
  return { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
}

test('only the last day of a financial year is asked for, and there must be a balance date', async () => {
  const code = async (to: string, history: object[]) => {
    const found = await yearEndPack(books(history), {} as Reads, 'tenant', { to, maxAgeDays: 7, now: new Date() });
    return 'refused' in found ? found.refused.map((each) => each.code) : [];
  };
  assert.deepEqual(await code('2027-03-30', [{ startsOn: '2000-01-01', balanceMonth: 3 }]), ['not_year_end']);
  assert.deepEqual(await code('2027-03-31', []), ['no_balance_date']);
});
