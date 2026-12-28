import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Database } from '../database/database.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';
import { partyTotalsCsv } from './export.ts';
import { buildPartyTotals, countedFrom, partyTotals, type Counted, type Party } from './party-totals.ts';
import type { Reads } from './trial-balance.ts';

const line = (type: Counted['type'], date: string, entryId: string, cents: number, given: Partial<Counted> = {}): Counted => ({
  type,
  date,
  entryId,
  side: (cents > 0) === (type === 'income') ? 'SIDE_CREDIT' : 'SIDE_DEBIT',
  amount: String(Math.abs(cents)),
  currency: 'NZD',
  ...given,
});

const party = (entryId: string, name: string): Party => ({ entryId, key: name.toLowerCase(), name });

const lines = [
  line('income', '2026-04-10', 'a1', 100_000),
  line('income', '2026-09-03', 'a2', 40_000),
  line('income', '2026-09-20', 'a3', -5_000),
  line('income', '2026-09-21', 'b1', 70_000),
  line('income', '2026-09-30', 'n1', 1_234),
  line('income', '2026-10-01', 'b2', 999_999),
  line('income', '2026-03-31', 'old', 888_888),
  line('expense', '2026-09-01', 's1', 30_000),
  line('expense', '2026-04-01', 's2', 45_000),
  line('expense', '2026-09-06', 'wages', 250_000),
  line('expense', '2026-09-07', 'z1', 8_000),
  line('expense', '2026-09-08', 'z2', -8_000),
  line('expense', '2026-09-09', 'usd', 7_000, { currency: 'USD' }),
];

const parties = [
  party('a1', 'Alder'), party('a2', 'ALDER'), party('a3', 'Alder'), party('b1', 'Birch'), party('b2', 'Birch'),
  party('old', 'Alder'), party('s1', 'Cedar'), party('s2', 'Cedar'), party('z1', 'Zero'), party('z2', 'Zero'),
];

const built = buildPartyTotals(lines, parties, 'NZD', { from: '2026-09-01', to: '2026-09-30' }, '2026-04-01');

const shown = ({ rows, total }: typeof built.sales) => [
  ...rows.map(({ name, period, year }) => [name, period.amount, year.amount]),
  ['total', total.period.amount, total.year.amount],
];

test('each name has its month and its financial year, largest year first and money with no name last', () => {
  assert.deepEqual(shown(built.sales), [
    ['ALDER', '35000', '135000'],
    ['Birch', '70000', '70000'],
    [null, '1234', '1234'],
    ['total', '106234', '206234'],
  ]);
  assert.deepEqual(shown(built.spending), [
    ['Cedar', '30000', '75000'],
    [null, '250000', '250000'],
    ['total', '280000', '325000'],
  ]);
  assert.deepEqual(built.unconverted, ['USD']);
});

test('a period reaching before the financial year is counted whole, and the year from its own start', () => {
  const across = buildPartyTotals(lines, parties, 'NZD', { from: '2026-03-01', to: '2026-04-30' }, '2026-04-01');
  assert.deepEqual(shown(across.sales), [['Alder', '988888', '100000'], ['total', '988888', '100000']]);
});

test('the file names money with no name and says what was not counted', () => {
  const file = partyTotalsCsv({
    from: '2026-09-01', to: '2026-09-30', yearFrom: '2026-04-01', currency: 'NZD', decimals: 2, ...built,
    unsettled: { count: 0, postings: [] }, final: true, closedThrough: null,
  });
  const rows = file.split('\r\n');
  const note = '"amounts in USD are not counted; accounts of the chart only, read one by one and not at one moment"';
  assert.equal(rows[0], 'side,name,currency,2026-09-01 to 2026-09-30,2026-04-01 to 2026-09-30,note');
  assert.equal(rows[3], `sales,no name,NZD,12.34,12.34,${note}`);
  assert.equal(rows[4], `total: sales,,NZD,1062.34,2062.34,${note}`);
});

test('the year is counted from the opening date only when the books began inside it without its profit so far', () => {
  const opening = { date: '2026-07-01', profit: false };
  assert.equal(countedFrom('2026-04-01', opening), '2026-07-01');
  assert.equal(countedFrom('2026-04-01', { ...opening, profit: true }), '2026-04-01');
  assert.equal(countedFrom('2027-04-01', opening), '2027-04-01');
  assert.equal(countedFrom('2026-04-01', null), '2026-04-01');
});

function books(imported: boolean) {
  const answers: [RegExp, object[]][] = [
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, [{ startsOn: '2000-01-01', balanceMonth: 3 }]],
    [/^SELECT time_zone/, [{ timeZone: 'Pacific/Auckland' }]],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT a\.id, a\.code/, [['100', 'asset'], ['200', 'income'], ['400', 'expense']].map(([code, type]) => (
      { id: `a${code}`, code, name: code, type, ledgerAccount: `l${code}` }
    ))],
    [/^SELECT FROM history_imports/, imported ? [{}] : []],
    [/^SELECT (p\.posting_date|r\.id|external_id)/, []],
    [/WITH entries/, [party('a1', 'Alder'), party('s2', 'Cedar')]],
  ];
  const query = async (text: string) => {
    const rows = answers.find(([asked]) => asked.test(text))![1];
    return { rows, rowCount: rows.length };
  };
  return { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
}

const posted = (entry_id: string, side: string, posting_date: string, amount: string) =>
  ({ entry_id, entry_external_id: 'x', posting_date, side, amount, currency: 'NZD' });

const booked: Record<string, ReturnType<typeof posted>[]> = {
  l200: [posted('a1', 'SIDE_CREDIT', '2025-05-20', '900')],
  l400: [posted('s2', 'SIDE_DEBIT', '2025-03-10', '300'), posted('s2', 'SIDE_DEBIT', '2025-05-10', '700')],
};

async function asked(range: { from: string; to: string } | null, imported = false) {
  const ledger = asTheLedger({
    listAccountLines: async (_: string, __: string, account: string, { from_date: from, to_date: to }: { from_date: string; to_date: string }) => ({
      lines: booked[account]!.filter(({ posting_date: date }) => date >= from && date <= to),
      next_page_token: '',
      final: true,
    }),
  }) as unknown as Reads;
  const report = await partyTotals(books(imported), ledger, 'tenant', { range, now: new Date('2025-06-01T00:00:00Z') });
  return 'refused' in report ? report.refused[0]!.code : report;
}

test('the ledger is read from the earlier of the period and the year, and no dates means this year', async () => {
  const [may, across, usual] = await Promise.all([
    asked({ from: '2025-05-01', to: '2025-05-31' }),
    asked({ from: '2025-03-01', to: '2025-05-31' }),
    asked(null),
  ]);
  assert.ok(typeof may !== 'string' && typeof across !== 'string' && typeof usual !== 'string', JSON.stringify([may, across, usual]));
  const money = { amount: '700', currency: 'NZD' };
  assert.deepEqual(may.spending.rows, [{ name: 'Cedar', period: money, year: money }]);
  const sale = { amount: '900', currency: 'NZD' };
  assert.deepEqual(may.sales.rows, [{ name: 'Alder', period: sale, year: sale }]);
  assert.deepEqual([across.spending.total.period.amount, across.spending.total.year.amount], ['1000', '700']);
  assert.deepEqual([usual.from, usual.to, usual.yearFrom], ['2025-04-01', '2025-06-01', '2025-04-01']);
  assert.equal(await asked(null, true), 'imported_year');
});
