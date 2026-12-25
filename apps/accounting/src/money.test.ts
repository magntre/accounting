import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAmount } from './money.ts';

test('text becomes minor units', () => {
  for (const [text, minor] of [
    ['0', 0n],
    ['1', 100n],
    ['1.5', 150n],
    ['1.05', 105n],
    ['007.00', 700n],
    ['9999999999999.99', 999999999999999n],
  ] as const) {
    assert.equal(parseAmount(text, 'NZD'), minor, text);
  }
});

test('anything else is not an amount', () => {
  for (const text of ['', ' 1', '1 ', '-1', '+1', '1,000', '1e3', '.5', '5.', '1.005', '$1', '١', '10000000000000']) {
    assert.equal(parseAmount(text, 'NZD'), undefined, text);
  }
  for (const currency of ['XXX', 'constructor', '__proto__']) assert.equal(parseAmount('1', currency), undefined);
});
