import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProfitAndLoss } from '../../../../../../libs/api/src/routes.ts';
import { profitSummary } from './profit-summary.ts';
import { visibleWidgets } from './registry.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });
const figures = (amount: string) => ({ amount: money(amount), earlier: money('100'), change: money('0') });
const report = {
  from: '2025-04-01',
  to: '2026-03-31',
  comparedWith: null,
  currency: 'NZD',
  decimals: 2,
  sections: [{ key: 'sales', lines: [{}], ...figures('50000') }],
  netProfit: figures('-1250'),
  unsettled: { count: 0, postings: [] },
  unconverted: [],
  oneMoment: true,
  final: false,
} as unknown as ProfitAndLoss;

test('the profit widget gives sales and net profit', () => {
  const summary = profitSummary(report);
  assert.equal(summary.period, '1 Apr 2025 to 31 Mar 2026, in NZD. These figures may still change.');
  assert.deepEqual(summary.rows.map(({ label, amount }) => [label, amount]), [['Sales', '500.00'], ['Net profit', '\u221212.50']]);
  assert.deepEqual(summary.notes, []);
});

test('nothing booked gives no rows, and what is left out is said', () => {
  const empty = profitSummary({ ...report, sections: [], unconverted: [{}] } as unknown as ProfitAndLoss);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.notes, ['Some accounts in other currencies are not in these figures.']);
});

test('figures that may be short of something say so', () => {
  const short = { ...report, decimals: null, final: true, oneMoment: false, changedWhileReading: true, unsettled: { count: 1, postings: [] } } as unknown as ProfitAndLoss;
  const summary = profitSummary(short);
  assert.match(summary.period, /in the smallest unit\. Final: the ledger takes no more entries for this period\.$/);
  assert.equal(summary.notes.length, 3);
});

test('a widget the user may not see is left out', () => {
  assert.deepEqual(visibleWidgets((permission) => permission !== 'bank.read').map(({ id }) => id), ['what-waits', 'owed-to-you', 'owed-by-you', 'profit']);
  assert.deepEqual(visibleWidgets((permission) => permission !== 'sales.read').map(({ id }) => id), ['what-waits', 'in-the-bank', 'owed-by-you', 'profit']);
  assert.deepEqual(visibleWidgets((permission) => permission !== 'purchases.read').map(({ id }) => id), ['what-waits', 'in-the-bank', 'owed-to-you', 'profit']);
});
