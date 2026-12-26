import assert from 'node:assert/strict';
import test from 'node:test';
import type { ContactDetail } from '../../../../libs/api/src/routes.ts';
import { readDetails, visibleTo } from './directory.ts';

const whole = { name: 'Example Ltd', email: '', country: '', addressLines: [], taxNumber: '' };

test('a new contact needs only a name, which is tidied', () => {
  assert.deepEqual(readDetails({ name: '  Example   Ltd ' }), whole);
});

test('a change needs every field', () => {
  assert.deepEqual(readDetails(whole, true), whole);
  for (const key of Object.keys(whole)) {
    const found = readDetails({ ...whole, [key]: undefined }, true);
    assert.ok('refused' in found && found.refused[0]!.column === key, key);
  }
});

test('a field that is not text or does not fit is refused by name', () => {
  const column = (given: unknown) => {
    const found = readDetails(given);
    return 'refused' in found ? found.refused[0]!.column ?? found.refused[0]!.code : 'accepted';
  };
  assert.equal(column(null), 'name');
  assert.equal(column({ name: 5 }), 'name');
  assert.equal(column({ name: 'A', addressLines: [1] }), 'addressLines');
  assert.equal(column({ name: '  ' }), 'name');
  assert.equal(column({ name: 'A', email: 'a'.repeat(255) }), 'email');
  assert.equal(column({ name: 'A', country: 'NZL' }), 'country');
  assert.equal(column({ name: 'A', addressLines: Array(7).fill('x') }), 'addressLines');
  assert.equal(column({ name: 'A', taxNumber: '1'.repeat(31) }), 'taxNumber');
});

test('a contact shows only the documents the role may read', () => {
  const found = { ...whole, id: 'x', fromSender: false, changedAt: '1', more: false, sales: [{}], purchases: [{}] } as unknown as ContactDetail;
  const seen = (held: string) => {
    const { sales, purchases } = visibleTo(found, (permission) => permission === held);
    return [sales.length, purchases.length];
  };
  assert.deepEqual(seen('sales.read'), [1, 0]);
  assert.deepEqual(seen('purchases.read'), [0, 1]);
});
