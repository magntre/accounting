import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Metadata, status } from '@grpc/grpc-js';
import type { Database } from '../database/database.ts';
import { reportLines } from '../countries/nz/report-lines.ts';
import { profitAndLossCsv } from './export.ts';
import { lineOf } from './lines.ts';
import {
  buildProfitAndLoss,
  currentPeriod,
  judgeRange,
  monthMovements,
  monthsOf,
  movement,
  profitAndLoss,
  readColumns,
  yearEarlier,
  type PlacedAccount,
} from './profit-and-loss.ts';
import { dayBefore, readRange } from './trial-balance.ts';
import type { Read, Reads } from './trial-balance.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

const account = (code: string, type: string, reportLine: string | null = null): PlacedAccount => ({
  id: code,
  code,
  name: `Account ${code}`,
  type,
  ledgerAccount: `l${code}`,
  role: null,
  bank: false,
  reportLine,
});

const chart = [
  account('100', 'asset'),
  account('400', 'income'),
  account('410', 'income', 'interest_received'),
  account('500', 'expense', 'purchases'),
  account('600', 'expense', 'rental_payments'),
  account('610', 'expense', 'salaries'),
  account('620', 'expense', 'depreciation'),
  account('630', 'expense'),
  account('640', 'expense', 'income_tax'),
  account('650', 'expense', 'gone'),
];

const row = (code: string, net: bigint, currency = 'NZD') => ({
  account_id: `l${code}`,
  external_id: `k${code}`,
  currency,
  debits: String(net > 0n ? net : 0n),
  credits: String(net < 0n ? -net : 0n),
});

const read = (rows: Read['rows'], final = false): Read => ({ rows, final, oneMoment: true, lockedThrough: '' });

const year = [
  row('100', 500n),
  row('400', -8_000_000n),
  row('600', 1_200_000n),
  row('610', 3_000_000n),
  row('620', 150_000n),
  row('630', 680_000n),
];

test('the worked year of the plan comes to its profit, to the cent', () => {
  const net = movement(read([]), read(year));
  const report = buildProfitAndLoss(chart, reportLines, 'NZD', net, null);
  const totals = Object.fromEntries(report.sections.map(({ key, amount }) => [key, amount.amount]));
  assert.deepEqual(totals, { sales: '8000000', direct_costs: '0', other_income: '0', expenses: '5030000', income_tax: '0' });
  assert.equal(report.netProfit.amount.amount, '2970000');
  assert.equal(report.netProfit.earlier, null);
  assert.deepEqual(
    report.sections[3].lines.map(({ box, amount }) => [box, amount.amount]),
    [['13', '150000'], ['18', '1200000'], ['22', '3000000'], ['24', '680000']],
  );
});

test('a range is the balance at its end less the balance before it, and income tax comes after net profit', () => {
  const start = read([row('400', -1_000n), row('500', 300n)]);
  const end = read([row('400', -5_000n), row('500', 1_300n), row('410', -40n), row('640', 700n), row('650', 5n)]);
  const report = buildProfitAndLoss(chart, reportLines, 'NZD', movement(start, end), movement(read([]), start));
  assert.equal(report.grossProfit.amount.amount, '3000');
  assert.equal(report.grossProfit.earlier?.amount, '700');
  assert.equal(report.grossProfit.change?.amount, '2300');
  assert.equal(report.netProfit.amount.amount, '3035');
  assert.equal(report.netProfitAfterTax.amount.amount, '2335');
  assert.deepEqual(report.sections[3].lines.map(({ key }) => key), ['other_expenses']);
});

test('a foreign balance is listed and left out of the totals', () => {
  const net = movement(read([]), read([row('400', -900n, 'USD'), row('100', 3n, 'USD')]));
  const report = buildProfitAndLoss(chart, reportLines, 'NZD', net, null);
  assert.equal(report.netProfit.amount.amount, '0');
  assert.deepEqual(
    report.unconverted.map(({ code, currency, debit, credit }) => [code, currency, debit, credit?.amount]),
    [['400', 'USD', null, '900']],
  );
  const csv = profitAndLossCsv({
    ...report,
    from: '2027-04-01',
    to: '2028-03-31',
    comparedWith: null,
    months: [],
    currency: 'NZD',
    decimals: 2,
    oneMoment: true,
    final: true,
    changedWhileReading: true,
    unsettled: { count: 0, postings: [] },
    closedThrough: null,
    uncoded: 2,
  });
  assert.match(csv, /\r\n,,,,Net profit before tax,NZD,0\.00,,,2 bank lines not coded yet are not in these figures; the books changed while they were read\r\n/);
  assert.match(csv, /\r\nnot converted,,,400,Account 400,USD,9\.00,,,"credit, not in the totals"\r\n/);
  const before = buildProfitAndLoss(chart, reportLines, 'NZD', new Map(), net);
  assert.deepEqual(before.unconverted.map(({ code, yearEarlier }) => [code, yearEarlier]), [['400', true]]);
});

