import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalanceSheet } from '../../../../../libs/api/src/routes.ts';
import { Api } from '../api.ts';
import { balanceSheetView } from './balance-sheet-view.ts';
import { balanceSheet, balanceSheetExport } from './reports-api.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const figures = (amount: string) => ({ amount: money(amount), earlier: null, change: null });
const report: BalanceSheet = {
  date: '2026-03-31',
  comparedWith: null,
  currency: 'NZD',
  decimals: 2,
  sections: [
    { key: 'assets', ...figures('100000'), lines: [{ key: 'bank', name: 'Bank', box: null, ...figures('100000'), accounts: [{ code: '1000', name: 'Everyday', ...figures('100000') }] }] },
    { key: 'liabilities', ...figures('0'), lines: [] },
    { key: 'equity', ...figures('100000'), lines: [{ key: 'year_earnings', name: 'Profit this year', box: null, ...figures('100000'), accounts: [] }] },
  ],
  difference: figures('0'),
  unconverted: [],
  converted: [],
  oneMoment: true,
  final: false,
  changedWhileReading: false,
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
  uncoded: 0,
};

test('the three sections are listed with their lines, accounts and totals', () => {
  const view = balanceSheetView(report, false);
  const shut = balanceSheetView({ ...report, closedThrough: '2026-09-30' }, false);
  assert.ok(shut.title.endsWith('The books are closed through 30 Sep 2026. They can be opened again in Settings, Close the books.'), shut.title);
  assert.ok(!shut.notes.includes('The books are closed through 30 Sep 2026. They can be opened again in Settings, Close the books.'));
  assert.ok(balanceSheetView({ ...report, closedThrough: '2026-02-28' }, false).notes.includes('The books are closed through 28 Feb 2026. They can be opened again in Settings, Close the books.'));
  assert.deepEqual(
    view.rows.map((row) => [row.kind, row.name, row.amount, row.code].filter(Boolean).join(' ')),
    [
      'section Assets',
      'line Bank 1,000.00',
      'account Everyday 1,000.00 1000',
      'total Total assets 1,000.00',
      'section Liabilities',
      'total Total liabilities 0.00',
      'section Equity',
      'line Profit this year 1,000.00',
      'total Total equity 1,000.00',
    ],
  );
  assert.equal(view.title, 'At 31 Mar 2026. These figures may still change.');
  assert.deepEqual([view.warnings, view.notes, view.headings], [[], [], ['Amount', '']]);
});

test('bank lines not coded up to the day of the sheet are said beside the figures', () => {
  assert.deepEqual([0, 1, 2].map((uncoded) => balanceSheetView({ ...report, uncoded }, false).uncoded), [
    '',
    '1 bank line up to this day is not coded yet, so its money is not in these figures.',
    '2 bank lines up to this day are not coded yet, so their money is not in these figures.',
  ]);
});

test('a difference is shown and said, and so is what a comparison cannot give', () => {
  const view = balanceSheetView({ ...report, difference: figures('-500') }, true);
  assert.deepEqual([view.rows.at(-1)!.name, view.rows.at(-1)!.amount], ['Difference', '−5.00']);
  assert.match(view.warnings[0]!, /books are wrong, or an account of the ledger is not in the chart/);
  assert.deepEqual(view.notes, ['The books have no earlier balance date to compare with.']);
  const compared = balanceSheetView({ ...report, comparedWith: '2025-03-31' }, true);
  assert.deepEqual(compared.headings, ['31 Mar 2026', '31 Mar 2025']);
  const before = { ...report, comparedWith: '2025-03-31', difference: { ...figures('0'), earlier: money('-500') } };
  assert.equal(balanceSheetView(before, true).rows.at(-1)!.name, 'Difference');
  assert.equal(balanceSheetView({ ...report, sections: [] }, false).empty, true);
});

test('a difference in accounts read one by one asks to read again and does not call the books wrong', () => {
  for (const [moved, said] of [
    [{ changedWhileReading: true }, /nothing\. Something was booked while this was read.*If the difference stays/],
    [{ changedWhileReading: false }, /nothing\. The accounts were read one by one.*If the difference stays/],
  ] as const) {
    const view = balanceSheetView({ ...report, ...moved, oneMoment: false, difference: figures('-500') }, false);
    assert.equal(view.rows.at(-1)!.name, 'Difference');
    assert.deepEqual(view.warnings, []);
    assert.match(view.notes[0]!, said);
  }
});

test('a difference read in one moment calls the books wrong, whatever was booked meanwhile', () => {
  const view = balanceSheetView({ ...report, changedWhileReading: true, difference: figures('-500') }, false);
  assert.match(view.warnings[0]!, /books are wrong/);
  assert.match(view.warnings[1]!, /Press Show/);
});

