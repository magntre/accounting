import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AccountRole } from '../../../../libs/api/src/account-roles.ts';
import type { Database } from '../database/database.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';
import { buildCashMonths, cashMonths, type CashLine } from './cash-months.ts';
import { cashMonthsCsv } from './export.ts';
import type { Reads } from './trial-balance.ts';

const roles: Record<string, AccountRole> = { gst: 'tax', unpaid: 'tax_pending', transit: 'transfers', clearing: 'fx_clearing', difference: 'fx_result', receivable: 'receivable', payable: 'payable' };
const chart = ['bank', 'card', 'sales', 'gst', 'power', 'drawings', 'receivable', 'payable', 'unpaid', 'transit', 'fees', 'clearing', 'difference'].map((id, at) =>
  ({ id, code: String(100 + at), name: id, type: 'x', role: roles[id] ?? null, ledgerAccount: `l-${id}` }));
const cash = new Set(['bank', 'card']);
const months = [{ from: '2025-04-01', to: '2025-04-30' }, { from: '2025-05-01', to: '2025-05-31' }];

const entry = (entryId: string, date: string, legs: Record<string, number>, currency = 'NZD'): CashLine[] =>
  Object.entries(legs).map(([account, cents]) => (
    { account, date, entryId, side: cents > 0 ? 'SIDE_DEBIT' : 'SIDE_CREDIT', amount: String(Math.abs(cents)), currency }));

const lines = [
  ...entry('sale', '2025-04-10', { bank: 115_000, sales: -100_000, gst: -15_000 }),
  ...entry('power', '2025-04-20', { card: -23_000, power: 20_000, gst: 3_000 }),
  ...entry('card-paid', '2025-05-02', { bank: -23_000, card: 23_000 }),
  ...entry('refund', '2025-05-05', { bank: 2_300, power: -2_000, gst: -300 }),
  ...entry('took', '2025-05-30', { bank: -50_000, drawings: 50_000 }),
  ...entry('accrued', '2025-05-31', { power: 9_900, gst: -9_900 }),
  ...entry('loaded', '2025-05-01', { card: 1_000, power: -1_000 }),
  ...entry('abroad', '2025-05-09', { bank: -700, power: 700 }, 'USD'),
];

const balance = (account: string, debits: number, credits: number, currency = 'NZD') =>
  ({ account_id: `l-${account}`, external_id: '', currency, debits: String(debits), credits: String(credits) });

const before = { rows: [balance('bank', 80_000, 30_000), balance('card', 0, 4_000), balance('sales', 0, 70_000)] };

const built = buildCashMonths(lines, chart, cash, new Set(['loaded']), new Set(), before, 'NZD', months);

const amounts = (found: { amount: string }[]) => found.map(({ amount }) => amount);
const shown = ({ rows, total }: typeof built.moneyIn) => [
  ...rows.map(({ name, months: found, total: all }) => [name, ...amounts(found), all.amount]),
  ['total', ...amounts(total.months), total.total.amount],
];

test('each month starts with the cash the last one ended with, and money moved between cash accounts is in neither side', () => {
  assert.deepEqual(amounts(built.start), ['46000', '138000']);
  assert.deepEqual(amounts(built.opened), ['0', '1000']);
  assert.deepEqual(shown(built.moneyIn), [
    ['sales', '100000', '0', '100000'],
    ['gst', '15000', '300', '15300'],
    ['power', '0', '2000', '2000'],
    ['total', '115000', '2300', '117300'],
  ]);
  assert.deepEqual(shown(built.moneyOut), [
    ['drawings', '0', '50000', '50000'],
    ['power', '20000', '0', '20000'],
    ['gst', '3000', '0', '3000'],
    ['total', '23000', '50000', '73000'],
  ]);
  assert.deepEqual(amounts(built.end), ['138000', '91300']);
  assert.deepEqual(built.unconverted, ['USD']);
});

