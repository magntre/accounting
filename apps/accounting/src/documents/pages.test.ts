import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionsOf } from './pages.ts';

const [wanted, unwanted] = [{ wanted: true, withdrawable: false }, { wanted: false, withdrawable: false }];

test('crediting is offered to who may write credit notes, while something can be credited', () => {
  assert.deepEqual(actionsOf(() => true, [], unwanted, false, undefined, 'sales.credits.write'), ['credit', 'add_file']);
  assert.deepEqual(actionsOf(() => true, [], unwanted, false, undefined, undefined, true), ['refund', 'add_file']);
  assert.deepEqual(actionsOf((permission) => permission !== 'sales.credits.write', [], unwanted, false, undefined, 'sales.credits.write'), ['add_file']);
  assert.deepEqual(actionsOf((permission) => permission !== 'sales.credits.write', [], unwanted, false, undefined, undefined, true), ['add_file']);
  assert.deepEqual(actionsOf((permission) => permission !== 'purchases.credits.write', [], unwanted, false, undefined, 'purchases.credits.write'), ['add_file']);
});

test('a document offers only what there is to do and the user may do', () => {
  const paid = [{ from: 'bank', booked: 'booked' }] as const;
  assert.deepEqual(actionsOf(() => true, [...paid], wanted, true), ['undo_payment', 'supply_information', 'add_file', 'remove_file']);
  assert.deepEqual(actionsOf(() => false, [...paid], wanted, true), []);
  assert.deepEqual(actionsOf(() => true, paid.map((payment) => ({ ...payment, undoing: true as const })), unwanted, false), ['add_file']);
  assert.deepEqual(actionsOf((permission) => permission === 'bank.coding.undo', [...paid], wanted, true), ['undo_payment']);
  assert.deepEqual(actionsOf((permission) => permission === 'bills.supply_info.record', [...paid], wanted, true), ['supply_information']);
  assert.deepEqual(actionsOf((permission) => permission === 'bills.supply_info.record', [], { wanted: false, withdrawable: true }, false), ['withdraw_supply_information']);
  assert.deepEqual(actionsOf(() => false, [], { wanted: false, withdrawable: true }, false), []);
  assert.deepEqual(actionsOf((permission) => permission === 'documents.files.remove', [], unwanted, true), ['remove_file']);
  const others = [
    { from: 'sender', booked: 'booked' },
    { from: 'bank', booked: 'pending' },
    { from: 'bank', booked: 'reversed' },
  ] as const;
  assert.deepEqual(actionsOf(() => true, [...others], unwanted, false), ['add_file']);
});
