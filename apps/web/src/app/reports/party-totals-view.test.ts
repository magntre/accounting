import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Money, PartyTotals } from '../../../../../libs/api/src/routes.ts';
import { partyTotalsView } from './party-totals-view.ts';

const nzd = (amount: string): Money => ({ amount, currency: 'NZD' });

const report: PartyTotals = {
  from: '2026-05-01',
  to: '2026-05-31',
  yearFrom: '2026-04-01',
  currency: 'NZD',
  decimals: 2,
  sales: {
    rows: [{ name: 'Harbour Cafe', period: nzd('115000'), year: nzd('230000') }, { name: null, period: nzd('0'), year: nzd('450') }],
    total: { period: nzd('115000'), year: nzd('230450') },
  },
  spending: { rows: [], total: { period: nzd('0'), year: nzd('0') } },
  unconverted: ['AUD', 'USD'],
  unsettled: { count: 0, total: 0, postings: [] },
  final: false,
  closedThrough: null,
};

test('the page lists each name with the period and the year, and says whose name is missing', () => {
  const view = partyTotalsView(report);
  assert.equal(view.title, '1 May 2026 to 31 May 2026, in NZD. The year to date is from 1 Apr 2026. These figures may still change.');
  assert.deepEqual(view.sides[0]!.rows, [{ name: 'Harbour Cafe', period: '1,150.00', year: '2,300.00' }, { name: 'No name', period: '0.00', year: '4.50' }]);
  assert.deepEqual(view.sides[0]!.total, { period: '1,150.00', year: '2,304.50' });
  assert.deepEqual([view.sides[0]!.empty, view.sides[1]!.empty], ['', 'No spending is booked in these days or this year.']);
  assert.equal(view.unnamed, '"No name" is money booked with no contact, such as a journal written by hand.');
  assert.equal(view.unconverted, 'Money in AUD, USD is not in these totals.');
});

test('with every amount named and in one currency the page adds no notes', () => {
  const view = partyTotalsView({ ...report, sales: report.spending, unconverted: [] });
  assert.deepEqual([view.unnamed, view.unconverted, view.notes, view.warnings], ['', '', [], []]);
  assert.equal(view.sides[0]!.empty, 'No sales are booked in these days or this year.');
});

test('bookings not in the figures, closed books and a final period are said', () => {
  const postings = [{ state: 'refused' }, { state: 'queued' }] as PartyTotals['unsettled']['postings'];
  const view = partyTotalsView({ ...report, unsettled: { count: 2, total: 2, postings }, closedThrough: '2026-05-31' });
  assert.deepEqual(view.warnings, ['1 booking refused by the ledger is not in these figures. See Refused bookings, from Summary.']);
  assert.deepEqual(view.notes, ['1 more booking is still on the way to the ledger and not in these figures yet.']);
  assert.match(view.title, /The books are closed through 31 May 2026\./);
  assert.match(partyTotalsView({ ...report, final: true }).title, /Final: the ledger takes no more entries for this period\.$/);
});