test('a locked day, a change while reading and other currencies are said', () => {
  const other = { code: '1010', name: 'Euro account', currency: 'EUR', decimals: 2, yearEarlier: true, debit: money('5000', 'EUR'), credit: null };
  const view = balanceSheetView({ ...report, final: true, changedWhileReading: true, unconverted: [other] }, false);
  assert.equal(view.title, 'At 31 Mar 2026. Final: the ledger takes no more entries for this day.');
  assert.match(view.warnings[0]!, /Press Show/);
  assert.doesNotMatch(view.notes.join(), /one by one/);
  assert.match(balanceSheetView({ ...report, oneMoment: false }, false).notes.join(), /one by one/);
  assert.deepEqual(
    view.unconverted.map((row) => `${row.name}: ${row.balance}`),
    ['1010 Euro account, at the earlier date: 50.00 EUR debit'],
  );
});

test('a missing rate is said for the day, the earlier day or both', () => {
  const held = (yearEarlier: boolean) => ({ code: '1010', name: 'Euro account', currency: 'EUR', decimals: 2, yearEarlier, debit: money('5000', 'EUR'), credit: null });
  const said = (...columns: boolean[]) => balanceSheetView({ ...report, comparedWith: '2025-03-31', unconverted: columns.map(held) }, true).rateMissing;
  const words = (days: string) => `An exchange rate is missing for ${days}. Add every missing one in Settings, Exchange rates, and these balances are counted at those rates.`;
  assert.equal(said(), '');
  assert.equal(said(false), words('this day'));
  assert.equal(said(true), words('31 Mar 2025, the earlier date'));
  assert.equal(said(false, true), words('this day and for 31 Mar 2025, the earlier date'));
});

test('a converted balance shows its own amount, what the totals hold and the rate used, either way round', () => {
  const euro = { code: '1010', name: 'Euro account', currency: 'EUR', decimals: 2, yearEarlier: false, debit: money('5000', 'EUR'), credit: null };
  const rate = { rateDate: '2026-03-30' };
  const view = balanceSheetView(
    {
      ...report,
      converted: [
        { ...euro, ...rate, value: money('9750'), rate: '1.95000000', quote: 'home_per_foreign' },
        { ...euro, ...rate, code: '2010', name: 'Dollar card', currency: 'USD', yearEarlier: true, debit: null, credit: money('6060', 'USD'), value: money('-10000'), rate: '0.60600000', quote: 'foreign_per_home' },
      ],
    },
    false,
  );
  assert.deepEqual(
    view.converted.map((row) => `${row.name}: ${row.balance}, ${row.worth}, ${row.rate}`),
    [
      '1010 Euro account: 50.00 EUR debit, 97.50 NZD, 1 EUR = 1.9500 NZD of 30 Mar 2026',
      '2010 Dollar card, at the earlier date: 60.60 USD credit, 100.00 NZD, 1 NZD = 0.6060 USD of 30 Mar 2026',
    ],
  );
});

test('the sheet is asked with its day and comparison, and one not as agreed is a bad answer', async () => {
  const asked = { date: report.date, compare: true };
  const paths: string[] = [];
  const read = (body: unknown) =>
    balanceSheet(
      new Api(async (path) => {
        paths.push(path);
        return Response.json(body);
      }),
      asked,
    );
  assert.equal((await read(report)).date, report.date);
  assert.equal(paths[0], '/api/reports/balance-sheet?date=2026-03-31&compare=true');
  assert.equal(balanceSheetExport(asked), '/api/reports/balance-sheet/export?date=2026-03-31&compare=true');
  const held = { code: '1010', name: 'Euro account', currency: 'EUR', decimals: 2, yearEarlier: false, debit: money('5000', 'EUR'), credit: null, value: money('9750'), rate: '1.95', quote: 'home_per_foreign', rateDate: '2026-03-30' };
  const wrong = [
    { uncoded: undefined },
    { date: '2026-03-30' },
    { comparedWith: undefined },
    { comparedWith: 5 },
    { sections: undefined },
    { difference: undefined },
    { difference: { ...report.difference, amount: money('1', 'EUR') } },
    { unconverted: [{ code: '1' }] },
    { unsettled: { count: 0 } },
    { decimals: 9 },
    { final: undefined },
    { converted: undefined },
    ...[{ value: money('1', 'EUR') }, { rate: 1.95 }, { rateDate: 'soon' }, { quote: 'either' }].map((change) => ({ converted: [{ ...held, ...change }] })),
  ];
  assert.equal((await read({ ...report, converted: [held] })).converted.length, 1);
  for (const change of wrong) {
    await assert.rejects(read({ ...report, ...change }), { code: 'bad_answer' }, JSON.stringify(change));
  }
});
