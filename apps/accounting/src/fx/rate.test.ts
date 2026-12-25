import assert from 'node:assert/strict';
import test from 'node:test';
import { decimalsOf, foreignCurrencies } from '../money.ts';
import { homePerForeign, scaledRate, toHome, type Quote } from './rate.ts';

const rate = (quoted: string, quote: Quote, currency = 'USD') => ({ currency, date: '2026-03-02', quoted, quote });
const usd = (minor: bigint) => ({ minor, currency: 'USD' });
const nzd = (minor: bigint) => ({ minor, currency: 'NZD' });

test('a rate is decimal text above zero with ten digits on each side', () => {
  assert.equal(scaledRate('1.6'), 16_000_000_000n);
  assert.equal(scaledRate('1234567890.0123456789'), 12_345_678_900_123_456_789n);
  for (const text of ['', '0', '0.0', '-1', '+1', '1.', '.5', '1e3', '1,6', ' 1', '12345678901', '1.12345678901']) {
    assert.equal(scaledRate(text), undefined, text);
  }
});

test('home per foreign multiplies and foreign per home divides', () => {
  assert.deepEqual(toHome(usd(11_500n), rate('1.6', 'home_per_foreign'), 'NZD'), nzd(18_400n));
  assert.deepEqual(toHome(usd(1_000_000n), rate('0.60', 'foreign_per_home'), 'NZD'), nzd(1_666_667n));
  assert.deepEqual(toHome(usd(1_000_000n), rate('0.57', 'foreign_per_home'), 'NZD'), nzd(1_754_386n));
});

test('half a cent goes down, anything above it up, on either side of zero', () => {
  const at = (quoted: string) => [1n, -1n].map((minor) => toHome(usd(minor), rate(quoted, 'home_per_foreign'), 'NZD')!.minor);
  assert.deepEqual(at('1.5'), [1n, -1n]);
  assert.deepEqual(at('1.5000000001'), [2n, -2n]);
  assert.deepEqual(at('0.5'), [0n, 0n]);
  assert.deepEqual(toHome(usd(3n), rate('2', 'foreign_per_home'), 'NZD'), nzd(1n));
});

test('large amounts keep every cent, and a value past the money limit is refused', () => {
  const large = toHome({ minor: 999_999_999_999_999n, currency: 'EUR' }, rate('1', 'home_per_foreign', 'EUR'), 'NZD');
  assert.deepEqual(large, nzd(999_999_999_999_999n));
  assert.equal(toHome(usd(999_999_999_999_999n), rate('1.0000000001', 'home_per_foreign'), 'NZD'), undefined);
  assert.equal(toHome(usd(500_000_000_000_000n), rate('2', 'home_per_foreign'), 'NZD'), undefined);
  assert.deepEqual(toHome(usd(123_456_789_012_345n), rate('1.5', 'home_per_foreign'), 'NZD'), nzd(185_185_183_518_517n));
  assert.deepEqual(toHome(usd(123_456_789_012_345n), rate('1.5000000001', 'home_per_foreign'), 'NZD'), nzd(185_185_183_530_863n));
});

test('a rate converts only its own currency', () => {
  assert.throws(() => toHome(usd(1n), rate('1.9', 'home_per_foreign', 'EUR'), 'NZD'), /EUR rate does not convert USD/);
});

test('either quote direction gives home units for one foreign unit', () => {
  assert.equal(homePerForeign(rate('1.6', 'home_per_foreign')), 16_000_000_000n);
  assert.equal(homePerForeign(rate('0.625', 'foreign_per_home')), 16_000_000_000n);
});

test('every currency switched on has decimals', () => {
  for (const currency of foreignCurrencies) assert.equal(decimalsOf(currency), 2, currency);
});

test('text that is not a rate is never converted', () => {
  assert.throws(() => toHome(usd(1n), rate('1,6', 'home_per_foreign'), 'NZD'), /not a rate/);
});
