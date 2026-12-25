import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNzd } from './money.ts';

test('reads dollars and cents as New Zealand money', () => {
  for (const [text, cents] of [
    ['0', 0n],
    ['926.28', 92628n],
    ['5.6', 560n],
    ['9999999999999.99', 999999999999999n],
  ] as const) {
    assert.deepEqual(parseNzd(text), { minor: cents, currency: 'NZD' });
  }
});

test('refuses anything else without repeating it', () => {
  for (const text of ['', '-1', '1.234', '1,000', '.5', '1.', '01', '1e3', ' 1', '10000000000000']) {
    assert.throws(() => parseNzd(text), { code: 'invalid-amount' });
  }
  assert.throws(() => parseNzd('secret'), (error: Error) => !error.message.includes('secret'));
});
