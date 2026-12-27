import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveOf, type OpeningGst } from './opening-gst.ts';

const accounts = [
  { role: 'tax' as const, id: 'gst', code: '2200' },
  { role: 'tax_pending' as const, id: 'waiting', code: '2210' },
];
const found = (difference: bigint): OpeningGst => ({ date: '2026-03-31', currency: 'NZD', carried: difference, held: 0n, difference });

test('GST the open items carry and the opening does not hold moves to the unpaid account, or back from it', () => {
  for (const [difference, from, to] of [[9000n, '2200', '2210'], [-9000n, '2210', '2200']] as const) {
    const move = moveOf(found(difference), accounts);
    assert.ok(!('refused' in move));
    assert.deepEqual([move.from, move.to], [from, to]);
    assert.deepEqual(move.lines.map(({ side, amount }) => [side, amount]), [['debit', 9000n], ['credit', 9000n]]);
  }
  const without = moveOf(found(1n), accounts.slice(1));
  assert.ok('refused' in without);
  assert.equal(without.refused[0].code, 'no_role');
});
