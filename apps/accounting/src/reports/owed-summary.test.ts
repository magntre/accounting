import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOwedSummary, summarySide, type Summed } from './owed-summary.ts';

test('a side holds its own currencies as money, and nothing owed is an empty list', () => {
  const rows: Summed[] = [
    { kind: 'bill', currency: 'NZD', count: 1, owing: '700', overdueCount: 0, overdue: '0' },
    { kind: 'invoice', currency: 'NZD', count: 3, owing: '11500', overdueCount: 2, overdue: '9000' },
  ];
  assert.deepEqual(summarySide('invoice', rows), {
    totals: [
      {
        currency: 'NZD',
        decimals: 2,
        owing: { amount: '11500', currency: 'NZD' },
        count: 3,
        overdue: { amount: '9000', currency: 'NZD' },
        overdueCount: 2,
      },
    ],
  });
  assert.deepEqual(summarySide('invoice', rows.slice(0, 1)), { totals: [] });
});

test('each side holds its own kind and is left out without the permission to see it', () => {
  const rows: Summed[] = [
    { kind: 'bill', currency: 'NZD', count: 1, owing: '700', overdueCount: 0, overdue: '0' },
    { kind: 'invoice', currency: 'NZD', count: 3, owing: '11500', overdueCount: 2, overdue: '9000' },
  ];
  const both = buildOwedSummary('2026-08-01', rows, () => true);
  assert.deepEqual(
    [both.receivable!.totals[0]!.owing.amount, both.payable!.totals[0]!.owing.amount],
    ['11500', '700'],
  );
  assert.deepEqual(buildOwedSummary('2026-08-01', rows, (permission) => permission === 'purchases.read'), {
    date: '2026-08-01',
    payable: both.payable,
  });
});
