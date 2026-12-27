import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proposed, taxByAccount } from './choices.ts';

const account = (code: string, role: string | null = null) => ({ code, role });
const row = (code: string, reason: string | null = null) => ({ code, reason });

test('the last coding proposes its one account and tax code, the tax account left aside', () => {
  const entry = [account('400'), account('820', 'tax')];
  assert.deepEqual(proposed(entry, [row('standard_purchase')]), { account: '400', tax: 'standard_purchase' });
  assert.deepEqual(proposed([account('820', 'tax')], []), { account: '820' });
  assert.deepEqual(proposed([account('400')], [row('zero_sale', 'exported')]), { account: '400', tax: 'zero_sale', reason: 'exported' });
});

test('a split coding proposes only what its parts share', () => {
  assert.deepEqual(proposed([account('400'), account('401')], []), {});
  assert.deepEqual(proposed([account('400'), account('400')], [row('standard_purchase'), row('exempt')]), { account: '400' });
});

test('the clearing and difference rows of a foreign line are not what was chosen', () => {
  const rows = [account('498', 'fx_clearing'), account('498', 'fx_clearing'), account('499', 'fx_result')];
  assert.deepEqual(proposed([account('400'), account('820', 'tax'), ...rows], [row('standard_purchase')]), { account: '400', tax: 'standard_purchase' });
  assert.deepEqual(proposed([account('820', 'tax'), ...rows], []), { account: '820' });
});

test('a coding that paid documents proposes no account, and tax still to fall due is left aside', () => {
  assert.deepEqual(proposed([account('400')], [row('standard_purchase')], true), {});
  assert.deepEqual(proposed([account('200'), account('821', 'tax_pending')], []), { account: '200' });
});

test('each account keeps the tax code of its newest coding that named no other account', () => {
  const side = (match: string, account: string, tax: string, reason: string | null = null) => ({ match, account, tax, reason, date: '2026-02-03', text: match });
  const last = taxByAccount([
    side('split', '400', 'exempt'),
    side('split', '401', 'exempt'),
    side('newer', '400', 'zero_sale', 'exported'),
    side('newer', '400', 'zero_sale', 'exported'),
    side('older', '400', 'standard_purchase'),
  ]);
  assert.deepEqual([...last], [['400', { tax: 'zero_sale', reason: 'exported', date: '2026-02-03', text: 'newer' }]]);
});