test('an account without a chosen line takes one from its role, else from its type', () => {
  const line = (type: string, role: string | null, bank = false, reportLine: string | null = null) =>
    lineOf({ type, role, bank, reportLine }, reportLines);
  assert.equal(line('asset', 'receivable'), 'receivables');
  assert.equal(line('liability', 'payable'), 'payables');
  assert.equal(line('liability', 'tax_pending'), 'tax_unpaid_credit');
  assert.equal(line('asset', null, true), 'bank');
  assert.equal(line('liability', null, true), 'current_loans');
  assert.equal(line('equity', 'opening_balances'), 'equity');
  assert.equal(line('asset', 'receivable', false, 'shares'), 'shares');
});

test('the day before and the day a year earlier keep to the calendar', () => {
  assert.equal(dayBefore('2028-03-01'), '2028-02-29');
  assert.equal(yearEarlier('2028-02-29'), '2027-02-28');
  assert.equal(yearEarlier('2029-02-28'), '2028-02-29');
  assert.equal(yearEarlier('2028-02-28'), '2027-02-28');
  assert.equal(yearEarlier('2028-03-31'), '2027-03-31');
  assert.equal(yearEarlier('2025-02-28', false), '2024-02-28');
  assert.equal(yearEarlier('2024-02-29', false), '2023-02-28');
  assert.equal(yearEarlier('2025-04-30', false), '2024-04-30');
});

test('with no dates the period is the financial year up to the day, from the opening date at the earliest', () => {
  const history = [{ startsOn: '2000-01-01', balanceMonth: 3 }];
  const from = (day: string, opening?: { date: string; profit: boolean }) => {
    const found = currentPeriod(day, opening, history);
    return 'refused' in found ? found.refused[0].code : `${found.from} ${found.to}`;
  };
  assert.equal(from('2027-12-26'), '2027-04-01 2027-12-26');
  assert.equal(from('2027-03-31'), '2026-04-01 2027-03-31');
  assert.equal(from('2027-12-26', { date: '2027-03-31', profit: false }), '2027-04-01 2027-12-26');
  assert.equal(from('2027-12-26', { date: '2027-09-30', profit: false }), '2027-09-30 2027-12-26');
  const carried = { date: '2027-09-30', profit: true };
  const period = currentPeriod('2027-12-26', carried, history);
  assert.deepEqual(period, { from: '2027-04-01', to: '2027-12-26' });
  assert.equal(judgeRange(period as { from: string; to: string }, carried, history), undefined);
  const none = currentPeriod('2027-12-26', undefined, []);
  assert.equal('refused' in none && none.refused[0].code, 'no_balance_date');
});

test('opening income and expense are never split', () => {
  const history = [{ startsOn: '2027-01-01', balanceMonth: 3 }];
  const opening = { date: '2027-09-30', profit: true };
  const code = (from: string, to = '2028-03-31', given = opening, balance = history) =>
    judgeRange({ from, to }, given, balance)?.refused[0].code;
  assert.equal(code('2027-04-01'), undefined);
  assert.equal(code('2027-10-01'), undefined);
  assert.equal(code('2027-09-30'), 'opening_split');
  assert.equal(code('2027-07-01'), 'opening_split');
  assert.equal(code('2026-04-01'), 'opening_split');
  assert.equal(code('2027-04-01', '2027-09-29'), 'before_opening');
  assert.equal(code('2027-04-01', '2028-03-31', opening, []), 'no_balance_date');
  assert.equal(code('2027-07-01', '2028-03-31', { ...opening, profit: false }), undefined);
  assert.equal(judgeRange({ from: '2000-01-01', to: '2000-12-31' }, undefined, []), undefined);
});

test('the start is read again until it holds still, and a change that does not stop is said', async () => {
  const reads = (balances: bigint[], final = false) => {
    const asked: string[] = [];
    const give = async (date: string) => {
      asked.push(date);
      return read([row('400', date === '2027-03-31' ? balances.shift()! : -9n)], final);
    };
    return { asked, done: readRange(give, { from: '2027-04-01', to: '2027-04-30' }) };
  };
  const still = reads([1n, 1n]);
  assert.equal((await still.done).changed, false);
  assert.deepEqual(still.asked, ['2027-03-31', '2027-04-30', '2027-03-31']);
  const once = reads([1n, 2n, 2n]);
  assert.equal((await once.done).changed, false);
  assert.equal(once.asked.length, 5);
  assert.equal((await reads([1n, 2n, 3n]).done).changed, true);
  const locked = reads([1n], true);
  await locked.done;
  assert.equal(locked.asked.length, 2);
});

