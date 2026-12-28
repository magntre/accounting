import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerOf } from './add-items.ts';

const totals = { receivable: 0n, payable: 115_00n, taxPending: -15_00n, foreign: [] };
const planned = { currency: 'NZD', added: [], known: 1, contacts: 0, totals, opening: totals };

test('says the GST differs and that there is a move only when so', () => {
  const same = answerOf(planned, undefined);
  assert.deepEqual([same.added, same.known, same.gstDiffers, same.gstToMove], [0, 1, false, false]);
  const other = answerOf({ ...planned, opening: { ...totals, taxPending: 0n } }, { difference: -15_00n });
  assert.deepEqual([other.gstDiffers, other.gstToMove], [true, true]);
});
