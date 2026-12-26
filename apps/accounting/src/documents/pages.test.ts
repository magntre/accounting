import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionsOf } from './pages.ts';

test('crediting is offered to who may write credit notes, while something can be credited', () => {
  assert.deepEqual(actionsOf(() => true, [], false, false, false, 'sales.credits.write'), ['credit', 'add_file']);
  assert.deepEqual(actionsOf(() => true, [], false, false, false, undefined, true), ['refund', 'add_file']);
  assert.deepEqual(actionsOf((permission) => permission !== 'sales.credits.write', [], false, false, false, 'sales.credits.write'), ['add_file']);
  assert.deepEqual(actionsOf((permission) => permission !== 'sales.credits.write', [], false, false, false, undefined, true), ['add_file']);
  assert.deepEqual(actionsOf((permission) => permission !== 'purchases.credits.write', [], false, false, false, 'purchases.credits.write'), ['add_file']);
});

test('a document offers only what there is to do and the user may do', () => {
  const paid = [{ from: 'bank', booked: 'booked' }] as const;
  assert.deepEqual(actionsOf(() => true, [...paid], true, true), ['undo_payment', 'supply_information', 'add_file', 'remove_file']);
  assert.deepEqual(actionsOf(() => false, [...paid], true, true), []);
  assert.deepEqual(actionsOf(() => true, paid.map((payment) => ({ ...payment, undoing: true as const })), false, false), ['add_file']);
  assert.deepEqual(actionsOf((permission) => permission === 'bank.coding.undo', [...paid], true, true), ['undo_payment']);
  assert.deepEqual(actionsOf((permission) => permission === 'bills.supply_info.record', [...paid], true, true), ['supply_information']);
  assert.deepEqual(actionsOf((permission) => permission === 'documents.files.remove', [], false, true), ['remove_file']);
  const others = [
    { from: 'sender', booked: 'booked' },
    { from: 'bank', booked: 'pending' },
    { from: 'bank', booked: 'reversed' },
  ] as const;
  assert.deepEqual(actionsOf(() => true, [...others], false, false), ['add_file']);
});
