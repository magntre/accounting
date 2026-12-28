import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAmount, formatDay, numbered } from './format.ts';

test('an amount is grouped, signed and exact however large', () => {
  assert.equal(formatAmount('1234567', 2), '+12,345.67');
  assert.equal(formatAmount('-5', 2), '−0.05');
  assert.equal(formatAmount('0', 2), '0.00');
  assert.equal(formatAmount('-1500', 0), '−1,500');
  assert.equal(formatAmount('12345', 4), '+1.2345');
  assert.equal(formatAmount('900719925474099312', 2), '+9,007,199,254,740,993.12');
});

test('the year is shown only when it is not this one', () => {
  assert.equal(formatDay('2026-03-04', 2026), '4 Mar');
  assert.equal(formatDay('2025-12-31', 2026), '31 Dec 2025');
});

test('a document with no number says so where its number would be', () => {
  assert.deepEqual([numbered('Bill', 'B-7'), numbered('Bill', '')], ['Bill B-7', 'Bill with no number']);
});
