import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unmapped } from './held.ts';

test('only a code that needs an account in the currency of the invoice is named, once', () => {
  const paid = (gateway: string, currency = 'USD') => ({ gateway, amount: { amount: '100', currency } });
  const body = JSON.stringify({
    invoice: { total: { amount: '600', currency: 'USD' } },
    payments: [paid('wire'), paid('wire'), paid('card'), paid('cash', 'NZD'), paid('Not A Code'), { ...paid('till', 'NZD'), applied_amount: { amount: '100', currency: 'USD' } }],
  });
  assert.deepEqual(unmapped(body, new Set(['card USD', 'wire NZD'])), [
    { gateway: 'wire', currency: 'USD' },
    { gateway: 'till', currency: 'USD' },
  ]);
});
