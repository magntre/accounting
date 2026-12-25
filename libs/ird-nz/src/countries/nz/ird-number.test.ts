import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseIrdNumber } from './ird-number.ts';

test('Payday Filing File Upload Specification 2027 to 2028, V1.2, section 5.8, pages 66 and 67', () => {
  assert.equal(parseIrdNumber('49091850'), '049091850');
  assert.equal(parseIrdNumber('35901981'), '035901981');
  assert.equal(parseIrdNumber('136410132'), '136410132');
  assert.throws(() => parseIrdNumber('9125568'), { code: 'invalid-ird-number' });
});

test('refuses a wrong check digit, a number out of range and other text', () => {
  for (const text of ['49091851', '136410133', '09999999', '200000008', ' 49091850', '200000005', '09999996', '']) {
    assert.throws(() => parseIrdNumber(text), { code: 'invalid-ird-number' });
  }
});

test('accepts the valid numbers closest to each end of the range', () => {
  assert.equal(parseIrdNumber('10000009'), '010000009');
  assert.equal(parseIrdNumber('199999990'), '199999990');
});