test('month columns are calendar months cut to the range, twelve at most', () => {
  assert.deepEqual(monthsOf({ from: '2027-12-15', to: '2028-02-29' }), [
    { from: '2027-12-15', to: '2027-12-31' },
    { from: '2028-01-01', to: '2028-01-31' },
    { from: '2028-02-01', to: '2028-02-29' },
  ]);
  const year = monthsOf({ from: '2027-04-01', to: '2028-03-31' });
  assert.ok(Array.isArray(year) && year.length === 12);
  const more = monthsOf({ from: '2027-03-31', to: '2028-03-31' });
  assert.ok('refused' in more);
  assert.equal(more.refused[0].code, 'too_many_months');
});

test('month columns keep their own figures, and an account that comes to nothing over the range still shows', () => {
  const at = (sales: bigint, wages: bigint) => movement(read([]), read([row('400', -sales), row('610', wages)]));
  const months = [at(100n, 70n), at(50n, -70n)];
  const found = buildProfitAndLoss(chart, reportLines, 'NZD', at(150n, 0n), null, months);
  const amounts = (figure: { months?: { amount: string }[] }) => figure.months?.map(({ amount }) => amount);
  assert.deepEqual(amounts(found.netProfit), ['30', '120']);
  assert.equal(found.netProfit.amount.amount, '150');
  const wages = found.sections.find(({ key }) => key === 'expenses')!;
  assert.deepEqual([wages.amount.amount, amounts(wages.lines[0].accounts[0])], ['0', ['70', '-70']]);
});

test('the month ends are read between the two ends of the range, and again when its start changes', async () => {
  const asked: string[] = [];
  const read = async (date: string): Promise<Read> => {
    const debits = String(asked.push(date) > 1 ? 2 : 1);
    const row = { account_id: 'a', external_id: '', currency: 'NZD', debits, credits: '0' };
    const rows = date === '2027-03-31' ? [row] : [];
    return { rows, oneMoment: true, final: false, lockedThrough: '' };
  };
  const found = await readRange(read, { from: '2027-04-01', to: '2027-06-30' }, ['2027-04-30', '2027-05-31']);
  const round = ['2027-04-30', '2027-05-31', '2027-06-30'];
  assert.deepEqual(asked, ['2027-03-31', ...round, '2027-03-31', ...round, '2027-03-31']);
  assert.deepEqual([found.points.length, found.changed], [2, false]);
});

test('month columns are refused where the trial balance comes only account by account', async () => {
  let perAccount = 0;
  const balance = { totals: [], final: false, locked_through: '' };
  const ledger = asTheLedger({
    getTrialBalance: async () => {
      const metadata = new Metadata();
      metadata.set('magntre-refusal', 'TOO_MANY_ROWS');
      throw Object.assign(new Error('too many rows'), { code: status.FAILED_PRECONDITION, metadata });
    },
    getBalance: async () => (perAccount++, balance),
  }) as unknown as Reads;
  const books = { tenant: 't', ledgerId: 'l', chart };
  const range = { from: '2027-04-01', to: '2027-05-31' };
  const refusal = await readColumns(ledger, books, range, [range, range]);
  assert.ok('refused' in refusal);
  assert.deepEqual([refusal.refused[0].code, perAccount], ['too_large_for_months', 0]);
  const whole = await readColumns(ledger, books, range, []);
  assert.ok('end' in whole && perAccount > 0);
});

test('each month column is the difference of the balances at its two ends, in order', () => {
  const sold = (total: bigint) => read([row('400', -total)]);
  const range = { start: sold(10n), points: [sold(30n), sold(60n)], end: sold(100n) };
  const months = monthMovements(range, 3).map((net) => net.get('l400 NZD'));
  assert.deepEqual(months, [-20n, -30n, -40n]);
  assert.deepEqual(monthMovements({ ...range, points: [] }, 0), []);
});

