import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFields } from './drafts.ts';

const empty = { supplier: null, number: null, date: null, dueDate: null, currency: null, reference: null, note: null, lines: [] };
const line = { description: null, account: null, amount: null, taxCode: null, tax: null };

test('a draft may miss any field, and keeps only the fields it knows', () => {
  assert.deepEqual(readFields({}), empty);
  assert.deepEqual(readFields({ supplier: 'Example Supplier', other: 1, lines: [{ amount: '-5', more: true }] }), {
    ...empty,
    supplier: 'Example Supplier',
    lines: [{ ...line, amount: '-5' }],
  });
});

test('a field that is there is of its shape', () => {
  assert.ok(readFields({ lines: [{ amount: '9'.repeat(15) }] }));
  for (const given of [
    undefined,
    [],
    { supplier: '' },
    { supplier: 'two\nlines' },
    { number: 'x'.repeat(51) },
    { date: '2027-02-30' },
    { currency: 'nzd' },
    { note: 'x'.repeat(501) },
    { lines: {} },
    { lines: [null] },
    { lines: [{ amount: 100 }] },
    { lines: [{ amount: '1.50' }] },
    { lines: [{ tax: '-0' }] },
    { lines: [{ amount: '1'.repeat(16) }] },
    { lines: Array.from({ length: 101 }, () => ({})) },
  ])
    assert.equal(readFields(given), undefined, JSON.stringify(given));
});
