import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionsOf } from './pages.ts';

test('a document offers only what there is to do and the user may do', () => {
  const paid = [{ from: 'bank', booked: 'booked' }] as const;
  assert.deepEqual(actionsOf(() => true, [...paid], true), ['undo_payment', 'supply_information']);
  assert.deepEqual(actionsOf(() => false, [...paid], true), []);
  assert.deepEqual(actionsOf((permission) => permission === 'bank.coding.undo', [...paid], true), ['undo_payment']);
  assert.deepEqual(actionsOf((permission) => permission === 'bills.supply_info.record', [...paid], true), ['supply_information']);
  const others = [
    { from: 'sender', booked: 'booked' },
    { from: 'bank', booked: 'pending' },
    { from: 'bank', booked: 'reversed' },
  ] as const;
  assert.deepEqual(actionsOf(() => true, [...others], false), []);
});