test('each month takes its own income tax off, and gross profit has its own columns', () => {
  const at = (sales: bigint, goods: bigint, tax: bigint) =>
    movement(read([]), read([row('400', -sales), row('500', goods), row('640', tax)]));
  const months = [at(100n, 40n, 10n), at(50n, 0n, 7n)];
  const found = buildProfitAndLoss(chart, reportLines, 'NZD', at(150n, 40n, 17n), null, months);
  const amounts = [found.grossProfit, found.netProfit, found.netProfitAfterTax].map(
    (figure) => figure.months?.map(({ amount }) => amount),
  );
  assert.deepEqual(amounts, [['60', '50'], ['60', '50'], ['50', '43']]);
});

async function asksNoDates(now: string, opening?: { date: string; profit: boolean }) {
  const answers: [RegExp, object[]][] = [
    [/^SELECT count\(\*\)::int AS lines/, [{ lines: 0 }]],
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, [{ startsOn: '2000-01-01', balanceMonth: 3 }]],
    [/^SELECT p\.posting_date/, opening ? [opening] : []],
    [/^SELECT time_zone/, [{ timeZone: 'Pacific/Auckland' }]],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT (r\.id|a\.id|external_id|i\.starts_on)/, []],
  ];
  const query = async (text: string) => ({ rows: answers.find(([asked]) => asked.test(text))![1] });
  const books = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
  const ledger = asTheLedger({ getTrialBalance: async () => ({ rows: [], final: false, locked_through: '' }) }) as unknown as Reads;
  const found = await profitAndLoss(books, ledger, 'tenant', { range: null, compare: false, now: new Date(now) });
  assert.ok(!('refused' in found), JSON.stringify(found));
  return [found.from, found.to];
}

test('asked without dates, today is the day of the books and the opening decides where the year starts', async () => {
  assert.deepEqual(await asksNoDates('2026-03-31T20:00:00Z'), ['2026-04-01', '2026-04-01']);
  const now = '2025-12-09T23:00:00Z';
  assert.deepEqual(await asksNoDates(now, { date: '2025-09-01', profit: false }), ['2025-09-01', '2025-12-10']);
  assert.deepEqual(await asksNoDates(now, { date: '2025-09-01', profit: true }), ['2025-04-01', '2025-12-10']);
});

const sold = (amount: string, startsOn: string) => [{ startsOn, account: 'l400', currency: 'NZD', debit: '0', credit: amount }];

const filed: Record<string, object[]> = {
  '2026-03-31': sold('600', '2025-04-01'),
  '2027-03-31': sold('900', '2026-04-01'),
};

async function imported(from: string, to: string, { opened = '2027-03-31', booked = 0n, carried = 0n, before = 0n, lastYear = 0n, byMonth = false, locked = false, profit = false, balanceMonth = 3, accounts = chart, years = filed, uncoded = 0, counted = [] as unknown[][] } = {}) {
  const answers: [RegExp, object[]][] = [
    [/^SELECT count\(\*\)::int AS lines/, [{ lines: uncoded }]],
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, [{ startsOn: '2000-01-01', balanceMonth }]],
    [/^SELECT p\.posting_date/, opened ? [{ date: opened, profit }] : []],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT a\.id, a\.code/, accounts],
    [/^SELECT (r\.id|external_id)/, []],
  ];
  const query = async (text: string, values: string[] = []) => {
    if (text.startsWith('SELECT count(*)::int AS lines')) counted.push(values);
    return { rows: text.startsWith('SELECT i.starts_on') ? (years[values[1]] ?? []) : answers.find(([asked]) => asked.test(text))![1] };
  };
  const books = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
  const ledger = asTheLedger({
    getTrialBalance: async (_: string, __: string, date: string) => ({
      rows: [
        ...(date >= to && booked ? [row('400', -booked)] : []),
        ...(date >= opened && carried ? [row('100', carried)] : []),
        ...(date >= '2026-03-31' && lastYear ? [row('400', -lastYear)] : []),
        ...(date >= '2025-03-31' && before ? [row('400', -before)] : []),
      ],
      final: locked,
      locked_through: '',
    }),
  }) as unknown as Reads;
  return profitAndLoss(books, ledger, 'tenant', { range: { from, to }, compare: true, byMonth, now: new Date('2027-07-01') });
}

async function figures(...asked: Parameters<typeof imported>) {
  const found = await imported(...asked);
  assert.ok(!('refused' in found), JSON.stringify(found));
  return [found.netProfit.amount.amount, found.netProfit.earlier?.amount ?? null, found.imported];
}

test('a year whose figures come from a file says nothing about lines not coded', async () => {
  const counted: unknown[][] = [];
  const found = await imported('2026-04-01', '2027-03-31', { uncoded: 4, counted });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.uncoded, counted], [0, []]);
});