test('the file has a column for each month and a total', () => {
  const file = cashMonthsCsv({
    from: '2025-04-01', to: '2025-05-31', currency: 'NZD', decimals: 2, months, accounts: [], ...built, uncoded: 0, changedWhileReading: false,
    unsettled: { count: 0, postings: [] }, final: true, closedThrough: null,
  });
  const rows = file.split('\r\n');
  const note = '"amounts in USD are not counted; accounts of the chart only, read one by one and not at one moment"';
  assert.equal(rows[0], 'row,code,name,currency,2025-04-01 to 2025-04-30,2025-05-01 to 2025-05-31,total,note');
  assert.equal(rows[1], `at the start,,,NZD,460.00,1380.00,,${note}`);
  assert.equal(rows[3], `money in,102,sales,NZD,1000.00,0.00,1000.00,${note}`);
  assert.deepEqual(rows.slice(1, -1).map((row) => row.split(',').slice(0, 1).concat(row.split(',').slice(4, 7)).join()), [
    'at the start,460.00,1380.00,',
    'opening balances,0.00,10.00,',
    'money in,1000.00,0.00,1000.00',
    'money in,150.00,3.00,153.00',
    'money in,0.00,20.00,20.00',
    'total: money in,1150.00,23.00,1173.00',
    'money out,0.00,500.00,500.00',
    'money out,200.00,0.00,200.00',
    'money out,30.00,0.00,30.00',
    'total: money out,230.00,500.00,730.00',
    'at the end,1380.00,913.00,',
  ]);
  const one = cashMonthsCsv({
    from: '2025-04-01', to: '2025-05-31', currency: 'NZD', decimals: 2, months, accounts: [], ...built, uncoded: 1, changedWhileReading: false,
    unsettled: { count: 0, postings: [] }, final: true, closedThrough: null,
  });
  assert.match(one, /,"1 bank line not coded yet is not in these figures;/);
  const apart = cashMonthsCsv({
    from: '2025-04-01', to: '2025-05-31', currency: 'NZD', decimals: 2, months, accounts: [], ...built, uncoded: 3,
    between: [{ amount: '-10000', currency: 'NZD' }, { amount: '10000', currency: 'NZD' }], changedWhileReading: false,
    exchanged: [{ amount: '0', currency: 'NZD' }, { amount: '-17000', currency: 'NZD' }],
    unsettled: { count: 0, postings: [] }, final: true, closedThrough: null,
  });
  assert.match(apart, /\r\non its way between your accounts,,,NZD,-100\.00,100\.00,0\.00,/);
  assert.match(apart, /\r\nmoved to or from accounts in other currencies,,,NZD,0\.00,-170\.00,-170\.00,/);
  assert.match(apart, /,"3 bank lines not coded yet are not in these figures; amounts in USD are not counted;/);
  assert.doesNotMatch(file, /between your accounts|other currencies|not coded/);
});

function database({ imported = false, opening = [] as object[], loaded = [] as object[], reversed = [] as object[], banks = [{ id: 'bank', currency: 'NZD' }], booked = 1400, final = true, history = [{ startsOn: '2000-01-01', balanceMonth: 3 }], notCoded = 0, counted = [] as unknown[][] }) {
  const answers: [RegExp, object[]][] = [
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT count\(\*\)::int AS lines/, [{ lines: notCoded }]],
    [/^SELECT starts_on/, history],
    [/^SELECT time_zone/, [{ timeZone: 'Pacific/Auckland' }]],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT a\.id, a\.code/, chart],
    [/^SELECT FROM history_imports/, imported ? [{}] : []],
    [/^SELECT account_id/, banks],
    [/^SELECT p\.entry_id/, loaded],
    [/^SELECT entry_id/, reversed],
    [/^SELECT p\.posting_date/, opening],
    [/^SELECT (r\.id|external_id)/, []],
  ];
  const query = async (text: string, values: unknown[]) => {
    if (text.startsWith('SELECT count(*)::int AS lines')) counted.push(values);
    const rows = answers.find(([asked]) => asked.test(text))![1];
    return { rows, rowCount: rows.length };
  };
  return { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
}

async function asked(range: { from: string; to: string } | null, given: Parameters<typeof database>[0] = {}) {
  const read: string[] = [];
  const ledger = asTheLedger({
    getBalance: async (_: string, __: string, account: string, date: string) => {
      read.push(`balance ${account} ${date}`);
      const [debits, settled] = date < '2025-04-01' ? [500, given.final ?? true] : [given.booked ?? 1400, true];
      return { totals: [{ currency: 'NZD', debits: String(debits), credits: '0' }], final: settled, locked_through: '' };
    },
    listAccountLines: async (_: string, __: string, account: string, { from_date: from, to_date: to }: { from_date: string; to_date: string }) => {
      read.push(`lines ${from} ${to}`);
      const line = (side: string) => ({ entry_id: 'e', entry_external_id: 'x', posting_date: '2025-05-10', side, amount: '900', currency: 'NZD' });
      const found = account === 'l-bank' ? [line('SIDE_DEBIT')] : account === 'l-sales' ? [line('SIDE_CREDIT')] : [];
      return { lines: found, next_page_token: '', final: true };
    },
  }) as unknown as Reads;
  const report = await cashMonths(database(given), ledger, 'tenant', { range, now: new Date('2025-06-01T00:00:00Z') });
  return { report, read };
}

test('no dates means the financial year so far, from the balance of the day before it', async () => {
  const { report, read } = await asked(null);
  assert.ok(!('refused' in report), JSON.stringify(report));
  assert.deepEqual([report.from, report.to, report.months.length], ['2025-04-01', '2025-06-01', 3]);
  assert.deepEqual(amounts(report.end), ['500', '1400', '1400']);
  assert.deepEqual([read[0], read[1], read.at(-1)], ['balance l-bank 2025-03-31', 'lines 2025-04-01 2025-06-01', 'balance l-bank 2025-06-01']);
  assert.deepEqual([report.changedWhileReading, report.final], [false, true]);
});

test('bank lines not coded yet in the period are counted, to be said beside the figures', async () => {
  const counted: unknown[][] = [];
  const { report } = await asked(null, { notCoded: 3, counted });
  assert.ok(!('refused' in report), JSON.stringify(report));
  assert.equal(report.uncoded, 3);
  assert.deepEqual(counted, [['tenant', '2025-06-01', '2025-04-01', 'NZD']]);
});

test('opening balances come in apart from money in, and an end the ledger does not agree with is said', async () => {
  const { report } = await asked(null, { loaded: [{ id: 'e' }], booked: 1500, final: false });
  assert.ok(!('refused' in report), JSON.stringify(report));
  assert.deepEqual(amounts(report.opened), ['0', '900', '0']);
  assert.deepEqual(amounts(report.moneyIn.total.months), ['0', '0', '0']);
  assert.deepEqual([report.changedWhileReading, report.final], [true, false]);
});

test('an entry the books say takes another back is money out with a minus, and only home accounts are named', async () => {
  const { report } = await asked(null, { reversed: [{ id: 'e' }], banks: [{ id: 'bank', currency: 'NZD' }, { id: 'card', currency: 'USD' }] });
  assert.ok(!('refused' in report), JSON.stringify(report));
  assert.deepEqual(amounts(report.moneyOut.total.months), ['0', '-900', '0']);
  assert.deepEqual(amounts(report.moneyIn.total.months), ['0', '0', '0']);
  assert.deepEqual(report.accounts.map(({ name }) => name), ['bank']);
});

test('what cannot be followed is refused by name before the ledger is read', async () => {
  const year = { from: '2025-04-01', to: '2026-03-31' };
  const refusals = await Promise.all([
    asked({ from: '2025-04-01', to: '2026-04-30' }),
    asked(year, { imported: true }),
    asked(year, { opening: [{ date: '2026-04-01', profit: false }] }),
    asked(null, { history: [] }),
  ]);
  assert.deepEqual(
    refusals.map(({ report, read }) => ['refused' in report && report.refused[0]!.code, read.length]),
    [['too_many_months', 0], ['imported_year', 0], ['before_opening', 0], ['no_balance_date', 0]],
  );
});

test('money in is what the accounts received and money out what they paid, on either basis of GST', () => {
  const found = buildCashMonths([
    ...entry('invoice-paid', '2025-04-02', { bank: 57_500, receivable: -57_500, unpaid: 7_500, gst: -7_500 }),
    ...entry('part-paid', '2025-04-03', { bank: 11_500, receivable: -11_500, unpaid: 1_500, gst: -1_500 }),
    ...entry('bill-paid', '2025-04-04', { bank: -23_000, payable: 23_000, unpaid: -3_000, gst: 3_000 }),
    ...entry('credit-refunded', '2025-04-05', { bank: -4_600, receivable: 4_600, unpaid: -600, gst: 600 }),
    ...entry('payout', '2025-04-06', { bank: 9_700, sales: -10_000, fees: 300 }),
    ...entry('pay-run', '2025-04-07', { bank: -80_000, payable: 80_000 }),
    ...entry('invoice-basis', '2025-04-08', { bank: 34_500, receivable: -34_500 }),
    ...entry('left', '2025-04-30', { bank: -100_000, transit: 100_000 }),
    ...entry('arrived', '2025-05-01', { card: 100_000, transit: -100_000 }),
    ...entry('same-day', '2025-05-02', { bank: -5_000, transit: 5_000 }),
    ...entry('same-day-in', '2025-05-02', { card: 5_000, transit: -5_000 }),
    ...entry('converted', '2025-05-03', { bank: -17_000, clearing: 16_500, difference: 500 }),
    ...entry('converted', '2025-05-03', { card: 10_000, clearing: -10_000 }, 'USD'),
    ...entry('both', '2025-05-04', { bank: -15_000, power: 15_000 }),
    ...entry('both', '2025-05-04', { card: -2_000, power: 2_000 }, 'USD'),
  ], chart, cash, new Set(), new Set(), { rows: [] }, 'NZD', months);
  assert.deepEqual(shown(found.moneyIn), [
    ['receivable', '103500', '0', '103500'],
    ['sales', '10000', '0', '10000'],
    ['fees', '-300', '0', '-300'],
    ['total', '113200', '0', '113200'],
  ]);
  assert.deepEqual(shown(found.moneyOut), [
    ['payable', '103000', '0', '103000'],
    ['power', '0', '15000', '15000'],
    ['receivable', '4600', '0', '4600'],
    ['total', '107600', '15000', '122600'],
  ]);
  assert.deepEqual([amounts(found.between), amounts(found.exchanged)], [['-100000', '100000'], ['0', '-17000']]);
  assert.deepEqual(amounts(found.end), ['-94400', '-26400']);
});

test('with no GST account to move it to, the GST that was waiting keeps its own row and the totals hold', () => {
  const paid = entry('invoice-paid', '2025-04-02', { bank: 57_500, receivable: -57_500, unpaid: 7_500, gst: -7_500 });
  const found = buildCashMonths(paid, chart.map((account) => ({ ...account, role: account.role === 'tax' ? null : account.role })), cash, new Set(), new Set(), { rows: [] }, 'NZD', months);
  assert.deepEqual(shown(found.moneyIn), [
    ['receivable', '57500', '0', '57500'],
    ['gst', '7500', '0', '7500'],
    ['unpaid', '-7500', '0', '-7500'],
    ['total', '57500', '0', '57500'],
  ]);
  assert.deepEqual(amounts(found.end), ['57500', '57500']);
});

const across = (found: CashLine[], reversals: string[]) =>
  buildCashMonths(found, chart, cash, new Set(), new Set(reversals), { rows: [] }, 'NZD', months);

test('a booking taken back comes off the side it was on, in the month it is taken back', () => {
  const coded = (id: string, date: string, sign: number) => entry(id, date, { bank: sign * 57_500, sales: -sign * 57_500 });
  const once = across([...coded('wrong', '2025-04-02', 1), ...coded('undo', '2025-04-03', -1), ...coded('again', '2025-04-04', 1)], ['undo']);
  assert.deepEqual(shown(once.moneyIn), [['sales', '57500', '0', '57500'], ['total', '57500', '0', '57500']]);
  assert.deepEqual(shown(once.moneyOut), [['total', '0', '0', '0']]);

  const later = across([...coded('wrong', '2025-04-02', 1), ...coded('undo', '2025-05-03', -1)], ['undo']);
  assert.deepEqual(shown(later.moneyIn), [['sales', '57500', '-57500', '0'], ['total', '57500', '-57500', '0']]);
  assert.deepEqual(shown(later.moneyOut), [['total', '0', '0', '0']]);

  const older = across(coded('undo', '2025-05-03', 1), ['undo']);
  assert.deepEqual(shown(older.moneyOut), [['sales', '0', '-57500', '-57500'], ['total', '0', '-57500', '-57500']]);
  assert.deepEqual(shown(older.moneyIn), [['total', '0', '0', '0']]);
  assert.deepEqual(amounts(older.end), ['0', '57500']);

  const transfer = across([
    ...entry('left', '2025-04-30', { bank: -10_000, transit: 10_000 }),
    ...entry('undo', '2025-05-01', { bank: 10_000, transit: -10_000 }),
  ], ['undo']);
  assert.deepEqual(amounts(transfer.between), ['-10000', '10000']);
  assert.deepEqual([shown(transfer.moneyIn), shown(transfer.moneyOut)], [[['total', '0', '0', '0']], [['total', '0', '0', '0']]]);
});

test('an invoice or bill in another currency paid through a home account is under money owed, at what moved', () => {
  const found = across([
    ...entry('invoice', '2025-04-02', { bank: 17_000, clearing: -16_500, difference: -500 }),
    ...entry('invoice', '2025-04-02', { clearing: 10_000, receivable: -10_000 }, 'USD'),
    ...entry('bill', '2025-04-03', { bank: -8_000, clearing: 8_200, difference: -200 }),
    ...entry('bill', '2025-04-03', { clearing: -5_000, payable: 5_000 }, 'USD'),
  ], []);
  assert.deepEqual(shown(found.moneyIn), [['receivable', '17000', '0', '17000'], ['total', '17000', '0', '17000']]);
  assert.deepEqual(shown(found.moneyOut), [['payable', '8000', '0', '8000'], ['total', '8000', '0', '8000']]);

  const unsure = across([
    ...entry('both', '2025-04-02', { bank: 1_000, clearing: -1_000 }),
    ...entry('both', '2025-04-02', { receivable: -700, payable: 100, clearing: 600 }, 'USD'),
    ...entry('sold', '2025-04-03', { bank: 2_000, clearing: -2_000 }),
    ...entry('sold', '2025-04-03', { sales: -1_200, clearing: 1_200 }, 'USD'),
  ], []);
  assert.deepEqual(shown(unsure.moneyIn), [['clearing', '3000', '0', '3000'], ['total', '3000', '0', '3000']]);

  const unpaid = across([
    ...entry('paid', '2025-04-02', { bank: -8_000, clearing: 8_000 }),
    ...entry('paid', '2025-04-02', { payable: 5_000, clearing: -5_000 }, 'USD'),
    ...entry('back', '2025-05-02', { bank: 8_000, clearing: -8_000 }),
    ...entry('back', '2025-05-02', { payable: -5_000, clearing: 5_000 }, 'USD'),
  ], ['back']);
  assert.deepEqual(shown(unpaid.moneyOut), [['payable', '8000', '-8000', '0'], ['total', '8000', '-8000', '0']]);
  assert.deepEqual(shown(unpaid.moneyIn), [['total', '0', '0', '0']]);
});
