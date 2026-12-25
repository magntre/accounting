import assert from 'node:assert/strict';
import test from 'node:test';
import { largestAmount } from '../../../libs/api/src/errors.ts';
import { atMost, formatAmount, parseAmount } from './money.ts';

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

test('euros and US dollars have two decimals', () => {
  for (const currency of ['EUR', 'USD']) {
    assert.equal(parseAmount('1.5', currency), 150n);
    assert.equal(parseAmount('1.005', currency), undefined);
    assert.equal(formatAmount(-5n, currency), '-0.05');
  }
});

test('anything else is not an amount', () => {
  for (const text of ['', ' 1', '1 ', '-1', '+1', '1,000', '1e3', '.5', '5.', '1.005', '$1', '١', '10000000000000']) {
    assert.equal(parseAmount(text, 'NZD'), undefined, text);
  }
  for (const currency of ['XXX', 'constructor', '__proto__']) assert.equal(parseAmount('1', currency), undefined);
});

test('minor units are written with the decimals of the currency', () => {
  const written = [0n, 5n, 100n, -123456n].map((minor) => formatAmount(minor, 'NZD'));
  assert.deepEqual(written, ['0.00', '0.05', '1.00', '-1234.56']);
});

test('the largest amount the screens name is the largest the server takes', () => {
  for (const currency of ['NZD', 'EUR', 'USD']) assert.equal(atMost(currency), `at most ${largestAmount}`);
});