test('bank lines not coded in the period are counted, on accounts in every currency', async () => {
  const counted: unknown[][] = [];
  const found = await imported('2027-04-01', '2027-06-30', { uncoded: 4, counted });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.equal(found.uncoded, 4);
  assert.deepEqual(counted, [['tenant', '2027-06-30', '2027-04-01', null]]);
});

test('a whole imported year comes from the file, whatever the books hold for it', async () => {
  const both = { amount: true, earlier: true, notAdded: false };
  assert.deepEqual(await figures('2026-04-01', '2027-03-31'), ['900', '600', both]);
  assert.deepEqual(await figures('2026-04-01', '2027-03-31', { carried: 7n }), ['900', '600', both]);
  assert.deepEqual(await figures('2026-04-01', '2027-03-31', { opened: '2027-06-30' }), ['900', '600', both]);
  assert.deepEqual(await figures('2025-04-01', '2026-03-31'), ['600', null, { ...both, earlier: false }]);
  const after = await figures('2027-04-01', '2028-03-31', { booked: 50n });
  assert.deepEqual(after, ['50', '900', { amount: false, earlier: true, notAdded: false }]);
  const earlierOnly = await figures('2026-04-01', '2027-03-31', { opened: '', lastYear: 5n });
  assert.deepEqual(earlierOnly, ['900', '600', { ...both, notAdded: true }]);
  const moved = await figures('2026-04-01', '2027-03-31', { profit: true, balanceMonth: 12, booked: 50n });
  assert.deepEqual(moved, ['900', '600', { ...both, notAdded: true }]);
  const beside = await figures('2025-04-01', '2026-03-31', { opened: '', before: 40n });
  assert.deepEqual(beside, ['600', '40', { ...both, earlier: false }]);
  for (const opened of ['', '2027-03-31']) {
    const entered = await figures('2026-04-01', '2027-03-31', { opened, booked: 50n });
    assert.deepEqual(entered, ['900', '600', { ...both, notAdded: true }]);
  }
});

test('the CSV says which column came from a file, and what was left out', async () => {
  const found = await imported('2027-04-01', '2028-03-31', { booked: 50n });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.match(profitAndLossCsv(found), /; year earlier: from an imported file, not proved against the books"\r\n/);
  const locked = await imported('2027-04-01', '2028-03-31', { booked: 50n, locked: true });
  assert.ok(!('refused' in locked), JSON.stringify(locked));
  assert.equal(locked.final, false);
  assert.match(profitAndLossCsv(locked), /not final: an import can be withdrawn; /);
  const filed = await imported('2026-04-01', '2027-03-31', { booked: 50n });
  assert.ok(!('refused' in filed), JSON.stringify(filed));
  assert.equal(filed.final, false);
  assert.match(profitAndLossCsv(filed), /not final: an import can be withdrawn; /);
  assert.match(profitAndLossCsv(filed), /the books also hold amounts for an imported year, which are not added/);
  const first = await imported('2025-04-01', '2026-03-31', { opened: '' });
  assert.equal('comparedWith' in first && first.comparedWith, null);
});

test('part of an imported year, or months of one, cannot be taken from the file', async () => {
  const part = await imported('2026-05-01', '2027-02-28');
  assert.equal('refused' in part && part.refused[0].code, 'before_opening');
  const tail = await imported('2026-05-01', '2027-03-31', { opened: '2027-06-30' });
  assert.equal('refused' in tail && tail.refused[0].code, 'before_opening');
  for (const booked of [0n, 50n]) {
    const months = await imported('2026-04-01', '2027-03-31', { byMonth: true, booked });
    assert.equal('refused' in months && months.refused[0].code, 'no_months_in_imported_year');
  }
});

test('an account nothing was ever posted to keeps its imported income', async () => {
  const accounts = chart.map((held) => (held.code === '400' ? { ...held, ledgerAccount: null as unknown as string } : held));
  const years = { '2027-03-31': [{ ...sold('900', '2026-04-01')[0], account: '400' }] };
  const found = await imported('2026-04-01', '2027-03-31', { accounts, years });
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.sections[0].lines.map(({ amount }) => amount.amount), found.netProfit.amount.amount], [['900'], '900']);
});


test('a year of the books with no income or expense is not set beside an imported one', async () => {
  const years = { '2027-03-31': filed['2027-03-31'] };
  const none = await figures('2026-04-01', '2027-03-31', { opened: '', years });
  assert.deepEqual(none, ['900', null, { amount: true, earlier: false, notAdded: false }]);
  const some = await figures('2026-04-01', '2027-03-31', { opened: '', years, lastYear: 5n });
  assert.deepEqual(some, ['900', '5', { amount: true, earlier: false, notAdded: false }]);
});
