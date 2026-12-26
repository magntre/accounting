import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writtenLines } from './journal.ts';

test('the lines of a journal come back as they were written, without what was not said', () => {
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  assert.deepEqual(
    writtenLines(
      [
        ['400', 'debit', '11500', 'standard_purchase', 'Office chair', 'held'],
        ['820', 'credit', '11500', null, null, null],
      ],
      'NZD',
    ),
    [
      { account: '400', side: 'debit', amount: nzd('11500'), tax: 'standard_purchase', reason: 'Office chair', supplyInfo: 'held' },
      { account: '820', side: 'credit', amount: nzd('11500') },
    ],
  );
  assert.deepEqual(writtenLines([['400', 'debit', '50']], 'NZD'), [{ account: '400', side: 'debit', amount: nzd('50') }]);
});
