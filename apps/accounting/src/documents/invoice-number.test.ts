import assert from 'node:assert/strict';
import { test } from 'node:test';

import { freeSequence, invoiceNumber, isPrefix, usualNumbering } from './invoice-number.ts';

test('a number is the prefix and at least four digits', () => {
  assert.equal(invoiceNumber(usualNumbering), 'INV-0001');
  assert.equal(invoiceNumber({ prefix: '', next: 42 }), '0042');
  assert.equal(invoiceNumber({ prefix: '2027/', next: 12345 }), '2027/12345');
});

test('a number another invoice has is passed over', () => {
  assert.equal(freeSequence(usualNumbering, new Set()), 1);
  assert.equal(freeSequence(usualNumbering, new Set(['inv-0001', 'inv-0002', 'inv-0004'])), 3);
});

test('a prefix is short and has no space', () => {
  assert.equal(isPrefix(''), true);
  assert.equal(isPrefix('x'.repeat(20)), true);
  assert.equal(isPrefix('SI-2027/'), true);
  assert.equal(isPrefix('INV '), false);
  assert.equal(isPrefix('x'.repeat(21)), false);
});
