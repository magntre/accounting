import assert from 'node:assert/strict';
import { test } from 'node:test';
import { madeRate, movedText, sideText } from './conversion-texts.ts';

const money = (amount: string, currency: string) => ({ amount, currency });
const pair = (sold: string, from: string, bought: string, to: string) => ({ sold: money(sold, from), bought: money(bought, to), home: 'NZD' });

test('the rate reads as one unit of the foreign currency whichever way the money went', () => {
  assert.equal(madeRate(pair('170000', 'NZD', '100000', 'USD')), 'The two lines make 1 USD = 1.70 NZD.');
  assert.equal(madeRate(pair('100000', 'USD', '165432', 'NZD')), 'The two lines make 1 USD = 1.6543 NZD.');
  assert.equal(madeRate(pair('10000', 'USD', '9000', 'EUR')), 'The two lines make 1 USD = 0.90 EUR.');
});

test('both amounts are shown without a sign, from the side of the line in hand', () => {
  const amounts = pair('170000', 'NZD', '100000', 'USD');
  assert.equal(movedText(amounts, true, 'USD account'), '1,700.00 NZD left this account and 1,000.00 USD arrived in USD account.');
  assert.equal(movedText(amounts, false, 'Main account'), '1,700.00 NZD left Main account and 1,000.00 USD arrived in this account.');
});

test('a line offered as the other side says its day, its amount and its words', () => {
  const side = { line: 'two', date: '2026-10-04', amount: money('-170000', 'NZD'), text: 'CARD 1234' };
  assert.equal(sideText(side, 2026), '4 Oct: 1,700.00 NZD, CARD 1234');
  assert.equal(sideText({ ...side, text: '', apart: 8 }, 2026), '4 Oct, 8 days away: 1,700.00 NZD');
});
